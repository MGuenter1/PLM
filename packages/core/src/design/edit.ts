// Design-BOM von Hand: Modelle anlegen, Positionen ändern mit Rückgängig, Bauteile verknüpfen, reservieren.
import type { Design, DesignOp, Input, Output } from '@plm/contracts';
import { demand } from '../access/actor.ts';
import { ProblemError, type Text } from '../problem.ts';
import { record, recordAll } from '../record.ts';
import type { Ctx, Db } from '../runtime.ts';
import { askThumbnails } from './thumbnail.ts';
import { designNumbersFor } from './number.ts';
import { designHead, readDesign, type DesignHead } from './read.ts';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const wrong = (path: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code: 'invalid', message: { de, en } }] });
const locked = (de: string, en: string) => new ProblemError('locked', { text: { de, en } });

/** Hat jemand anderes das Modell reserviert, darf es niemand sonst ändern. */
export async function checkReserved(ctx: Pick<Ctx, 'db' | 'actor'>, d: Pick<DesignHead, 'reservedBy' | 'number'>): Promise<void> {
  if (d.reservedBy === null || d.reservedBy === ctx.actor.id) return;
  const [user] = await ctx.db.query<{ name: string }>('select display_name as name from app_user where id = $1', [d.reservedBy]);
  throw locked(`${user?.name ?? 'Jemand anderes'} hat ${d.number} reserviert und arbeitet daran.`, `${user?.name ?? 'Someone else'} has reserved ${d.number} and is working on it.`);
}

export async function createDesign(ctx: Ctx, { body }: Input<'designCreate'>): Promise<Design> {
  const { db, actor, requestId } = ctx, name = body.name.trim();
  if (!name) throw wrong('name', 'Der Name fehlt.', 'The name is missing.');
  demand(actor, 'design.edit', body.areaId);
  let part: { number: string; area: number; revision: number; code: string; open: boolean; model: string | null; modelArea: number | null } | undefined;
  if (body.partId !== undefined) {
    [part] = await db.query(`select p.number, p.area_id as area, r.id as revision, r.code, r.state = 'in_work' as open, m.number as model, m.area_id as "modelArea"
      from part p join part_revision r on r.id = p.latest_revision_id left join lateral (select d.number, d.area_id from part_design pd join design d on d.id = pd.design_id where pd.part_id = p.id and pd.role = 'primary' limit 1) m on true where p.id = $1 for update of p`, [body.partId]);
    if (!part || (actor.visibleAreas !== 'all' && !actor.visibleAreas.has(part.area))) throw new ProblemError('not_found');
    if (part.model) { const model = part.modelArea !== null && actor.visibleAreas !== 'all' && !actor.visibleAreas.has(part.modelArea) ? '' : ` ${part.model}`; throw new ProblemError('duplicate', { text: { de: `Das Bauteil ${part.number} hat schon ein 3D-Modell${model && `:${model}`}.`, en: `Part ${part.number} already has a 3D model${model && `:${model}`}.` } }); }
  }
  const [number] = await designNumbersFor(db, [part?.number ?? null], ctx.now);
  const [d] = await db.query<{ id: number }>('insert into design (number, name, kind, area_id, created_by) values ($1, $2, $3, $4, $5) returning id', [number, name, body.kind, body.areaId, actor.id]);
  const [r] = await db.query<{ id: number }>("insert into design_revision (design_id, code, iteration, state, created_by) values ($1, $2, 1, 'in_work', $3) returning id", [d!.id, part?.open ? part.code : 'A', actor.id]);
  await db.query('update design set latest_revision_id = $2 where id = $1', [d!.id, r!.id]);
  if (part) {
    await db.query("insert into part_design (part_id, design_id, role) values ($1, $2, 'primary')", [body.partId, d!.id]);
    // Eine gesperrte Revision bekommt nachträglich kein Modell, die nächste nimmt es dann mit
    if (part.open) await db.query('insert into revision_design (revision_id, design_revision_id) values ($1, $2)', [part.revision, r!.id]);
  }
  await record(db, { actorId: actor.id, requestId, objectType: 'design', objectId: d!.id, ...(body.partId !== undefined && { partId: body.partId }), action: 'created', after: { number, name, kind: body.kind } });
  return readDesign(ctx, d!.id);
}

