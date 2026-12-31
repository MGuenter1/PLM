// Was eine neue Revision oder eine Kopie mitnimmt: Stückliste, Zuordnung, Dokumente.
import { copyEbom } from '../bom/service.ts';
import type { Ctx } from '../runtime.ts';

export interface Pair { from: number; to: number }

/** Übernimmt Stücklisten in neue Revisionen in Arbeit. Zusammengeführte Unterteile werden dabei durch ihr Ziel ersetzt. `alignment` nur bei einer neuen Revision desselben Bauteils. */
export async function copyLines(ctx: Ctx, pairs: readonly Pair[], alignment: boolean): Promise<void> {
  if (!pairs.length) return;
  await copyEbom(ctx.db, pairs, { userId: ctx.actor.id, alignment });
  const ids = pairs.map(p => p.to);
  await ctx.db.query('update ebom_line l set child_part_id = c.merged_into from part c where c.id = l.child_part_id and c.merged_into is not null and l.revision_id = any($1::bigint[])', [ids]);
  await ctx.db.query('delete from ebom_substitute s using ebom_line l, part c where l.id = s.line_id and c.id = s.part_id and c.merged_into is not null and l.revision_id = any($1::bigint[])', [ids]);
}

export async function copyAttachments(ctx: Ctx, pairs: readonly Pair[]): Promise<void> {
  if (pairs.length) await ctx.db.query('insert into attachment (revision_id, file_id, kind, title, sort) select x."to", a.file_id, a.kind, a.title, a.sort from jsonb_to_recordset($1::jsonb) as x("from" bigint, "to" bigint) join attachment a on a.revision_id = x."from" order by a.sort, a.id', [JSON.stringify(pairs)]);
}
