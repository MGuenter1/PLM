// Lesen, Sperren und Schreiben von Bauteilen und Revisionen. Alles arbeitet mit Listen, damit ein Teil und zehntausend Teile denselben Weg gehen.
import { redrawAssemblies } from '../design/thumbnail.ts';
import type { Attrs, Part, PartRow, Permission } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Ctx, Db } from '../runtime.ts';
import { syncUnique } from './unique.ts';

export interface PartData { id: number; number: string; classKey: string; baseUnit: string; areaId: number; usage: Part['usage']; replacedBy: number | null; mergedInto: number | null; attrs: Attrs; version: number; latest: number; released: number | null; everReleased: boolean }
export interface RevisionData { id: number; partId: number; code: string; seq: number; state: PartRow['state']; name: string; names: Record<string, string>; attrs: Attrs; reason: string | null; changeId: number | null; validFrom: string | null; releasedAt: string | null; createdBy: number; version: number }

const PART = `p.id, p.number, p.class_key as "classKey", p.base_unit as "baseUnit", p.area_id as "areaId", p.usage_state as usage, p.replaced_by as "replacedBy", p.merged_into as "mergedInto", p.attrs, p.version, p.latest_revision_id as latest, p.released_revision_id as released,
  exists (select 1 from part_revision x where x.part_id = p.id and x.released_at is not null) as "everReleased"`;
const REVISION = 'r.id, r.part_id as "partId", r.code, r.seq, r.state, r.name, r.names, r.attrs, r.reason, r.change_id as "changeId", r.valid_from as "validFrom", r.released_at as "releasedAt", r.created_by as "createdBy", r.version';

/** Sperrt Bauteile bis zum Ende der Transaktion, immer in derselben Reihenfolge. Verweise auf sie bleiben dabei möglich. */
export async function lockParts(db: Db, ids: readonly number[]): Promise<Map<number, PartData>> {
  if (ids.length) await db.query('select id from part where id = any($1::bigint[]) order by id for no key update', [ids]);
  return readParts(db, ids);
}
export const readParts = async (db: Db, ids: readonly number[]): Promise<Map<number, PartData>> =>
  new Map((await db.query<PartData>(`select ${PART} from part p where p.id = any($1::bigint[]) order by p.id`, [ids])).map(p => [p.id, p]));
export const readRevisions = async (db: Db, ids: readonly number[]): Promise<Map<number, RevisionData>> =>
  new Map((await db.query<RevisionData>(`select ${REVISION} from part_revision r where r.id = any($1::bigint[])`, [ids])).map(r => [r.id, r]));

/** Ein Bauteil zum Ändern: vorhanden, sichtbar, mit Recht im Bereich und nicht zusammengeführt. */
export async function openPart(ctx: Ctx, id: number, permission: Permission = 'part.edit'): Promise<PartData> {
  const part = (await lockParts(ctx.db, [id])).get(id);
  if (!part || !canSee(ctx.actor, part.areaId)) throw new ProblemError('not_found');
  demand(ctx.actor, permission, part.areaId);
  notMerged(part);
  return part;
}
export async function openRevision(ctx: Ctx, id: number, permission: Permission = 'part.edit'): Promise<{ part: PartData; revision: RevisionData }> {
  const [row] = await ctx.db.query<{ part: number }>('select part_id as part from part_revision where id = $1', [id]);
  if (!row) throw new ProblemError('not_found');
  const part = await openPart(ctx, row.part, permission), revision = (await readRevisions(ctx.db, [id])).get(id);
  if (!revision) throw new ProblemError('not_found');
  return { part, revision };
}
export function notMerged(part: PartData): void {
  if (part.mergedInto !== null) throw new ProblemError('locked', { text: { de: `Das Bauteil ${part.number} wurde mit einem anderen zusammengeführt. Bitte dort weiterarbeiten.`, en: `Part ${part.number} has been merged into another part. Please continue there.` } });
}

type RevisionValues = Pick<RevisionData, 'attrs' | 'name' | 'names' | 'reason' | 'validFrom'>;
type PartValues = Pick<PartData, 'attrs' | 'usage' | 'areaId' | 'replacedBy' | 'classKey' | 'baseUnit'>;
export interface Edit<Row, Values> { row: Row; next: Partial<Values> }
export type PartEdit = Edit<PartData, PartValues>;
export type RevisionEdit = Edit<RevisionData, RevisionValues>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
/**
 * Nur das Geänderte, für das Protokoll. Beide Seiten nennen dieselben Angaben, `null` heißt leer:
 * `{ attrs: { laenge: 30 }, name: '…' }` vorher und `{ attrs: { laenge: 32 }, name: '…' }` nachher.
 */
