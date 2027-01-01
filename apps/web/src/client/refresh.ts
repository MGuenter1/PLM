// Hält offene Seiten aktuell, ohne dass jede Änderung alle Browser zugleich neu laden lässt: bei 500 Personen wären das mehrere hundert Abfragen je Sekunde.
// - Eigene Änderung: sofort. - Ein Teil, das auf der Seite steht: nach spätestens rund 2 s, teure Abfragen seltener. - Alles andere, etwa neue Treffer einer Liste: etwa alle 30 s.
// Eine Seite im Hintergrund lädt erst, wenn man sie wieder ansieht.
import type { Query, QueryClient } from '@tanstack/react-query';
import { routes, type Client, type LiveEvent, type RouteName } from '@plm/contracts';

/** Schreibende Routen, nach denen kein Bauteil anders aussieht. Fehlt hier eine, wird nur einmal zu viel geladen. */
const NO_PARTS = new Set<RouteName>(['mePatch', 'uploadStart', 'uploadFinish', 'viewSave', 'viewDelete', 'notificationRead', 'exportStart', 'importStart', 'bulkPreview', 'draftPut', 'draftDiscard', 'draftCheck', 'configRestore', 'webhookSave', 'webhookDelete', 'webhookTest', 'tokenCreate', 'tokenRevoke', 'userInvite', 'auditCheck',
  'partsQuery', 'partsRows', 'partsMatch', 'partsValues', 'duplicates', 'namePreview', 'bomCompare']);
const OWN_MS = 40, LOOK_TIMES = 20, LOOK_MS = [1500, 30_000] as const, REST_TIMES = 100, REST_MS = [20_000, 90_000] as const, ALL_MS = 3000;
const between = (ms: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, ms));

/** Bauteile und Revisionen, die in einer Antwort stehen. Ein Bauteil erkennt man an `id` neben `number`, oder der Schlüssel heißt `partId`. */
export interface Mentioned { parts: Set<number>; revisions: Map<number, number> }
export function mentioned(data: unknown): Mentioned {
  const out: Mentioned = { parts: new Set(), revisions: new Map() }, numbers = (v: unknown) => (Array.isArray(v) ? v : [v]).filter((n): n is number => typeof n === 'number');
  const walk = (v: unknown, depth: number): void => {
    if (typeof v !== 'object' || v === null || depth > 8) return;
    if (Array.isArray(v)) { if (typeof v[0] === 'object') for (const x of v) walk(x, depth + 1); return; }
    const o = v as Record<string, unknown>;
    for (const id of numbers(o['partId'])) out.parts.add(id);
    if (o['number'] !== undefined) { const ids = numbers(o['id']), revisions = numbers(o['revisionId']); ids.forEach((id, i) => { out.parts.add(id); if (revisions[i]) out.revisions.set(revisions[i], id); }); }
    const part = o['part'] as { id?: unknown } | undefined, revision = o['revision'] as { id?: unknown } | undefined;
    if (typeof part?.id === 'number' && typeof revision?.id === 'number') out.revisions.set(revision.id, part.id);
    for (const x of Object.values(o)) walk(x, depth + 1);
  };
  walk(data, 0);
  return out;
}

export interface Refresher { onEvent(event: LiveEvent): void; /** nach einer eigenen Änderung */ saved(): void; stop(): void }
export interface RefreshOptions { hidden?: () => boolean; random?: () => number }

