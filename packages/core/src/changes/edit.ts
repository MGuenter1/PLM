// Änderungen anlegen und bearbeiten, solange sie im Entwurf sind
import type { Attrs, Change, Input } from '@plm/contracts';
import { canSee, demand, loadAccess } from '../access/actor.ts';
import { applyPatch, checkPatch, checkValue, isEmpty, lookup } from '../config/attributes.ts';
import { createChange } from '../parts/bulk.ts';
import { createRevisions, dropRevisions } from '../parts/revisions.ts';
import { lockParts, readRevisions } from '../parts/store.ts';
import { checkReferences } from '../parts/values.ts';
import { ProblemError, type Field } from '../problem.ts';
import { record, recordAll } from '../record.ts';
import type { Ctx } from '../runtime.ts';
import { mayRead } from './notify.ts';
import { loadChange, loadItems, readChange, type ChangeData } from './read.ts';

type Body = Input<'changePatch'>['body'];
type Add = NonNullable<Body['addParts']>[number];
const MAX_TITLE = 200, MAX_TEXT = 10_000, MAX_PARTS = 5000, REASONS = 'aenderungsgrund';
const field = (path: string, code: string, de: string, en: string): Field => ({ path, code, message: { de, en } });
const fail = (...fields: Field[]) => new ProblemError('validation', { fields });

/** Prüft die Angaben der Änderung selbst und liefert, was sich ändert. */
async function plan(ctx: Ctx, body: Body, before: Pick<ChangeData, 'attrs' | 'areaId' | 'ownerId'>): Promise<Record<string, unknown>> {
  const { config, actor } = ctx, errors: Field[] = [], next: Record<string, unknown> = {};
  if (body.title !== undefined) { const title = body.title.trim(); if (!title) errors.push(field('title', 'required', 'Bitte einen Titel angeben.', 'Please enter a title.')); else if (title.length > MAX_TITLE) errors.push(field('title', 'max_length', `Höchstens ${MAX_TITLE} Zeichen.`, `At most ${MAX_TITLE} characters.`)); next['title'] = title; }
  if (body.description !== undefined) { if (body.description.length > MAX_TEXT) errors.push(field('description', 'max_length', `Höchstens ${MAX_TEXT} Zeichen.`, `At most ${MAX_TEXT} characters.`)); next['description'] = body.description.trim(); }
  if (body.reasonKey !== undefined) { if (body.reasonKey !== null && !lookup(config).lists.get(REASONS)?.get(body.reasonKey)?.active) errors.push(field('reasonKey', 'not_in_list', 'Diesen Grund gibt es nicht.', 'This reason does not exist.')); next['reasonKey'] = body.reasonKey; }
  const areaId = body.areaId ?? before.areaId;
  if (body.areaId !== undefined && body.areaId !== before.areaId) {
    const area = config.areas.find(a => a.id === areaId);
    if (!area?.active || !canSee(actor, areaId)) errors.push(field('areaId', 'not_found', 'Diesen Bereich gibt es nicht.', 'This area does not exist.')); else demand(actor, 'change.edit', areaId);
    next['areaId'] = areaId;
  }
  if (body.ownerId !== undefined && body.ownerId !== before.ownerId) { if (!mayRead(await loadAccess(ctx.db), body.ownerId, areaId)) errors.push(field('ownerId', 'not_found', 'Diese Person hat keinen Zugang zum Bereich.', 'This person has no access to the area.')); next['ownerId'] = body.ownerId; }
  if (body.dueOn !== undefined) next['dueOn'] = body.dueOn;
  if (body.effectiveOn !== undefined) next['effectiveOn'] = body.effectiveOn;
  for (const key of ['dueOn', 'effectiveOn'] as const) { const day = body[key]; if (day && !(new Date(`${day}T00:00:00Z`).getTime() > 0 && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day))) errors.push(field(key, 'type', 'Bitte ein gültiges Datum wählen.', 'Please choose a valid date.')); }
  if (body.set) {
    const { defs } = lookup(config), given = Object.fromEntries(Object.entries(body.set).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]).filter(([, v]) => !isEmpty(v))) as Attrs;
    errors.push(...checkPatch(config, body.set, actor.roles));
    for (const [key, value] of Object.entries(given)) {
      const def = defs.get(key);
      if (!def || errors.some(e => e.path === key)) continue;
      const wrong = def.scope.includes('change') && def.state === 'active' ? checkValue(config, { def, rule: { attributeKey: key, sort: 0 } }, value, before.attrs[key]) : field(key, 'wrong_scope', `${def.label.de} gehört nicht zu einer Änderung.`, `${def.label.en ?? def.label.de} does not belong to a change.`);
      if (wrong) errors.push(wrong);
    }
    if (!errors.length) errors.push(...await checkReferences(ctx, given));
    next['attrs'] = applyPatch(before.attrs, Object.fromEntries(Object.keys(body.set).map(k => [k, Object.hasOwn(given, k) ? given[k]! : null])));
  }
  if (errors.length) throw fail(...errors);
  return next;
}

