import { describe, expect, it } from 'vitest';
import { isTransient, Outbox, type Op, type Store } from '../src/lib/outbox';

const mem = (): Store & { data: Record<string, string> } => { const data: Record<string, string> = {}; return { data, get: (k) => data[k] ?? null, set: (k, v) => { data[k] = v; } }; };
const ins = (id: string): Op => ({ kind: 'insert', table: 'visits', rows: [{ id }] });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('outbox', () => {
  it('sends in order', async () => {
    const sent: string[] = [];
    const ob = new Outbox('k', async (op: any) => { await wait(1); sent.push(op.rows[0].id); }, {}, mem());
    ['a', 'b', 'c'].forEach((x) => ob.push(ins(x)));
    await ob.whenIdle();
    expect(sent).toEqual(['a', 'b', 'c']);
    expect(ob.size).toBe(0);
  });

  it('keeps everything while offline and sends it all, in order, when back', async () => {
    let online = false;
    const sent: string[] = [];
    const ob = new Outbox('k', async (op: any) => { if (!online) throw new TypeError('Failed to fetch'); sent.push(op.rows[0].id); }, { online: () => online }, mem(), () => 5);
    for (const x of ['v1', 'v2', 'v3', 'v4']) ob.push(ins(x));
    await wait(30);
    expect(sent).toEqual([]);
    expect(ob.offline).toBe(true);
    expect(ob.size).toBe(4);
    online = true;
    await ob.whenIdle();
    expect(sent).toEqual(['v1', 'v2', 'v3', 'v4']);
    expect(ob.offline).toBe(false);
  });

  it('survives the app being closed: a new outbox picks up unsent writes', async () => {
    const store = mem();
    const dead = new Outbox('t1', async () => { throw new TypeError('Failed to fetch'); }, {}, store, () => 60_000);
    dead.push(ins('x')); dead.push(ins('y'));
    await wait(5);
    const sent: string[] = [];
    const reopened = new Outbox('t1', async (op: any) => { sent.push(op.rows[0].id); }, {}, store);
    expect(reopened.size).toBe(2);
    reopened.kick();
    await reopened.whenIdle();
    expect(sent).toEqual(['x', 'y']);
    expect(JSON.parse(store.data.t1)).toEqual([]);
  });

  it('treats a duplicate on retry as already saved (first attempt got through, reply was lost)', async () => {
    let calls = 0;
    const ob = new Outbox('k', async () => { calls++; if (calls === 1) throw new TypeError('Failed to fetch'); throw Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' }); }, {}, mem(), () => 1);
    const rejected: any[] = [];
    (ob as any).hooks.onRejected = (op: Op) => rejected.push(op);
    ob.push(ins('a'));
    await ob.whenIdle();
    expect(rejected).toEqual([]);
    expect(ob.size).toBe(0);
  });

  it('drops only definite refusals, reports them, and carries on', async () => {
    const sent: string[] = [];
    const rejected: string[] = [];
    const ob = new Outbox('k', async (op: any) => { if (op.rows[0].id === 'bad') throw Object.assign(new Error('new row violates row-level security policy'), { code: '42501', status: 403 }); sent.push(op.rows[0].id); }, { onRejected: (op: any) => rejected.push(op.rows[0].id) }, mem());
    ['a', 'bad', 'c'].forEach((x) => ob.push(ins(x)));
    await ob.whenIdle();
    expect(sent).toEqual(['a', 'c']);
    expect(rejected).toEqual(['bad']);
  });

  it('classifies errors', () => {
    expect(isTransient(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTransient({ message: 'Load failed' })).toBe(true);           // Safari
    expect(isTransient({ message: 'x', status: 503 })).toBe(true);
    expect(isTransient({ message: 'x', status: 0 })).toBe(true);
    expect(isTransient({ message: 'anything' }, false)).toBe(true);        // browser says offline
    expect(isTransient({ message: 'new row violates row-level security policy', status: 403 })).toBe(false);
    expect(isTransient({ message: 'This match is already being marked by Bob' })).toBe(false);
  });
});
