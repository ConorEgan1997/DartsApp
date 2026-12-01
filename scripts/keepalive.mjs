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

await sb.auth.signOut();
console.log('Supabase is awake and healthy:', new Date().toISOString());
