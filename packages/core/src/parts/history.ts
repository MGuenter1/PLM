// Protokoll eines Bauteils, neueste Änderung zuerst
import type { Input, Output } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx } from '../runtime.ts';

interface Row { id: number; at: string; actorId: number | null; objectType: string; objectId: string; partId: number; action: string; before: unknown; after: unknown; changeId: number | null; note: string | null }
export async function partHistory(ctx: Ctx, { id, before, limit = 50 }: Input<'partHistory'>): Promise<Output<'partHistory'>> {
  const [part] = await ctx.db.query<{ area: number }>('select area_id as area from part where id = $1', [id]);
  if (!part || !canSee(ctx.actor, part.area)) throw new ProblemError('not_found');
  const rows = await ctx.db.query<Row>(
    `select id, at, actor_id as "actorId", object_type as "objectType", object_id as "objectId", part_id as "partId", action, before, after, change_id as "changeId", note from event
     where part_id = $1 and ($2::bigint is null or id < $2) order by id desc limit $3`, [id, before ?? null, limit]);
  return rows.map(({ before: was, after, changeId, note, ...row }) => ({ ...row, ...(was !== null && { before: was }), ...(after !== null && { after }), ...(changeId !== null && { changeId }), ...(note !== null && { note }) }));
}
