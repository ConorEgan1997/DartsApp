// Ratings from every tournament's results, refreshed every few minutes and merged with the
// tournament on screen (so a result in this tournament counts the moment it's entered). Other
// tournaments' results rarely change mid-night, so the feed is cached (also across reloads).
import { useEffect, useMemo, useState } from 'react';
import { backend } from './backend';
import { computeRatings, type Rating, type Results } from './ratings';
import type { TournamentStore } from './store';
import { isHandicapMatch } from './stats';

const TTL = 5 * 60_000;
const LS = 'oche-results-cache';
let cache: { at: number; data: Results } | null = (() => { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch { return null; } })();
let inflight: Promise<Results> | null = null;
export function loadResults(force = false): Promise<Results> {
  if (!force && cache && Date.now() - cache.at < TTL) return Promise.resolve(cache.data);
  return (inflight ??= backend.init().then(() => backend.results()).then((data) => {
    cache = { at: Date.now(), data };
    try { localStorage.setItem(LS, JSON.stringify(cache)); } catch { /* full: memory only */ }
    return data;
  }).finally(() => { inflight = null; }));
}

/** `fresh`: fetch now instead of using the cache (pages that show rankings). */
export function useResults(s?: TournamentStore, fresh = false) {
  const [data, setData] = useState<Results | null>(fresh ? null : cache?.data ?? null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const go = (force = false) => loadResults(force).then((d) => alive && setData(d)).catch((e) => alive && setError(e.message));
    go(fresh);
    const t = setInterval(go, TTL);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const merged = useMemo<Results | null>(() => {
    if (!data) return null;
    if (!s?.data || s.data.tournament.config.quick) return data; // a one-off game doesn't count
    const tid = s.id;
    const cfg = s.data.tournament.config;
    const local = s.data.matches.filter((m) => m.status === 'complete' && m.player1_id && m.player2_id)
      .map((m) => ({ ...m, handicap: isHandicapMatch(m, cfg) }));
    return {
      ...data,
      matches: [...data.matches.filter((m) => m.tournament_id !== tid), ...local],
      tournaments: [...data.tournaments.filter((t) => t.id !== tid), s.data.tournament],
      players: [...data.players.filter((p) => !s.data!.players.some((x) => x.id === p.id)), ...s.data.players],
    };
  }, [data, s?.data?.matches, s?.data?.tournament, s?.data?.players]);
  return { results: merged, error };
}

export function useRatings(s?: TournamentStore, fresh = false): { ratings: Map<string, Rating> | null; error: string } {
  const { results, error } = useResults(s, fresh);
  const ratings = useMemo(() => (results ? computeRatings(results.matches) : null), [results]);
  return { ratings, error };
}