export function difference(before: Record<string, unknown>, next: Record<string, unknown>): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  const out = { before: {} as Record<string, unknown>, after: {} as Record<string, unknown> };
  for (const [key, value] of Object.entries(next)) {
    const was = before[key];
    if (same(was, value)) continue;
    if (key === 'attrs' || key === 'names') {
      const a = was as Attrs, b = value as Attrs, keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !same(a[k], b[k])).sort();
      if (!keys.length) continue;
      out.before[key] = Object.fromEntries(keys.map(k => [k, Object.hasOwn(a, k) ? a[k] : null])); out.after[key] = Object.fromEntries(keys.map(k => [k, Object.hasOwn(b, k) ? b[k] : null]));
    } else { out.before[key] = was ?? null; out.after[key] = value ?? null; }
  }
  return Object.keys(out.after).length ? out : null;
}

export interface WriteOptions { action?: string; note?: string | undefined; changeId?: number | undefined }
const CHUNK = 5000;
async function inChunks<T>(list: readonly T[], run: (part: T[]) => Promise<unknown>): Promise<void> { for (let i = 0; i < list.length; i += CHUNK) await run(list.slice(i, i + CHUNK)); }

/** Schreibt Änderungen an Revisionen samt Protokoll. Was gleich bleibt, wird nicht angefasst. Ergebnis: geänderte Nummern. */
export async function writeRevisions(ctx: Ctx, edits: readonly RevisionEdit[], { action = 'changed', note, changeId }: WriteOptions = {}): Promise<Set<number>> {
  const changed = edits.flatMap(e => { const diff = difference(e.row as unknown as Record<string, unknown>, e.next); return diff ? [{ ...e, diff }] : []; });
  await inChunks(changed, part => ctx.db.query(
    `update part_revision r set attrs = x.attrs, name = x.name, names = x.names, reason = x.reason, valid_from = x.valid_from, version = r.version + 1, updated_at = now()
     from jsonb_to_recordset($1::jsonb) as x(id bigint, attrs jsonb, name text, names jsonb, reason text, valid_from date) where r.id = x.id`,
    [JSON.stringify(part.map(({ row, next }) => { const v = { ...row, ...next }; return { id: row.id, attrs: v.attrs, name: v.name, names: v.names, reason: v.reason, valid_from: v.validFrom }; }))]));
  await recordAll(ctx.db, changed.map(({ row, diff }) => ({ actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'revision', objectId: row.id, partId: row.partId, action, ...diff, ...(changeId && { changeId }), ...(note && { note }) })));
  await syncUnique(ctx, changed.map(c => c.row.partId), changed.flatMap(c => Object.keys(c.diff.after['attrs'] ?? {})));
  return new Set(changed.map(c => c.row.id));
}

/** Wie `writeRevisions`, für die Angaben, die zum Bauteil selbst gehören. */
export async function writeParts(ctx: Ctx, edits: readonly PartEdit[], { action = 'changed', note, changeId }: WriteOptions = {}): Promise<Set<number>> {
  const changed = edits.flatMap(e => { const diff = difference(e.row as unknown as Record<string, unknown>, e.next); return diff ? [{ ...e, diff }] : []; });
  await inChunks(changed, part => ctx.db.query(
    `update part p set attrs = x.attrs, usage_state = x.usage_state, area_id = x.area_id, replaced_by = x.replaced_by, class_key = x.class_key, base_unit = x.base_unit, version = p.version + 1
     from jsonb_to_recordset($1::jsonb) as x(id bigint, attrs jsonb, usage_state text, area_id bigint, replaced_by bigint, class_key text, base_unit text) where p.id = x.id`,
    [JSON.stringify(part.map(({ row, next }) => { const v = { ...row, ...next }; return { id: row.id, attrs: v.attrs, usage_state: v.usage, area_id: v.areaId, replaced_by: v.replacedBy, class_key: v.classKey, base_unit: v.baseUnit }; }))]));
  await recordAll(ctx.db, changed.map(({ row, diff }) => ({ actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'part', objectId: row.id, partId: row.id, action, ...diff, ...(changeId && { changeId }), ...(note && { note }) })));
  const moved = changed.filter(c => 'areaId' in c.diff.after).map(c => c.row.id);
  if (moved.length) await redrawAssemblies(ctx.db, ctx.actor.id, moved);
  await syncUnique(ctx, changed.map(c => c.row.id), changed.flatMap(c => Object.keys(c.diff.after['attrs'] ?? {})));
  return new Set(changed.map(c => c.row.id));
}
