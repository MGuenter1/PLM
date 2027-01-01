import type { Config } from '@plm/contracts';
import { ProblemError } from '../problem.ts';
import { parseRule } from '../rules.ts';
import type { Db, IndexStatus, PartIndex, StructureIndex } from '../runtime.ts';
import { query, rows, select, suggest, values } from '../index-parts/part-index.ts';
import { contains, explode, parents } from '../index-structure/structure.ts';
import { compare, totalsAgree } from './check.ts';
import { allPartIds, chunks, countAll, loadMany, loadParts } from './load.ts';
import { Store } from './store.ts';

export interface IndexCheck { ok: boolean; parts: number; /** Teile, die abwichen. Sie sind danach neu eingelesen. */ wrong: number[]; ms: number }
export interface Indexes {
  parts: PartIndex; structure: StructureIndex;
  /** Liest diese Teile neu ein. Danach enthält der Index mindestens den Stand vom Zeitpunkt des Aufrufs. */
  refresh(partIds: readonly number[]): Promise<void>;
  /** Bereich je Teil, wie ihn der Index gerade kennt. Gelöschte und unbekannte Teile fehlen. */
  areasOf(partIds: readonly number[]): Map<number, number>;
  /** Baut alles neu auf. Der alte Stand antwortet weiter und wird weiter nachgeführt, bis der neue fertig ist. */
  rebuild(): Promise<void>;
  /** Vergleicht den Index mit der Datenbank und berichtigt Abweichungen */
  check(): Promise<IndexCheck>;
  stop(): void;
}
const BASELINE_ITEMS = 2_000_000, RETRY_MS = 1000;

