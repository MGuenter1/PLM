// Macht einen Entwurf gültig: Tabellen schreiben, Werte umwandeln, Formeln nachrechnen lassen. Alles in der Transaktion des Aufrufs.
import type { Attrs, AttrValue } from '@plm/contracts';
import { isRetryable } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Db, JobHandler, RecordEntry } from '../runtime.ts';
import { entriesOf, isEmpty, normalizeAttrs } from './attributes.ts';
import { canonical } from './compare.ts';
import { STORES, type Conversions } from './dry-run.ts';
import { readSnapshot, type Snapshot } from './snapshot.ts';

const PAGE = 4000;
type Patch = Record<string, AttrValue | null>;

/** Schreibt geänderte Werte. `null` im Patch löscht den Schlüssel. */
async function writePatches(db: Db, table: string, rows: { id: number; patch: Patch }[], bumpVersion: boolean): Promise<void> {
  await db.query(`update ${table} t set attrs = jsonb_strip_nulls(t.attrs || x.patch)${bumpVersion ? ', version = t.version + 1' : ''} from jsonb_to_recordset($1::jsonb) as x(id bigint, patch jsonb) where t.id = x.id`, [JSON.stringify(rows)]);
}

/** Bringt vorhandene Werte in die neue Form. Was sich nicht umwandeln lässt, bleibt stehen. Jede Änderung steht im Protokoll und lässt sich darüber zurückholen. */
export async function convertValues(db: Db, conversions: Conversions, who: { actorId: number; requestId: string; note: string }): Promise<number> {
  if (!conversions.keys.length) return 0;
  await db.query("select set_config('plm.convert', $1, true)", [conversions.keys.join(',')]);
  let total = 0;
  for (const store of STORES) {
    for (let last = 0, rows; (rows = await db.query<{ id: number; part: number | null; attrs: Attrs }>(`select t.id, ${store.part} as part, t.attrs from ${store.table} t where t.id > $1 and t.attrs ?| $2::text[] order by t.id limit ${PAGE}`, [last, conversions.keys])).length; last = rows.at(-1)!.id) {
      const patches: { id: number; patch: Patch }[] = [], log: RecordEntry[] = [];
      for (const row of rows) {
        const before: Attrs = {}, after: Attrs = {};
        for (const key of conversions.keys) {
          if (!Object.hasOwn(row.attrs, key)) continue;
          const from = row.attrs[key]!, to = conversions.apply(store.object, row.id, key, from);
          if (to !== null && to !== undefined && canonical(to) !== canonical(from)) { before[key] = from; after[key] = to; }
        }
        if (!Object.keys(after).length) continue;
        patches.push({ id: row.id, patch: after });
        log.push({ actorId: who.actorId, requestId: who.requestId, objectType: store.object, objectId: row.id, ...(row.part !== null && { partId: row.part }), action: 'value_converted', before, after, note: who.note });
      }
      if (patches.length) { await writePatches(db, store.table, patches, true); await recordAll(db, log); total += patches.length; }
    }
  }
  await db.query("select set_config('plm.convert', '', true)");
  return total;
}

/**
 * Rechnet berechnete Attribute neu und schreibt nur, was sich ändert. `parts` = höchstens einige Tausend Teile.
 * Die Versionsnummer bleibt: Einen berechneten Wert bearbeitet niemand, ein offenes Formular soll deshalb nicht in einen Konflikt laufen.
 */
