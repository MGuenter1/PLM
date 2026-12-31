// Was sich zwischen zwei Revisionen geändert hat: Name und Attribute, Stückliste, Geometrie
import type { AttrValue, Input, Output } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { compareEbom } from '../bom/service.ts';
import { canonical } from '../config/compare.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx, Db } from '../runtime.ts';
import { readParts, readRevisions, type PartData, type RevisionData } from './store.ts';

export async function compareRevisions(ctx: Ctx, { id, other }: Input<'revisionCompare'>): Promise<Output<'revisionCompare'>> {
  const l = await look(ctx, id), r = await look(ctx, other);
  // `$name` steht für die Benennung, so wie in Regeln und Spalten
  const values = ({ part, revision }: typeof l) => new Map<string, AttrValue>([['$name', revision.name], ...Object.entries({ ...part.attrs, ...revision.attrs })]);
  const left = values(l), right = values(r), attributes = [...new Set([...left.keys(), ...right.keys()])]
    .map(key => ({ key, left: left.get(key) ?? null, right: right.get(key) ?? null })).filter(a => canonical(a.left) !== canonical(a.right));
  return { attributes, ebom: (await compareEbom(ctx, id, other)).filter(row => row.change !== 'same'), geometry: await compareGeometry(ctx.db, id, other) };
}

/** Nur ansehen, ohne zu sperren. Auch zusammengeführte Teile lassen sich noch vergleichen. */
async function look(ctx: Ctx, id: number): Promise<{ part: PartData; revision: RevisionData }> {
  const revision = (await readRevisions(ctx.db, [id])).get(id), part = revision && (await readParts(ctx.db, [revision.partId])).get(revision.partId);
  if (!part || !canSee(ctx.actor, part.areaId)) throw new ProblemError('not_found');
  return { part, revision };
}

interface Model { revision: number; id: number; design: number; shape: string | null; places: string }
/** Verglichen wird das Hauptmodell. Ein neuer Modellstand mit gleicher Form und gleichen Einbauorten gilt als unverändert. */
async function compareGeometry(db: Db, left: number, right: number): Promise<Output<'revisionCompare'>['geometry']> {
  const rows = await db.query<Model>(
    `select distinct on (rd.revision_id) rd.revision_id as revision, m.id, m.design_id as design, coalesce(g.shape_hash, f.sha256) as shape,
       (select coalesce(md5(string_agg(concat_ws('|', p.position_uid, p.child_design_id, p.transform::text, p.is_reference), ',' order by p.position_uid)), '') from design_position p where p.parent_revision_id = m.id) as places
     from revision_design rd join design_revision m on m.id = rd.design_revision_id join part_revision r on r.id = rd.revision_id
     left join part_design pd on pd.part_id = r.part_id and pd.design_id = m.design_id left join geometry g on g.id = m.geometry_id left join file f on f.id = m.file_id
     where rd.revision_id = any($1::bigint[]) order by rd.revision_id, array_position(array['primary', 'alternative', 'simplified'], coalesce(pd.role, 'primary')), m.design_id`, [[left, right]]);
  const l = rows.find(m => m.revision === left), r = rows.find(m => m.revision === right);
  const same = l?.id === r?.id || (l && r && l.shape === r.shape && l.places === r.places && (l.shape !== null || l.places !== ''));
  return { changed: !same, ...(l && { leftDesignRevisionId: l.id }), ...(r && { rightDesignRevisionId: r.id }) };
}
