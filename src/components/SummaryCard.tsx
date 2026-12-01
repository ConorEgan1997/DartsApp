// Shareable end-of-night image (1080×1350, the shape WhatsApp/Instagram show best).
import { useState } from 'react';
import type { TournamentStore } from '../lib/store';
import { nightSummary, type NightSummary } from '../lib/stats';
import { Button, Modal, toastErr } from './ui';

const W = 1080, H = 1350;

export async function drawSummary(sum: NightSummary, name: (id: string) => string): Promise<HTMLCanvasElement> {
  try { await (document as any).fonts?.ready; } catch { /* ignore */ }
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const display = (px: number, weight = 800) => `${weight} ${px}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
  const body = (px: number, weight = 500) => `${weight} ${px}px Inter, Arial, sans-serif`;
  // background
  const bg = g.createRadialGradient(W / 2, -100, 50, W / 2, 200, 1100);
  bg.addColorStop(0, '#11331f'); bg.addColorStop(0.45, '#0b100e'); bg.addColorStop(1, '#07090a');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  // dartboard mark
  const ring = (r: number, col: string, w: number) => { g.beginPath(); g.arc(96, 96, r, 0, Math.PI * 2); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
  ring(40, '#22c55e', 5); ring(27, '#ef4444', 8); ring(14, '#22c55e', 4); g.beginPath(); g.arc(96, 96, 6, 0, 7); g.fillStyle = '#ef4444'; g.fill();
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#fff'; g.font = display(64); g.fillText(fit(g, sum.name, 860), 158, 112);
  g.fillStyle = 'rgba(255,255,255,0.55)'; g.font = body(28); g.fillText(sum.date, 160, 152);
  // champion
  g.textAlign = 'center';
  g.font = body(30, 700); g.fillStyle = '#4ade80'; g.fillText('C H A M P I O N', W / 2, 355);
  g.font = '110px serif'; g.fillText('🏆', W / 2, 315);
  g.fillStyle = '#fff'; g.font = display(140); g.fillText(fit(g, sum.champion ? name(sum.champion) : 'In progress', 960), W / 2, 490);
  if (sum.runnerUp) { g.fillStyle = 'rgba(255,255,255,0.6)'; g.font = body(34); g.fillText(`beat ${name(sum.runnerUp)} ${sum.finalScore} in the final`, W / 2, 545); }
  // totals strip
  const totals: [string, string][] = [['matches', String(sum.matches)], ['legs', String(sum.legs)], ['darts', sum.darts.toLocaleString()], ['180s', String(sum.n180)]];
  totals.forEach(([k, v], i) => {
    const cx = 135 + i * 270;
    g.fillStyle = '#fff'; g.font = display(64, 700); g.fillText(v, cx, 645);
    g.fillStyle = 'rgba(255,255,255,0.45)'; g.font = body(24); g.fillText(k.toUpperCase(), cx, 680);
  });
  // awards grid
  g.textAlign = 'left';
  const cols = 2, cw = 470, ch = 140, x0 = 60, y0 = 725, gap = 18;
  sum.awards.slice(0, 8).forEach((a, i) => {
    const x = x0 + (i % cols) * (cw + gap), y = y0 + Math.floor(i / cols) * (ch + gap);
    round(g, x, y, cw, ch, 22); g.fillStyle = 'rgba(255,255,255,0.05)'; g.fill(); g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.font = body(22, 600); g.fillText(a.title.toUpperCase(), x + 28, y + 44);
    g.fillStyle = '#fff'; g.font = display(54, 700); g.fillText(fit(g, name(a.playerId), cw - 200), x + 28, y + 112);
    g.textAlign = 'right'; g.fillStyle = '#4ade80'; g.font = display(54, 800); g.fillText(a.value, x + cw - 28, y + 112); g.textAlign = 'left';
  });
  g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,0.35)'; g.font = body(24); g.fillText('OCHE · darts with friends', W / 2, H - 40);
  return c;
}

function fit(g: CanvasRenderingContext2D, text: string, max: number) {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}
function round(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

export function SummaryCardButton({ s, className }: { s: TournamentStore; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const open = async () => {
    try {
      const c = await drawSummary(nightSummary(s.data!), s.name);
      const b: Blob = await new Promise((r, j) => c.toBlob((x) => (x ? r(x) : j(new Error('Could not create image'))), 'image/png'));
      setBlob(b); setUrl(URL.createObjectURL(b));
    } catch (e: any) { toastErr(e.message); }
  };
  const fileName = `${s.t.name.replace(/[^\w ]+/g, '').trim() || 'darts'} summary.png`;
  const share = async () => {
    if (!blob) return;
    const file = new File([blob], fileName, { type: 'image/png' });
    try {
      if ((navigator as any).canShare?.({ files: [file] })) await navigator.share({ files: [file], title: s.t.name });
      else download();
    } catch { /* cancelled */ }
  };
  const download = () => { if (!url) return; const a = document.createElement('a'); a.href = url; a.download = fileName; a.click(); };
  return (
    <>
      <Button className={className} onClick={open}>📸 Share the summary card</Button>
      <Modal open={!!url} onClose={() => { if (url) URL.revokeObjectURL(url); setUrl(null); }} title="Summary card">
        {url && <img src={url} alt="Tournament summary card" className="w-full rounded-xl border border-white/10" />}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="primary" onClick={share}>Share</Button>
          <Button onClick={download}>Download</Button>
        </div>
      </Modal>
    </>
  );
}
