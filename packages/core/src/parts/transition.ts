// Statuswechsel von Revisionen: Rechte, zweite Person, Freigabeprüfungen, Einfrieren der Stückliste. Einzeln, mit Unterteilen oder als ganze Änderung.
import type { Input, Output } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { sign, type Signature } from '../access/signature.ts';
import { releaseBaselines } from '../bom/baseline.ts';
import { freezeEbom } from '../bom/service.ts';
import { tellRevisions } from '../changes/tell.ts';
import { followPartState } from '../design/states.ts';
import { ProblemError } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Ctx, Db } from '../runtime.ts';
import { dropFromDraft, quickChange, refuseOpenChange } from './change-links.ts';
import { findMissing, type Missing } from './checks.ts';
import { readPartDetail } from './read.ts';
import { refreshPointers } from './revisions.ts';
import { lockParts, notMerged, openRevision, readRevisions, type PartData, type RevisionData } from './store.ts';

type State = RevisionData['state'];
interface Item { part: PartData; revision: RevisionData }
export interface Move { comment?: string | undefined; proof?: { token: string } | undefined; /** schon geprüfter Nachweis der ganzen Änderung */ signature?: Signature; changeId?: number | undefined; /** Freigabe über eine Änderung: deren Entscheidung ersetzt die je Revision */ byChange?: boolean; /** Teile, die schon in Prüfung sind und deshalb nicht aufhalten */ waiting?: readonly number[] }

const ACTION: Record<string, string> = { 'in_work>in_review': 'submitted', 'in_review>in_work': 'rejected', 'in_review>released': 'released', 'in_work>withdrawn': 'discarded', 'released>withdrawn': 'withdrawn' };

export async function transitionRevision(ctx: Ctx, { id, body }: Input<'revisionTransition'>): Promise<Output<'revisionTransition'>> {
  const { part, revision } = await openRevision(ctx, id, 'read');
  if (revision.version !== body.version) throw new ProblemError('conflict', { current: await readPartDetail(ctx, part.id, { revision: id }) });
  const below = body.withChildren && (body.to === 'in_review' || body.to === 'released') ? await openDescendants(ctx, id, revision.state) : [], more = below.filter(b => b.state === revision.state).map(b => b.id);
  // Was schon in Prüfung ist, hält „Zur Prüfung geben“ mit Unterteilen nicht auf
  const waiting = body.to === 'in_review' ? below.filter(b => b.state === 'in_review').map(b => b.partId) : [];
  const ids = [id, ...more];
  if (body.to !== 'withdrawn') await refuseOpenChange(ctx, ids);
  // Schnellweg: auch eine einzelne Freigabe gehört zu einer Änderung, sie entsteht hier im Hintergrund
  const quick = body.to === 'released' && revision.state === 'in_review' ? await quickChange(ctx, ids) : undefined, changeId = quick ?? revision.changeId;
  await moveRevisions(ctx, ids, body.to, { waiting, comment: body.comment, proof: body.signature, ...(changeId && { changeId }) });
  if (quick) await releaseBaselines(ctx, quick, ids);
  await tellRevisions(ctx, ids, revision.state, body.to, body.comment);
  return readPartDetail(ctx, part.id, { revision: id });
}

/** Alle offenen Unterteile darunter, die diese Person sehen und weitergeben darf */
async function openDescendants(ctx: Ctx, revisionId: number, state: State): Promise<{ id: number; partId: number; state: State }[]> {
  const rows = await ctx.db.query<{ id: number; partId: number; state: State; area: number }>(
    `with recursive below(id) as (select $1::bigint union select p.latest_revision_id from below b join ebom_line l on l.revision_id = b.id join part o on o.id = l.child_part_id join part p on p.id = coalesce(o.merged_into, o.id))
     select r.id, p.id as "partId", r.state, p.area_id as area from below b join part_revision r on r.id = b.id join part p on p.id = r.part_id where r.id <> $1 and r.state in ('in_work', 'in_review') order by r.id`, [revisionId]);
  const step = ctx.config.transitions.find(t => t.from === state && t.permission !== 'system' && (t.to === 'released' || t.to === 'in_review'));
  return rows.filter(r => canSee(ctx.actor, r.area) && step && ctx.actor.can(step.permission as 'read', r.area));
}