// ---------- Positionen ----------
interface Position { uid: string; design: number; name: string; transform: number[]; reference: boolean; source: string | null }
interface Sheet { id: number; design: DesignHead; version: number; before: Map<string, Position & { sort: number }>; list: Position[]; changed: boolean }

async function openSheet(ctx: Ctx, revisionId: number, path: string): Promise<Sheet> {
  const [r] = await ctx.db.query<{ design: number; state: string; version: number; pending: boolean }>('select design_id as design, state, version, pending from design_revision where id = $1', [revisionId]);
  if (!r) throw new ProblemError('not_found');
  const design = await designHead(ctx, r.design, true);
  demand(ctx.actor, 'design.edit', design.areaId);
  if (design.kind !== 'assembly') throw wrong(path, `${design.number} ist ein Einzelteil und kann keine Positionen enthalten.`, `${design.number} is a single part and cannot contain positions.`);
  if (r.pending) throw locked('Dieser Import ist noch nicht bestätigt.', 'This import has not been confirmed yet.');
  if (r.state !== 'in_work') throw new ProblemError('locked');
  if (design.latestRevisionId !== revisionId) throw locked('Von diesem Modell gibt es schon einen neueren Stand.', 'There is already a newer version of this model.');
  await checkReserved(ctx, design);
  const [now] = await ctx.db.query<{ version: number }>('select version from design_revision where id = $1', [revisionId]);
  const rows = await ctx.db.query<Position & { sort: number }>('select position_uid as uid, child_design_id as design, name, transform, is_reference as reference, source_ref as source, sort from design_position where parent_revision_id = $1 order by sort, id', [revisionId]);
  return { id: revisionId, design, version: now!.version, before: new Map(rows.map(p => [p.uid, p])), list: rows.map(({ sort: _, ...p }) => p), changed: false };
}

async function save(db: Db, s: Sheet): Promise<{ added: number; removed: number; updated: number }> {
  const now = new Set(s.list.map(p => p.uid)), gone = [...s.before.keys()].filter(uid => !now.has(uid)), same = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);
  const rows = s.list.map((p, sort) => ({ ...p, sort })), added = rows.filter(p => !s.before.has(p.uid));
  const updated = rows.filter(p => { const b = s.before.get(p.uid); return b && (b.sort !== p.sort || b.design !== p.design || b.name !== p.name || b.reference !== p.reference || !same(b.transform, p.transform)); });
  if (gone.length) await db.query('delete from design_position where parent_revision_id = $1 and position_uid = any($2::uuid[])', [s.id, gone]);
  if (updated.length) await db.query(
    `update design_position p set child_design_id = w.design, name = w.name, transform = array(select v::float8 from jsonb_array_elements_text(w.transform) with ordinality t(v, n) order by n), is_reference = w.reference, sort = w.sort
     from jsonb_to_recordset($2::jsonb) as w(uid uuid, design bigint, name text, transform jsonb, reference boolean, sort int) where p.parent_revision_id = $1 and p.position_uid = w.uid`, [s.id, JSON.stringify(updated)]);
  await insertPositions(db, added.map(p => ({ ...p, parent: s.id })));
  await db.query('update design_revision set version = version + 1, thumbnail_sha256 = null where id = $1', [s.id]);
  return { added: added.length, removed: gone.length, updated: updated.length };
}
export async function insertPositions(db: Db, rows: (Position & { parent: number; sort: number; fixed?: number | null })[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 5000) await db.query(
    `insert into design_position (parent_revision_id, position_uid, source_ref, name, child_design_id, child_revision_id, transform, is_reference, sort)
     select w.parent, w.uid, w.source, w.name, w.design, w.fixed, array(select v::float8 from jsonb_array_elements_text(w.transform) with ordinality t(v, n) order by n), w.reference, w.sort
     from jsonb_to_recordset($1::jsonb) as w(parent bigint, uid uuid, source text, name text, design bigint, fixed bigint, transform jsonb, reference boolean, sort int)`, [JSON.stringify(rows.slice(i, i + 5000))]);
}

