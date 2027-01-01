// Zwei Teile, die dasselbe sind, zusammenführen, und ein Teil in Stücklisten durch ein anderes ersetzen. Freigegebene Stände bleiben immer, wie sie sind.
import type { EbomOp, Input, Output } from '@plm/contracts';
import { canSee, isLocked } from '../access/actor.ts';
import { editSheets, preview, type SheetEdit } from '../bom/edit.ts';
import { ProblemError, type Text } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Ctx } from '../runtime.ts';
import { createChange } from './bulk.ts';
import { createRevisions } from './revisions.ts';
import { lockParts, notMerged, openPart, type PartData } from './store.ts';
import { moveRevisions } from './transition.ts';
import { syncUnique } from './unique.ts';

type State = 'in_work' | 'in_review' | 'released' | 'superseded' | 'withdrawn';
interface Use { revisionId: number; partId: number; number: string; code: string; area: number; state: State; uid: string; child: number; substitutes: number[] }
const invalid = (path: string, code: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code, message: { de, en } }] });
const list = (uses: readonly Use[]) => { const names = [...new Set(uses.map(u => u.number))]; return { de: names.slice(0, 5).join(', ') + (names.length > 5 ? ` und ${names.length - 5} weitere` : ''), en: names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '') }; };

/** Positionen in den neuesten Revisionen, an denen das Teil steht, auf Wunsch auch als Alternativteil */
const usesOf = (ctx: Ctx, partId: number, withSubstitutes: boolean): Promise<Use[]> => ctx.db.query<Use>(
  `select r.id as "revisionId", p.id as "partId", p.number, r.code, p.area_id as area, r.state, l.line_uid as uid, l.child_part_id as child, array(select s.part_id from ebom_substitute s where s.line_id = l.id order by s.rank) as substitutes
   from ebom_line l join part_revision r on r.id = l.revision_id join part p on p.latest_revision_id = r.id
   where p.merged_into is null and (l.child_part_id = $1 ${withSubstitutes ? 'or exists (select 1 from ebom_substitute s where s.line_id = l.id and s.part_id = $1)' : ''}) order by p.number, l.find_no`, [partId]);

/** Für Vermerke, die bei allen betroffenen Baugruppen stehen: auch wer den gesperrten Bereich nicht sieht, liest sie. */
const nameFor = (ctx: Ctx, part: { number: string; areaId: number }) => isLocked(ctx.config.areas, part.areaId) ? '(nicht einsehbar)' : part.number;
/** Das andere Teil: sichtbar, nicht zusammengeführt, nicht dasselbe, gleiche Art von Menge */
function checkOther(ctx: Ctx, part: PartData, other: PartData | undefined, path: string): PartData {
  if (!other || !canSee(ctx.actor, other.areaId)) throw invalid(path, 'not_found', 'Dieses Bauteil gibt es nicht.', 'This part does not exist.');
  if (other.id === part.id) throw invalid(path, 'same_part', 'Bitte ein anderes Bauteil wählen.', 'Please choose a different part.');
  if (other.mergedInto !== null) throw invalid(path, 'merged', `${other.number} wurde selbst mit einem anderen Bauteil zusammengeführt.`, `${other.number} has itself been merged into another part.`);
  const dimension = (unit: string) => ctx.config.units.find(u => u.code === unit)?.dimension;
  if (dimension(other.baseUnit) !== dimension(part.baseUnit)) throw invalid(path, 'unit', `${part.number} wird in ${part.baseUnit} geführt, ${other.number} in ${other.baseUnit}. Die Mengen passen nicht zusammen.`, `${part.number} is managed in ${part.baseUnit}, ${other.number} in ${other.baseUnit}. The quantities do not match.`);
  return other;
}
const waitFor = (uses: readonly Use[]): Text => { const n = list(uses); return { de: `Gerade in Prüfung und deshalb gesperrt: ${n.de}. Bitte zuerst freigeben oder zurückweisen.`, en: `Currently in review and therefore locked: ${n.en}. Please release or return them first.` }; };

