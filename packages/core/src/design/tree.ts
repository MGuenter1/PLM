// Bisheriger Stand einer Baugruppe mit allen Unterteilen, so wie das Wiedererkennen ihn braucht.
import type { Db } from '../runtime.ts';
import type { OldModel, OldPosition } from './match.ts';

export interface TreeModel extends OldModel { number: string; areaId: number; revision: number; version: number; state: string; code: string; geometryId: number | null; fromFile: boolean; partId: number | null; partArea: number | null }
type Row = Omit<TreeModel, 'shape' | 'numbers' | 'positions' | 'outside'> & { hash: string | null; volume: number | null; area: number | null; centroid: number[] | null; bbox: number[] | null; partNumbers: string[] | null };

/** Liest die neuesten Stände dieser Modelle und alles darunter, Ebene für Ebene */
export async function readTree(db: Db, roots: number[], skip: ReadonlySet<number> = new Set()): Promise<Map<number, TreeModel>> {
  const all = new Map<number, TreeModel>();
  for (let open = roots.filter(r => !skip.has(r)); open.length;) {
    const rows = await db.query<Row>(
      `select d.id as design, d.number, d.name, d.kind, d.area_id as "areaId", l.id as revision, l.version, l.state, l.code, l.geometry_id as "geometryId", l.file_id is not null as "fromFile", l.attrs->>'number' as source, l.attrs->>'color' as color,
         g.shape_hash as hash, g.volume, g.area, g.centroid, g.bbox, p.id as "partId", p.area_id as "partArea", (select array_agg(x.number) from part_design pd join part x on x.id = pd.part_id where pd.design_id = d.id) as "partNumbers"
       from design d join design_revision l on l.id = d.latest_revision_id left join geometry g on g.id = l.geometry_id
       left join lateral (select x.id, x.area_id from part_design pd join part x on x.id = pd.part_id where pd.design_id = d.id and pd.role = 'primary' order by x.id limit 1) p on true where d.id = any($1::bigint[]) and not l.pending`, [open]);
    const byRevision = new Map<number, OldPosition[]>();
    for (const { hash, volume, area, centroid, bbox, partNumbers, ...r } of rows) {
      const positions: OldPosition[] = [];
      byRevision.set(r.revision, positions);
      all.set(r.design, { ...r, shape: hash === null ? null : { hash, volume, area: area ?? 0, centroid: centroid ?? [0, 0, 0], bbox: bbox ?? [0, 0, 0, 0, 0, 0] }, numbers: [r.number, ...partNumbers ?? []], positions });
    }
    const next = new Set<number>();
    for (const { parent, ...p } of await db.query<OldPosition & { parent: number }>('select parent_revision_id as parent, position_uid as uid, name, source_ref as source, child_design_id as design, transform, is_reference as reference from design_position where parent_revision_id = any($1::bigint[]) order by sort, id', [[...byRevision.keys()]])) {
      byRevision.get(parent)!.push(p);
      if (!all.has(p.design) && !skip.has(p.design)) next.add(p.design);
    }
    open = [...next];
  }
  return all;
}
