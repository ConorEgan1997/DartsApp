import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { backend, memberships } from '../lib/backend';
import { Button, Card, Field, Input, Pill, SectionTitle } from '../components/ui';
import { Logo } from '../components/Logo';

export default function Home() {
  const nav = useNavigate();
  const params = useParams();
  const [code, setCode] = useState(params.code ?? '');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // Home has two modes: Play (tournaments and one-off games) and Training (the Darts daily app in /darts-daily/).
  const [mode, setMode] = useState<'play' | 'train'>(() => {
    try { return localStorage.getItem('oche.homeMode') === 'train' ? 'train' : 'play'; } catch { return 'play'; }
  });
  const pick = (m: 'play' | 'train') => { setMode(m); try { localStorage.setItem('oche.homeMode', m); } catch { /* storage off */ } };
  const all = memberships.list();
  const mine = all.filter((m) => !m.quick);
  const games = all.filter((m) => m.quick); // newest first

  useEffect(() => { backend.init().catch((e) => setErr(e.message)); }, []);

  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      await backend.init();
      const m = await backend.join(code.trim().toUpperCase(), showPin ? pin : undefined);
      memberships.save(m);
      nav(`/t/${m.id}`);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div className="board-bg min-h-screen">
      <div className="mx-auto max-w-md px-4 pb-16 pt-10">
        <div className="flex flex-col items-center text-center">
          <Logo size={64} />
          <h1 className="mt-3 font-display text-5xl font-extrabold tracking-tight">OCHE</h1>
          <p className="text-white/50">Darts tournaments & live 501 scoring for friends</p>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-board-900 p-1" role="tablist" aria-label="Home mode">
          {(['play', 'train'] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => pick(m)}
              className={`rounded-lg py-2.5 text-sm font-semibold transition ${mode === m ? 'bg-oche-500 text-board-950' : 'text-white/60 hover:text-white'}`}>
              {m === 'play' ? '🎯 Play' : '🏋️ Training'}
            </button>
          ))}
        </div>

        {mode === 'play' ? (
          <>
          {backend.mode === 'local' && (
            <div className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              Device-only mode: tournaments are saved in this browser. Connect a free Supabase project to share codes across phones (see README).
            </div>
          )}

          <Card className="mt-6 p-5">
            <form onSubmit={join} className="space-y-3">
              <Field label="Tournament code">
                <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. K7M2QX" autoCapitalize="characters" className="font-display text-2xl tracking-[0.3em] text-center uppercase" maxLength={8} />
              </Field>
              {showPin ? (
                <Field label="Admin PIN" hint="Only needed to manage the tournament">
                  <Input value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode="numeric" placeholder="••••" />
                </Field>
              ) : (
                <button type="button" className="text-xs text-white/50 underline" onClick={() => setShowPin(true)}>I'm the organiser (enter admin PIN)</button>
              )}
              {err && <p className="text-sm text-flight-400">{err}</p>}
              <Button variant="primary" className="w-full py-3 text-base" disabled={code.trim().length < 4 || busy}>Join tournament</Button>
            </form>
          </Card>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <Button className="py-3" onClick={() => nav('/new')}>+ Create a tournament</Button>
            <Button className="py-3" onClick={() => nav('/quick')}>🎯 One-off game</Button>
          </div>

          {games.length > 0 && (
            <>
              <SectionTitle>Recent one-off games</SectionTitle>
              <div className="space-y-2">
                {games.slice(0, 5).map((m) => (
                  <Link key={m.id} to={`/q/${m.id}`} className="flex items-center justify-between rounded-xl border border-white/5 bg-board-900 px-4 py-3 hover:border-oche-500/40">
                    <div className="font-semibold">{m.name ?? 'Game'}</div>
                    <span className="text-xs text-white/40">Open ›</span>
                  </Link>
                ))}
              </div>
            </>
          )}

          {mine.length > 0 && (
            <>
              <SectionTitle>My tournaments</SectionTitle>
              <div className="space-y-2">
                {mine.map((m) => (
                  <Link key={m.id} to={`/t/${m.id}`} className="flex items-center justify-between rounded-xl bg-board-900 border border-white/5 px-4 py-3 hover:border-oche-500/40">
                    <div>
                      <div className="font-semibold">{m.name ?? 'Tournament'}</div>
                      <div className="font-display tracking-widest text-white/50">{m.code}</div>
                    </div>
                    <Pill tone={m.role === 'admin' ? 'green' : 'default'}>{m.role}</Pill>
                  </Link>
                ))}
              </div>
            </>
          )}
          </>
        ) : (
          <Card className="mt-6 p-5">
            <h2 className="font-display text-2xl font-bold">Darts daily</h2>
            <p className="mt-1 text-sm text-white/60">Practice on your own board: a daily challenge and streak, a 100-level path, and a 12-week plan to break a 50 average with Bob's 27, the 121 game, doubles circuits, pressure legs and retests.</p>
            <a href="./darts-daily/" className="mt-4 block rounded-xl bg-oche-500 py-3 text-center text-base font-semibold text-board-950 hover:bg-oche-400">Start training</a>
            <p className="mt-3 text-xs text-white/40">Training progress is saved on this device.</p>
          </Card>
        )}

        <div className="mt-6 grid grid-cols-2 gap-2">
          <Link to="/rankings" className="rounded-xl border border-white/10 bg-board-900 px-4 py-3 text-center text-sm hover:border-oche-500/40">🏆 Rankings</Link>
          <Link to="/players" className="rounded-xl border border-white/10 bg-board-900 px-4 py-3 text-center text-sm hover:border-oche-500/40">👤 Player profiles</Link>
        </div>
        <p className="mt-8 text-center text-xs text-white/30" data-testid="version">Oche v{__APP_VERSION__} · build {__BUILD__}</p>
      </div>
    </div>
  );
}