/** Schritte je Baugruppe, die `from` durch `to` ersetzen */
function stepsOf(uses: readonly Use[], from: number, to: number, revisionOf: (u: Use) => number): SheetEdit[] {
  const sheets = new Map<number, EbomOp[]>();
  for (const u of uses) {
    const ops = sheets.get(revisionOf(u)) ?? sheets.set(revisionOf(u), []).get(revisionOf(u))!, child = u.child === from ? to : u.child;
    if (u.child === from) ops.push({ op: 'update', lineUid: u.uid, partId: to });
    if (u.substitutes.includes(from)) ops.push({ op: 'substitutes', lineUid: u.uid, partIds: [...new Set(u.substitutes.map(s => s === from ? to : s))].filter(s => s !== child) });
  }
  return [...sheets].map(([revisionId, ops]) => ({ revisionId, ops }));
}
const affectedRows = (ctx: Ctx, uses: readonly Use[]) => ctx.parts.rows([...new Set(uses.map(u => u.revisionId))], [], ctx.actor);

/**
 * Führt ein doppelt angelegtes Teil mit dem richtigen zusammen. Stücklisten in Arbeit zeigen danach auf das verbliebene, freigegebene behalten das alte.
 * Das alte Teil bleibt mit seiner Nummer auffindbar und verweist auf das neue.
 */
export const mergeParts = (ctx: Ctx, { id, body }: Input<'partMerge'>): Promise<Output<'partMerge'>> => preview(ctx, body.dryRun, async ctx => {
  const { db, actor, requestId } = ctx, locked = await lockParts(db, [id, body.intoPartId]), part = await openPart(ctx, id), into = checkOther(ctx, part, locked.get(body.intoPartId), 'intoPartId');
  if (!actor.can('part.edit', into.areaId)) throw new ProblemError('forbidden');
  if (into.usage === 'blocked') throw invalid('intoPartId', 'blocked', `${into.number} ist gesperrt. Bitte zuerst wieder nutzbar machen.`, `${into.number} is blocked. Please make it usable first.`);
  const [open] = await db.query<{ id: number; state: State }>("select id, state from part_revision where part_id = $1 and state in ('in_work', 'in_review')", [id]);
  if (open?.state === 'in_review') throw new ProblemError('locked', { text: { de: `${part.number} ist gerade in Prüfung. Bitte zuerst freigeben oder zurückweisen.`, en: `${part.number} is currently in review. Please release or return it first.` } });
  const uses = await usesOf(ctx, id, true), work = uses.filter(u => u.state === 'in_work'), review = uses.filter(u => u.state === 'in_review');
  if (uses.some(u => (u.state === 'in_work' || u.state === 'in_review') && !(canSee(actor, u.area) && actor.can('ebom.edit', u.area)))) throw new ProblemError('forbidden', { text: { de: `${part.number} steht in Stücklisten, die du nicht ändern darfst.`, en: `${part.number} is used in BOMs that you are not allowed to change.` } });
  if (review.length) throw new ProblemError('locked', { text: waitFor(review) });

  const affected = affectedRows(ctx, work), note = `${nameFor(ctx, part)} mit ${nameFor(ctx, into)} zusammengeführt`;
  if (work.length) await editSheets(ctx, stepsOf(work, id, into.id, u => u.revisionId), { note });
  // Eine angefangene Revision des alten Teils führt niemand mehr weiter
  if (open) await moveRevisions(ctx, [open.id], 'withdrawn', { comment: note });
  await db.query('update part set merged_into = $2 where merged_into = $1', [id, into.id]);
  await db.query('update part set replaced_by = nullif($2::bigint, id) where replaced_by = $1', [id, into.id]);
  await db.query('update part set merged_into = $2, replaced_by = null, version = version + 1 where id = $1', [id, into.id]);
  await db.query('update part set version = version + 1 where id = $1', [into.id]);
  // Modelle ziehen mit um. Hat das verbliebene Teil schon ein führendes, werden sie zu weiteren.
  await db.query(
    `insert into part_design (part_id, design_id, role) select $2, design_id, case when role = 'primary' and exists (select 1 from part_design where part_id = $2 and role = 'primary') then 'alternative' else role end from part_design where part_id = $1 on conflict do nothing`, [id, into.id]);
  await db.query('delete from part_design where part_id = $1', [id]);
  await db.query('insert into subscription (user_id, part_id) select user_id, $2 from subscription where part_id = $1 on conflict do nothing', [id, into.id]);
  await db.query('delete from subscription where part_id = $1', [id]);
  await syncUnique(ctx, [id]);
  await recordAll(db, [
    { actorId: actor.id, requestId, objectType: 'part', objectId: id, partId: id, action: 'merged', after: { intoPartId: into.id, number: into.number } },
    { actorId: actor.id, requestId, objectType: 'part', objectId: into.id, partId: into.id, action: 'absorbed', after: { fromPartId: id, number: part.number } },
  ]);
  return { affected };
});

