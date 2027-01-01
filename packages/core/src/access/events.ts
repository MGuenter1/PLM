// Einträge des Protokolls für eine bestimmte Person: Gesperrtes ohne Nummer und Namen. Attribute ohne Leserecht nimmt der Verteiler heraus.
import type { Output } from '@plm/contracts';
import type { Ctx } from '../runtime.ts';
import { canSee } from './actor.ts';

export interface EventData { id: number; at: string; actorId: number | null; objectType: string; objectId: string; partId: number | null; action: string; before: unknown; after: unknown; changeId: number | null; note: string | null }
export const EVENT_COLUMNS = 'id, at, actor_id as "actorId", object_type as "objectType", object_id as "objectId", part_id as "partId", action, before, after, change_id as "changeId", note';
type Shown = Output<'partHistory'>[number];
type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v), isPartKey = (key: string) => /^partId$|PartId$/.test(key);

function collect(value: unknown, into: Set<number>): void {
  if (Array.isArray(value)) { for (const v of value) collect(v, into); return; }
  if (!isObject(value)) return;
  for (const [key, v] of Object.entries(value)) if (isPartKey(key) && typeof v === 'number') into.add(v); else if (key === 'substitutes' && Array.isArray(v)) v.forEach(x => typeof x === 'number' && into.add(x)); else collect(v, into);
}

export async function presentEvents(ctx: Ctx, rows: readonly EventData[]): Promise<Shown[]> {
  const { db, actor } = ctx, all = actor.visibleAreas === 'all';
  const parts = new Set<number>(), changes = new Set<number>(), designs = new Set<number>(), designRevisions = new Set<number>(), number = (e: EventData) => Number(e.objectId);
  if (!all) for (const e of rows) {
    if (e.partId !== null) parts.add(e.partId);
    collect(e.before, parts); collect(e.after, parts);
    if (e.changeId !== null) changes.add(e.changeId);
    if (e.objectType === 'change') changes.add(number(e));
    if (e.objectType === 'design') designs.add(number(e));
    if (e.objectType === 'design_revision') designRevisions.add(number(e));
  }
  const open = async (sql: string, ids: Set<number>) => new Set(ids.size ? (await db.query<{ id: number; area: number }>(sql, [[...ids]])).filter(r => canSee(actor, r.area)).map(r => r.id) : []);
  const [seenParts, seenChanges, seenDesigns, seenRevisions] = [
    await open('select id, area_id as area from part where id = any($1::bigint[])', parts), await open('select id, area_id as area from change_order where id = any($1::bigint[])', changes),
    await open('select id, area_id as area from design where id = any($1::bigint[])', designs), await open('select r.id, d.area_id as area from design_revision r join design d on d.id = r.design_id where r.id = any($1::bigint[])', designRevisions)];

  /** Betrifft der Eintrag etwas Gesperrtes? Was sich nicht zuordnen lässt, etwa ein gelöschtes Teil, gilt als gesperrt. */
  const hidden = (e: EventData): boolean => {
    if (all) return false;
    if (e.partId !== null && !seenParts.has(e.partId)) return true;
    switch (e.objectType) {
      case 'change': return !seenChanges.has(number(e));
      case 'design': return !seenDesigns.has(number(e));
      case 'design_revision': return !seenRevisions.has(number(e));
      case 'area': return !canSee(actor, number(e));
      case 'file': case 'view': return e.actorId !== actor.id;
      case 'role': case 'user': case 'token': case 'config': case 'webhook': return false;
      default: return e.partId === null;
    }
  };
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clean);
    if (!isObject(value)) return value;
    // Nennt ein Eintrag ein anderes Teil, stehen Nummer und Name daneben
    const secret = !all && Object.entries(value).some(([k, v]) => isPartKey(k) && typeof v === 'number' && !seenParts.has(v)), out: Json = {};
    for (const [key, v] of Object.entries(value)) {
      if (secret && (key === 'number' || key === 'name' || key === 'attrs' || key === 'code')) continue;
      out[key] = clean(v);
    }
    return out;
  };
  return rows.map(({ partId, before, after, changeId, note, ...e }): Shown => {
    if (hidden({ partId, before, after, changeId, note, ...e })) return { ...e, objectId: '', hidden: true };
    return { ...e, ...(partId !== null && { partId }), ...(before !== null && { before: clean(before) }), ...(after !== null && { after: clean(after) }), ...(changeId !== null && (all || seenChanges.has(changeId)) && { changeId }), ...(note !== null && { note }) };
  });
}
