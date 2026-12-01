import { describe, expect, it } from 'vitest';
// @ts-ignore – plain JS script
import { assess, report } from '../scripts/usage.mjs';

const u = (mb: number, mau: number) => ({ db_bytes: mb * 1024 * 1024, mau, users_total: mau, rows: { visits: 1000 }, checked_at: '2026-12-01T06:17:00Z' });
describe('usage warnings', () => {
  it('quiet when comfortably inside the free plan', () => {
    const a = assess(u(40, 120));
    expect([a.warn, a.critical]).toEqual([false, false]);
    expect(report(u(40, 120), a)).toContain('All comfortably inside');
  });
  it('warns at 70% and flags critical at 90%', () => {
    expect(assess(u(360, 10)).warn).toBe(true);            // 72% of 500 MB
    expect(assess(u(360, 10)).critical).toBe(false);
    expect(assess(u(460, 10)).critical).toBe(true);        // 92%
    expect(assess(u(10, 36_000)).warn).toBe(true);         // 72% of 50,000 MAU
    const r = report(u(460, 10), assess(u(460, 10)));
    expect(r).toContain('460.0 MB');
    expect(r).toContain('Action needed soon');
  });
});
