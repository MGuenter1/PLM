// Modellstände folgen den Revisionen der Bauteile: neue Revision, Statuswechsel, Rückgängig. Aufgerufen von AP4 in derselben Transaktion.
import { ProblemError } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Ctx, Db, RecordEntry } from '../runtime.ts';

type Context = Pick<Ctx, 'db' | 'actor' | 'requestId'>;
type State = 'in_work' | 'in_review' | 'released' | 'superseded' | 'withdrawn';
const isLocked = (s: State) => s === 'released' || s === 'superseded' || s === 'withdrawn';
const json = (rows: unknown[]) => JSON.stringify(rows);
/** Baugruppe ohne Bauteil: reine Gliederung im 3D-Modell. Sie hat keine eigene Revision und folgt der Baugruppe darüber. */
const GROUPING = (d: string) => `${d}.kind = 'assembly' and not exists (select 1 from part_design g where g.design_id = ${d}.id)`;

/** Legt Kopien von Modellständen als neuen Stand in Arbeit an, Positionen behalten ihre Kennung. Gesperrte Gliederungen darunter bekommen ebenfalls einen neuen Stand. */
async function copyStates(ctx: Context, wanted: { design: number; from: number; code: string; part: number | null }[]): Promise<Map<number, number>> {
  const { db, actor, requestId } = ctx, made = new Map<number, number>();
  for (let open = wanted; open.length;) {
    const rows = await db.query<{ id: number; design: number }>(
      `insert into design_revision (design_id, code, iteration, state, file_id, geometry_id, attrs, thumbnail_sha256, created_by)
       select w.design, w.code, 1 + coalesce((select max(x.iteration) from design_revision x where x.design_id = w.design and x.code = w.code), 0), 'in_work', o.file_id, o.geometry_id, o.attrs, o.thumbnail_sha256, $2
       from jsonb_to_recordset($1::jsonb) as w(design bigint, "from" bigint, code text) join design_revision o on o.id = w."from" returning id, design_id as design`, [json(open), actor.id]);
    for (const r of rows) made.set(r.design, r.id);
    const pairs = json(open.map(w => ({ ...w, to: made.get(w.design) })));
    await db.query(
      `insert into design_position (parent_revision_id, position_uid, source_ref, name, child_design_id, transform, is_reference, sort)
       select w."to", p.position_uid, p.source_ref, p.name, p.child_design_id, p.transform, p.is_reference, p.sort from jsonb_to_recordset($1::jsonb) as w("from" bigint, "to" bigint) join design_position p on p.parent_revision_id = w."from"`, [pairs]);
    await db.query('update design d set latest_revision_id = w."to", version = version + 1 from jsonb_to_recordset($1::jsonb) as w(design bigint, "to" bigint) where d.id = w.design', [pairs]);
    await recordAll(db, open.map(w => ({ actorId: actor.id, requestId, objectType: 'design_revision', objectId: made.get(w.design)!, ...(w.part !== null && { partId: w.part }), action: 'opened', after: { from: w.from, code: w.code } })));
    const codeOf = new Map(open.map(w => [made.get(w.design)!, w.code]));
    const below = await db.query<{ parent: number; design: number; from: number }>(
      `select min(p.parent_revision_id) as parent, d.id as design, d.latest_revision_id as "from" from design_position p join design d on d.id = p.child_design_id join design_revision l on l.id = d.latest_revision_id
       where p.parent_revision_id = any($1::bigint[]) and l.state <> 'in_work' and ${GROUPING('d')} group by d.id`, [[...codeOf.keys()]]);
    open = below.filter(b => !made.has(b.design)).map(b => ({ design: b.design, from: b.from, code: codeOf.get(b.parent)!, part: null }));
  }
  return made;
}

/** Alle Gliederungen unter diesen Modellständen, deren neuester Stand noch offen ist */
async function groupingsBelow(db: Db, states: number[]): Promise<number[]> {
  const all = new Set<number>();
  for (let open = states; open.length;) {
    const found = await db.query<{ id: number }>(
      `select distinct d.latest_revision_id as id from design_position p join design d on d.id = p.child_design_id join design_revision l on l.id = d.latest_revision_id
       where p.parent_revision_id = any($1::bigint[]) and not is_locked(l.state) and ${GROUPING('d')}`, [open]);
    open = found.map(f => f.id).filter(id => !all.has(id));
    open.forEach(id => all.add(id));
  }
  return [...all];
}
/** Welche dieser Gliederungen benutzt noch ein anderer offener Modellstand? */
const usedElsewhere = async (db: Db, groupings: number[], own: number[], only?: State): Promise<Set<number>> => new Set((await db.query<{ id: number }>(
  `select distinct d.latest_revision_id as id from design_position p join design d on d.id = p.child_design_id join design_revision q on q.id = p.parent_revision_id
   where d.latest_revision_id = any($1::bigint[]) and q.id <> all($2::bigint[]) and not q.pending and not is_locked(q.state) and ($3::text is null or q.state = $3)`, [groupings, own, only ?? null])).map(r => r.id));

