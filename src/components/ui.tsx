import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { setToaster, toast } from '../lib/store';

export const toastOk = (m: string) => toast(m, 'ok');
export const toastErr = (m: string) => toast(m, 'error');

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
export function Button({ variant = 'secondary', className, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const v = {
    primary: 'bg-oche-500 text-board-950 hover:bg-oche-400 font-semibold',
    secondary: 'bg-board-700 text-white hover:bg-board-600',
    ghost: 'bg-transparent text-white/80 hover:bg-white/5',
    danger: 'bg-flight-500/15 text-flight-400 hover:bg-flight-500/25 border border-flight-500/30',
  }[variant];
  return <button {...p} className={cx('rounded-xl px-4 py-2.5 text-sm transition active:scale-[.98] disabled:opacity-40 disabled:pointer-events-none', v, className)} />;
}

export function Card({ className, children, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...p} className={cx('rounded-2xl bg-board-900 border border-white/5', className)}>{children}</div>;
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-2 mt-6 first:mt-0">
      <h2 className="font-display text-lg font-bold uppercase tracking-wide text-white/90">{children}</h2>
      {right}
    </div>
  );
}

export function Input(p: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...p} className={cx('w-full rounded-xl bg-board-800 border border-white/10 px-3 py-2.5 text-white placeholder-white/30 outline-none focus:border-oche-500', p.className)} />;
}

export function Select(p: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...p} className={cx('rounded-xl bg-board-800 border border-white/10 px-3 py-2.5 text-white outline-none focus:border-oche-500', p.className)} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs uppercase tracking-wide text-white/50">{label}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="text-xs text-white/40">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="flex w-full items-center justify-between py-2 text-left">
      <span className="text-sm text-white/85">{label}</span>
      <span className={cx('h-6 w-11 rounded-full p-0.5 transition', checked ? 'bg-oche-500' : 'bg-board-600')}>
        <span className={cx('block h-5 w-5 rounded-full bg-white transition', checked && 'translate-x-5')} />
      </span>
    </button>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex rounded-xl bg-board-800 p-1">
      {options.map((o) => (
        <button key={String(o.value)} type="button" onClick={() => onChange(o.value)}
          className={cx('flex-1 rounded-lg px-2 py-1.5 text-sm transition', o.value === value ? 'bg-oche-500 text-board-950 font-semibold' : 'text-white/70')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, onChange, min = 0, max = 99, step = 1 }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" className="h-9 w-9 rounded-lg bg-board-700 text-lg" onClick={() => onChange(Math.max(min, value - step))}>−</button>
      <span className="w-10 text-center font-display text-xl tabular">{value}</span>
      <button type="button" className="h-9 w-9 rounded-lg bg-board-700 text-lg" onClick={() => onChange(Math.min(max, value + step))}>+</button>
    </div>
  );
}

/**
 * Ghost-tap protection. A key pressed on touch-down marks the pointer as "held"; when that finger lifts,
 * the browser fires a click at the same spot a moment later. Dialogs ignore input until that has passed.
 */
export const tapGuard = (() => {
  let held = false;
  let until = 0;
  if (typeof window !== 'undefined') {
    const release = () => { if (held) { held = false; until = Date.now() + 150; } };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
  }
  return {
    keyDown() { held = true; },
    isHeld() { return held; },
    /** true while the finger that was holding a key when the dialog opened is still producing its tap */
    blocking(heldAtOpen: boolean) { return heldAtOpen && (held || Date.now() < until); },
  };
})();

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: string; children: ReactNode }) {
  // Keys fire on touch-down, so the finger that opened this dialog may still be on the screen.
  // Swallow the tap that finger produces when it lifts, so it can't press a button in the dialog.
  const wasOpen = useRef(false);
  const heldAtOpen = useRef(false);
  if (open && !wasOpen.current) heldAtOpen.current = tapGuard.isHeld();
  wasOpen.current = open;
  const guard = (e: React.SyntheticEvent) => { if (tapGuard.blocking(heldAtOpen.current)) { e.stopPropagation(); e.preventDefault(); } };
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4"
      onClickCapture={guard} onClick={() => { if (!tapGuard.blocking(heldAtOpen.current)) onClose(); }}>
      <div className="animate-pop w-full sm:max-w-md max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-board-900 border border-white/10 p-5 safe-bottom" onClick={(e) => e.stopPropagation()}>
        {title && <h3 className="font-display text-2xl font-bold mb-3">{title}</h3>}
        {children}
      </div>
    </div>
  );
}

// ---- confirm + toast providers -------------------------------------------
type ConfirmOpts = { title: string; body?: string; confirm?: string; danger?: boolean };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function Providers({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setState({ ...o, resolve })), []);
  useEffect(() => {
    setToaster((msg, kind = 'error') => {
      const id = Date.now() + Math.random();
      setToasts((t) => [...t, { id, msg, kind }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
    });
  }, []);
  const close = (v: boolean) => { state?.resolve(v); setState(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal open={!!state} onClose={() => close(false)} title={state?.title}>
        {state?.body && <p className="text-white/70 mb-5">{state.body}</p>}
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => close(false)}>Cancel</Button>
          <Button className="flex-1" variant={state?.danger ? 'danger' : 'primary'} onClick={() => close(true)}>{state?.confirm ?? 'Confirm'}</Button>
        </div>
      </Modal>
      <div className="fixed top-3 inset-x-0 z-[60] flex flex-col items-center gap-2 px-3 pointer-events-none">
        {toasts.map((t) => (
          <div key={t.id} className={cx('animate-pop pointer-events-auto max-w-md rounded-xl px-4 py-2.5 text-sm shadow-lg', t.kind === 'ok' ? 'bg-oche-600 text-white' : 'bg-flight-500 text-white')}>{t.msg}</div>
        ))}
      </div>
    </ConfirmCtx.Provider>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-white/50">{children}</div>;
}

export function Pill({ children, tone = 'default' }: { children: ReactNode; tone?: 'default' | 'green' | 'red' | 'amber' }) {
  const t = { default: 'bg-white/10 text-white/70', green: 'bg-oche-500/15 text-oche-400', red: 'bg-flight-500/15 text-flight-400', amber: 'bg-amber-500/15 text-amber-300' }[tone];
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide', t)}>{children}</span>;
}

export function Spinner() {
  return <div className="flex justify-center p-10"><div className="h-8 w-8 animate-spin rounded-full border-2 border-oche-500 border-t-transparent" /></div>;
}
