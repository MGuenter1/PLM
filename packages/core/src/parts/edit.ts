// Bauteil und Revision von Hand ändern, Dokumente anhängen, Bauteile löschen.
import type { Input, Output } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { computeAttrs, lookup, normalizeAttrs } from '../config/attributes.ts';
import { ProblemError, type Field, type Text } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx } from '../runtime.ts';
import { readPartDetail } from './read.ts';
import { notMerged, openPart, openRevision, readRevisions, writeParts, writeRevisions, type PartData, type RevisionData, type RevisionEdit } from './store.ts';
import { applyName, checkReferences, feedsFormula, isPartValue, planValues, splitAttrs } from './values.ts';

const stop = (errors: Field[], onlyLocked = false): void => { if (errors.length) throw new ProblemError(onlyLocked ? 'locked' : 'validation', { fields: errors }); };
const invalid = (path: string, code: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code, message: { de, en } }] });
const wrongLevel = (ctx: Ctx, key: string, belongsToPart: boolean): Field => {
  const label = lookup(ctx.config).defs.get(key)!.label, en = label.en ?? label.de;
  return { path: key, code: 'wrong_scope', message: belongsToPart ? { de: `${label.de} gehört zum Bauteil, nicht zur Revision.`, en: `${en} belongs to the part, not to the revision.` } : { de: `${label.de} gehört zur Revision, nicht zum Bauteil.`, en: `${en} belongs to the revision, not to the part.` } };
};
const revisionsOf = async (ctx: Ctx, part: PartData): Promise<RevisionData[]> =>
  [...(await readRevisions(ctx.db, (await ctx.db.query<{ id: number }>('select id from part_revision where part_id = $1 order by seq', [part.id])).map(r => r.id))).values()].sort((a, b) => a.seq - b.seq);

export async function patchPart(ctx: Ctx, { id, body }: Input<'partPatch'>): Promise<Output<'partPatch'>> {
  const { config, actor, db } = ctx, part = await openPart(ctx, id), { defs, classes } = lookup(config);
  if (part.version !== body.version) throw new ProblemError('conflict', { current: await readPartDetail(ctx, id) });
  const next: Partial<PartData> = {}, edits: RevisionEdit[] = [], set = body.set ?? {}, keys = Object.keys(set);

  if (body.usage) next.usage = body.usage;
  if (body.areaId !== undefined && body.areaId !== part.areaId) {
    const area = config.areas.find(a => a.id === body.areaId);
    if (!area || !canSee(actor, area.id)) throw invalid('areaId', 'not_found', 'Diesen Bereich gibt es nicht.', 'This area does not exist.');
    demand(actor, 'part.edit', area.id);
    if (!area.active) throw invalid('areaId', 'inactive', 'Dieser Bereich ist stillgelegt.', 'This area is no longer in use.');
    next.areaId = area.id;
  }
  if (body.replacedBy !== undefined) { if (body.replacedBy !== null) await checkSuccessor(ctx, part, body.replacedBy); next.replacedBy = body.replacedBy; }

  const newClass = body.classKey !== undefined && body.classKey !== part.classKey ? body.classKey : undefined;
  if (newClass || keys.length) {
    const revisions = await revisionsOf(ctx, part), latest = revisions.find(r => r.id === part.latest)!;
    if (newClass) {
      const cls = classes.get(newClass);
      if (!cls) throw invalid('classKey', 'unknown', 'Diese Klasse gibt es nicht.', 'This class does not exist.');
      if (!cls.active || !cls.selectable) throw invalid('classKey', 'not_allowed', `„${cls.label.de}“ ist keine Klasse für Bauteile. Bitte eine genauere wählen.`, `“${cls.label.en ?? cls.label.de}” cannot be used for parts. Please choose a more specific class.`);
      if (part.everReleased || latest.state !== 'in_work') throw new ProblemError('locked', { text: { de: 'Die Klasse lässt sich nur vor der ersten Freigabe und in Arbeit ändern. Danach bitte ein neues Bauteil als Kopie anlegen.', en: 'The class can only be changed in work and before the first release. After that, please create a new part as a copy.' } });
      next.classKey = newClass;
    }
    stop(keys.filter(k => defs.has(k) && (!defs.get(k)!.scope.includes('part') || (Object.hasOwn(latest.attrs, k) && defs.get(k)!.scope.includes('revision')))).map(k => wrongLevel(ctx, k, false)));
    const plan = planValues({ config, roles: actor.roles, part, revision: latest, patch: set, classKey: newClass, atPart: true });
    stop([...plan.errors, ...await checkReferences(ctx, Object.fromEntries(Object.entries(set).filter(([, v]) => v !== null)) as PartData['attrs'])], plan.locked);
    next.attrs = plan.part;
    edits.push({ row: latest, next: { attrs: plan.revision, name: plan.name, names: plan.names } });
    // Auch ältere Stände rechnen mit den Angaben des Bauteils
    if (!newClass && feedsFormula(config, part.classKey, keys)) for (const r of revisions) if (r.id !== latest.id && r.state !== 'withdrawn') {
      const all = { ...r.attrs, ...plan.part }, attrs = r.state === 'in_work' ? normalizeAttrs(config, part.classKey, all) : computeAttrs(config, part.classKey, all);
      edits.push({ row: r, next: { attrs: splitAttrs(config, attrs, plan.part).revision } });
    }
  }
  await writeParts(ctx, [{ row: part, next }]);
  await writeRevisions(ctx, edits);
  return readPartDetail(ctx, id);

  async function checkSuccessor(_: Ctx, from: PartData, to: number): Promise<void> {
    const [target] = await db.query<{ area: number; merged: number | null; circle: boolean }>(
      `with recursive chain(id) as (select $1::bigint union select p.replaced_by from chain c join part p on p.id = c.id where p.replaced_by is not null)
       select area_id as area, merged_into as merged, exists (select 1 from chain where id = $2) as circle from part where id = $1`, [to, from.id]);
    if (!target || !canSee(actor, target.area)) throw invalid('replacedBy', 'not_found', 'Dieses Bauteil gibt es nicht.', 'This part does not exist.');
    if (target.merged !== null) throw invalid('replacedBy', 'not_allowed', 'Dieses Bauteil wurde zusammengeführt. Bitte das verbliebene wählen.', 'This part has been merged. Please choose the remaining one.');
    if (target.circle) throw invalid('replacedBy', 'cycle', 'Ein Bauteil kann sich nicht selbst ablösen, auch nicht über andere.', 'A part cannot replace itself, not even through other parts.');
  }
}

