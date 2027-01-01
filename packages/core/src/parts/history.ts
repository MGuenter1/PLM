// Protokoll eines Bauteils, neueste Änderung zuerst
import type { Input, Output } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { EVENT_COLUMNS, presentEvents, type EventData } from '../access/events.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx } from '../runtime.ts';

export async function partHistory(ctx: Ctx, { id, before, limit = 50 }: Input<'partHistory'>): Promise<Output<'partHistory'>> {
  const [part] = await ctx.db.query<{ area: number }>('select area_id as area from part where id = $1', [id]);
  if (!part || !canSee(ctx.actor, part.area)) throw new ProblemError('not_found');
  return presentEvents(ctx, await ctx.db.query<EventData>(`select ${EVENT_COLUMNS} from event where part_id = $1 and ($2::bigint is null or id < $2) order by id desc limit $3`, [id, before ?? null, limit]));
}
