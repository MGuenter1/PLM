import { createContext, use, useMemo, useSyncExternalStore } from 'react';
import type { Config, Permission } from '@plm/contracts';
import { lookup } from '@plm/core/attributes';
import { compareSnapshots, lintSnapshot, type ConfigChange, type Finding, type Snapshot } from '@plm/core/config-draft';
import { useSession } from '../../session.tsx';
import { admin, type AdminKey } from '../../texts/admin.ts';
import type { DraftStore, DraftState } from './draft.ts';

export type Words = (key: AdminKey, values?: Record<string, string | number>) => string;
/** Texte der Verwaltung. Sie laden erst mit ihr, damit der Start klein bleibt. */
export function useWords(): Words {
  const { locale } = useSession();
  return useMemo(() => { const texts = admin[locale]; return (key, values) => values ? texts[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? '')) : texts[key]; }, [locale]);
}
/** Recht in allen Bereichen, denn Einstellungen gelten überall */
export const mayEverywhere = (config: Config, permission: Permission): boolean => config.me.grants.some(g => g.areaId === null && g.permissions.includes(permission));

/** Entwurf für alle Seiten der Verwaltung. `store` fehlt, wenn jemand nur ansehen darf. */
export const DraftContext = createContext<DraftStore | null>(null);
export interface Draft extends Partial<Pick<DraftState, 'version' | 'saving' | 'problem'>> { store: DraftStore | null; snapshot: Snapshot; live: Snapshot; look: ReturnType<typeof lookup>; changes: ConfigChange[]; findings: Finding[] }
const none = () => () => {}, known = new WeakMap<Snapshot, { live: Snapshot; changes: ConfigChange[]; findings: Finding[] }>();
export function useDraft(): Draft {
  const { config } = useSession(), store = use(DraftContext), state = useSyncExternalStore(store?.subscribe ?? none, store ? store.get : () => null), snapshot: Snapshot = state?.snapshot ?? config, live: Snapshot = state?.live ?? config;
  // Mehrere Teile der Seite fragen nach demselben Stand, gerechnet wird einmal
  let hit = known.get(snapshot);
  if (hit?.live !== live) known.set(snapshot, hit = snapshot === live ? { live, changes: [], findings: [] } : { live, changes: compareSnapshots(live, snapshot), findings: lintSnapshot(snapshot, { live, roles: config.roles.map(r => r.key) }) });
  return { store, snapshot, live, look: lookup(snapshot), changes: hit!.changes, findings: hit!.findings, ...(state && { version: state.version, saving: state.saving, problem: state.problem }) };
}