export async function patchRevision(ctx: Ctx, { id, body }: Input<'revisionPatch'>): Promise<Output<'revisionPatch'>> {
  const { config, actor } = ctx, { part, revision } = await openRevision(ctx, id), { defs } = lookup(config), set = body.set ?? {}, editable = revision.state === 'in_work';
  if (revision.version !== body.version) throw new ProblemError('conflict', { current: await readPartDetail(ctx, part.id, { revision: id }) });
  if (!editable) {
    const fixed = (['name', 'names', 'reason', 'validFrom'] as const).filter(k => body[k] !== undefined);
    stop(fixed.map((path): Field => ({ path, code: 'locked', message: { de: 'Das ist in diesem Stand gesperrt.', en: 'This is locked in this version.' } })), true);
  }
  stop(Object.keys(set).filter(k => defs.has(k) && isPartValue(config, k, part.attrs)).map(k => wrongLevel(ctx, k, true)));
  const plan = planValues({ config, roles: actor.roles, part, revision, patch: set }), named = applyName(config, part.classKey, plan.attrs, plan, body);
  const errors = [...plan.errors, ...named.errors, ...await checkReferences(ctx, Object.fromEntries(Object.entries(set).filter(([, v]) => v !== null)) as PartData['attrs'])];
  if (body.validFrom && !isDay(body.validFrom)) errors.push({ path: 'validFrom', code: 'type', message: { de: 'Bitte ein gültiges Datum wählen.', en: 'Please choose a valid date.' } });
  stop(errors, plan.locked && errors.length === plan.errors.length);
  await writeRevisions(ctx, [{ row: revision, next: { attrs: plan.revision, name: named.name, names: named.names, ...(body.reason !== undefined && { reason: body.reason.trim() || null }), ...(body.validFrom !== undefined && { validFrom: body.validFrom }) } }]);
  return readPartDetail(ctx, part.id, { revision: id });
}
const isDay = (v: string) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); };

const LOCKED: Text = { de: 'Dokumente lassen sich nur in Arbeit ändern. Bitte eine neue Revision anlegen.', en: 'Documents can only be changed in work. Please create a new revision.' };
const bump = (ctx: Ctx, revisionId: number) => ctx.db.query('update part_revision set version = version + 1, updated_at = now() where id = $1', [revisionId]);

export async function addAttachment(ctx: Ctx, { id, body }: Input<'attachmentAdd'>): Promise<Output<'attachmentAdd'>> {
  const { part, revision } = await openRevision(ctx, id), title = body.title.trim();
  if (revision.state !== 'in_work') throw new ProblemError('locked', { text: LOCKED });
  // Eine Nummer allein öffnet keine fremde Datei: selbst hochgeladen oder an etwas Sichtbarem schon vorhanden
  const [file] = await ctx.db.query<{ name: string; by: number; areas: number[] }>(
    `select f.name, f.uploaded_by as by, array(select p.area_id from attachment a join part_revision r on r.id = a.revision_id join part p on p.id = r.part_id where a.file_id = f.id
       union select d.area_id from design_revision dr join design d on d.id = dr.design_id where dr.file_id = f.id) as areas from file f where f.id = $1`, [body.fileId]);
  if (!file || (file.by !== ctx.actor.id && !file.areas.some(a => canSee(ctx.actor, a)))) throw invalid('fileId', 'not_found', 'Diese Datei gibt es nicht. Bitte noch einmal hochladen.', 'This file does not exist. Please upload it again.');
  const [row] = await ctx.db.query<{ id: number }>('insert into attachment (revision_id, file_id, kind, title, sort) select $1, $2, $3, $4, 1 + coalesce(max(sort), 0) from attachment where revision_id = $1 returning id', [id, body.fileId, body.kind, title || file.name]);
  await bump(ctx, id);
  await record(ctx.db, { actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'revision', objectId: id, partId: part.id, action: 'attached', after: { attachmentId: row!.id, fileId: body.fileId, kind: body.kind, title: title || file.name, name: file.name } });
  return (await readPartDetail(ctx, part.id, { revision: id })).revision;
}

