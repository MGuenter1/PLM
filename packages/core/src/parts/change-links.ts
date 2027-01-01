// Was Bauteile über ihre Änderung wissen müssen: gemeinsame Freigabe schützen, Schnellweg für eine einzelne Revision
import { canSee } from '../access/actor.ts';
import { nextNumbers } from '../numbers.ts';
import { ProblemError } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx } from '../runtime.ts';

/** Revisionen in einer laufenden Änderung werden nur zusammen geprüft und freigegeben. */
export async function refuseOpenChange(ctx: Ctx, revisionIds: readonly number[]): Promise<void> {
  const [hit] = await ctx.db.query<{ id: number; number: string; area: number; part: string; code: string }>(
    `select c.id, c.number, c.area_id as area, p.number as part, r.code from part_revision r join part p on p.id = r.part_id join change_order c on c.id = r.change_id where r.id = any($1::bigint[]) and c.state in ('draft', 'in_review') order by array_position($1::bigint[], r.id) limit 1`, [revisionIds]);
  if (hit && !canSee(ctx.actor, hit.area)) throw new ProblemError('locked', { text: { de: `${hit.part} ${hit.code} gehört zu einer Änderung, die du nicht einsehen kannst, und wird nur mit ihr zusammen geprüft und freigegeben.`, en: `${hit.part} ${hit.code} belongs to a change you cannot see and is only reviewed and released together with it.` } });
  if (hit) throw new ProblemError('locked', { current: { changeId: hit.id }, text: { de: `${hit.part} ${hit.code} gehört zur Änderung ${hit.number} und wird nur mit ihr zusammen geprüft und freigegeben.`, en: `${hit.part} ${hit.code} belongs to change ${hit.number} and is only reviewed and released together with it.` } });
}

/** Eine verworfene Revision gehört nicht länger in den Entwurf einer Änderung. */
export async function dropFromDraft(ctx: Ctx, revisionIds: readonly number[]): Promise<void> {
  if (revisionIds.length) await ctx.db.query(
    `with gone as (delete from change_item i using change_order c where c.id = i.change_id and c.state = 'draft' and i.to_revision_id = any($1::bigint[]) returning i.change_id) update change_order set version = version + 1 where id in (select change_id from gone)`, [revisionIds]);
}

/** Änderung zu einer Freigabe ohne eigene Änderung. Sie ist sofort abgeschlossen, damit jede Freigabe an derselben Stelle steht. */
export async function quickChange(ctx: Ctx, revisionIds: readonly number[]): Promise<number> {
  const { db, actor, requestId } = ctx, [head] = await db.query<{ number: string; code: string; name: string; reason: string | null; area: number; owner: number }>(
    'select p.number, r.code, r.name, r.reason, p.area_id as area, r.created_by as owner from part_revision r join part p on p.id = r.part_id where r.id = $1', [revisionIds[0]]);
  const title = `${head!.number} ${head!.code}: ${head!.reason?.split('\n')[0]?.slice(0, 200) || head!.name}`, [number] = await nextNumbers(db, 'change', 1, ctx.now);
  const [row] = await db.query<{ id: number }>("insert into change_order (number, title, state, area_id, owner_id, created_by, closed_at) values ($1, $2, 'implemented', $3, $4, $5, now()) returning id", [number, title, head!.area, head!.owner, actor.id]);
  await db.query(
    `insert into change_item (change_id, part_id, action, from_revision_id, to_revision_id) select $1, p.id, case when p.released_revision_id is null then 'new' else 'revise' end, p.released_revision_id, r.id from part_revision r join part p on p.id = r.part_id where r.id = any($2::bigint[])`, [row!.id, revisionIds]);
  await db.query('update part_revision set change_id = $1 where id = any($2::bigint[])', [row!.id, revisionIds]);
  await record(db, { actorId: actor.id, requestId, objectType: 'change', objectId: row!.id, action: 'created', changeId: row!.id, after: { number, title, areaId: head!.area, quick: true } });
  return row!.id;
}
