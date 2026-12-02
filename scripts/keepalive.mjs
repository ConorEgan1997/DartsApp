// Keeps the free Supabase project from pausing and checks the database is healthy.
// Uses only the public URL + publishable key from src/config.ts (no secrets needed).
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';

const cfg = fs.readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8');
const url = process.env.SUPABASE_URL || cfg.match(/SUPABASE_URL[^']*'([^']+)'/)[1];
const key = process.env.SUPABASE_PUBLISHABLE_KEY || cfg.match(/SUPABASE_KEY[^']*'([^']+)'/)[1];
const sb = createClient(url, key, { auth: { persistSession: false } });

const fail = (msg) => { console.error('❌ ' + msg); process.exit(1); };

const { error: authErr } = await sb.auth.signInAnonymously();
if (authErr) fail(`anonymous sign-in failed: ${authErr.message} – is "Allow anonymous sign-ins" switched on?`);
console.log('✓ anonymous sign-in');

const { error: readErr } = await sb.from('players').select('id').limit(1);
if (readErr) fail(`reading players failed: ${readErr.message} – has the permissions script (003) been run?`);
console.log('✓ database read');

const { error: rpcErr } = await sb.rpc('join_tournament', { p_code: 'ZZZZZZ' });
if (!rpcErr || !/No tournament/i.test(rpcErr.message)) fail(`join check unexpected: ${rpcErr?.message ?? 'no error'}`);
console.log('✓ tournament-code check works');

const { error: feedErr } = await sb.rpc('results_feed');
if (feedErr) console.log('⚠️  rankings not set up yet (run setup part 5 / 004_results_feed.sql):', feedErr.message);
else console.log('✓ rankings feed');

// live updates: deletes (undo a visit, delete a fixture) reach other phones as a tournament broadcast
{
  const other = createClient(url, key, { auth: { persistSession: false } });
  await other.auth.signInAnonymously();
  const name = 't-keepalive-' + Math.random().toString(36).slice(2, 8);
  const got = new Promise((resolve) => {
    const rx = other.channel(name).on('broadcast', { event: 'del' }, ({ payload }) => resolve(payload)).subscribe(async (st) => {
      if (st !== 'SUBSCRIBED') return;
      const tx = sb.channel(name);
      tx.subscribe((s2) => { if (s2 === 'SUBSCRIBED') tx.send({ type: 'broadcast', event: 'del', payload: { table: 'visits', row: { id: 'x' } } }); });
    });
  });
  const payload = await Promise.race([got, new Promise((r) => setTimeout(() => r(null), 15000))]);
  if (payload?.row?.id === 'x') console.log('✓ live updates (broadcast) reach other devices');
  else console.log('⚠️  live broadcast not received within 15 s – undo/delete may not show on other phones until they refresh');
  await sb.removeAllChannels(); await other.removeAllChannels(); await other.auth.signOut();
}

const { error: statsErr } = await sb.from('match_stats').select('match_id').limit(1);
console.log(statsErr ? '⚠️  setup part 9 (009_match_stats.sql) not run yet – the planner learns from tonight only' : '✓ planner history (part 9)');

const { error: perfErr } = await sb.rpc('my_tournaments');
console.log(perfErr ? '⚠️  setup part 8 (008_performance.sql) not run yet – everything works, just uses more database time' : '✓ performance setup (part 8)');

await sb.auth.signOut();
console.log('Supabase is awake and healthy:', new Date().toISOString());