export async function removeAttachment(ctx: Ctx, { id, attachment }: Input<'attachmentRemove'>): Promise<Output<'attachmentRemove'>> {
  const { part, revision } = await openRevision(ctx, id);
  if (revision.state !== 'in_work') throw new ProblemError('locked', { text: LOCKED });
  const [row] = await ctx.db.query<{ fileId: number; kind: string; title: string }>('delete from attachment where id = $1 and revision_id = $2 returning file_id as "fileId", kind, title', [attachment, id]);
  if (!row) throw new ProblemError('not_found');
  await bump(ctx, id);
  await record(ctx.db, { actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'revision', objectId: id, partId: part.id, action: 'detached', before: { attachmentId: attachment, ...row } });
  return (await readPartDetail(ctx, part.id, { revision: id })).revision;
}

/** Löscht ein Bauteil, das noch nie freigegeben war und das nichts anderes benutzt. Alles andere wird gesperrt statt gelöscht. */
export async function deletePart(ctx: Ctx, { id }: Input<'partDelete'>): Promise<Output<'partDelete'>> {
  const { db } = ctx, part = await openPart(ctx, id);
  notMerged(part);
  const targets = ctx.config.attributes.filter(a => a.dataType === 'reference' && a.refTarget === 'part').map(a => a.key);
  const [use] = await db.query<Record<'line' | 'substitute' | 'baseline' | 'change' | 'successor' | 'merged' | 'approval' | 'reference', boolean>>(
    `select exists (select 1 from ebom_line where child_part_id = $1) as line, exists (select 1 from ebom_substitute where part_id = $1) as substitute,
       exists (select 1 from baseline_item where part_id = $1) or exists (select 1 from baseline b join part_revision r on r.id = b.root_revision_id where r.part_id = $1) as baseline, exists (select 1 from change_item where part_id = $1) as change,
       exists (select 1 from part where replaced_by = $1) as successor, exists (select 1 from part where merged_into = $1) as merged, exists (select 1 from approval a join part_revision r on r.id = a.revision_id where r.part_id = $1 and a.decided_at is not null) as approval,
       ${targets.length ? `exists (select 1 from part_revision r cross join unnest($2::text[]) as k(key) where r.attrs ->> k.key = $1::text) or exists (select 1 from part p cross join unnest($2::text[]) as k(key) where p.attrs ->> k.key = $1::text)` : '$2::text[] is null'} as reference`, [id, targets]);
  const reasons: [boolean, string, string][] = [
    [part.everReleased, 'Es war schon freigegeben.', 'It has already been released.'], [use!.line || use!.substitute, 'Es steht in einer Stückliste.', 'It is used in a BOM.'], [use!.baseline, 'Es gehört zu einem festgehaltenen Stand.', 'It belongs to a baseline.'],
    [use!.change, 'Es gehört zu einer Änderung.', 'It belongs to a change.'], [use!.successor || use!.reference, 'Ein anderes Bauteil verweist darauf.', 'Another part refers to it.'], [use!.merged, 'Ein anderes Bauteil wurde damit zusammengeführt.', 'Another part has been merged into it.'], [use!.approval, 'Es wurde schon geprüft.', 'It has already been reviewed.'],
  ];
  const [why] = reasons.filter(r => r[0]);
  if (why) throw new ProblemError('locked', { text: { de: `Dieses Bauteil lässt sich nicht löschen. ${why[1]} Du kannst es stattdessen für neue Verwendungen sperren.`, en: `This part cannot be deleted. ${why[2]} You can block it for new use instead.` } });
  const [head] = await db.query<{ name: string }>('select name from part_revision where id = $1', [part.latest]);
  await db.query('update part set predecessor_id = null where predecessor_id = $1', [id]);
  await db.query('delete from comment where part_id = $1', [id]);
  await db.query('update part set latest_revision_id = null, released_revision_id = null where id = $1', [id]);
  await db.query('delete from part where id = $1', [id]);
  await record(db, { actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'part', objectId: id, partId: id, action: 'deleted', before: { number: part.number, name: head?.name, classKey: part.classKey, areaId: part.areaId } });
  return {};
}
