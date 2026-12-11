import { Link } from 'react-router-dom';
import { useRole, type TournamentStore } from '../lib/store';
import { finalMatch, isBye } from '../lib/tournament';
import { MatchCard } from '../components/MatchCard';
import { BOARDS, LeaderCard, useTournamentStats } from '../components/Leaderboard';
import { Button, Card, Empty, SectionTitle } from '../components/ui';
import { BoardsPanel, WhoAmI } from '../components/Boards';
import { MyNight } from '../components/MyNight';
import { SummaryCardButton } from '../components/SummaryCard';

export default function Overview({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const { isAdmin } = useRole(s.id);
  const stats = useTournamentStats(s);
  const real = d.matches.filter((m) => !isBye(m, d.matches) && !(m.stage !== 'group' && m.status === 'complete' && (!m.player1_id || !m.player2_id)));
  const done = real.filter((m) => m.status === 'complete').length;
  const live = d.matches.filter((m) => m.status === 'live');
  const next = d.matches.filter((m) => m.status === 'pending' && m.player1_id && m.player2_id).sort((a, b) => a.order_no - b.order_no).slice(0, 4);
  const f = finalMatch(d.matches);
  const plateF = finalMatch(d.matches, 'plate');
  const stageLabel = { setup: 'Setup', groups: 'Groups', knockout: 'Knockout', complete: 'Finished' }[d.tournament.status];

  return (
    <div>
      {d.tournament.status === 'complete' && d.tournament.winner_id && (
        <Card className="mb-4 overflow-hidden border-oche-500/40 bg-gradient-to-br from-oche-500/20 to-board-900 p-6 text-center">
          <div className="text-4xl">🏆</div>
          <div className="text-xs uppercase tracking-[0.3em] text-oche-400">Champion</div>
          <div className="font-display text-5xl font-extrabold">{s.name(d.tournament.winner_id)}</div>
          {f && <div className="mt-1 text-white/60">beat {s.name(f.winner_id === f.player1_id ? f.player2_id : f.player1_id)} {Math.max(f.p1_legs, f.p2_legs)}–{Math.min(f.p1_legs, f.p2_legs)} in the final</div>}
          {plateF?.status === 'complete' && <div className="mt-2 text-sm text-white/60">Plate winner: <b>{s.name(plateF.winner_id)}</b></div>}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link to="report"><Button variant="primary">📋 Night report &amp; share</Button></Link>
            <SummaryCardButton s={s} />
          </div>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[['Players', d.entrants.length], ['Stage', stageLabel], ['Played', done], ['Remaining', real.length - done]].map(([k, v]) => (
          <Card key={k as string} className="p-3">
            <div className="text-[11px] uppercase tracking-wide text-white/45">{k}</div>
            <div className="font-display text-3xl font-bold">{v}</div>
          </Card>
        ))}
      </div>

      {d.tournament.status !== 'setup' && (
        <Link to="/rankings" className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-board-900 py-2.5 text-sm text-white/80 hover:border-oche-500/40">🏆 Rankings & Order of Merit</Link>
      )}
      {d.tournament.status !== 'setup' && (
        <Link to={`/t/${s.id}/tv`} className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-board-900 py-2.5 text-sm text-white/80 hover:border-oche-500/40">📺 TV mode <span className="text-white/40">– big screen for the pub TV or a laptop</span></Link>
      )}

      {d.tournament.status === 'setup' && (
        <div className="mt-4"><Empty>The organiser is setting up groups. {d.entrants.length} players added so far.</Empty></div>
      )}

      {isAdmin && <Link to={`/t/${s.id}/control`} className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-oche-500 py-3 font-semibold text-board-950">🎛 Open command centre</Link>}
      <MyNight s={s} />
      {d.tournament.status !== 'complete' && <WhoAmI s={s} />}
      {d.tournament.status !== 'setup' && d.tournament.status !== 'complete' && <BoardsPanel s={s} />}

      {live.length > 0 && <><SectionTitle>Live now</SectionTitle><div className="grid gap-2 sm:grid-cols-2">{live.map((m) => <MatchCard key={m.id} s={s} m={m} showRound />)}</div></>}
      {next.length > 0 && <><SectionTitle right={<Link to="matches" className="text-sm text-oche-400">All matches →</Link>}>Up next</SectionTitle><div className="grid gap-2 sm:grid-cols-2">{next.map((m) => <MatchCard key={m.id} s={s} m={m} showRound />)}</div></>}

      {d.tournament.status !== 'setup' && (
        <>
          <SectionTitle right={<Link to="stats" className="text-sm text-oche-400">Full stats →</Link>}>Leaders</SectionTitle>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {BOARDS.slice(0, 6).map((b) => <LeaderCard key={b.title} board={b} stats={stats} name={s.name} limit={3} />)}
          </div>
        </>
      )}
    </div>
  );
}
