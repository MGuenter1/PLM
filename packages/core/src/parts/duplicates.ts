// Ähnliche Teile finden: gleicher oder ähnlicher Name, gleiche Norm mit gleichen Maßen, gleiche Form. Gesperrte Teile bleiben dabei unerwähnt.
import type { Attrs, Output, PartsQuery } from '@plm/contracts';
import { lookup } from '../config/attributes.ts';
import type { Ctx } from '../runtime.ts';

export type Hit = Output<'duplicates'>[number];
type Reason = Hit['reasons'][number];
type Filter = PartsQuery['filters'][number];
export interface Wanted { classKey?: string | undefined; name?: string | undefined; attrs?: Attrs | undefined; shapeHash?: string | undefined; exceptPartId?: number | undefined; limit?: number | undefined }

/** Schlüssel aus dem Startkatalog: das Attribut mit der Norm und die Gruppe mit den Maßen */
const NORM = 'norm', SIZES = 'abmessungen', SIMILAR = .5;

/** `exact`: nur Treffer, die wirklich dasselbe Teil sein können. Dann verlangt das Anlegen einen Grund. */
export async function findDuplicates(ctx: Ctx, wanted: Wanted, exact = false): Promise<Hit[]> {
  const { defs } = lookup(ctx.config), found = new Map<number, { score: number; reasons: Set<Reason> }>(), limit = wanted.limit ?? 8;
  const add = (revisionId: number, reason: Reason, score: number) => { const hit = found.get(revisionId) ?? found.set(revisionId, { score: 0, reasons: new Set() }).get(revisionId)!; hit.score = Math.max(hit.score, score); hit.reasons.add(reason); };
  const attrs = wanted.attrs ?? {}, name = wanted.name?.trim() ?? '';

  if (wanted.shapeHash) for (const r of await ctx.db.query<{ id: number }>(
    `select distinct p.latest_revision_id as id from geometry g join design_revision dr on dr.geometry_id = g.id join design d on d.latest_revision_id = dr.id join part_design pd on pd.design_id = d.id join part p on p.id = pd.part_id
     where g.shape_hash = $1 and p.merged_into is null order by 1 limit 100`, [wanted.shapeHash])) add(r.id, 'geometry', 1);

  if (name) {
    for (const r of await ctx.db.query<{ id: number }>('select r.id from part_revision r join part p on p.latest_revision_id = r.id where plm.name_key(r.name) = plm.name_key($1) and p.merged_into is null order by p.id limit 100', [name])) add(r.id, 'name', 1);
    if (!exact && name.length >= 3 && found.size < limit) for (const r of await similarNames(ctx, name, limit * 3)) add(r.id, 'name', r.score * .9);
  }

  // Ein Verstoß bei Liste oder Zahl schließt das Teil aus, deshalb reicht der Filterindex
  const sizes = Object.entries(attrs).filter(([k, v]) => defs.get(k)?.groupKey === SIZES && (typeof v === 'string' || typeof v === 'number'));
  if (attrs[NORM] !== undefined && sizes.length) {
    const equal = ([key, v]: [string, unknown]): Filter => typeof v === 'number' ? { key, op: 'range', min: v, max: v } : { key, op: 'in', values: [v as string] };
    const ids = [...ctx.parts.match({ filters: [equal([NORM, attrs[NORM]]), ...sizes.map(equal)] }, ctx.actor).subarray(0, 100)];
    const telling = Object.keys(attrs).filter(k => { const d = defs.get(k); return d?.dataType === 'list' && d.scope.includes('revision'); });
    // Gleiche Maße, aber andere Festigkeit oder anderer Werkstoff: ähnlich, nicht dasselbe
    for (const row of ctx.parts.rows(ids, telling, ctx.actor)) add(row.revisionId, 'standard_and_size', telling.some(k => row.attrs[k] !== undefined && row.attrs[k] !== attrs[k]) ? .8 : 1);
  }

  const ids = [...found].filter(([, h]) => !exact || h.score === 1).sort((a, b) => b[1].score - a[1].score || a[0] - b[0]).slice(0, 200).map(([id]) => id), bonus = (classKey: string) => wanted.classKey && classKey !== wanted.classKey ? .1 : 0;
  return ctx.parts.rows(ids, Object.keys(attrs).slice(0, 20), ctx.actor).filter(row => !row.hidden && row.id !== wanted.exceptPartId)
    .map(row => { const hit = found.get(row.revisionId)!; return { part: row, reasons: [...hit.reasons], score: Math.round(Math.max(0, hit.score - bonus(row.classKey)) * 100) / 100 }; })
    .sort((a, b) => b.score - a.score || (a.part.number < b.part.number ? -1 : 1)).slice(0, limit);
}

/** Tippfehler und Abwandlungen: gemeinsame Dreiergruppen von Buchstaben */
const similarNames = (ctx: Ctx, name: string, limit: number): Promise<{ id: number; score: number }[]> => ctx.db.tx(async db => {
  await db.query(`set local pg_trgm.similarity_threshold = ${SIMILAR}`);
  return db.query('select r.id, public.similarity(r.name, $1) as score from part_revision r join part p on p.latest_revision_id = r.id where r.name operator(public.%) $1 and p.merged_into is null order by score desc, r.id limit $2', [name, limit]);
});
