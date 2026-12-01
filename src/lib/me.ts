// "I am…" – which player is using this phone (per tournament), for "You're up" alerts.
import { useEffect, useState } from 'react';

const key = (tid: string) => `oche-me-${tid}`;
const listeners = new Set<() => void>();

export function getMe(tid: string): string | null { try { return localStorage.getItem(key(tid)); } catch { return null; } }
export function setMe(tid: string, pid: string | null) {
  try { pid ? localStorage.setItem(key(tid), pid) : localStorage.removeItem(key(tid)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
export function useMe(tid: string) {
  const [me, set] = useState(() => getMe(tid));
  useEffect(() => { const l = () => set(getMe(tid)); listeners.add(l); return () => { listeners.delete(l); }; }, [tid]);
  return me;
}