export function createRefresher(queries: QueryClient, { hidden = () => typeof document !== 'undefined' && document.hidden, random = Math.random }: RefreshOptions = {}): Refresher {
  const cache = queries.getQueryCache(), known = new WeakMap<object, Mentioned>();
  /** Je Abfrage: wann zuletzt begonnen und wie lange sie gedauert hat */
  const runs = new Map<string, { at: number; ms: number }>();
  const wanted = new Map<string, { since: number; due: number }>();
  let timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
  const unwatch = cache.subscribe(e => {
    if (e.type === 'removed') { runs.delete(e.query.queryHash); wanted.delete(e.query.queryHash); }
    if (e.type !== 'updated') return;
    const now = Date.now(), run = runs.get(e.query.queryHash);
    if (e.action.type === 'fetch') runs.set(e.query.queryHash, { at: now, ms: run?.ms ?? 0 });
    if (e.action.type === 'success' && !e.action.manual && run) run.ms = now - run.at;
  });
  const active = () => cache.findAll({ queryKey: ['part'], type: 'active' });
  const look = (query: Query): Mentioned | undefined => { const data = query.state.data; if (typeof data !== 'object' || data === null) return undefined; return known.get(data) ?? known.set(data, mentioned(data)).get(data); };
  /** Betrifft die Meldung, was diese Abfrage zeigt? */
  const touches = (query: Query, ids: readonly number[], revisions: () => Map<number, number>[]): boolean => {
    const seen = look(query), [, name, input] = query.queryKey as [string, RouteName?, { id?: number }?], path = (name && routes[name]?.path) ?? '';
    if (seen && ids.some(id => seen.parts.has(id))) return true;
    if (input?.id === undefined) return false;
    if (path.startsWith('/api/parts/')) return ids.includes(input.id);
    if (!path.startsWith('/api/revisions/')) return false;
    // Welches Bauteil hinter der Revision steht, weiß eine andere Abfrage derselben Seite, sobald sie fertig ist. Gibt es keine, lieber einmal zu viel.
    const part = revisions().map(m => m.get(input.id!)).find(x => x !== undefined);
    return part === undefined ? !active().some(q => q.state.status === 'pending') : ids.includes(part);
  };
  const want = (query: Query, due: number) => { const old = wanted.get(query.queryHash), now = Date.now(); wanted.set(query.queryHash, { since: now, due: Math.max(now, old ? Math.min(old.due, due) : due) }); };
  const run = () => {
    timer = undefined;
    if (stopped || hidden()) return;   // weiter geht es mit `visibilitychange`
    const now = Date.now(), open = new Map(active().map(q => [q.queryHash, q]));
    for (const [hash, { since, due }] of wanted) {
      const query = open.get(hash);
      if (!query || (runs.get(hash)?.at ?? 0) > since) { wanted.delete(hash); continue; }   // nicht mehr zu sehen oder inzwischen ohnehin neu geladen
      if (due <= now) { wanted.delete(hash); void queries.refetchQueries({ queryKey: query.queryKey, exact: true, type: 'active' }); }
    }
    plan();
  };
  const plan = () => { clearTimeout(timer); timer = undefined; if (stopped || !wanted.size || hidden()) return; let next = Infinity; for (const w of wanted.values()) next = Math.min(next, w.due); timer = setTimeout(run, Math.max(0, next - Date.now())); };
  const visible = () => { if (!hidden()) plan(); };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visible);
  /** Was gerade nicht zu sehen ist, lädt beim nächsten Öffnen neu */
  const outdated = () => queries.invalidateQueries({ queryKey: ['part'], refetchType: 'none' });
  const all = (delay: () => number) => { void outdated(); for (const q of active()) want(q, Date.now() + delay()); plan(); };

  return {
    onEvent(event) {
      if (event.type === 'parts') {
        void outdated();
        const list = active(), now = Date.now();
        let maps: Map<number, number>[] | undefined;
        for (const q of list) {
          const last = runs.get(q.queryHash), hit = touches(q, event.partIds, () => maps ??= list.flatMap(x => look(x)?.revisions ?? []));
          // Zufall, damit nicht alle im selben Augenblick fragen
          want(q, hit ? Math.max(now + random() * 400, (last?.at ?? 0) + between((last?.ms ?? 0) * LOOK_TIMES, LOOK_MS)) : Math.max(now, last?.at ?? 0) + between((last?.ms ?? 0) * REST_TIMES, REST_MS) * (.75 + random() * .5));
        }
        plan();
      }
      // Nach einer Unterbrechung oder einer sehr großen Änderung betrifft es alle, deshalb über einige Sekunden verteilt
      if (event.type === 'resync') { void queries.invalidateQueries({ predicate: q => q.queryKey[0] !== 'part' }); all(() => random() * ALL_MS); }
      if (event.type === 'config') { void queries.invalidateQueries({ queryKey: ['config'] }); all(() => random() * ALL_MS); }
      if (event.type === 'notification') void queries.invalidateQueries({ queryKey: ['notification'] });
      if (event.type === 'job') void queries.invalidateQueries({ queryKey: ['job'] });
    },
    saved() { all(() => OWN_MS); },
    stop() { stopped = true; clearTimeout(timer); unwatch(); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visible); },
  };
}

/** Derselbe Zugang, der nach jeder gelungenen Änderung `saved` ruft. Der Server antwortet erst, wenn seine Indizes die Änderung kennen. */
export function withSaved(client: Client, saved: () => void): Client {
  return { ...client, call: async (name, input, opts) => {
    const out = await client.call(name, input, opts);
    if (routes[name].method !== 'GET' && !NO_PARTS.has(name) && !(input as { body?: { dryRun?: boolean } }).body?.dryRun) saved();
    return out;
  } };
}
