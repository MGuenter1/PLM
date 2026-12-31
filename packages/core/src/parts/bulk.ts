// Massenänderung: erst Vorschau, dann ausführen, danach rückgängig. Die Vorschau gilt nur, solange sich an den Teilen nichts geändert hat.
import type { Attrs, AttrValue, Input, Output } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { checkPatch, computeAttrs, isEmpty, lookup, normalizeAttrs, type AttrPatch } from '../config/attributes.ts';
import { dropModelStates } from '../design/states.ts';
import { nextNumbers } from '../numbers.ts';
import { ProblemError, type Field } from '../problem.ts';
import { record, recordAll } from '../record.ts';
import type { Ctx } from '../runtime.ts';
import { createRevisions, refreshPointers } from './revisions.ts';
import { difference, lockParts, readParts, readRevisions, writeParts, writeRevisions, type PartData, type PartEdit, type RevisionData, type RevisionEdit } from './store.ts';
import { checkReferences, isPartValue, planValues, splitAttrs } from './values.ts';

type Change = Input<'bulkPreview'>['body'];
type Skip = keyof Output<'bulkPreview'>['skippedBy'];
interface Row { part: PartData; revision: RevisionData; next: Partial<PartData>; values: Partial<RevisionData>; before: Attrs; after: Record<string, AttrValue | null> }
interface Plan { total: number; direct: Row[]; renew: Row[]; skipped: Map<Skip, number>; errors: { partId: number; fields: Field[] }[] }
const LIMIT = 50_000;
const invalid = (path: string, code: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code, message: { de, en } }] });

/** Prüft, was für alle Teile gleich ist, bevor es an die einzelnen geht. */
async function checkChange(ctx: Ctx, change: Change): Promise<AttrPatch> {
  const { config, actor } = ctx, set = change.set ?? {}, { defs } = lookup(config);
  if (!Object.keys(set).length && !change.usage && change.areaId === undefined) throw invalid('set', 'required', 'Bitte mindestens eine Angabe ändern.', 'Please change at least one value.');
  const given = Object.fromEntries(Object.entries(set).filter(([, v]) => !isEmpty(v))) as Attrs;
  const errors = [...checkPatch(config, set, actor.roles), ...Object.keys(given).flatMap((key): Field[] => { const def = defs.get(key); return def?.isUnique ? [{ path: key, code: 'duplicate', message: { de: `${def.label.de} ist je Bauteil verschieden und lässt sich nicht für viele setzen.`, en: `${def.label.en ?? def.label.de} is unique for each part and cannot be set for many.` } }] : []; })];
  if (!errors.length) errors.push(...await checkReferences(ctx, given));
  if (errors.length) throw new ProblemError('validation', { fields: errors });
  if (change.areaId !== undefined) {
    const area = config.areas.find(a => a.id === change.areaId);
    if (!area || !canSee(actor, area.id)) throw invalid('areaId', 'not_found', 'Diesen Bereich gibt es nicht.', 'This area does not exist.');
    if (!area.active) throw invalid('areaId', 'inactive', 'Dieser Bereich ist stillgelegt.', 'This area is no longer in use.');
    demand(actor, 'part.edit', area.id);
  }
  return set;
}

/** Teile der Auswahl, jedes einmal, mit seiner neuesten Revision */
async function resolve(ctx: Ctx, { selection }: Change): Promise<number[]> {
  const ids = selection.revisionIds ?? (selection.query ? [...ctx.parts.match(selection.query, ctx.actor)] : []);
  if (ids.length > LIMIT) throw new ProblemError('too_large', { text: { de: `Höchstens ${LIMIT} Teile auf einmal. Bitte die Auswahl eingrenzen.`, en: `At most ${LIMIT} parts at once. Please narrow the selection.` } });
  return (await ctx.db.query<{ id: number }>('select distinct p.latest_revision_id as id from part_revision r join part p on p.id = r.part_id where r.id = any($1::bigint[]) order by 1', [ids])).map(r => r.id);
}