async function write(ctx: Ctx, c: ChangeData, next: Record<string, unknown>, touched: boolean): Promise<void> {
  const before = c as unknown as Record<string, unknown>, keys = Object.keys(next).filter(k => JSON.stringify(before[k] ?? null) !== JSON.stringify(next[k] ?? null));
  if (!keys.length && !touched) return;
  const v = { ...c, ...Object.fromEntries(keys.map(k => [k, next[k]])) };
  await ctx.db.query('update change_order set title = $2, description = $3, reason_key = $4, area_id = $5, owner_id = $6, due_on = $7, effective_on = $8, attrs = $9::jsonb, version = version + 1 where id = $1', [c.id, v.title, v.description, v.reasonKey, v.areaId, v.ownerId, v.dueOn, v.effectiveOn, JSON.stringify(v.attrs)]);
  if (keys.length) await record(ctx.db, { actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'change', objectId: c.id, changeId: c.id, action: 'changed', before: Object.fromEntries(keys.map(k => [k, before[k] ?? null])), after: Object.fromEntries(keys.map(k => [k, next[k] ?? null])) });
}

/** Nimmt Teile auf, alle oder keines. Wer hier nicht passt, steht mit seiner Stelle in der Liste im Fehler. */
async function addParts(ctx: Ctx, c: ChangeData, adds: readonly Add[]): Promise<boolean> {
  const { db, actor, requestId } = ctx, errors: Field[] = [];
  if (adds.length > MAX_PARTS) throw new ProblemError('too_large', { text: { de: `Höchstens ${MAX_PARTS} Teile auf einmal.`, en: `At most ${MAX_PARTS} parts at once.` } });
  const ids = [...new Set(adds.map(a => a.partId))], parts = await lockParts(db, ids), revisions = await readRevisions(db, [...parts.values()].map(p => p.latest)), known = new Map((await loadItems(db, c.id)).map(i => [i.partId, i]));
  const busy = new Map((await db.query<{ part: number; number: string }>("select i.part_id as part, c.number from change_item i join change_order c on c.id = i.change_id where c.id <> $2 and c.state in ('draft', 'in_review') and i.part_id = any($1::bigint[])", [ids, c.id])).map(b => [b.part, b.number]));
  const link: { part: number; action: string; from: number | null; to: number | null }[] = [], renew: number[] = [], seen = new Set<number>();
  adds.forEach(({ partId, action }, n) => {
    const part = parts.get(partId), bad = (code: string, de: string, en: string) => { errors.push(field(`addParts.${n}`, code, de, en)); };
    if (!part || !canSee(actor, part.areaId)) return bad('not_found', 'Dieses Bauteil gibt es nicht.', 'This part does not exist.');
    if (seen.has(partId)) return;
    seen.add(partId);
    const now = known.get(partId), fresh = action === 'new' || action === 'revise', same = now && (now.action === action || (fresh && (now.action === 'new' || now.action === 'revise')));
    if (same) return;
    const revision = revisions.get(part.latest)!, name = part.number;
    if (now) return bad('twice', `${name} steht schon mit einem anderen Vorgang in dieser Änderung. Bitte erst herausnehmen.`, `${name} is already in this change with a different action. Please remove it first.`);
    if (!actor.can('part.edit', part.areaId)) return bad('forbidden', `${name}: dafür fehlt dir das Recht.`, `${name}: you are not allowed to do this.`);
    if (part.mergedInto !== null) return bad('merged', `${name} wurde mit einem anderen Bauteil zusammengeführt.`, `${name} has been merged into another part.`);
    if (busy.has(partId)) return bad('other_change', `${name} gehört schon zur Änderung ${busy.get(partId)}.`, `${name} already belongs to change ${busy.get(partId)}.`);
    if (!fresh) return part.released === null ? bad('not_released', `${name} ist nicht freigegeben. Das geht nur mit freigegebenen Teilen.`, `${name} is not released. This is only possible with released parts.`) : void link.push({ part: partId, action, from: part.released, to: null });
    if (revision.state === 'in_review') return bad('in_review', `${name} ist gerade einzeln in Prüfung. Bitte zuerst freigeben oder zurückweisen.`, `${name} is currently in review on its own. Please release or return it first.`);
    if (revision.state === 'in_work') link.push({ part: partId, action: part.everReleased ? 'revise' : 'new', from: part.released, to: revision.id }); else renew.push(revision.id);
  });
  if (errors.length) throw fail(...errors.slice(0, 50));
  if (!link.length && !renew.length) return false;
  await createRevisions(ctx, renew.map(fromRevisionId => ({ fromRevisionId, reason: c.title, changeId: c.id })));
  await db.query('insert into change_item (change_id, part_id, action, from_revision_id, to_revision_id) select $1, x.part, x.action, x."from", x."to" from jsonb_to_recordset($2::jsonb) as x(part bigint, action text, "from" bigint, "to" bigint)', [c.id, JSON.stringify(link)]);
  await db.query('update part_revision set change_id = $1 where id = any($2::bigint[])', [c.id, link.flatMap(l => l.to ?? [])]);
  await recordAll(db, link.map(l => ({ actorId: actor.id, requestId, objectType: 'change', objectId: c.id, changeId: c.id, partId: l.part, action: 'part_added', after: { number: c.number, title: c.title, action: l.action } })));
  return true;
}

