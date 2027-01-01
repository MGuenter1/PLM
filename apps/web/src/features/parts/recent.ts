// Zuletzt geöffnete Teile, nur in diesem Browser
import { useSyncExternalStore } from 'react';

/** `revisionId` ist die neueste Revision beim letzten Öffnen, damit die Startseite alle Zeilen in einem Aufruf holt */
export interface Recent { id: number; revisionId: number }
const KEY = 'plm.zuletzt', LIMIT = 12, runs = new Set<() => void>();
const read = (): Recent[] => { try { const out = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; return Array.isArray(out) ? out.filter((r): r is Recent => Number.isInteger((r as Recent | null)?.id) && Number.isInteger((r as Recent).revisionId)).slice(0, LIMIT) : []; } catch { return []; } };
let list = read();
export function remember(part: Recent): void {
  if (list[0]?.id === part.id && list[0].revisionId === part.revisionId) return;
  list = [part, ...list.filter(r => r.id !== part.id)].slice(0, LIMIT);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ohne Speicher gilt die Liste bis zum Neuladen */ }
  runs.forEach(run => run());
}
export const useRecent = (): readonly Recent[] => useSyncExternalStore(run => { runs.add(run); return () => { runs.delete(run); }; }, () => list);
