import { Suspense, lazy, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { memberships } from '../lib/backend';
import { useRole, useTournament } from '../lib/store';
import { Button, Modal, Spinner, cx, toastOk } from '../components/ui';
import { QR, joinLink, tvLink } from '../components/QR';
import { TopBar } from '../components/TopBar';
import { SyncBadge } from '../components/SyncBadge';
import { YouAreUp } from '../components/Boards';
import Overview from './Overview';
import GroupsPage from './GroupsPage';
import KnockoutPage from './KnockoutPage';
import MatchesPage from './MatchesPage';
const StatsPage = lazy(() => import('./StatsPage'));
import SetupPage from './SetupPage';
const NightPlan = lazy(() => import('./NightPlan'));
const ReportPage = lazy(() => import('./ReportPage'));
const AdminPage = lazy(() => import('./AdminPage'));

const STAGE: Record<string, string> = { setup: 'Setting up', groups: 'Group stage', knockout: 'Knockout', complete: 'Complete' };

export default function TournamentLayout() {
  const { id = '' } = useParams();
  const s = useTournament(id);
  const { isAdmin, canScore } = useRole(id);
  const d = s.data;
  const [inviteOpen, setInviteOpen] = useState(false); // hooks must come before any early return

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

  const share = () => setInviteOpen(true);

  const tabs: [string, string][] = [['', 'Overview']];
  if (d.tournament.config.quick) return <Navigate to={`/q/${id}`} replace />; // a one-off game has no tournament screens
  if (d.tournament.status === 'setup') { if (isAdmin) tabs.push(['setup', 'Setup']); }
  else tabs.push(['groups', 'Groups'], ['knockout', 'Knockout'], ['matches', 'Matches'], ['stats', 'Stats']);
  if (d.tournament.status === 'complete') tabs.push(['report', 'Report']);
  if (isAdmin && d.tournament.status !== 'complete') tabs.push(['plan', 'Plan']);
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
      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite & TV">
        <InviteSheet code={d.tournament.code} name={d.tournament.name} />
      </Modal>
      <YouAreUp s={s} />
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-4">
        <Suspense fallback={<Spinner />}>
        <Routes>
          <Route index element={<Overview s={s} />} />
          <Route path="setup" element={isAdmin ? <SetupPage s={s} /> : <Navigate to=".." />} />
          <Route path="groups" element={<GroupsPage s={s} />} />
          <Route path="knockout" element={<KnockoutPage s={s} />} />
          <Route path="matches" element={<MatchesPage s={s} />} />
          <Route path="stats" element={<StatsPage s={s} />} />
          <Route path="report" element={<ReportPage s={s} />} />
          <Route path="plan" element={isAdmin ? <NightPlan s={s} /> : <Navigate to=".." />} />
          <Route path="admin" element={isAdmin ? <AdminPage s={s} /> : <Navigate to=".." />} />
        </Routes>
        </Suspense>
      </main>
    </div>
  );
}

export function InviteSheet({ code, name }: { code: string; name: string }) {
  const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); toastOk(`${what} copied`); } catch { /* ignore */ } };
  const nativeShare = async () => {
    try { await navigator.share?.({ title: name, text: `Join ${name} – code ${code}`, url: joinLink(code) }); } catch { /* cancelled */ }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center">
        <div className="rounded-2xl bg-white p-2"><QR text={joinLink(code)} size={200} /></div>
        <p className="mt-2 text-sm text-white/60">Friends scan this to join</p>
        <div className="font-display text-4xl font-extrabold tracking-[0.25em] text-oche-400">{code}</div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {'share' in navigator && <Button variant="primary" onClick={nativeShare}>Share link</Button>}
        <Button onClick={() => copy(`Join ${name} – code ${code}\n${joinLink(code)}`, 'Invite link')}>Copy invite link</Button>
      </div>
      <div className="rounded-xl border border-white/10 bg-board-800 p-3">
        <div className="text-sm font-semibold">📺 Put it on a TV</div>
        <p className="mt-1 text-xs text-white/55">Open this address in the TV's web browser (smart TV, Google TV, Fire TV, console or laptop). It joins and goes straight to TV mode.</p>
        <div className="mt-2 break-all rounded-lg bg-board-950 px-2 py-1.5 font-mono text-xs text-oche-400">{tvLink(code)}</div>
        <Button className="mt-2 w-full" onClick={() => copy(tvLink(code), 'TV link')}>Copy TV link</Button>
        <p className="mt-2 text-xs text-white/40">Or mirror a phone/laptop: Android “Cast screen” / “Smart View”, iPhone “Screen Mirroring”, Chrome ⋮ → Cast.</p>
      </div>
    </div>
  );
}
