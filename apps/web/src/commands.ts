// Befehle für die Suche. Der Rahmen bringt eigene mit, jede Seite kann weitere anmelden, solange sie offen ist.
import { useEffect, useId, useSyncExternalStore } from 'react';
import type { IconName } from '@plm/ui';

export interface Command { key: string; label: string; icon?: IconName; /** weitere Wörter, unter denen man ihn findet */ words?: string; run: () => void }
const sets = new Map<string, readonly Command[]>(), runs = new Set<() => void>();
let all: readonly Command[] = [];
const changed = () => { all = [...sets.values()].flat(); runs.forEach(run => run()); }, subscribe = (run: () => void) => { runs.add(run); return () => { runs.delete(run); }; };
/** Meldet Befehle an. Die Liste mit `useMemo` bilden. */
export function useCommands(list: readonly Command[]): void {
  const id = useId();
  useEffect(() => { sets.set(id, list); changed(); return () => { sets.delete(id); changed(); }; }, [id, list]);
}
export const useAllCommands = (): readonly Command[] => useSyncExternalStore(subscribe, () => all);
