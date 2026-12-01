import { useEffect } from 'react';
import { NavLink, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { memberships } from '../lib/backend';
import { useRole, useTournament } from '../lib/store';
import { Button, Spinner, cx, toastOk } from '../components/ui';
import { TopBar } from '../components/TopBar';
import { SyncBadge } from '../components/SyncBadge';
import Overview from './Overview';
import GroupsPage from './GroupsPage';
import KnockoutPage from './KnockoutPage';
import MatchesPage from './MatchesPage';
import StatsPage from './StatsPage';
import SetupPage from './SetupPage';
import AdminPage from './AdminPage';

const STAGE: Record<string, string> = { setup: 'Setting up', groups: 'Group stage', knockout: 'Knockout', complete: 'Complete' };

export default function TournamentLayout() {
  const { id = '' } = useParams();
  const s = useTournament(id);
  const { isAdmin, canScore } = useRole(id);
  const d = s.data;

  useEffect(() => {
    if (d) { const m = memberships.get(id); if (m && m.name !== d.tournament.name) memberships.save({ ...m, name: d.tournament.name }); }
  }, [d?.tournament.name, id]);

  if (!canScore) return <Navigate to="/" replace />;
  if (s.loading) return <Spinner />;
  if (s.error || !d) return (
    <div className="p-6 text-center">
      <p className="text-flight-400">{s.error ?? 'Not found'}</p>
      <Button className="mt-4" onClick={() => { memberships.forget(id); location.hash = '#/'; }}>Remove from my list</Button>
    </div>
  );

  const share = async () => {
    const url = `${location.origin}${location.pathname}#/join/${d.tournament.code}`;
    const text = `Join ${d.tournament.name} on Oche – code ${d.tournament.code}`;
    try {
      if (navigator.share) await navigator.share({ title: d.tournament.name, text, url });
      else { await navigator.clipboard.writeText(`${text}\n${url}`); toastOk('Invite link copied'); }
    } catch { /* cancelled */ }
  };

  const tabs: [string, string][] = [['', 'Overview']];
  if (d.tournament.status === 'setup') { if (isAdmin) tabs.push(['setup', 'Setup']); }
  else tabs.push(['groups', 'Groups'], ['knockout', 'Knockout'], ['matches', 'Matches'], ['stats', 'Stats']);
  if (isAdmin) tabs.push(['admin', 'Admin']);

  return (
    <div className="min-h-screen board-bg">
      <TopBar title={d.tournament.name} back="/" sub={STAGE[d.tournament.status]}
        right={<><SyncBadge s={s} /><button onClick={share} className="rounded-xl border border-oche-500/40 bg-oche-500/10 px-3 py-1.5 text-right">
          <div className="text-[10px] uppercase tracking-wide text-oche-400">Code · share</div>
          <div className="font-display text-lg font-bold tracking-[0.2em] leading-none">{d.tournament.code}</div>
        </button></>} />
      <nav className="sticky top-[61px] z-20 border-b border-white/5 bg-board-950/90 backdrop-blur">
        <div className="no-scrollbar mx-auto flex max-w-5xl gap-1 overflow-x-auto px-3 py-2">
          {tabs.map(([to, label]) => (
            <NavLink key={to} end to={to ? `/t/${id}/${to}` : `/t/${id}`}
              className={({ isActive }) => cx('whitespace-nowrap rounded-full px-4 py-1.5 text-sm', isActive ? 'bg-oche-500 text-board-950 font-semibold' : 'text-white/60 hover:bg-white/5')}>
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-4">
        <Routes>
          <Route index element={<Overview s={s} />} />
          <Route path="setup" element={isAdmin ? <SetupPage s={s} /> : <Navigate to=".." />} />
          <Route path="groups" element={<GroupsPage s={s} />} />
          <Route path="knockout" element={<KnockoutPage s={s} />} />
          <Route path="matches" element={<MatchesPage s={s} />} />
          <Route path="stats" element={<StatsPage s={s} />} />
          <Route path="admin" element={isAdmin ? <AdminPage s={s} /> : <Navigate to=".." />} />
        </Routes>
      </main>
    </div>
  );
}