export interface NewState { partId: number; fromRevisionId: number; toRevisionId: number; code: string }
/**
 * Neue Bauteilrevision: legt zu jedem Modell der Vorgängerin einen Stand in Arbeit an und verknüpft ihn.
 * Ist schon einer in Arbeit, etwa weil ein anderes Bauteil dasselbe Modell benutzt oder eine neue 3D-Datei wartet, gilt dieser.
 */
export async function openModelStates(ctx: Context, items: NewState[]): Promise<void> {
  if (!items.length) return;
  const byRevision = new Map(items.map(i => [i.fromRevisionId, i]));
  const links = await ctx.db.query<{ revision: number; from: number; design: number; latest: number; state: State }>(
    `select rd.revision_id as revision, dr.id as "from", d.id as design, l.id as latest, l.state from revision_design rd join design_revision dr on dr.id = rd.design_revision_id join design d on d.id = dr.design_id join design_revision l on l.id = d.latest_revision_id
     where rd.revision_id = any($1::bigint[]) order by d.id, dr.id desc for update of d`, [[...byRevision.keys()]]);
  const target = new Map<number, number>(), wanted = new Map<number, Parameters<typeof copyStates>[1][number]>();
  for (const l of links) {
    if (l.state === 'in_work') target.set(l.design, l.latest);
    else if (!wanted.has(l.design)) { const item = byRevision.get(l.revision)!; wanted.set(l.design, { design: l.design, from: l.from, code: item.code, part: item.partId }); }
  }
  for (const [design, id] of await copyStates(ctx, [...wanted.values()])) target.set(design, id);
  // Ein Modell, das erst nach der Freigabe zum Bauteil kam, war mit der alten Revision nie verknüpft
  await ctx.db.query(
    `insert into revision_design (revision_id, design_revision_id) select w."toRevisionId", l.id from jsonb_to_recordset($1::jsonb) as w("partId" bigint, "fromRevisionId" bigint, "toRevisionId" bigint)
     join part_design pd on pd.part_id = w."partId" join design d on d.id = pd.design_id join design_revision l on l.id = d.latest_revision_id
     where l.state = 'in_work' and not exists (select 1 from revision_design rd join design_revision x on x.id = rd.design_revision_id where rd.revision_id = w."fromRevisionId" and x.design_id = d.id) on conflict do nothing`, [json(items)]);
  await ctx.db.query('insert into revision_design (revision_id, design_revision_id) select w.revision, w.state from jsonb_to_recordset($1::jsonb) as w(revision bigint, state bigint) on conflict do nothing',
    [json(links.map(l => ({ revision: byRevision.get(l.revision)!.toRevisionId, state: target.get(l.design) })))]);
}

/** Gemeinsamer Status eines Modellstands, an dem mehrere Bauteile hängen. Einmal gesperrt, nie wieder offen. */
function commonState(current: State, linked: State[]): State {
  const next = (['released', 'superseded', 'in_review', 'in_work'] as const).find(s => linked.includes(s)) ?? 'withdrawn';
  return isLocked(current) && !isLocked(next) ? current : next;
}

/**
 * Statuswechsel von Bauteilrevisionen: führt ihre Modellstände mit. Vor dem Wechsel der Revisionen selbst aufrufen, bei einer gemeinsamen Freigabe einmal mit allen.
 * Beim Sperren wird festgehalten, welcher Stand jedes Unterteils gilt.
 */
