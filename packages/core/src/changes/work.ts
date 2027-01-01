// Was auf eine Person wartet: eigene offene Revisionen, Entscheidungen, zuletzt Bearbeitetes. Dazu das Abonnieren von Teilen.
import type { Input, Output, PartRow } from '@plm/contracts';
import { areasOf, canSee } from '../access/actor.ts';
import { rowsOf } from '../bom/sheet.ts';
import { contributed, singlePerson } from '../parts/transition.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx } from '../runtime.ts';
import { changeRows } from './read.ts';

const SHOWN = 50, LOOK = 500;
export async function workList(ctx: Ctx): Promise<Output<'workList'>> {
  const { db, actor } = ctx, areas = areasOf(ctx.actor), ids = (sql: string, params: unknown[]) => db.query<{ id: number }>(sql, params).then(rows => rows.map(r => r.id));
  const open = await ids("select r.id from part_revision r join part p on p.latest_revision_id = r.id where r.created_by = $1 and r.state = 'in_work' and ($2::bigint[] is null or p.area_id = any($2::bigint[])) order by r.updated_at desc limit $3", [actor.id, areas, SHOWN]);
  const recent = await ids('select p.latest_revision_id as id from (select part_id, max(id) as last from (select id, part_id from event where actor_id = $1 and part_id is not null order by id desc limit $3) e group by part_id) x join part p on p.id = x.part_id where $2::bigint[] is null or p.area_id = any($2::bigint[]) order by x.last desc limit $4', [actor.id, areas, LOOK, SHOWN]);
  const waiting = await db.query<{ id: number; step: number; assignee: number | null; revision: number | null; change: number | null; area: number }>(
    `select a.id, a.step, a.assignee_id as assignee, a.revision_id as revision, a.change_id as change, coalesce(p.area_id, c.area_id) as area from approval a left join part_revision r on r.id = a.revision_id left join part p on p.id = r.part_id left join change_order c on c.id = a.change_id
     where a.decision is null and (r.state = 'in_review' or c.state = 'in_review') and (a.assignee_id is null or a.assignee_id = $1) order by a.id desc limit $2`, [actor.id, LOOK]);
  const mine = waiting.filter(w => canSee(actor, w.area) && actor.can(w.change === null ? 'revision.release' : 'change.approve', w.area)), revisions = mine.flatMap(w => w.revision ?? []), own = revisions.length ? await contributed(db, actor.id, revisions) : new Set<number>();
  const changes = mine.flatMap(w => w.change ?? []), rows = new Map((changes.length ? await changeRows(ctx, { ids: changes, limit: LOOK }) : []).filter(c => c.toDecide).map(c => [c.id, c]));
  const decide = mine.filter(w => w.change !== null ? rows.has(w.change) : !own.has(w.revision!) || singlePerson(ctx, w.area)).slice(0, SHOWN), parts = await rowsOf(ctx, [...open, ...recent, ...decide.flatMap(w => w.revision ?? [])]), pick = (list: number[]): PartRow[] => list.flatMap(id => parts.get(id) ?? []);
  return { open: pick(open), recent: pick(recent), toDecide: decide.map(w => ({ approval: { id: w.id, step: w.step, ...(w.assignee !== null && { assigneeId: w.assignee }) }, ...(w.change !== null ? { change: rows.get(w.change)! } : { part: parts.get(w.revision!)! }) })) };
}

export async function subscribe({ db, actor }: Ctx, { id, body }: Input<'subscribe'>): Promise<Output<'subscribe'>> {
  const [part] = await db.query<{ area: number }>('select area_id as area from part where id = $1', [id]);
  if (!part || !canSee(actor, part.area)) throw new ProblemError('not_found');
  await db.query(body.on ? 'insert into subscription (user_id, part_id) values ($1, $2) on conflict do nothing' : 'delete from subscription where user_id = $1 and part_id = $2', [actor.id, id]);
  return {};
}