function planRows(ctx: Ctx, change: Change, set: AttrPatch, parts: ReadonlyMap<number, PartData>, revisions: ReadonlyMap<number, RevisionData>): Plan {
  const { config, actor } = ctx, out: Plan = { total: 0, direct: [], renew: [], skipped: new Map(), errors: [] };
  const skip = (why: Skip) => { out.skipped.set(why, (out.skipped.get(why) ?? 0) + 1); };
  const may = new Map<number, boolean>(), mayEdit = (area: number) => { if (!may.has(area)) may.set(area, canSee(actor, area) && actor.can('part.edit', area)); return may.get(area)!; };
  for (const revision of revisions.values()) {
    const part = parts.get(revision.partId);
    if (!part) continue;
    out.total++;
    if (!mayEdit(part.areaId)) { skip('forbidden'); continue; }
    if (part.mergedInto !== null) { skip('locked'); continue; }
    const base = { config, roles: actor.roles, part, patch: set };
    let plan = planValues({ ...base, revision }), renew = false;
    if (plan.errors.length && plan.locked) {
      // Gesperrt ist die Revision oder ein Wert am Bauteil selbst. Beim zweiten hilft auch keine neue Revision.
      if (plan.errors.some(e => isPartValue(config, e.path, part.attrs))) { skip('locked'); continue; }
      if (revision.state === 'in_review') { skip('in_review'); continue; }
      if (change.onReleased === 'skip' || revision.state === 'withdrawn') { skip('locked'); continue; }
      plan = planValues({ ...base, revision: { ...revision, state: 'in_work' } }); renew = true;
    }
    if (plan.errors.length) { skip('invalid'); if (out.errors.length < 100) out.errors.push({ partId: part.id, fields: plan.errors }); continue; }
    const next: Partial<PartData> = { ...(Object.keys(set).length && { attrs: plan.part }), ...(change.usage && { usage: change.usage }), ...(change.areaId !== undefined && { areaId: change.areaId }) };
    const values: Partial<RevisionData> = Object.keys(set).length ? { attrs: plan.revision, name: plan.name, names: plan.names } : {};
    const a = difference(part as unknown as Record<string, unknown>, next), b = difference(revision as unknown as Record<string, unknown>, values);
    if (!a && !b) { skip('unchanged'); continue; }
    const flat = (side: 'before' | 'after') => { const p = a?.[side] ?? {}, r = b?.[side] ?? {}; return { ...p['attrs'] as Attrs, ...r['attrs'] as Attrs, ...('usage' in p && { $usage: p['usage'] as string }), ...('areaId' in p && { $area: p['areaId'] as number }), ...('name' in r && { $name: r['name'] as string }) }; };
    (renew ? out.renew : out.direct).push({ part, revision, next, values, before: flat('before'), after: flat('after') });
  }
  return out;
}

/** Abdruck aller betroffenen Stände. Er ändert sich mit jeder Änderung an einem der Teile und mit jeder neuen Konfiguration. */
async function printOf(ctx: Ctx, revisionIds: readonly number[]): Promise<string> {
  const [row] = await ctx.db.query<{ print: string | null }>("select md5(string_agg(concat_ws(':', p.id, p.version, p.area_id, p.latest_revision_id, r.version, r.state), ',' order by p.id)) as print from part_revision x join part p on p.id = x.part_id join part_revision r on r.id = p.latest_revision_id where x.id = any($1::bigint[])", [revisionIds]);
  return `${ctx.config.release}:${row?.print ?? ''}`;
}

