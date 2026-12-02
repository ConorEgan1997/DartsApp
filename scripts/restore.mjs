// Restore a decrypted backup into a Supabase project (same or new).
//   gpg -d backups/dartsapp-backup.json.gpg > backup.json
//   SUPABASE_URL=https://xxx.supabase.co SUPABASE_SECRET_KEY=sb_secret_... node scripts/restore.mjs backup.json
// Run the setup SQL (001–003) on a new project first. Existing rows with the same id are overwritten.
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';

const [file] = process.argv.slice(2);
const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret } = process.env;
if (!file || !url || !secret) { console.error('usage: SUPABASE_URL=… SUPABASE_SECRET_KEY=… node scripts/restore.mjs backup.json'); process.exit(1); }
const sb = createClient(url, secret, { auth: { persistSession: false } });
const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
const conflict = { tournament_secrets: 'tournament_id', members: 'tournament_id,user_id', tournament_players: 'tournament_id,player_id', match_stats: 'match_id,player_id' };
for (const [t, rows] of Object.entries(backup.tables)) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await sb.from(t).upsert(rows.slice(i, i + 500), { onConflict: conflict[t] ?? 'id' });
    if (error) { console.error(`❌ ${t}: ${error.message}`); process.exit(1); }
  }
  console.log(`✓ ${t}: ${rows.length} rows`);
}
console.log('Restore complete from backup taken', backup.created_at);
