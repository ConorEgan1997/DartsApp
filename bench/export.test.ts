import { it } from 'vitest';
import fs from 'node:fs';
import { bigNight } from './perf.test';
it('export a big night for browser timing', () => {
  const d = bigNight(40, 8, 0.6);
  const tid = '11111111-2222-3333-4444-555555555555';
  const fix = (r: any) => ({ ...r, tournament_id: tid });
  // leave one match live on board 1 for the scorer test
  const live = d.matches.find((m) => m.status === 'pending')!;
  Object.assign(live, { status: 'live', board: '1', bull_up_winner_id: live.player1_id, started_at: new Date().toISOString() });
  const db = {
    players: d.players, tournaments: [{ ...d.tournament, id: tid, code: 'BIGBIG', created_at: new Date().toISOString() }],
    groups: d.groups.map(fix), tournament_players: d.entrants.map(fix), matches: d.matches.map(fix), legs: [], visits: d.visits.map(fix), pins: { [tid]: '1111' },
  };
  fs.writeFileSync('/tmp/bignight.json', JSON.stringify({ db, tid, live: live.id }));
});