export async function bulkPreview(ctx: Ctx, { body }: Input<'bulkPreview'>): Promise<Output<'bulkPreview'>> {
  const set = await checkChange(ctx, body), ids = await resolve(ctx, body), revisions = await readRevisions(ctx.db, ids), parts = await readParts(ctx.db, [...revisions.values()].map(r => r.partId));
  const plan = planRows(ctx, body, set, parts, revisions), [saved] = await ctx.db.query<{ id: string }>('insert into bulk_change (user_id, input, revision_ids, print) values ($1, $2::jsonb, $3::bigint[], $4) returning id', [ctx.actor.id, JSON.stringify(body), ids, await printOf(ctx, ids)]);
  const samples = [...plan.renew.slice(0, 5), ...plan.direct].slice(0, 10), rows = new Map(ctx.parts.rows(samples.map(s => s.revision.id), [], ctx.actor).map(r => [r.revisionId, r]));
  return {
    token: saved!.id, total: plan.total, direct: plan.direct.length, newRevisions: plan.renew.length, skipped: [...plan.skipped.values()].reduce((a, b) => a + b, 0), skippedBy: Object.fromEntries(plan.skipped), errors: plan.errors,
    samples: samples.flatMap(s => { const part = rows.get(s.revision.id); return part ? [{ part, before: s.before, after: s.after }] : []; }),
  };
}

interface Saved { input: Change; ids: number[]; print: string; request: string | null; change: number | null; executed: string | null; undone: string | null }
async function open(ctx: Ctx, token: string): Promise<Saved> {
  const uuid = /^[0-9a-f-]{36}$/i.test(token) ? token : null;
  const [row] = uuid ? await ctx.db.query<Saved>('select input, revision_ids as ids, print, request_id as request, change_id as change, executed_at as executed, undone_at as undone from bulk_change where id = $1::uuid and user_id = $2 for update', [uuid, ctx.actor.id]) : [];
  if (!row) throw new ProblemError('not_found', { text: { de: 'Diese Vorschau gibt es nicht mehr. Bitte neu öffnen.', en: 'This preview is no longer available. Please open it again.' } });
  return row;
}

export async function bulkExecute(ctx: Ctx, { body }: Input<'bulkExecute'>): Promise<Output<'bulkExecute'>> {
  const { db } = ctx, saved = await open(ctx, body.token), change = saved.input;
  if (saved.executed) throw new ProblemError('conflict', { text: { de: 'Diese Massenänderung ist schon ausgeführt.', en: 'This bulk change has already been executed.' } });
  const set = await checkChange(ctx, change), partIds = (await db.query<{ id: number }>('select distinct part_id as id from part_revision where id = any($1::bigint[])', [saved.ids])).map(r => r.id);
  const parts = await lockParts(db, partIds);
  if (await printOf(ctx, saved.ids) !== saved.print) throw new ProblemError('conflict', { text: { de: 'Seit der Vorschau hat sich etwas geändert. Bitte die Vorschau neu öffnen.', en: 'Something has changed since the preview. Please open the preview again.' } });
  const plan = planRows(ctx, change, set, parts, await readRevisions(db, saved.ids));

  let changeId: number | undefined;
  const title = change.changeTitle?.trim() || `Massenänderung vom ${ctx.now.toISOString().slice(0, 10).split('-').reverse().join('.')}`, edits: RevisionEdit[] = plan.direct.map(r => ({ row: r.revision, next: r.values }));
  if (plan.renew.length) {
    changeId = await createChange(ctx, title, plan.renew[0]!.part.areaId);
    const made = await createRevisions(ctx, plan.renew.map(r => ({ fromRevisionId: r.revision.id, reason: title, changeId }))), fresh = await readRevisions(db, made.map(m => m.toRevisionId));
    plan.renew.forEach((r, i) => edits.push({ row: fresh.get(made[i]!.toRevisionId)!, next: r.values }));
  }
  const options = { note: title, changeId };
  await writeRevisions(ctx, edits, options);
  await writeParts(ctx, [...plan.direct, ...plan.renew].map((r): PartEdit => ({ row: r.part, next: r.next })), options);
  await db.query('update bulk_change set executed_at = now(), request_id = $2::uuid, change_id = $3 where id = $1::uuid', [body.token, ctx.requestId, changeId ?? null]);
  return { changed: plan.direct.length, newRevisions: plan.renew.length, ...(changeId && { changeId }), undoToken: body.token };
}

