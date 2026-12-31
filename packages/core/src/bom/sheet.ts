// Stückliste einer Baugruppenrevision im Arbeitsspeicher: lesen und als Vertragszeilen ausgeben
import type { Attrs, EbomLine, PartRow } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { parseRule, validOn, type RuleRevision } from '../rules.ts';
import type { Actor, Ctx, Db } from '../runtime.ts';

/** Eine Position. Nie verändern, sondern ersetzen: am Vergleich der Objekte erkennt das Speichern, was sich geändert hat. */
export interface Line {
  /** 0 = noch nicht gespeichert */
  readonly id: number; readonly uid: string; readonly findNo: number; readonly partId: number; readonly frozen: number | null;
  readonly quantity: number | null; readonly asRequired: boolean; readonly unit: string; readonly origin: 'design' | 'manual'; readonly geometryExpected: boolean;
  readonly attrs: Attrs; readonly substitutes: readonly number[];
  /** Einbauorte ab der Baugruppe, je Ort die Kennungen der Positionen mit „/“ verbunden */
  readonly paths: readonly string[];
  /** Version der Revision, als sich diese Position zuletzt geändert hat */
  readonly version: number;
}
export interface Sheet { id: number; partId: number; areaId: number; number: string; name: string; state: PartRow['state']; version: number; mergedInto: number | null; lines: Line[] }
export interface PartInfo { id: number; number: string; classKey: string; areaId: number; baseUnit: string; usage: PartRow['usage']; mergedInto: number | null; latest: number; released: number | null }

/** Liest Stücklisten mit Alternativteilen und Zuordnung, Positionen nach Nummer sortiert. `lock` hält die Revisionen bis zum Ende der Transaktion fest. */
export async function loadSheets(db: Db, revisionIds: readonly number[], { lock = false } = {}): Promise<Map<number, Sheet>> {
  const ids = [...new Set(revisionIds)].sort((a, b) => a - b), sheets = new Map<number, Sheet>();
  if (!ids.length) return sheets;
  // Immer in derselben Reihenfolge sperren, sonst können sich zwei Änderungen gegenseitig festhalten
  const heads = await db.query<Omit<Sheet, 'lines'>>(
    `select r.id, r.part_id as "partId", p.area_id as "areaId", p.number, r.name, r.state, r.version, p.merged_into as "mergedInto"
     from part_revision r join part p on p.id = r.part_id where r.id = any($1::bigint[]) order by r.id${lock ? ' for update of r' : ''}`, [ids]);
  for (const h of heads) sheets.set(h.id, { ...h, lines: [] });
  const [lines, substitutes, places] = await Promise.all([
    db.query<Omit<Line, 'substitutes' | 'paths'> & { revisionId: number }>(
      `select id, revision_id as "revisionId", line_uid::text as uid, find_no as "findNo", child_part_id as "partId", child_revision_id as frozen, quantity, as_required as "asRequired", unit, origin, geometry_expected as "geometryExpected", attrs, version
       from ebom_line where revision_id = any($1::bigint[]) order by revision_id, find_no`, [ids]),
    db.query<{ line: number; part: number }>('select s.line_id as line, s.part_id as part from ebom_substitute s join ebom_line l on l.id = s.line_id where l.revision_id = any($1::bigint[]) order by s.line_id, s.rank, s.part_id', [ids]),
    db.query<{ revision: number; uid: string; path: string }>(`select revision_id as revision, line_uid::text as uid, array_to_string(position_path, '/') as path from alignment where revision_id = any($1::bigint[]) order by revision_id, position_path`, [ids]),
  ]);
  const subs = new Map<number, number[]>(), paths = new Map<string, string[]>();
  for (const s of substitutes) push(subs, s.line, s.part);
  for (const p of places) push(paths, `${p.revision}|${p.uid}`, p.path);
  for (const { revisionId, ...l } of lines) sheets.get(revisionId)?.lines.push({ ...l, substitutes: subs.get(l.id) ?? [], paths: paths.get(`${revisionId}|${l.uid}`) ?? [] });
  return sheets;
}
export function push<K, V>(map: Map<K, V[]>, key: K, value: V): void { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); }