/** Nimmt Teile heraus. Revisionen, die erst durch diese Änderung entstanden und noch unberührt sind, verschwinden, alle anderen bleiben in Arbeit. */
async function removeParts(ctx: Ctx, c: ChangeData, partIds: readonly number[]): Promise<boolean> {
  const { db, actor, requestId } = ctx, wanted = new Set(partIds), items = (await loadItems(db, c.id)).filter(i => wanted.has(i.partId) && canSee(actor, i.areaId)), open = items.flatMap(i => i.toId ?? []);
  if (!items.length) return false;
  await lockParts(db, items.map(i => i.partId));
  const fresh = new Set((await db.query<{ id: number }>(
    `select r.id from part_revision r join event e on e.object_type = 'revision' and e.object_id = r.id::text and e.action = 'created' and e.change_id = $2
     where r.id = any($1::bigint[]) and r.state = 'in_work' and r.version = 1 and not exists (select 1 from event x where x.part_id = r.part_id and x.id > e.id and x.request_id is distinct from e.request_id and x.object_type not in ('part', 'comment', 'change'))`, [open, c.id])).map(r => r.id));
  await db.query('delete from change_item where change_id = $1 and part_id = any($2::bigint[])', [c.id, items.map(i => i.partId)]);
  await db.query('update part_revision set change_id = null where change_id = $1 and id = any($2::bigint[])', [c.id, open]);
  // Hat jemand inzwischen am 3D-Modell gearbeitet, bleibt die Revision stehen
  for (const revision of (await readRevisions(db, [...fresh])).values()) try { await db.tx(inner => dropRevisions({ ...ctx, db: inner }, [revision], `Aus ${c.number} herausgenommen`)); } catch (error) { if (!(error instanceof ProblemError) || error.code !== 'conflict') throw error; }
  await recordAll(db, items.map(i => ({ actorId: actor.id, requestId, objectType: 'change', objectId: c.id, changeId: c.id, partId: i.partId, action: 'part_removed', before: { number: c.number, title: c.title, action: i.action } })));
  return true;
}

export async function newChange(ctx: Ctx, { body }: Input<'changeCreate'>): Promise<Change> {
  const { actor, config } = ctx, areaId = body.areaId ?? config.areas.find(a => a.active && canSee(actor, a.id) && actor.can('change.edit', a.id))?.id;
  if (!body.title?.trim()) throw fail(field('title', 'required', 'Bitte einen Titel angeben.', 'Please enter a title.'));
  const area = config.areas.find(a => a.id === areaId);
  if (!area?.active || !canSee(actor, area.id)) throw fail(field('areaId', 'not_found', 'Diesen Bereich gibt es nicht.', 'This area does not exist.'));
  const next = await plan(ctx, body, { attrs: {}, areaId: area.id, ownerId: actor.id }), id = await createChange(ctx, next['title'] as string, area.id), c = await loadChange(ctx, id, true);
  await write(ctx, c, next, false);
  if (body.addParts?.length) await addParts(ctx, c, body.addParts);
  return readChange(ctx, id);
}

export async function patchChange(ctx: Ctx, { id, body }: Input<'changePatch'>): Promise<Change> {
  const c = await loadChange(ctx, id, true);
  demand(ctx.actor, 'change.edit', c.areaId);
  const only = Object.keys(body).every(k => k === 'addParts');
  if (body.version === undefined && !only) throw fail(field('version', 'required', 'Diese Angabe fehlt.', 'This value is missing.'));
  if (body.version !== undefined && body.version !== c.version) throw new ProblemError('conflict', { current: await readChange(ctx, id) });
  if (c.state !== 'draft') throw new ProblemError('locked', { text: { de: `${c.number} ist nicht mehr im Entwurf und lässt sich nicht ändern.`, en: `${c.number} is no longer a draft and cannot be changed.` } });
  const next = await plan(ctx, body, c), removed = body.removeParts?.length ? await removeParts(ctx, c, body.removeParts) : false, added = body.addParts?.length ? await addParts(ctx, c, body.addParts) : false;
  await write(ctx, c, next, removed || added);
  return readChange(ctx, id);
}