/** Bündelt neue Revisionen in einer Änderung im Entwurf. */
export async function createChange(ctx: Ctx, title: string, areaId: number): Promise<number> {
  demand(ctx.actor, 'change.edit', areaId);
  const [number] = await nextNumbers(ctx.db, 'change', 1, ctx.now), [row] = await ctx.db.query<{ id: number }>('insert into change_order (number, title, area_id, owner_id, created_by) values ($1, $2, $3, $4, $4) returning id', [number, title, areaId, ctx.actor.id]);
  await record(ctx.db, { actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'change', objectId: row!.id, action: 'created', changeId: row!.id, after: { number, title, areaId } });
  return row!.id;
}

interface Logged { type: 'part' | 'revision'; id: number; part: number; action: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Setzt zurück, was die Massenänderung bewirkt hat. Was seitdem anders geändert wurde, bleibt stehen und zählt als `skipped`.
 * Neue Revisionen verschwinden wieder, wenn niemand an ihnen weitergearbeitet hat.
 */
export async function bulkUndo(ctx: Ctx, { body }: Input<'bulkUndo'>): Promise<Output<'bulkUndo'>> {
  const { db, config, actor, requestId } = ctx, saved = await open(ctx, body.token), { defs } = lookup(config);
  if (!saved.executed || saved.undone) throw new ProblemError('conflict', { text: saved.undone ? { de: 'Diese Massenänderung ist schon zurückgenommen.', en: 'This bulk change has already been undone.' } : { de: 'Diese Massenänderung ist noch nicht ausgeführt.', en: 'This bulk change has not been executed yet.' } });
  const log = await db.query<Logged>("select object_type as type, object_id::bigint as id, part_id as part, action, before, after from event where request_id = $1::uuid and object_type in ('part', 'revision') order by id", [saved.request]);
  const parts = await lockParts(db, [...new Set(log.map(e => e.part))]), revisions = await readRevisions(db, [...new Set(log.filter(e => e.type === 'revision').map(e => e.id))]);
  const created = new Set(log.filter(e => e.type === 'revision' && e.action === 'created').map(e => e.id)), skipped = new Set<number>();

  // Neue Revisionen: unberührt heißt, dass kein anderer Aufruf sie im Protokoll hat und der Stand noch der von damals ist
  const touched = new Set((await db.query<{ id: number }>("select distinct object_id::bigint as id from event where object_type = 'revision' and object_id = any($1::text[]) and request_id is distinct from $2::uuid", [[...created].map(String), saved.request])).map(r => r.id));
  const writes = new Map<number, number>();
  for (const e of log) if (e.type === 'revision' && e.action === 'changed') writes.set(e.id, (writes.get(e.id) ?? 1) + 1);
  const gone = [...created].filter(id => { const r = revisions.get(id); return r && r.state === 'in_work' && !touched.has(id) && r.version === (writes.get(id) ?? 1); });
  for (const id of created) if (!gone.includes(id)) { const r = revisions.get(id); if (r) skipped.add(r.partId); }

  const partEdits: PartEdit[] = [], revisionEdits: RevisionEdit[] = [];
  for (const e of log) {
    const part = parts.get(e.part);
    if (e.action !== 'changed' || !e.before || !e.after || created.has(e.id) && e.type === 'revision') continue;
    const row = e.type === 'part' ? part : revisions.get(e.id);
    if (!part || !row || skipped.has(e.part)) continue;
    const now = row as unknown as Record<string, unknown>, next: Record<string, unknown> = {};
    let complete = actor.can('part.edit', part.areaId) && part.mergedInto === null;
    const free = e.type === 'part' || (row as RevisionData).state === 'in_work';
    for (const [key, was] of Object.entries(e.before)) {
      if (key === 'attrs' || key === 'names') {
        const target: Record<string, unknown> = { ...now[key] as Attrs }, given = e.after[key] as Attrs;
        for (const [k, v] of Object.entries(was as Attrs)) {
          if (defs.get(k)?.dataType === 'computed') continue;   // folgt gleich aus den anderen Werten
          const locked = key === 'names' ? !free : !free && !defs.get(k)?.editableAfterRelease || e.type === 'part' && part.everReleased && !defs.get(k)?.editableAfterRelease;
          if (locked || !same(Object.hasOwn(target, k) ? target[k] : null, given[k])) { complete = false; continue; }
          if (v === null) delete target[k]; else target[k] = v;
        }
        next[key] = target;
      } else if (same(now[key], e.after[key]) && (free || key !== 'name')) next[key] = was; else complete = false;
    }
    if (!complete) { skipped.add(e.part); continue; }
    if (e.type === 'part') partEdits.push({ row: part, next }); else revisionEdits.push({ row: row as RevisionData, next });
  }
  // Beide Ebenen eines Teils gehen zusammen zurück oder gar nicht
  const keep = <T extends { row: { id: number } }>(list: T[], partOf: (e: T) => number) => list.filter(e => !skipped.has(partOf(e))), finalParts = keep(partEdits, e => e.row.id), attrsOf = new Map(finalParts.map(e => [e.row.id, e.next.attrs]));
  const finalRevisions = keep(revisionEdits, e => e.row.partId).map(e => {
    if (!e.next.attrs) return e;
    const part = parts.get(e.row.partId)!, own = attrsOf.get(part.id) ?? part.attrs, all = { ...own, ...e.next.attrs };
    return { ...e, next: { ...e.next, attrs: splitAttrs(config, e.row.state === 'in_work' ? normalizeAttrs(config, part.classKey, all) : computeAttrs(config, part.classKey, all), own).revision } };
  });
  await writeParts(ctx, finalParts, { action: 'reverted', note: 'Massenänderung zurückgenommen' });
  await writeRevisions(ctx, finalRevisions, { action: 'reverted', note: 'Massenänderung zurückgenommen' });
  if (gone.length) {
    await dropModelStates(ctx, gone);
    await db.query('delete from change_item where to_revision_id = any($1::bigint[])', [gone]);
    const partIds = gone.map(id => revisions.get(id)!.partId);
    await db.query("update part p set latest_revision_id = (select id from part_revision r where r.part_id = p.id and r.id <> all($2::bigint[]) order by (r.state = 'withdrawn' and r.released_at is null), r.seq desc limit 1) where id = any($1::bigint[])", [partIds, gone]);
    await db.query('delete from part_revision where id = any($1::bigint[])', [gone]);
    await refreshPointers(db, partIds);
    await recordAll(db, gone.map(id => ({ actorId: actor.id, requestId, objectType: 'revision', objectId: id, partId: revisions.get(id)!.partId, action: 'deleted', before: { code: revisions.get(id)!.code }, note: 'Massenänderung zurückgenommen' })));
  }
  if (saved.change) {
    const closed = await db.query<{ id: number }>("update change_order set state = 'cancelled', closed_at = now(), version = version + 1 where id = $1 and state = 'draft' and not exists (select 1 from change_item where change_id = $1) returning id", [saved.change]);
    if (closed.length) await record(db, { actorId: actor.id, requestId, objectType: 'change', objectId: saved.change, action: 'cancelled', changeId: saved.change, note: 'Massenänderung zurückgenommen' });
  }
  await db.query('update bulk_change set undone_at = now() where id = $1::uuid', [body.token]);
  return { changed: new Set([...finalParts.map(e => e.row.id), ...finalRevisions.map(e => e.row.partId)]).size, newRevisions: gone.length, skipped: skipped.size };
}
