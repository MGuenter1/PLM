// 3D-Modelle lesen: ein Modell mit seinen Ständen, eine Auswahlliste, exakte Merkmale zum Messen.
import type { Design, DesignRow, Features, Input } from '@plm/contracts';
import { allowedIn, canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx } from '../runtime.ts';

export interface DesignHead { id: number; number: string; name: string; kind: 'part' | 'assembly'; areaId: number; latestRevisionId: number; reservedBy: number | null; version: number; partArea: number | null; partId: number | null }
/** Kopf eines Modells, `not_found` wenn das Modell oder sein Bauteil gesperrt ist. Mit `lock` wartet eine zweite Änderung am selben Modell. */
export async function designHead({ db, actor }: Pick<Ctx, 'db' | 'actor'>, id: number, lock = false): Promise<DesignHead> {
  const [d] = await db.query<DesignHead>(
    `select d.id, d.number, d.name, d.kind, d.area_id as "areaId", d.latest_revision_id as "latestRevisionId", d.reserved_by as "reservedBy", d.version, p.area_id as "partArea", p.id as "partId"
     from design d left join lateral (select p.id, p.area_id from part_design pd join part p on p.id = pd.part_id where pd.design_id = d.id and pd.role = 'primary' order by p.id limit 1) p on true where d.id = $1 ${lock ? 'for update of d' : ''}`, [id]);
  if (!d || d.latestRevisionId === null || !canSee(actor, d.areaId) || (d.partArea !== null && !canSee(actor, d.partArea))) throw new ProblemError('not_found');
  return d;
}

export async function readDesign(ctx: Pick<Ctx, 'db' | 'actor' | 'config'>, id: number): Promise<Design> {
  const d = await designHead(ctx, id);
  const revisions = await ctx.db.query<Design['revisions'][number] & { fileId: number | null; thumbnail: string | null }>(
    `select dr.id, dr.code || '.' || dr.iteration as label, dr.code, dr.iteration, dr.state, dr.file_id as "fileId", dr.geometry_id is not null as "hasGeometry", coalesce(dr.thumbnail_sha256, g.thumbnail_sha256) as thumbnail, dr.version, dr.created_at as "createdAt", dr.created_by as "createdBy"
     from design_revision dr left join geometry g on g.id = dr.geometry_id where dr.design_id = $1 and not dr.pending order by dr.id`, [id]);
  const parts = await ctx.db.query<{ partId: number; role: 'primary' | 'alternative' | 'simplified'; area: number }>("select pd.part_id as \"partId\", pd.role, p.area_id as area from part_design pd join part p on p.id = pd.part_id where pd.design_id = $1 order by array_position(array['primary','alternative','simplified'], pd.role), pd.part_id", [id]);
  return {
    id: d.id, number: d.number, name: d.name, kind: d.kind, areaId: d.areaId, reservedBy: d.reservedBy, latestRevisionId: d.latestRevisionId, version: d.version, may: allowedIn(ctx.actor, ctx.config, d.areaId),
    revisions: revisions.map(({ fileId, thumbnail, ...r }) => ({ ...r, ...(fileId !== null && { fileId }), ...(thumbnail !== null && { thumbnail }) })),
    parts: parts.filter(p => canSee(ctx.actor, p.area)).map(({ partId, role }) => ({ partId, role })),
  };
}

export async function listDesigns({ db, actor }: Pick<Ctx, 'db' | 'actor'>, { text = '', kind, unlinked = false, limit = 50 }: Omit<Input<'designList'>, 'body'>): Promise<{ rows: DesignRow[] }> {
  const areas = actor.visibleAreas === 'all' ? null : [...actor.visibleAreas], pattern = `%${text.trim().replace(/[\\%_]/g, '\\$&')}%`;
  const rows = await db.query<Omit<DesignRow, 'thumbnail'> & { thumbnail: string | null }>(
    `select d.id, d.number, d.name, d.kind, d.area_id as "areaId", d.latest_revision_id as "latestRevisionId", l.code || '.' || l.iteration as label, l.geometry_id is not null as "hasGeometry", coalesce(l.thumbnail_sha256, g.thumbnail_sha256) as thumbnail, p.id as "partId"
     from design d join design_revision l on l.id = d.latest_revision_id left join geometry g on g.id = l.geometry_id
     left join lateral (select p.id, p.number, p.area_id from part_design pd join part p on p.id = pd.part_id where pd.design_id = d.id and pd.role = 'primary' order by p.id limit 1) p on true
     where not l.pending and ($1 = '%%' or d.number ilike $1 or d.name ilike $1 or p.number ilike $1) and ($2::text is null or d.kind = $2) and (not $3 or p.id is null) and ($4::bigint[] is null or d.area_id = any($4) and (p.id is null or p.area_id = any($4)))
     order by d.number limit $5`, [pattern, kind ?? null, unlinked, areas, limit]);
  return { rows: rows.map(({ thumbnail, ...r }) => ({ ...r, ...(thumbnail !== null && { thumbnail }) })) };
}

/** Exakte Merkmale zum Messen. Eine Form aus STL oder GLB hat keine: das ist ein Fehler, damit der Viewer am Netz misst und das Ergebnis als ungefähr zeigt. */
export async function readFeatures({ db, actor }: Pick<Ctx, 'db' | 'actor'>, geometryId: number): Promise<Features> {
  const areas = actor.visibleAreas === 'all' ? null : [...actor.visibleAreas];
  const [row] = await db.query<{ features: Features | null }>('select g.features from geometry g where g.id = $1 and exists (select 1 from design_revision dr join design d on d.id = dr.design_id where dr.geometry_id = g.id and ($2::bigint[] is null or d.area_id = any($2)))', [geometryId, areas]);
  if (!row) throw new ProblemError('not_found');
  if (!row.features) throw new ProblemError('not_found', { text: { de: 'Diese Form hat keine exakten Maße.', en: 'This shape has no exact dimensions.' } });
  return row.features;
}