/**
 * Wechselt den Status mehrerer Revisionen zusammen, alle oder keine. Unterteile, die mit dabei sind, gelten für die Prüfung schon als freigegeben.
 * Reihenfolge: prüfen, Stückliste einfrieren, Modellstände mitführen, Status setzen, Vorgängerin ablösen. Danach sperrt die Datenbank den Stand.
 */
export async function moveRevisions(ctx: Ctx, revisionIds: readonly number[], to: State, { comment = '', proof, signature: given, changeId, byChange = false, waiting = [] }: Move = {}): Promise<void> {
  const { db, actor, config } = ctx, note = comment.trim();
  const found = await readRevisions(db, revisionIds), parts = await lockParts(db, [...new Set([...found.values()].map(r => r.partId))]);
  // Nach dem Sperren noch einmal lesen: bis dahin kann sich der Status geändert haben
  const revisions = await readRevisions(db, revisionIds), items: Item[] = revisionIds.map(id => { const revision = revisions.get(id), part = revision && parts.get(revision.partId); if (!revision || !part || !canSee(actor, part.areaId)) throw new ProblemError('not_found'); return { part, revision }; });
  const alone = new Set<number>();
  let signature = given;
  for (const { part, revision } of items) {
    notMerged(part);
    const step = config.transitions.find(t => t.from === revision.state && t.to === to), label = config.states.find(s => s.key === revision.state)!.label;
    if (!step || step.permission === 'system') throw new ProblemError('transition', { text: { de: `${part.number} ${revision.code} ist im Status „${label.de}“, von dort geht das nicht.`, en: `${part.number} ${revision.code} is in state “${label.en ?? label.de}”, this is not possible from there.` } });
    if (!actor.can(step.permission as 'read', part.areaId)) throw new ProblemError('forbidden');
    if (step.commentRequired && !note) throw new ProblemError('validation', { fields: [{ path: 'comment', code: 'required', message: { de: 'Bitte den Grund angeben.', en: 'Please give the reason.' } }] });
    if (step.secondPerson && singlePerson(ctx, part.areaId)) alone.add(revision.id);
    if (step.signature) signature ??= await sign(ctx, proof);
  }
  const strict = config.transitions.filter(t => t.to === to && t.secondPerson).map(t => t.from), watched = items.filter(i => strict.includes(i.revision.state));
  const involved = watched.length ? await contributed(ctx.db, actor.id, watched.map(i => i.revision.id)) : new Set<number>(), blocked = watched.find(i => involved.has(i.revision.id) && !alone.has(i.revision.id));
  if (blocked) throw new ProblemError('forbidden', { text: { de: `Die Freigabe braucht eine zweite Person. An ${blocked.part.number} ${blocked.revision.code} hast du selbst mitgearbeitet.`, en: `The release needs a second person. You have worked on ${blocked.part.number} ${blocked.revision.code} yourself.` } });

  const byState = Map.groupBy(items, i => i.revision.state), missing: Missing[] = [];
  for (const [from, list] of byState) {
    const { checks } = config.transitions.find(t => t.from === from && t.to === to)!;
    if (!checks.length) continue;
    const result = await findMissing(ctx, list.map(({ part, revision: r }) => ({ revisionId: r.id, partId: part.id, classKey: part.classKey, state: r.state, attrs: { ...part.attrs, ...r.attrs } })), { checks: checks as Missing['check'][], together: new Set([...items.map(i => i.part.id), ...waiting]) });
    // Bei mehreren Teilen nennt jeder Punkt das Teil, an dem er hängt
    for (const { part, revision } of list) for (const m of result.get(revision.id) ?? []) missing.push(items.length === 1 && !byChange ? m : { ...m, message: { de: `${part.number}: ${m.message.de}`, ...(m.message.en && { en: `${part.number}: ${m.message.en}` }) }, partId: m.partId ?? part.id, revisionId: m.revisionId ?? revision.id });
  }
  if (missing.length) throw new ProblemError('checks_failed', { current: { missing } });

  if (to === 'withdrawn') await dropFromDraft(ctx, items.filter(i => i.revision.state === 'in_work').map(i => i.revision.id));
  const ids = items.map(i => i.revision.id), partIds = items.map(i => i.part.id);
  const old = to === 'released' ? items.flatMap(({ part, revision }) => part.released !== null && part.released !== revision.id ? [{ id: part.released, partId: part.id }] : []) : [];
  if (to === 'released') await freezeEbom(db, ids, actor.id);
  await followPartState(ctx, [...ids.map(revisionId => ({ revisionId, state: to })), ...old.map(o => ({ revisionId: o.id, state: 'superseded' as const }))]);
  if (old.length) await db.query("update part_revision set state = 'superseded', superseded_at = now(), version = version + 1, updated_at = now() where id = any($1::bigint[])", [old.map(o => o.id)]);
  await db.query(
    `update part_revision set state = $2::text, version = version + 1, updated_at = now(), released_at = case when $2::text = 'released' then now() else released_at end, released_by = case when $2::text = 'released' then $3::bigint else released_by end,
       withdrawn_at = case when $2::text = 'withdrawn' then now() end where id = any($1::bigint[])`, [ids, to, actor.id]);
  await refreshPointers(db, partIds);
  if (!byChange) await decide(ctx, items, to, note, signature);
  const oldCode = old.length ? await readRevisions(db, old.map(o => o.id)) : new Map<number, RevisionData>(), own = changeId && { changeId };
  await recordAll(db, [
    ...items.map(({ part, revision }) => ({ actorId: actor.id, requestId: ctx.requestId, objectType: 'revision', objectId: revision.id, partId: part.id, action: ACTION[`${revision.state}>${to}`] ?? 'state', before: { state: revision.state }, after: { state: to, code: revision.code, ...(alone.has(revision.id) && involved.has(revision.id) && { singlePerson: true }) }, ...(note && { note }), ...own })),
    ...old.map(o => ({ actorId: actor.id, requestId: ctx.requestId, objectType: 'revision', objectId: o.id, partId: o.partId, action: 'superseded', before: { state: 'released' }, after: { state: 'superseded', code: oldCode.get(o.id)!.code }, ...own })),
  ]);
}