/** Spalten- und Strukturindex über einem gemeinsamen Speicher: jede Änderung wird nur einmal gelesen und erscheint in beiden zugleich. */
export function createIndexes({ db, config, onError }: { db: Db; config: () => Config; onError: (error: unknown) => void }): Indexes {
  let store = new Store(config()), version = 0, checked: { checkedAt: string; checkOk: boolean } | undefined, stopped = false;

  // ---------- Nachführen: alles, was während eines Durchgangs dazukommt, bildet zusammen den nächsten ----------
  let waiting: { ids: Set<number>; done: Promise<void>; finish: () => void } | null = null, running = false, retry: ReturnType<typeof setTimeout> | undefined;
  /** Während eines Neuaufbaus geänderte Teile, die der neue Stand noch einmal lesen muss */
  let changed: Set<number> | null = null;
  const refresh = (ids: Iterable<number>): Promise<void> => {
    if (!waiting) { let finish = () => {}; const done = new Promise<void>(run => { finish = run; }); waiting = { ids: new Set(), done, finish }; }
    for (const id of ids) waiting.ids.add(id);
    const { done } = waiting;
    if (!running) void work();
    return done;
  };
  const work = async () => {
    running = true;
    while (waiting && !stopped) {
      const batch: NonNullable<typeof waiting> = waiting, ids = [...batch.ids];
      waiting = null;
      try {
        if (ids.length) await loadMany(db, ids, (part, loaded) => { store.apply(part, loaded); part.forEach(id => changed?.add(id)); version++; }, { size: 2500 });
      } catch (error) {
        // Gespeichert ist die Änderung trotzdem. Der Index holt sie nach, sobald die Datenbank wieder antwortet.
        onError(error);
        clearTimeout(retry);
        retry = setTimeout(() => { if (!stopped) void refresh(ids); }, RETRY_MS);
      }
      batch.finish();
    }
    running = false;
    (waiting as { finish(): void } | null)?.finish();
  };

  // ---------- Neuaufbau ----------
  let building: Promise<void> | null = null, again: Promise<void> | null = null;
  const build = async (): Promise<void> => {
    changed = new Set();
    try {
      const next = new Store(config()), size = await countAll(db);
      next.reserve(size.parts + 200, size.revisions + 500, size.lines + 2000);
      await loadMany(db, await allPartIds(db), (ids, loaded) => { next.apply(ids, loaded); next.warm(); }, { size: version ? 2000 : 4000, ahead: 4 });   // beim Start wartet noch niemand, dann in größeren Stücken
      while (changed.size) { const ids: number[] = [...changed]; changed.clear(); for (const part of chunks(ids, 2500)) next.apply(part, await loadParts(db, part)); }
      next.view('latest');
      store = next; version++;
    } finally { changed = null; }
  };
  const buildPatiently = async (): Promise<void> => {
    for (let attempt = 1; ; attempt++) {
      try { await build(); return; } catch (error) { if (attempt >= 3 || stopped) throw error; onError(error); }
      await new Promise<void>(done => { setTimeout(done, RETRY_MS); });
    }
  };
  const rebuild = (): Promise<void> => {
    if (!building) return building = buildPatiently().finally(() => { building = null; });
    // Läuft schon einer, kennt er die neueste Konfiguration vielleicht nicht: danach genau einen weiteren
    return again ??= building.catch(() => {}).then(() => { again = null; return rebuild(); });
  };

  // ---------- Baselines: unveränderlich und groß, deshalb nur die zuletzt benutzten ----------
  const baselines = new Map<number, ReadonlyMap<number, number>>();
  const prepare = async (rule: string) => {
    const parsed = parseRule(rule);
    if (parsed.kind !== 'baseline') return;
    let items = baselines.get(parsed.id);
    if (!items) {
      const [row] = await db.query<{ parts: number[] | null; revisions: number[] | null }>('select (select json_agg(part_id order by part_id) from baseline_item where baseline_id = b.id) as parts, (select json_agg(revision_id order by part_id) from baseline_item where baseline_id = b.id) as revisions from baseline b where b.id = $1', [parsed.id]);
      if (!row) throw new ProblemError('not_found', { text: { de: 'Diese Baseline gibt es nicht.', en: 'This baseline does not exist.' } });
      items = new Map((row.parts ?? []).map((part, i) => [part, row.revisions![i]!]));
    }
    baselines.delete(parsed.id); baselines.set(parsed.id, items);
    let total = 0;
    for (const x of baselines.values()) total += x.size;
    for (const [id, x] of baselines) { if (total <= BASELINE_ITEMS || id === parsed.id) break; baselines.delete(id); total -= x.size; }
  };

  const status = (name: string, count: number): IndexStatus => ({ name, version, rows: count, ...checked });
  const parts: PartIndex = {
    get version() { return version; },
    async prepare(keys) {
      const pending = () => keys.some(key => !store.columns.has(key) && config().attributes.some(a => a.key === key && (a.scope.includes('part') || a.scope.includes('revision'))));
      // Der laufende Aufbau kann noch mit der alten Konfiguration begonnen haben, der nächste kennt sie
      for (let round = 0; round < 2 && pending(); round++) await (round || !building ? rebuild() : building);
    },
    query(q, actor) { const started = performance.now(), out = query(store, q, actor, baselines); return { ...out, tookMs: Math.round((performance.now() - started) * 10) / 10, indexVersion: version }; },
    rows: (ids, columns, actor) => rows(store, ids, columns, actor),
    match: (q, actor) => { const s = store; return select(s, q, actor, baselines).map(r => s.revisionId[r]!); },
    values: (ids, key, actor) => values(store, ids, key, actor),
    suggest: (text, limit, actor) => suggest(store, text, limit, actor, baselines),
    status: () => status('parts', store.revisionCount),
  };
  const structure: StructureIndex = {
    get version() { return version; },
    prepare,
    explode: (root, rule, actor, depth) => explode(store, root, rule, actor, baselines, depth),
    parents: (partId, all, rule = 'latest') => parents(store, partId, all, rule, baselines),
    contains: (ancestor, partId) => contains(store, ancestor, partId),
    status: () => status('structure', store.liveLines),
  };

  const check = async (): Promise<IndexCheck> => {
    const started = performance.now(), suspicious = new Set<number>(), ids = await allPartIds(db);
    const look = async (list: number[], into: Set<number>) => { await loadMany(db, list, (part, loaded) => { for (const id of compare(store, part, loaded)) into.add(id); }, { ahead: 1 }); };
    await look(ids, suspicious);
    const known = new Set(ids);
    for (const id of store.partIds()) if (!known.has(id)) suspicious.add(id);
    // Eine Änderung kann gerade erst unterwegs sein. Nur was nach einer Pause immer noch abweicht, ist ein Fehler.
    const wrong = new Set<number>();
    if (suspicious.size) { await new Promise<void>(done => { setTimeout(done, 500); }); await look([...suspicious], wrong); }
    if (wrong.size) await refresh(wrong);
    let agree = false;
    for (let attempt = 0; attempt < 3 && !agree; attempt++) { await refresh([]); const before = version, same = await totalsAgree(db, store); agree = same || (before !== version && attempt === 2); }
    const ok = !wrong.size && agree;
    checked = { checkedAt: new Date().toISOString(), checkOk: ok };
    if (!agree) await rebuild();
    return { ok, parts: ids.length, wrong: [...wrong], ms: Math.round(performance.now() - started) };
  };

  const areasOf = (ids: readonly number[]) => new Map(ids.flatMap((id): [number, number][] => { const slot = store?.partSlots.get(id) ?? -1, r = slot < 0 ? -1 : store!.latest[slot]!; return r < 0 ? [] : [[id, Number(store!.value(r, '$area'))]]; }));
  return { parts, structure, areasOf, refresh: ids => ids.length ? refresh(ids) : Promise.resolve(), rebuild, check, stop() { stopped = true; clearTimeout(retry); } };
}
