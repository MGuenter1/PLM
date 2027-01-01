// Weg einer Änderung: einreichen, freigeben, zurückgeben, ablehnen, aufgeben. Alle Revisionen gehen gemeinsam oder gar nicht.
import type { Change, Input } from '@plm/contracts';
import { demand, loadAccess } from '../access/actor.ts';
import { sign } from '../access/signature.ts';
import { releaseBaselines } from '../bom/baseline.ts';
import { lockParts, readRevisions, writeParts, writeRevisions } from '../parts/store.ts';
import { moveRevisions } from '../parts/transition.ts';
import { ProblemError } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx } from '../runtime.ts';
import { excerpt, notify, peopleWith } from './notify.ts';
import { loadChange, loadItems, missingOf, moving, ownWork, readChange, type ChangeData, type ItemData, type State } from './read.ts';
import { tellSubscribers } from './tell.ts';

type Body = Input<'changeTransition'>['body'];
interface Step { ctx: Ctx; c: ChangeData; items: ItemData[]; body: Body; comment: string }
const LABEL: Record<State, { de: string; en: string }> = { draft: { de: 'Entwurf', en: 'Draft' }, in_review: { de: 'In Prüfung', en: 'In review' }, approved: { de: 'Freigegeben', en: 'Approved' }, implemented: { de: 'Umgesetzt', en: 'Implemented' }, rejected: { de: 'Abgelehnt', en: 'Rejected' }, cancelled: { de: 'Aufgegeben', en: 'Cancelled' } };
const needComment = (comment: string) => { if (!comment) throw new ProblemError('validation', { fields: [{ path: 'comment', code: 'required', message: { de: 'Bitte den Grund angeben.', en: 'Please give the reason.' } }] }); };
const idsOf = (items: readonly ItemData[]) => moving(items).map(i => i.toId!);

async function setState({ ctx, c, comment }: Step, to: State, action: string, more: Record<string, unknown> = {}): Promise<void> {
  const closed = to === 'implemented' || to === 'rejected' || to === 'cancelled';
  await ctx.db.query('update change_order set state = $2, closed_at = case when $3::boolean then now() end, version = version + 1 where id = $1', [c.id, to, closed]);
  await record(ctx.db, { actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'change', objectId: c.id, changeId: c.id, action, before: { state: c.state }, after: { state: to, ...more }, ...(comment && { note: comment }) });
}
const decide = ({ ctx, c, comment }: Step, decision: 'approved' | 'rejected', signature?: unknown) => ctx.db.query(
  'update approval set decision = $2, decided_by = $3, decided_at = now(), comment = $4, signature = $5::jsonb where change_id = $1 and decision is null', [c.id, decision, ctx.actor.id, comment || null, signature ? JSON.stringify(signature) : null]);

async function submit(step: Step): Promise<void> {
  const { ctx, c, items, body, comment } = step, { db, config } = ctx;
  demand(ctx.actor, 'change.edit', c.areaId);
  if (!items.length) throw new ProblemError('checks_failed', { text: { de: 'In dieser Änderung steht noch kein Teil.', en: 'This change does not contain any parts yet.' }, current: { missing: [] } });
  const missing = [...(await missingOf(ctx, items)).entries()].flatMap(([part, list]) => { const number = items.find(i => i.partId === part)!.number; return list.map(m => ({ ...m, message: { de: `${number}: ${m.message.de}`, en: `${number}: ${m.message.en ?? m.message.de}` } })); });
  if (missing.length) throw new ProblemError('checks_failed', { current: { missing } });
  const access = await loadAccess(db), able = await peopleWith(db, access, 'change.approve', c.areaId);
  if (body.assigneeId !== undefined) {
    const no = (de: string, en: string) => new ProblemError('validation', { fields: [{ path: 'assigneeId', code: 'not_allowed', message: { de, en } }] });
    if (!able.includes(body.assigneeId)) throw no('Diese Person darf in diesem Bereich keine Änderungen freigeben.', 'This person is not allowed to approve changes in this area.');
    if (body.assigneeId === ctx.actor.id ? await ownWork(ctx, ctx.actor.id, { ...c, createdBy: ctx.actor.id }, items) : await ownWork(ctx, body.assigneeId, c, items)) throw no('Diese Person hat selbst an der Änderung mitgearbeitet. Die Freigabe braucht eine zweite Person.', 'This person has worked on the change. The release needs a second person.');
  }
  // Der Stichtag der Änderung gilt für alle ihre Revisionen. Er steht schon fest, wenn geprüft wird.
  if (c.effectiveOn) await writeRevisions(ctx, [...(await readRevisions(db, idsOf(items))).values()].map(row => ({ row, next: { validFrom: c.effectiveOn } })), { changeId: c.id, note: c.number });
  await moveRevisions(ctx, idsOf(items), 'in_review', { byChange: true, changeId: c.id, comment });
  await db.query("insert into approval (change_id, target_state, assignee_id) values ($1, 'approved', $2)", [c.id, body.assigneeId ?? null]);
  await setState(step, 'in_review', 'submitted');
  const to = body.assigneeId !== undefined ? [body.assigneeId] : able.filter(id => id !== c.ownerId && id !== c.createdBy), who = config.me.displayName;
  await notify(ctx, [{ kind: 'review', changeId: c.id, areaId: c.areaId, to, text: { de: `${who} bittet um Prüfung: ${c.number} ${c.title}`, en: `${who} asks for a review: ${c.number} ${c.title}` } }], access);
}

