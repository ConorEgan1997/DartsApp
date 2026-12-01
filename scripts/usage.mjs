// Checks Supabase usage against the free plan and decides whether to warn the owner.
// Exit code 0 always; writes `warn=true|false` and a markdown report for the workflow.
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';

// Free plan limits (https://supabase.com/pricing). Update if the plan changes.
export const LIMITS = { db_bytes: 500 * 1024 * 1024, mau: 50_000 };
export const WARN_AT = 0.7, CRITICAL_AT = 0.9;

export function assess(u) {
  const items = [
    { key: 'Database size', used: u.db_bytes, limit: LIMITS.db_bytes, fmt: (b) => `${(b / 1024 / 1024).toFixed(1)} MB` },
    { key: 'Monthly active users', used: u.mau, limit: LIMITS.mau, fmt: (n) => n.toLocaleString('en-IE') },
  ].map((i) => ({ ...i, pct: i.used / i.limit, level: i.used / i.limit >= CRITICAL_AT ? 'critical' : i.used / i.limit >= WARN_AT ? 'warning' : 'ok' }));
  return { items, warn: items.some((i) => i.level !== 'ok'), critical: items.some((i) => i.level === 'critical') };
}

export function report(u, a) {
  const icon = { ok: '✅', warning: '⚠️', critical: '🛑' };
  return [
    `**DartsApp – Supabase usage check** (${new Date(u.checked_at).toUTCString()})`, '',
    '| | Used | Free limit | |', '|---|---|---|---|',
    ...a.items.map((i) => `| ${i.key} | ${i.fmt(i.used)} | ${i.fmt(i.limit)} | ${icon[i.level]} ${(i.pct * 100).toFixed(0)}% |`), '',
    `Rows: ${Object.entries(u.rows).map(([k, v]) => `${k} ${Number(v).toLocaleString('en-IE')}`).join(' · ')}`, '',
    'Not measurable from here (only Supabase sees them): **egress** (5 GB/month) and **realtime messages** (2 million/month).',
    'Check them at Supabase → Organization → Usage.', '',
    a.critical ? '🛑 **Action needed soon**: the free plan will be restricted if a limit is exceeded. Options: export and archive old seasons, or upgrade.'
      : a.warn ? '⚠️ Getting close to a free-plan limit. Nothing breaks yet; plan ahead.' : '✅ All comfortably inside the free plan.',
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cfg = fs.readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8');
  const url = process.env.SUPABASE_URL || cfg.match(/SUPABASE_URL[^']*'([^']+)'/)[1];
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || cfg.match(/SUPABASE_KEY[^']*'([^']+)'/)[1];
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const out = process.env.GITHUB_OUTPUT;
  const set = (k, v) => { if (out) fs.appendFileSync(out, `${k}=${v}\n`); };
  await sb.auth.signInAnonymously();
  const { data, error } = await sb.rpc('usage_stats');
  if (error) {
    console.log('⚠️  usage check not set up yet (run setup part 6 / 006_usage.sql):', error.message);
    set('warn', 'false');
  } else {
    const a = assess(data);
    const text = report(data, a);
    console.log(text);
    fs.writeFileSync('usage-report.md', text);
    set('warn', String(a.warn));
    set('critical', String(a.critical));
  }
  await sb.auth.signOut();
}
