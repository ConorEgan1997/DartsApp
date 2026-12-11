// End-of-night report: champion, knockout, awards, top averages, group tables, the night in numbers.
// Share as WhatsApp text, print / save as PDF, or the picture card.
import { useMemo } from 'react';
import type { TournamentStore } from '../lib/store';
import { buildReport, reportText } from '../lib/report';
import { fmt } from '../lib/stats';
import { joinLink } from '../components/QR';
import { SummaryCardButton } from '../components/SummaryCard';
import { Button, Card, SectionTitle, toastErr, toastOk } from '../components/ui';

export default function ReportPage({ s }: { s: TournamentStore }) {
  const d = s.data!;
  const r = useMemo(() => buildReport(d), [d.matches, d.visits, d.legs, d.tournament, d.players]);
  const text = reportText(r, joinLink(d.tournament.code));
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toastOk('Copied – paste it into WhatsApp'); } catch { toastErr("Couldn't copy on this phone – use Share instead"); }
  };
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: r.name, text }); } catch { /* cancelled */ } }
    else copy();
  };
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(text)}`;
  return (
    <div className="space-y-4 print:text-black" data-testid="report">
      <div className="flex flex-wrap gap-2 print:hidden">
        <Button variant="primary" onClick={share}>Share</Button>
        <a href={whatsapp} target="_blank" rel="noreferrer"><Button>WhatsApp</Button></a>
        <Button onClick={copy}>Copy text</Button>
        <Button onClick={() => window.print()}>Print / PDF</Button>
        <SummaryCardButton s={s} />
      </div>

      <Card className="p-5 text-center">
        <div className="text-xs uppercase tracking-[0.3em] text-white/45">{r.date}</div>
        <div className="font-display text-2xl font-bold">{r.name}</div>
        {r.champion ? (
          <>
            <div className="mt-3 text-4xl">🏆</div>
            <div className="text-xs uppercase tracking-[0.4em] text-oche-400">Champion</div>
            <div className="font-display text-4xl font-extrabold">{r.champion}</div>
            <div className="mt-1 text-white/60">Runner-up {r.runnerUp}{r.finalScore ? ` · ${r.finalScore} in the final` : ''}</div>
          </>
        ) : <div className="mt-2 text-amber-300">Still in progress – results so far</div>}
        <div className="mt-4 grid grid-cols-3 gap-2 text-xs text-white/45 sm:grid-cols-6">
          {[['matches', r.numbers.matches], ['legs', r.numbers.legs], ['darts', r.numbers.darts.toLocaleString()], ['180s', r.numbers.n180], ['tons+', r.numbers.tons], ['average', fmt(r.numbers.avg)]].map(([k, v]) => (
            <div key={k as string}><div className="font-display text-xl font-bold text-white">{v}</div>{k}</div>
          ))}
        </div>
      </Card>

      {r.knockout.length > 0 && (
        <>
          <SectionTitle>Knockout</SectionTitle>
          <Card className="divide-y divide-white/5 p-0">
            {r.knockout.map((k) => (
              <div key={k.round} className="px-4 py-2 text-sm"><div className="text-xs uppercase tracking-wide text-white/45">{k.round}</div>{k.results.map((x) => <div key={x}>{x}</div>)}</div>
            ))}
          </Card>
        </>
      )}
      {r.plate.length > 0 && (
        <>
          <SectionTitle>Plate</SectionTitle>
          <Card className="divide-y divide-white/5 p-0">
            {r.plate.map((k) => <div key={k.round} className="px-4 py-2 text-sm"><div className="text-xs uppercase tracking-wide text-white/45">{k.round}</div>{k.results.map((x) => <div key={x}>{x}</div>)}</div>)}
          </Card>
        </>
      )}

      {r.awards.length > 0 && (
        <>
          <SectionTitle>Awards</SectionTitle>
          <div className="grid gap-2 sm:grid-cols-2">
            {r.awards.map((a) => (
              <Card key={a.title} className="flex items-center justify-between p-3">
                <div><div className="text-xs uppercase tracking-wide text-white/45">{a.title}</div><div className="font-semibold">{a.player}</div></div>
                <div className="font-display text-xl font-bold text-oche-400">{a.value}</div>
              </Card>
            ))}
          </div>
        </>
      )}

      {r.top.length > 0 && (
        <>
          <SectionTitle>Top averages</SectionTitle>
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="text-xs text-white/45"><tr><th className="px-3 py-2 text-left">Player</th><th>Avg</th><th>First 9</th><th>180s</th><th>High CO</th><th>CO%</th></tr></thead>
              <tbody>
                {r.top.map((t, i) => (
                  <tr key={t.player} className="border-t border-white/5 text-center">
                    <td className="px-3 py-1.5 text-left">{i + 1}. {t.player}</td><td className="font-semibold">{fmt(t.s.avg)}</td><td>{fmt(t.s.first9)}</td><td>{t.s.n180}</td><td>{t.s.highestCheckout || '–'}</td><td>{t.s.checkoutAttempts ? `${fmt(t.s.checkoutPct, 0)}%` : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {r.groups.length > 0 && (
        <>
          <SectionTitle>Groups</SectionTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            {r.groups.map((g) => (
              <Card key={g.name} className="p-0">
                <div className="px-3 py-2 font-semibold">{g.name}</div>
                <table className="w-full text-sm">
                  <thead className="text-xs text-white/45"><tr><th className="px-3 text-left">Player</th><th>P</th><th>W</th><th>L</th><th>+/-</th><th>Pts</th></tr></thead>
                  <tbody>{g.rows.map((x) => <tr key={x.player} className="border-t border-white/5 text-center"><td className="px-3 py-1 text-left">{x.player}</td><td>{x.p}</td><td>{x.w}</td><td>{x.l}</td><td>{x.diff > 0 ? `+${x.diff}` : x.diff}</td><td className="font-semibold">{x.pts}</td></tr>)}</tbody>
                </table>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