/** Gibt alles frei, ganz oder gar nicht: neue Revisionen, zurückgezogene Teile, auslaufende Teile und die Baseline. */
async function approve(step: Step): Promise<void> {
  const { ctx, c, items, body, comment } = step, { db, actor } = ctx, ids = idsOf(items);
  demand(actor, 'change.approve', c.areaId);
  const own = await ownWork(ctx, actor.id, c, items);
  if (own) throw new ProblemError('forbidden', { text: { de: `Die Freigabe braucht eine zweite Person. An ${c.number} hast du selbst mitgearbeitet.`, en: `The release needs a second person. You have worked on ${c.number} yourself.` } });
  const missing = [...(await missingOf(ctx, items.filter(i => i.action === 'replace'))).values()].flat();
  if (missing.length) throw new ProblemError('checks_failed', { current: { missing } });
  // Der Nachweis gilt genau einmal, hier für alles, was die Änderung freigibt und zurückzieht
  const signature = await sign(ctx, body.signature), by = { changeId: c.id, byChange: true, signature };
  await moveRevisions(ctx, ids, 'released', { ...by, comment });
  const gone = items.filter(i => i.action === 'withdraw');
  if (gone.some(i => i.released === null || i.released !== i.fromId)) throw new ProblemError('conflict', { text: { de: 'Ein Teil, das zurückgezogen werden soll, hat inzwischen eine andere freigegebene Revision. Bitte die Änderung zurückgeben und prüfen.', en: 'A part to be withdrawn now has a different released revision. Please return the change and check it.' } });
  if (gone.length) await moveRevisions(ctx, gone.map(i => i.fromId!), 'withdrawn', { ...by, comment: `${c.number} ${c.title}` });
  const ending = [...(await lockParts(db, items.filter(i => i.action === 'replace').map(i => i.partId))).values()];
  await writeParts(ctx, ending.filter(p => p.usage === 'active').map(row => ({ row, next: { usage: 'phase_out' as const } })), { changeId: c.id, note: `${c.number} ${c.title}` });
  await releaseBaselines(ctx, c.id, ids);
  await decide(step, 'approved', signature);
  const later = c.effectiveOn !== null && c.effectiveOn > ctx.now.toISOString().slice(0, 10), alone = !await ownWork({ ...ctx, config: { ...ctx.config, areas: ctx.config.areas.map(({ singlePerson: _, ...a }) => a) } }, actor.id, c, items) ? {} : { singlePerson: true };
  await setState(step, later ? 'approved' : 'implemented', 'approved', alone);
  await notify(ctx, [{ kind: 'released', changeId: c.id, areaId: c.areaId, to: [c.ownerId, c.createdBy], text: { de: `${c.number} ${c.title} ist freigegeben`, en: `${c.number} ${c.title} has been released` } }]);
  await tellSubscribers(ctx, items.map(i => i.partId), new Set([c.ownerId, c.createdBy]), c);
}

/** Zurück in den Entwurf oder endgültig abgelehnt. Die Revisionen sind danach wieder in Arbeit. */
async function refuse(step: Step, to: 'draft' | 'rejected'): Promise<void> {
  const { ctx, c, items, comment } = step;
  demand(ctx.actor, 'change.approve', c.areaId);
  needComment(comment);
  await moveRevisions(ctx, idsOf(items), 'in_work', { byChange: true, changeId: c.id, comment });
  await decide(step, 'rejected');
  await setState(step, to, to === 'draft' ? 'returned' : 'rejected');
  const verb = to === 'draft' ? ['zurückgegeben', 'returned'] : ['abgelehnt', 'rejected'];
  await notify(ctx, [{ kind: 'returned', changeId: c.id, areaId: c.areaId, to: [c.ownerId, c.createdBy], text: { de: `${c.number} ${verb[0]}: „${excerpt(comment)}“`, en: `${c.number} ${verb[1]}: “${excerpt(comment)}”` } }]);
}

export async function moveChange(ctx: Ctx, { id, body }: Input<'changeTransition'>): Promise<Change> {
  const c = await loadChange(ctx, id, true);
  if (c.version !== body.version) throw new ProblemError('conflict', { current: await readChange(ctx, id) });
  const step: Step = { ctx, c, items: await loadItems(ctx.db, id), body, comment: body.comment?.trim() ?? '' };
  switch (`${c.state}>${body.to}`) {
    case 'draft>in_review': await submit(step); break;
    case 'in_review>approved': await approve(step); break;
    case 'in_review>draft': await refuse(step, 'draft'); break;
    case 'in_review>rejected': await refuse(step, 'rejected'); break;
    case 'draft>cancelled': demand(ctx.actor, 'change.edit', c.areaId); await setState(step, 'cancelled', 'cancelled'); break;
    default: throw new ProblemError('transition', { text: { de: `${c.number} ist im Status „${LABEL[c.state].de}“, von dort geht das nicht.`, en: `${c.number} is in state “${LABEL[c.state].en}”, this is not possible from there.` } });
  }
  return readChange(ctx, id);
}