export async function loadParts(db: Db, partIds: Iterable<number>): Promise<Map<number, PartInfo>> {
  const ids = [...new Set(partIds)];
  if (!ids.length) return new Map();
  const rows = await db.query<PartInfo>(
    `select id, number, class_key as "classKey", area_id as "areaId", base_unit as "baseUnit", usage_state as usage, merged_into as "mergedInto", latest_revision_id as latest, released_revision_id as released from part where id = any($1::bigint[])`, [ids]);
  return new Map(rows.map(p => [p.id, p]));
}

/** Welche Revision eines Teils nach der Ansichtsregel gilt. `frozen` ist die bei der Freigabe festgehaltene. */
export async function revisionChooser(db: Db, ruleText: string | undefined, parts: ReadonlyMap<number, PartInfo>): Promise<(partId: number, frozen?: number | null) => number> {
  const rule = parseRule(ruleText), at = (id: number) => parts.get(id)!, released = (id: number) => at(id).released ?? at(id).latest;
  switch (rule.kind) {
    case 'latest': return id => at(id).latest;
    case 'released': return released;
    case 'as_released': return (id, frozen) => frozen ?? at(id).latest;
    case 'date': {
      const byPart = new Map<number, RuleRevision[]>();
      for (const r of await db.query<RuleRevision & { partId: number }>('select id, part_id as "partId", seq, released_at as "releasedAt", valid_from as "validFrom", withdrawn_at as "withdrawnAt" from part_revision where part_id = any($1::bigint[]) order by part_id, seq', [[...parts.keys()]])) push(byPart, r.partId, r);
      return id => validOn(byPart.get(id) ?? [], rule.day)?.id ?? at(id).latest;
    }
    case 'baseline': {
      const items = new Map((await db.query<{ part: number; revision: number }>('select part_id as part, revision_id as revision from baseline_item where baseline_id = $1 and part_id = any($2::bigint[])', [rule.id, [...parts.keys()]])).map(r => [r.part, r.revision]));
      return id => items.get(id) ?? released(id);
    }
  }
}

/** Bauteilzeilen aus dem Index. Was in derselben Transaktion erst entstanden ist, kennt er noch nicht: das kommt aus der Datenbank. */
export async function rowsOf(ctx: Pick<Ctx, 'db' | 'parts' | 'actor'>, revisionIds: Iterable<number>): Promise<Map<number, PartRow>> {
  const ids = [...new Set(revisionIds)], out = new Map(ctx.parts.rows(ids, [], ctx.actor).map(r => [r.revisionId, r])), open = ids.filter(id => !out.has(id));
  if (open.length) for (const r of await ctx.db.query<Omit<PartRow, 'attrs' | 'missing'>>(
    `select p.id, p.number, r.id as "revisionId", r.code as revision, r.state, r.name, p.class_key as "classKey", p.area_id as "areaId", p.usage_state as usage, r.updated_at as "updatedAt" from part_revision r join part p on p.id = r.part_id where r.id = any($1::bigint[])`, [open]))
    out.set(r.revisionId, { ...r, ...(!canSee(ctx.actor, r.areaId) && { number: '', name: '', revision: '', hidden: true }), missing: 0, attrs: {} });
  return out;
}

/** Positionen in der Form des Vertrags. */
export async function toLines(ctx: Ctx, sheet: Pick<Sheet, 'lines'>, rule?: string): Promise<EbomLine[]> {
  const { db } = ctx, parts = await loadParts(db, sheet.lines.flatMap(l => [l.partId, ...l.substitutes])), choose = await revisionChooser(db, rule, parts);
  const own = sheet.lines.map(l => choose(l.partId, l.frozen)), rows = await rowsOf(ctx, [...own, ...sheet.lines.flatMap(l => l.substitutes.map(s => choose(s)))]);
  const filled = new Set((await db.query<{ id: number }>('select distinct revision_id as id from ebom_line where revision_id = any($1::bigint[])', [own])).map(r => r.id));
  return sheet.lines.map((l, i) => {
    const part = rows.get(own[i]!)!;
    return {
      id: l.id, lineUid: l.uid, findNo: l.findNo, part, quantity: l.quantity, asRequired: l.asRequired, unit: l.unit, origin: l.origin, geometryExpected: l.geometryExpected, attrs: l.attrs,
      substitutes: l.substitutes.map(s => rows.get(choose(s))!), hasChildren: !part.hidden && filled.has(own[i]!), positions: l.paths.length, version: l.version,
    };
  });
}

export const sees = (actor: Actor, part: Pick<PartInfo, 'areaId'> | undefined): boolean => part !== undefined && canSee(actor, part.areaId);