export async function followPartState(ctx: Context, items: { revisionId: number; state: State }[]): Promise<void> {
  if (!items.length) return;
  const { db, actor, requestId } = ctx, next = new Map(items.map(i => [i.revisionId, i.state]));
  const links = await db.query<{ id: number; current: State; revision: number; revisionState: State; part: number }>(
    `select dr.id, dr.state as current, r.id as revision, r.state as "revisionState", r.part_id as part from design_revision dr join revision_design rd on rd.design_revision_id = dr.id join part_revision r on r.id = rd.revision_id
     where dr.id in (select design_revision_id from revision_design where revision_id = any($1::bigint[])) order by dr.id for update of dr`, [[...next.keys()]]);
  const states = new Map<number, { current: State; linked: State[]; part: number }>();
  for (const l of links) (states.get(l.id) ?? states.set(l.id, { current: l.current, linked: [], part: l.part }).get(l.id)!).linked.push(next.get(l.revision) ?? l.revisionState);
  const groups = new Map<State, number[]>(), events: RecordEntry[] = [];
  for (const [id, s] of states) {
    const to = commonState(s.current, s.linked);
    if (to === s.current) continue;
    (groups.get(to) ?? groups.set(to, []).get(to)!).push(id);
    events.push({ actorId: actor.id, requestId, objectType: 'design_revision', objectId: id, partId: s.part, action: 'state', before: { state: s.current }, after: { state: to } });
  }

  for (const [to, own] of groups) {
    const opened = own.filter(id => !isLocked(states.get(id)!.current)), below = opened.length ? await groupingsBelow(db, opened) : [];
    const shared = !below.length || to === 'in_review' ? new Set<number>() : await usedElsewhere(db, below, [...opened, ...below], to === 'in_work' ? 'in_review' : undefined);
    // Zurück in Arbeit oder verworfen: eine Gliederung, die noch jemand anderes braucht, bleibt wie sie ist. Freigegeben wird sie immer, die anderen arbeiten mit einer Kopie weiter.
    const along = to === 'released' ? below : below.filter(id => !shared.has(id)), all = [...own, ...along], freeze = isLocked(to) ? [...opened, ...along] : [];
    if (freeze.length) await db.query(
      `with batch as (select id, part_id from part_revision where id = any($2::bigint[]))
       update design_position p set child_revision_id = coalesce(
         (select max(rd.design_revision_id) from part_design pd join part x on x.id = pd.part_id left join batch b on b.part_id = x.id join revision_design rd on rd.revision_id = coalesce(b.id, x.released_revision_id, x.latest_revision_id)
            join design_revision s on s.id = rd.design_revision_id and s.design_id = p.child_design_id where pd.design_id = p.child_design_id and pd.role = 'primary'), d.latest_revision_id)
       from design d where d.id = p.child_design_id and p.parent_revision_id = any($1::bigint[])`, [freeze, items.filter(i => i.state === 'released').map(i => i.revisionId)]);
    await db.query('update design_revision set state = $2, version = version + 1 where id = any($1::bigint[])', [all, to]);
    if (to === 'withdrawn' && opened.length) await db.query(
      `update design d set latest_revision_id = before.id, version = version + 1 from (select distinct on (design_id) design_id, id from design_revision where not pending and state <> 'withdrawn' order by design_id, id desc) before
       where before.design_id = d.id and d.latest_revision_id = any($1::bigint[])`, [[...opened, ...along]]);
    if (to === 'released' && shared.size) await copyStates(ctx, (await db.query<{ design: number; from: number; code: string }>('select design_id as design, id as "from", code from design_revision where id = any($1::bigint[])', [[...shared]])).map(s => ({ ...s, part: null })));
  }
  await recordAll(db, events);
}

/** Nimmt `openModelStates` zurück, bevor die Revisionen gelöscht werden. Hat inzwischen jemand am Modell gearbeitet, bleibt alles stehen. */
export async function dropModelStates(ctx: Context, revisionIds: number[]): Promise<void> {
  if (!revisionIds.length) return;
  const { db, actor, requestId } = ctx;
  const linked = await db.query<{ id: number; design: number; part: number; version: number; opened: boolean; later: boolean; shared: boolean }>(
    `select dr.id, dr.design_id as design, r.part_id as part, dr.version, dr.created_at > r.created_at as later,
       exists (select 1 from event e where e.object_type = 'design_revision' and e.object_id = dr.id::text and e.action = 'opened') as opened,
       exists (select 1 from revision_design o where o.design_revision_id = dr.id and o.revision_id <> all($1::bigint[])) as shared
     from revision_design rd join design_revision dr on dr.id = rd.design_revision_id join part_revision r on r.id = rd.revision_id where rd.revision_id = any($1::bigint[]) for update of dr`, [revisionIds]);
  if (linked.some(l => !l.shared && (l.opened ? l.version > 1 : l.later))) throw new ProblemError('conflict', { text: { de: 'Am 3D-Modell wurde inzwischen weitergearbeitet, das lässt sich nicht zurücknehmen.', en: 'The 3D model has been changed in the meantime, so this cannot be undone.' } });
  await db.query('delete from revision_design where revision_id = any($1::bigint[])', [revisionIds]);
  const own = [...new Map(linked.filter(l => l.opened && !l.shared).map(l => [l.id, l])).values()], ids = own.map(l => l.id);
  if (!ids.length) return;
  const below = await groupingsBelow(db, ids), kept = below.length ? await usedElsewhere(db, below, [...ids, ...below]) : new Set<number>();
  const spare = await db.query<{ id: number }>(`select id from design_revision where id = any($1::bigint[]) and state = 'in_work' and version = 1 and exists (select 1 from event e where e.object_type = 'design_revision' and e.object_id = design_revision.id::text and e.action = 'opened')`, [below.filter(id => !kept.has(id))]);
  const gone = [...ids, ...spare.map(s => s.id)];
  await db.query(
    `update design d set latest_revision_id = before.id, version = version + 1 from (select distinct on (design_id) design_id, id from design_revision where not pending and state <> 'withdrawn' and id <> all($1::bigint[]) order by design_id, id desc) before
     where before.design_id = d.id and d.latest_revision_id = any($1::bigint[])`, [gone]);
  await db.query('delete from design_revision where id = any($1::bigint[])', [gone]);
  await recordAll(db, own.map(l => ({ actorId: actor.id, requestId, objectType: 'design_revision', objectId: l.id, partId: l.part, action: 'dropped' })));
}