/** Enthält eines dieser Modelle in seinem neuesten Stand sich selbst? */
async function checkCycle(db: Db, designs: number[]): Promise<void> {
  const [hit] = await db.query(
    `with recursive below(root, design) as (
       select d.id, p.child_design_id from design d join design_position p on p.parent_revision_id = d.latest_revision_id where d.id = any($1::bigint[])
       union select b.root, p.child_design_id from below b join design d on d.id = b.design join design_position p on p.parent_revision_id = d.latest_revision_id where b.design <> b.root)
     select 1 from below where root = design limit 1`, [designs]);
  if (hit) throw new ProblemError('cycle');
}

class DryRun extends Error {}
/** Ändert Positionen im Modellstand in Arbeit. Liefert die Schritte, die alles wieder zurücknehmen. */
export async function editDesign(ctx: Ctx, { id, body }: Input<'designEdit'>): Promise<Output<'designEdit'>> {
  const sheets = new Map<number, Sheet>(), known = new Map<number, { name: string; number: string }>(), undo: DesignOp[] = [];
  const sheet = async (revisionId: number, path: string) => sheets.get(revisionId) ?? sheets.set(revisionId, await openSheet(ctx, revisionId, path)).get(revisionId)!;
  const child = async (designId: number, path: string) => {
    if (!known.has(designId)) known.set(designId, await designHead(ctx, designId).catch(() => { throw wrong(path, 'Dieses Modell gibt es nicht.', 'This model does not exist.'); }));
    return known.get(designId)!;
  };
  const own = await sheet(id, 'ops');
  if (own.version !== body.version) throw new ProblemError('conflict', { current: { version: own.version } });

  for (const [n, op] of body.ops.entries()) {
    const path = `ops.${n}`, place = (list: Position[], sort: number | undefined) => Math.min(sort ?? list.length, list.length);
    if ('transform' in op && op.transform && !op.transform.every(Number.isFinite)) throw wrong(`${path}.transform`, 'Die Lage ist ungültig.', 'The placement is invalid.');
    const find = (s: Sheet, uid: string) => { const at = s.list.findIndex(p => p.uid === uid); if (at < 0) throw new ProblemError('conflict', { text: { de: 'Diese Position gibt es nicht mehr. Bitte neu laden.', en: 'This position no longer exists. Please reload.' } }); return at; };
    if (op.op === 'add') {
      const model = await child(op.designId, `${path}.designId`), uid = op.positionUid?.toLowerCase() ?? crypto.randomUUID();
      if (own.list.some(p => p.uid === uid)) throw wrong(`${path}.positionUid`, 'Diese Position gibt es schon.', 'This position already exists.');
      own.list.splice(place(own.list, op.sort), 0, { uid, design: op.designId, name: op.name?.trim() || `${model.name}:${own.list.filter(p => p.design === op.designId).length + 1}`, transform: op.transform ?? IDENTITY, reference: op.reference ?? false, source: null });
      own.changed = true;
      undo.push({ op: 'remove', positionUid: uid });
    } else if (op.op === 'remove') {
      const at = find(own, op.positionUid), [p] = own.list.splice(at, 1);
      own.changed = true;
      undo.push({ op: 'add', positionUid: p!.uid, designId: p!.design, name: p!.name, transform: p!.transform, reference: p!.reference, sort: at });
    } else if (op.op === 'update') {
      const at = find(own, op.positionUid), old = own.list[at]!, next = { ...old }, back: Extract<DesignOp, { op: 'update' }> = { op: 'update', positionUid: old.uid };
      if (op.designId !== undefined && op.designId !== old.design) {
        const model = await child(op.designId, `${path}.designId`), before = await child(old.design, `${path}.designId`);
        next.design = op.designId; back.designId = old.design;
        // Der Name folgt dem Modell, wenn ihn niemand selbst vergeben hat
        if (op.name === undefined && old.name.startsWith(before.name)) next.name = model.name + old.name.slice(before.name.length);
      }
      if (op.name !== undefined) { if (!op.name.trim()) throw wrong(`${path}.name`, 'Der Name fehlt.', 'The name is missing.'); next.name = op.name.trim(); }
      if (next.name !== old.name) back.name = old.name;
      if (op.transform) { next.transform = op.transform; back.transform = old.transform; }
      if (op.reference !== undefined && op.reference !== old.reference) { next.reference = op.reference; back.reference = old.reference; }
      own.list[at] = next;
      if (op.sort !== undefined && op.sort !== at) { own.list.splice(at, 1); own.list.splice(place(own.list, op.sort), 0, next); back.sort = at; }
      own.changed = true;
      undo.push(back);
    } else {
      const from = await sheet(op.fromDesignRevisionId ?? id, `${path}.fromDesignRevisionId`), to = await sheet(op.toDesignRevisionId, `${path}.toDesignRevisionId`), at = find(from, op.positionUid), p = from.list[at]!;
      if (from !== to && to.list.some(x => x.uid === p.uid)) throw wrong(`${path}.positionUid`, 'Diese Position gibt es dort schon.', 'This position already exists there.');
      from.list.splice(at, 1);
      to.list.splice(place(to.list, op.sort), 0, { ...p, transform: op.transform ?? p.transform });
      from.changed = to.changed = true;
      undo.push({ op: 'move', positionUid: p.uid, toDesignRevisionId: from.id, ...(to.id !== id && { fromDesignRevisionId: to.id }), transform: p.transform, sort: at });
    }
  }

  const changed = [...sheets.values()].filter(s => s.changed);
  const write = async (db: Db) => {
    const counts = new Map<Sheet, Awaited<ReturnType<typeof save>>>();
    for (const s of changed) counts.set(s, await save(db, s));
    await checkCycle(db, changed.map(s => s.design.id));
    if (body.dryRun) throw new DryRun();
    await recordAll(db, changed.map(s => ({ actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'design_revision', objectId: s.id, ...(s.design.partId !== null && { partId: s.design.partId }), action: 'edited', after: counts.get(s) })));
    await askThumbnails(db, changed.map(s => s.id), ctx.actor.id, false);
  };
  try { await ctx.db.tx(write); } catch (error) { if (!(error instanceof DryRun)) throw error; }
  return { version: own.version + (body.dryRun || !own.changed ? 0 : 1), undo: undo.reverse() };
}