export async function recomputeParts(db: Db, config: Snapshot, parts: readonly number[], who: { actorId: number; requestId: string; note?: string }): Promise<number> {
  if (!parts.length) return 0;
  // Immer in derselben Reihenfolge sperren, damit zwei Läufe nicht aufeinander warten
  const owners = new Map((await db.query<{ id: number; class_key: string; attrs: Attrs }>('select id, class_key, attrs from part where id = any($1::bigint[]) order by id for update', [parts])).map(p => [p.id, p]));
  const revisions = await db.query<{ id: number; part_id: number; attrs: Attrs }>('select id, part_id, attrs from part_revision where part_id = any($1::bigint[]) order by id for update', [parts]);
  const computed = (classKey: string, scope: 'part' | 'revision') => entriesOf(config, classKey).filter(e => e.def.dataType === 'computed' && e.def.scope.includes(scope)).map(e => e.def.key);
  const log: RecordEntry[] = [];
  const diff = (keys: string[], old: Attrs, now: Attrs, entry: Pick<RecordEntry, 'objectType' | 'objectId' | 'partId'>): Patch | null => {
    const before: Patch = {}, after: Patch = {};
    for (const key of keys) { const a = Object.hasOwn(old, key) ? old[key]! : null, b = Object.hasOwn(now, key) && !isEmpty(now[key]) ? now[key]! : null; if (canonical(a) !== canonical(b)) { before[key] = a; after[key] = b; } }
    if (!Object.keys(after).length) return null;
    log.push({ actorId: who.actorId, requestId: who.requestId, ...entry, action: 'value_computed', before, after, ...(who.note && { note: who.note }) });
    return after;
  };
  const partPatches: { id: number; patch: Patch }[] = [], revisionPatches: typeof partPatches = [];
  for (const p of owners.values()) {
    const keys = computed(p.class_key, 'part');
    if (!keys.length) continue;
    const patch = diff(keys, p.attrs, normalizeAttrs(config, p.class_key, p.attrs), { objectType: 'part', objectId: p.id, partId: p.id });
    if (patch) { partPatches.push({ id: p.id, patch }); p.attrs = Object.fromEntries(Object.entries({ ...p.attrs, ...patch }).filter(([, v]) => v !== null)) as Attrs; }
  }
  for (const r of revisions) {
    const p = owners.get(r.part_id)!, keys = computed(p.class_key, 'revision');
    if (!keys.length) continue;
    const patch = diff(keys, r.attrs, normalizeAttrs(config, p.class_key, { ...p.attrs, ...r.attrs }), { objectType: 'revision', objectId: r.id, partId: p.id });
    if (patch) revisionPatches.push({ id: r.id, patch });
  }
  if (partPatches.length) await writePatches(db, 'part', partPatches, false);
  if (revisionPatches.length) await writePatches(db, 'part_revision', revisionPatches, false);
  await recordAll(db, log);
  return log.length;
}

/** Auftrag nach dem Veröffentlichen. In kleinen Schritten, damit niemand beim Speichern warten muss, und beliebig oft wiederholbar. */
export const recompute: JobHandler = async (job, payload) => {
  const { classes, note } = payload as { classes: string[]; note?: string }, requestId = crypto.randomUUID();
  const [{ n: total } = { n: 0 }] = await job.db.query<{ n: number }>('select count(*)::int as n from part where class_key = any($1::text[])', [classes]);
  let release = -1, config: Snapshot | undefined, last = 0, seen = 0, changed = 0;
  for (;;) {
    const step = async () => job.db.tx(async db => {
      const [held] = await db.query<{ release: number }>('select hold_config() as release');
      if (held!.release !== release) { config = await readSnapshot(db); release = held!.release; }   // inzwischen neu veröffentlicht: nach den neuesten Regeln weiter
      const ids = (await db.query<{ id: number }>('select id from part where class_key = any($1::text[]) and id > $2 order by id limit 1000', [classes, last])).map(p => p.id);
      return { ids, n: await recomputeParts(db, config!, ids, { actorId: job.createdBy!, requestId, ...(note && { note }) }) };
    });
    let out: Awaited<ReturnType<typeof step>> | undefined;
    for (let round = 1; !out; round++) try { out = await step(); } catch (error) { release = -1; if (round >= 5 || !isRetryable(error)) throw error; await new Promise<void>(done => { setTimeout(done, 20 * round); }); }
    if (!out.ids.length) break;
    last = out.ids.at(-1)!; seen += out.ids.length; changed += out.n;
    await job.progress(total ? seen / total : 1, 'Formeln werden neu berechnet');
  }
  return { parts: seen, changed };
};