/**
 * Ersetzt ein Teil in Baugruppen. Was in Arbeit ist, ändert sich sofort, freigegebene Baugruppen bekommen neue Revisionen, gebündelt in einer Änderung.
 * Ohne `parentPartIds` gilt es für jede Baugruppe, die diese Person sehen darf. Was gerade geprüft wird oder gesperrt ist, hält den Rest nicht auf und steht in `skipped`.
 */
export const replacePart = (ctx: Ctx, { id, body }: Input<'partReplace'>): Promise<Output<'partReplace'>> => preview(ctx, body.dryRun, async ctx => {
  const { db, actor, requestId } = ctx, first = await usesOf(ctx, id, false), locked = await lockParts(db, [...new Set([id, body.withPartId, ...first.map(u => u.partId)])]), part = locked.get(id);
  if (!part || !canSee(actor, part.areaId)) throw new ProblemError('not_found');
  notMerged(part);
  const other = checkOther(ctx, part, locked.get(body.withPartId), 'withPartId'), all = (await usesOf(ctx, id, false)).filter(u => canSee(actor, u.area) && u.state !== 'withdrawn'), wanted = body.parentPartIds && new Set(body.parentPartIds);
  if (other.usage === 'blocked') throw invalid('withPartId', 'blocked', `${other.number} ist für neue Stücklisten gesperrt.`, `${other.number} is blocked for new use.`);
  const stray = [...wanted ?? []].findIndex(p => !all.some(u => u.partId === p));
  if (stray >= 0) throw invalid(`parentPartIds.${stray}`, 'not_used', `In dieser Baugruppe steht ${part.number} nicht.`, `${part.number} is not used in this assembly.`);
  const asked = wanted ? all.filter(u => wanted.has(u.partId)) : all, barred = asked.filter(u => !actor.can('ebom.edit', u.area)), review = asked.filter(u => u.state === 'in_review' && !barred.includes(u));
  const uses = asked.filter(u => !barred.includes(u) && !review.includes(u)), skip = [...barred.map(u => [u, 'not_allowed'] as const), ...review.map(u => [u, 'in_review'] as const)], reasons = new Map(skip.map(([u, reason]) => [u.partId, reason]));
  const skipped = !wanted && skip.length > 0 && { skipped: affectedRows(ctx, skip.map(([u]) => u)).map(row => ({ part: row, reason: reasons.get(row.id)! })) };
  if (wanted && barred.length) { const n = list(barred); throw new ProblemError('forbidden', { text: { de: `Diese Stücklisten darfst du nicht ändern: ${n.de}. Bitte einzelne Baugruppen auswählen.`, en: `You are not allowed to change these BOMs: ${n.en}. Please select individual assemblies.` } }); }
  if (wanted && review.length) throw new ProblemError('locked', { text: waitFor(review) });
  if (!uses.length) return { affected: [], ...skipped };

  const affected = affectedRows(ctx, uses), note = `${nameFor(ctx, part)} durch ${nameFor(ctx, other)} ersetzt`, closed = [...new Map(uses.filter(u => u.state !== 'in_work').map(u => [u.revisionId, u])).values()], next = new Map<number, number>();
  let changeId: number | undefined;
  if (closed.length) {
    changeId = await createChange(ctx, note, closed[0]!.area);
    for (const made of await createRevisions(ctx, closed.map(u => ({ fromRevisionId: u.revisionId, reason: note, changeId })))) next.set(made.fromRevisionId, made.toRevisionId);
  }
  const given = changeId !== undefined && { changeId };
  await editSheets(ctx, stepsOf(uses.map(u => ({ ...u, substitutes: [] })), id, other.id, u => next.get(u.revisionId) ?? u.revisionId), { note, ...given });
  await recordAll(db, [{ actorId: actor.id, requestId, objectType: 'part', objectId: id, partId: id, action: 'replaced', after: { withPartId: other.id, number: other.number, assemblies: affected.length }, ...given }]);
  return { affected, ...given, ...skipped };
});