// ---------- Bauteile, Reservierung ----------
export async function setParts(ctx: Ctx, { id, body }: Input<'designParts'>): Promise<Design> {
  const { db, actor, requestId } = ctx, d = await designHead(ctx, id, true);
  demand(actor, 'design.edit', d.areaId);
  await checkReserved(ctx, d);
  if (d.version !== body.version) throw new ProblemError('conflict', { current: await readDesign(ctx, id) });
  const ids = body.parts.map(p => p.partId);
  if (new Set(ids).size !== ids.length) throw wrong('parts', 'Ein Bauteil ist doppelt angegeben.', 'A part is listed twice.');
  await linkParts(ctx, [{ design: id, state: d.latestRevisionId, parts: body.parts }], true);
  await db.query('update design set version = version + 1 where id = $1', [id]);
  await record(db, { actorId: actor.id, requestId, objectType: 'design', objectId: id, action: 'parts', after: body.parts });
  return readDesign(ctx, id);
}

/**
 * Verknüpft Modelle mit Bauteilen und den Modellstand mit deren Revision in Arbeit. Mit `exact` fallen alle anderen Bauteile weg.
 * Gesperrte Revisionen behalten ihr Modell, sie sind Geschichte.
 */
export async function linkParts(ctx: Pick<Ctx, 'db' | 'actor' | 'requestId'>, links: { design: number; state: number; parts: { partId: number; role: 'primary' | 'alternative' | 'simplified' }[] }[], exact = false): Promise<void> {
  const { db, actor, requestId } = ctx, designs = links.map(l => l.design), wanted = links.flatMap(l => l.parts.map(p => ({ ...p, design: l.design, state: l.state })));
  const parts = new Map((await db.query<{ id: number; number: string; area: number; open: number | null; model: number | null }>(
    `select p.id, p.number, p.area_id as area, (select r.id from part_revision r where r.id = p.latest_revision_id and r.state = 'in_work') as open, (select pd.design_id from part_design pd where pd.part_id = p.id and pd.role = 'primary') as model
     from part p where p.id = any($1::bigint[]) order by p.id for update of p`, [wanted.map(w => w.partId)])).map(p => [p.id, p]));
  const text = (de: string, en: string): Text => ({ de, en });
  for (const [i, w] of wanted.entries()) {
    const p = parts.get(w.partId);
    if (!p || (actor.visibleAreas !== 'all' && !actor.visibleAreas.has(p.area))) throw wrong(`parts.${i}.partId`, 'Dieses Bauteil gibt es nicht.', 'This part does not exist.');
    if (w.role === 'primary' && p.model !== null && p.model !== w.design) throw new ProblemError('duplicate', { text: text(`Das Bauteil ${p.number} hat schon ein anderes 3D-Modell. Dieses Modell geht nur als Alternative oder vereinfacht.`, `Part ${p.number} already has a different 3D model. This model can only be added as alternative or simplified.`) });
  }
  const old = exact ? await db.query<{ design: number; part: number }>('select design_id as design, part_id as part from part_design where design_id = any($1::bigint[])', [designs]) : [];
  const gone = old.filter(o => !wanted.some(w => w.design === o.design && w.partId === o.part));
  for (const g of gone) {
    await db.query(`delete from revision_design rd using part_revision r, design_revision dr where r.id = rd.revision_id and dr.id = rd.design_revision_id and r.part_id = $1 and dr.design_id = $2 and r.state = 'in_work'`, [g.part, g.design]);
    await db.query('delete from part_design where part_id = $1 and design_id = $2', [g.part, g.design]);
  }
  const rows = JSON.stringify(wanted.map(w => ({ ...w, revision: parts.get(w.partId)!.open })));
  await db.query(`insert into part_design (part_id, design_id, role) select w."partId", w.design, w.role from jsonb_to_recordset($1::jsonb) as w("partId" bigint, design bigint, role text) on conflict (part_id, design_id) do update set role = excluded.role`, [rows]);
  await db.query(
    `delete from revision_design rd using jsonb_to_recordset($1::jsonb) as w(revision bigint, design bigint, state bigint), design_revision dr where rd.revision_id = w.revision and dr.id = rd.design_revision_id and dr.design_id = w.design and dr.id <> w.state`, [rows]);
  await db.query('insert into revision_design (revision_id, design_revision_id) select w.revision, w.state from jsonb_to_recordset($1::jsonb) as w(revision bigint, state bigint) where w.revision is not null on conflict do nothing', [rows]);
  await recordAll(db, [...gone.map(g => ({ part: g.part, design: g.design, action: 'model_removed' })), ...wanted.map(w => ({ part: w.partId, design: w.design, action: 'model_linked' }))].map(e => ({ actorId: actor.id, requestId, objectType: 'part', objectId: e.part, partId: e.part, action: e.action, after: { designId: e.design } })));
}

export async function reserveDesign(ctx: Ctx, { id, body }: Input<'designReserve'>): Promise<Output<'designReserve'>> {
  const d = await designHead(ctx, id, true), { db, actor, requestId } = ctx;
  demand(actor, 'design.edit', d.areaId);
  // Wer das System betreut, löst eine vergessene Reservierung
  if (body.reserve || !actor.can('system.operate')) await checkReserved(ctx, d);
  const reservedBy = body.reserve ? actor.id : null;
  if (reservedBy !== d.reservedBy) {
    await db.query('update design set reserved_by = $2::bigint, reserved_at = case when $2::bigint is null then null else now() end where id = $1', [id, reservedBy]);
    await record(db, { actorId: actor.id, requestId, objectType: 'design', objectId: id, ...(d.partId !== null && { partId: d.partId }), action: body.reserve ? 'reserved' : 'unreserved' });
  }
  return { reservedBy };
}
