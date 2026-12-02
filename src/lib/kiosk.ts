// Board iPad (kiosk) pairing, remembered on the device.
export interface KioskPairing { tid: string; code: string; board: string }
const KEY = 'oche-kiosk';
export const kiosk = {
  get(): KioskPairing | null { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } },
  set(p: KioskPairing) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ } },
  clear() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } },
  path: (p: Pick<KioskPairing, 'tid' | 'board'>) => `/t/${p.tid}/board/${encodeURIComponent(p.board)}`,
};
/** Link a board iPad opens (or scans) once to pair: joins with the code and locks to the board. */
export const boardLink = (code: string, board: string) =>
  `${location.origin}${location.pathname}#/board/${code}/${encodeURIComponent(board)}`;
