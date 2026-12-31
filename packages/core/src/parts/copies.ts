// Was eine neue Revision oder eine Kopie mitnimmt: Stückliste, Alternativteile, Dokumente.
import type { Ctx } from '../runtime.ts';

export interface Pair { from: number; to: number }
const pairsOf = (pairs: readonly Pair[]) => JSON.stringify(pairs.map(p => ({ source: p.from, target: p.to })));

/**
 * Übernimmt Stücklisten in neue Revisionen in Arbeit. Kennungen und Positionsnummern bleiben, damit sich beide Stände vergleichen lassen.
 * Eingefrorene Stände der Unterteile gelten dort nicht mehr. Zusammengeführte Unterteile werden durch ihr Ziel ersetzt.
 */
export async function copyLines(ctx: Ctx, pairs: readonly Pair[]): Promise<void> {
  if (!pairs.length) return;
  await ctx.db.query(
    `insert into ebom_line (revision_id, line_uid, find_no, child_part_id, quantity, as_required, unit, origin, geometry_expected, attrs, variant_condition, effective_from, effective_to)
     select x.target, l.line_uid, l.find_no, coalesce(c.merged_into, c.id), l.quantity, l.as_required, l.unit, l.origin, l.geometry_expected, l.attrs, l.variant_condition, l.effective_from, l.effective_to
     from jsonb_to_recordset($1::jsonb) as x(source bigint, target bigint) join ebom_line l on l.revision_id = x.source join part c on c.id = l.child_part_id order by l.id`, [pairsOf(pairs)]);
  await ctx.db.query(
    `insert into ebom_substitute (line_id, part_id, rank) select n.id, coalesce(c.merged_into, c.id), min(s.rank) from jsonb_to_recordset($1::jsonb) as x(source bigint, target bigint)
     join ebom_line l on l.revision_id = x.source join ebom_line n on n.revision_id = x.target and n.line_uid = l.line_uid join ebom_substitute s on s.line_id = l.id join part c on c.id = s.part_id group by 1, 2`, [pairsOf(pairs)]);
}

export async function copyAttachments(ctx: Ctx, pairs: readonly Pair[]): Promise<void> {
  if (pairs.length) await ctx.db.query('insert into attachment (revision_id, file_id, kind, title, sort) select x.target, a.file_id, a.kind, a.title, a.sort from jsonb_to_recordset($1::jsonb) as x(source bigint, target bigint) join attachment a on a.revision_id = x.source order by a.sort, a.id', [pairsOf(pairs)]);
}

/** Welcher Einbauort zu welcher Position gehört, und begründete Abweichungen. Gilt weiter, weil beide Seiten ihre Kennungen behalten. */
export async function copyAlignment(ctx: Ctx, pairs: readonly Pair[]): Promise<void> {
  if (!pairs.length) return;
  await ctx.db.query('insert into alignment (revision_id, position_path, line_uid, created_by, created_at) select x.target, a.position_path, a.line_uid, a.created_by, a.created_at from jsonb_to_recordset($1::jsonb) as x(source bigint, target bigint) join alignment a on a.revision_id = x.source', [pairsOf(pairs)]);
  await ctx.db.query('insert into alignment_exception (revision_id, line_uid, position_path, deviation, basis, reason, decided_by, decided_at) select x.target, a.line_uid, a.position_path, a.deviation, a.basis, a.reason, a.decided_by, a.decided_at from jsonb_to_recordset($1::jsonb) as x(source bigint, target bigint) join alignment_exception a on a.revision_id = x.source order by a.id', [pairsOf(pairs)]);
}
