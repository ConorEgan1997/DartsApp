import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { kiosk } from '../lib/kiosk';

/** While this device is a paired board iPad, every other screen sends it back to its board. */
export function KioskGuard() {
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => {
    const k = kiosk.get();
    if (!k) return;
    const home = kiosk.path(k);
    if (loc.pathname !== home && !loc.pathname.startsWith('/board/')) nav(home, { replace: true });
  }, [loc.pathname]);
  return null;
}

