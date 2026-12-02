// Downloads every table to backups/dartsapp-backup.json (encrypted by the workflow before commit).
// Needs SUPABASE_SECRET_KEY (a GitHub secret) because backups must read past the access rules.
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';

const cfg = fs.readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8');
const url = process.env.SUPABASE_URL || cfg.match(/SUPABASE_URL[^']*'([^']+)'/)[1];
const secret = process.env.SUPABASE_SECRET_KEY;
if (!secret) { console.log('SUPABASE_SECRET_KEY not set – skipping backup'); process.exit(0); }
const sb = createClient(url, secret, { auth: { persistSession: false } });

// parent tables first, so a restore can insert in this order
export const TABLES = ['players', 'tournaments', 'tournament_secrets', 'members', 'groups', 'tournament_players', 'matches', 'legs', 'visits', 'match_stats'];
const out = { created_at: new Date().toISOString(), source: url, tables: {} };
for (const t of TABLES) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(t).select('*').range(from, from + 999);
    if (error) { console.error(`❌ ${t}: ${error.message}`); process.exit(1); }
    rows.push(...data);
    if (data.length < 1000) break;
  }
  out.tables[t] = rows;
  console.log(`✓ ${t}: ${rows.length} rows`);
}
fs.mkdirSync('backups', { recursive: true });
fs.writeFileSync('backups/dartsapp-backup.json', JSON.stringify(out));
