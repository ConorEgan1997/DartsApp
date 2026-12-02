// Offline-safe write queue.
// Every change is stored on the device (localStorage) BEFORE it is sent, then sent in order.
// Connection problems never discard anything: the op stays at the head of the queue and is retried
// with back-off, when the browser comes back online, or when the app is reopened.
// Only a definite refusal from the server (e.g. not allowed) drops an op.

export type Op =
  | { kind: 'insert'; table: string; rows: Record<string, any>[] }
  | { kind: 'update'; table: string; key: Record<string, any>; patch: Record<string, any> }
  | { kind: 'remove'; table: string; key: Record<string, any> }
  | { kind: 'release'; matchId: string }
  /** Board caller: put a match on a board. Checked on the server so two devices can't call clashing matches. */
  | { kind: 'call'; matchId: string; board: string; marker: string | null; force?: boolean }
  /** Planner summaries of finished matches (rows empty = remove) */
  | { kind: 'stats'; matchIds: string[]; rows: any[] };

export interface QueuedOp { id: string; op: Op; tries: number }

export interface Store { get(k: string): string | null; set(k: string, v: string): void }

/** True when an error means "couldn't reach the server", so the write must be retried, not dropped. */
export function isTransient(e: any, online = true): boolean {
  if (!online) return true;
  if (e?.transient) return true;
  const status = e?.status;
  if (status === 0 || (typeof status === 'number' && status >= 500) || status === 408 || status === 429) return true;
  const msg = String(e?.message ?? e ?? '');
  return /failed to fetch|fetch failed|networkerror|network error|load failed|timed? ?out|offline|econn|socket|gateway|upstream|aborted/i.test(msg);
}

/** A retried insert whose first attempt actually reached the server comes back as a duplicate: that's success. */
export const isAlreadyDone = (q: QueuedOp, e: any) =>
  q.op.kind === 'insert' && (e?.code === '23505' || /duplicate key/i.test(String(e?.message ?? '')));

export class Outbox {
  queue: QueuedOp[] = [];
  offline = false;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  private idle: (() => void)[] = [];

  constructor(
    private key: string,
    private exec: (op: Op) => Promise<void>,
    private hooks: { onChange?: () => void; onRejected?: (op: Op, err: any) => void; online?: () => boolean },
    private storage: Store,
    private retryMs = (tries: number) => Math.min(15_000, 1000 * 2 ** Math.min(tries, 4)),
  ) {
    try { this.queue = JSON.parse(storage.get(key) || '[]'); } catch { this.queue = []; }
  }

  get size() { return this.queue.length; }
  private save() { try { this.storage.set(this.key, JSON.stringify(this.queue)); } catch { /* storage full: still in memory */ } }
  private changed() { this.hooks.onChange?.(); }

  push(op: Op) {
    this.queue.push({ id: `${Date.now().toString(36)}-${(this.seq++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`, op, tries: 0 });
    this.save(); // safe on the device before anything else happens
    this.changed();
    // send on the next tick: the screen updates first, and a burst of changes goes out in one run
    if (!this.soon) this.soon = setTimeout(() => { this.soon = null; this.kick(); }, 0);
  }
  private soon: ReturnType<typeof setTimeout> | null = null;

  /** Try to send now (call on 'online', on focus, after a push). */
  kick() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (!this.running) this.run();
  }

  /** Resolves when the queue is empty (or immediately if it already is). */
  whenIdle(): Promise<void> {
    if (!this.queue.length && !this.running && !this.soon) return Promise.resolve();
    return new Promise((r) => this.idle.push(r));
  }

  private async run() {
    this.running = true;
    while (this.queue.length) {
      const q = this.queue[0];
      try {
        await this.exec(q.op);
      } catch (e: any) {
        if (isAlreadyDone(q, e)) { /* fine */ }
        else if (isTransient(e, this.hooks.online?.() ?? true)) {
          q.tries++;
          this.save();
          if (!this.offline) { this.offline = true; this.changed(); }
          this.running = false;
          this.timer = setTimeout(() => this.kick(), this.retryMs(q.tries));
          return;
        } else {
          this.queue.shift();
          this.save();
          this.hooks.onRejected?.(q.op, e);
          this.changed();
          continue;
        }
      }
      this.queue.shift();
      this.save();
      if (this.offline) this.offline = false;
      this.changed();
    }
    this.running = false;
    const waiters = this.idle.splice(0);
    waiters.forEach((r) => r());
  }
}
