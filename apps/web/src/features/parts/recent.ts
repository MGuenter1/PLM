// Zuletzt geöffnete Teile, nur in diesem Browser
import { useSyncExternalStore } from 'react';

const KEY = 'plm.zuletzt', LIMIT = 12, runs = new Set<() => void>();
const read = (): number[] => { try { const out = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; return Array.isArray(out) ? out.filter((n): n is number => Number.isInteger(n)).slice(0, LIMIT) : []; } catch { return []; } };
let list = read();
export function remember(partId: number): void {
  if (list[0] === partId) return;
  list = [partId, ...list.filter(id => id !== partId)].slice(0, LIMIT);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ohne Speicher gilt die Liste bis zum Neuladen */ }
  runs.forEach(run => run());
}
export const useRecent = (): readonly number[] => useSyncExternalStore(run => { runs.add(run); return () => { runs.delete(run); }; }, () => list);