/** Bereiche ohne zweite Person, die Einstellung gilt auch für alle Bereiche darunter */
export function singlePerson(ctx: Pick<Ctx, 'config'>, areaId: number): boolean {
  const areas = new Map(ctx.config.areas.map(a => [a.id, a]));
  for (let at = areas.get(areaId), n = 0; at && n < 50; at = at.parentId ? areas.get(at.parentId) : undefined, n++) if (at.singlePerson) return true;
  return false;
}

/** Revisionen, an denen diese Person selbst gearbeitet hat. Prüfen und Zurückweisen zählt nicht, Pflege am Bauteil wie die Lieferzeit auch nicht. */
export async function contributed(db: Db, userId: number, revisionIds: readonly number[]): Promise<Set<number>> {
  const rows = await db.query<{ id: number }>(
    `select r.id from part_revision r where r.id = any($1::bigint[]) and (r.created_by = $2 or exists (select 1 from event e where e.part_id = r.part_id and e.actor_id = $2 and e.at >= r.created_at
       and e.object_type not in ('part', 'comment', 'change') and e.action not in ('rejected', 'released', 'superseded', 'withdrawn', 'state')))`, [revisionIds, userId]);
  return new Set(rows.map(r => r.id));
}

/** „Zur Prüfung geben“ öffnet eine Entscheidung, Freigeben und Zurückweisen treffen sie. */
async function decide(ctx: Ctx, items: readonly Item[], to: State, comment: string, signature: Signature | undefined): Promise<void> {
  const { db, actor } = ctx, reviewed = items.filter(i => i.revision.state === 'in_review').map(i => i.revision.id), submitted = to === 'in_review' ? items.map(i => i.revision.id) : [];
  if (submitted.length) await db.query("insert into approval (revision_id, target_state) select id, 'released' from unnest($1::bigint[]) as x(id)", [submitted]);
  if (!reviewed.length) return;
  const values = [reviewed, to === 'released' ? 'approved' : 'rejected', actor.id, comment || null, signature ? JSON.stringify(signature) : null];
  await db.query('update approval set decision = $2, decided_by = $3, decided_at = now(), comment = $4, signature = $5::jsonb where revision_id = any($1::bigint[]) and decision is null', values);
  await db.query(`insert into approval (revision_id, target_state, decision, decided_by, decided_at, comment, signature) select x.id, 'released', $2, $3, now(), $4, $5::jsonb from unnest($1::bigint[]) as x(id)
    where not exists (select 1 from approval a where a.revision_id = x.id and a.decided_at = now())`, values);
}
