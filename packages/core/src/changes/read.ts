// Änderungen lesen: Liste, eine Änderung mit allem, was noch fehlt, und ihre Auswirkung
import type { Attrs, Change, ChangeRow, ImpactRow, Input, Output } from '@plm/contracts';
import { allowedIn, canSee } from '../access/actor.ts';
import { rowsOf } from '../bom/sheet.ts';
import { findMissing, type Missing } from '../parts/checks.ts';
import { contributed, singlePerson } from '../parts/transition.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx, Db } from '../runtime.ts';

export type State = ChangeRow['state'];
export interface ChangeData { id: number; number: string; title: string; description: string; reasonKey: string | null; state: State; areaId: number; ownerId: number; attrs: Attrs; dueOn: string | null; effectiveOn: string | null; createdBy: number; createdAt: string; closedAt: string | null; version: number }
export interface ItemData { partId: number; action: Change['items'][number]['action']; fromId: number | null; toId: number | null; note: string | null; number: string; areaId: number; classKey: string; partAttrs: Attrs; usage: 'active' | 'phase_out' | 'blocked'; replacedBy: number | null; released: number | null; state: 'in_work' | 'in_review' | 'released' | 'superseded' | 'withdrawn'; code: string; name: string; attrs: Attrs; shown: number }

const COLUMNS = `c.id, c.number, c.title, c.description, c.reason_key as "reasonKey", c.state, c.area_id as "areaId", c.owner_id as "ownerId", c.attrs, c.due_on as "dueOn", c.effective_on as "effectiveOn", c.created_by as "createdBy", c.created_at as "createdAt", c.closed_at as "closedAt", c.version`;
const given = (c: ChangeData) => ({ ...(c.reasonKey !== null && { reasonKey: c.reasonKey }), ...(c.dueOn !== null && { dueOn: c.dueOn }), ...(c.effectiveOn !== null && { effectiveOn: c.effectiveOn }) });

/** Eine Änderung, die diese Person sehen darf. `lock` hält sie bis zum Ende der Transaktion fest. */
export async function loadChange(ctx: Ctx, id: number, lock = false): Promise<ChangeData> {
  const [c] = await ctx.db.query<ChangeData>(`select ${COLUMNS} from change_order c where c.id = $1${lock ? ' for update' : ''}`, [id]);
  if (!c || !canSee(ctx.actor, c.areaId)) throw new ProblemError('not_found');
  return c;
}
/** Betroffene Teile mit der Revision, um die es geht: die neue, sonst die freigegebene */
export const loadItems = (db: Db, changeId: number): Promise<ItemData[]> => db.query<ItemData>(
  `select i.part_id as "partId", i.action, i.from_revision_id as "fromId", i.to_revision_id as "toId", i.note, p.number, p.area_id as "areaId", p.class_key as "classKey", p.attrs as "partAttrs", p.usage_state as usage, p.replaced_by as "replacedBy", p.released_revision_id as released,
     r.id as shown, r.state, r.code, r.name, r.attrs from change_item i join part p on p.id = i.part_id join part_revision r on r.id = coalesce(i.to_revision_id, i.from_revision_id, p.latest_revision_id) where i.change_id = $1 order by length(p.number), p.number`, [changeId]);
/** Teile, deren neue Revision mit dieser Änderung frei wird */
export const moving = (items: readonly ItemData[]) => items.filter(i => i.toId !== null && (i.action === 'new' || i.action === 'revise'));

/**
 * Hat diese Person an der Änderung mitgearbeitet? Dann darf sie nicht entscheiden. Es zählt, wer sie angelegt, bearbeitet, eingereicht oder verantwortet hat und wer an einer der Revisionen gearbeitet hat.
 * In Bereichen ohne Vier-Augen-Prinzip zählt es nicht.
 */
export async function ownWork(ctx: Pick<Ctx, 'db' | 'config'>, userId: number, c: Pick<ChangeData, 'id' | 'areaId' | 'ownerId' | 'createdBy'>, items: readonly Pick<ItemData, 'toId' | 'areaId'>[]): Promise<boolean> {
  const own = items.flatMap(i => i.toId !== null && !singlePerson(ctx, i.areaId) ? [i.toId] : []);
  if (!singlePerson(ctx, c.areaId)) {
    if (c.ownerId === userId || c.createdBy === userId) return true;
    if ((await ctx.db.query("select 1 from event where object_type = 'change' and object_id = $1 and actor_id = $2 and action in ('created', 'changed', 'submitted', 'part_added', 'part_removed') limit 1", [String(c.id), userId])).length) return true;
  }
  return own.length > 0 && (await contributed(ctx.db, userId, own)).size > 0;
}

/** Offene Punkte je Teil. Was die Änderung mit freigibt, gilt für die anderen schon als freigegeben. */
export async function missingOf(ctx: Ctx, items: readonly ItemData[]): Promise<Map<number, Missing[]>> {
  const visible = items.filter(i => canSee(ctx.actor, i.areaId)), open = moving(visible), together = new Set(moving(items).map(i => i.partId));
  const found = await findMissing(ctx, open.map(i => ({ revisionId: i.toId!, partId: i.partId, classKey: i.classKey, state: i.state, attrs: { ...i.partAttrs, ...i.attrs } })), { together }), out = new Map<number, Missing[]>();
  // Jeder Punkt nennt das Teil, an dem er sich beheben lässt
  for (const i of open) out.set(i.partId, (found.get(i.toId!) ?? []).map(m => ({ ...m, partId: m.partId ?? i.partId, revisionId: m.revisionId ?? i.toId! })));
  for (const i of visible) if (i.action === 'replace' && i.replacedBy === null && i.usage === 'active') out.set(i.partId, [{ check: 'required_attributes', attributeKey: '$replaced_by', partId: i.partId, message: { de: 'Der Nachfolger fehlt.', en: 'The successor is missing.' } }]);
  return out;
}

export async function readChange(ctx: Ctx, id: number): Promise<Change> {
  const { db, actor, config } = ctx, c = await loadChange(ctx, id), items = await loadItems(db, id), open = c.state === 'draft' || c.state === 'in_review';
  const rows = await rowsOf(ctx, items.map(i => i.shown)), missing = open ? await missingOf(ctx, items) : new Map<number, Missing[]>();
  const approvals = await db.query<{ id: number; step: number; role: string | null; assignee: number | null; decision: 'approved' | 'rejected' | null; by: number | null; at: string | null; comment: string | null }>('select id, step, role_key as role, assignee_id as assignee, decision, decided_by as by, decided_at as at, comment from approval where change_id = $1 order by id', [id]);
  return {
    id, number: c.number, title: c.title, description: c.description, state: c.state, areaId: c.areaId, ownerId: c.ownerId, attrs: c.attrs, version: c.version, createdAt: c.createdAt, createdBy: c.createdBy, ...given(c), ...(c.closedAt !== null && { closedAt: c.closedAt }),
    items: items.map(i => {
      const list = missing.get(i.partId) ?? [], row = rows.get(i.shown)!;
      // Der Index kennt erst den letzten abgeschlossenen Stand, der Status kommt deshalb aus der Datenbank
      return { part: row.hidden ? row : { ...row, state: i.state, revision: i.code, name: i.name, usage: i.usage, missing: list.length }, action: i.action, missing: list, ...(i.fromId !== null && { fromRevisionId: i.fromId }), ...(i.toId !== null && { toRevisionId: i.toId }), ...(i.note !== null && !row.hidden && { note: i.note }) };
    }),
    approvals: approvals.map(a => ({ id: a.id, step: a.step, ...(a.role !== null && { roleKey: a.role }), ...(a.assignee !== null && { assigneeId: a.assignee }), ...(a.decision !== null && { decision: a.decision }), ...(a.by !== null && { decidedBy: a.by }), ...(a.at !== null && { decidedAt: a.at }), ...(a.comment !== null && { comment: a.comment }) })),
    may: allowedIn(actor, config, c.areaId), ownWork: c.state === 'in_review' && await ownWork(ctx, actor.id, c, items),
  };
}

const LIKE = (text: string) => `%${text.trim().replace(/[\\%_]/g, x => `\\${x}`)}%`;
export const areasOf = (ctx: Pick<Ctx, 'actor'>): number[] | null => ctx.actor.visibleAreas === 'all' ? null : [...ctx.actor.visibleAreas];
/** Zeilen zu bestimmten Änderungen oder zu einer Suche, neueste zuerst */
export async function changeRows(ctx: Ctx, where: { ids?: readonly number[]; state?: State | undefined; open?: boolean | undefined; mine?: boolean | undefined; text?: string | undefined; before?: number | undefined; limit: number }): Promise<ChangeRow[]> {
  const { db, actor } = ctx, rows = await db.query<ChangeData & { parts: number }>(
    `select ${COLUMNS}, (select count(*) from change_item i where i.change_id = c.id)::int as parts from change_order c
     where ($1::bigint[] is null or c.area_id = any($1::bigint[])) and ($2::bigint[] is null or c.id = any($2::bigint[])) and ($3::text is null or c.state = $3) and ($4::boolean is null or (c.state in ('draft', 'in_review', 'approved')) = $4) and (not $5::boolean or $6 in (c.owner_id, c.created_by))
       and ($7::text is null or c.number ilike $7 or c.title ilike $7 or exists (select 1 from change_item i join part p on p.id = i.part_id where i.change_id = c.id and p.number ilike $7 and ($1::bigint[] is null or p.area_id = any($1::bigint[])))) and ($8::bigint is null or c.id < $8) order by c.id desc limit $9`,
    [areasOf(ctx), where.ids ?? null, where.state ?? null, where.open ?? null, where.mine ?? false, actor.id, where.text?.trim() ? LIKE(where.text) : null, where.before ?? null, where.limit]);
  const mine = await decidable(ctx, rows);
  return rows.map(c => ({ id: c.id, number: c.number, title: c.title, state: c.state, areaId: c.areaId, ownerId: c.ownerId, parts: c.parts, toDecide: mine.has(c.id), version: c.version, createdAt: c.createdAt, ...given(c) }));
}
/** Welche dieser Änderungen warten auf diese Person? */
async function decidable(ctx: Ctx, changes: readonly ChangeData[]): Promise<Set<number>> {
  const open = changes.filter(c => c.state === 'in_review' && ctx.actor.can('change.approve', c.areaId)), out = new Set<number>();
  if (!open.length) return out;
  const ids = open.map(c => c.id), assigned = new Set((await ctx.db.query<{ id: number }>('select change_id as id from approval where change_id = any($1::bigint[]) and decision is null and assignee_id is distinct from $2 and assignee_id is not null', [ids, ctx.actor.id])).map(r => r.id));
  const items = Map.groupBy(await ctx.db.query<{ change: number; toId: number | null; areaId: number }>('select i.change_id as change, i.to_revision_id as "toId", p.area_id as "areaId" from change_item i join part p on p.id = i.part_id where i.change_id = any($1::bigint[])', [ids]), i => i.change);
  for (const c of open) if (!assigned.has(c.id) && !await ownWork(ctx, ctx.actor.id, c, items.get(c.id) ?? [])) out.add(c.id);
  return out;
}
export const listChanges = (ctx: Ctx, { state, open, mine, text, before, limit }: Input<'changeList'>): Promise<Output<'changeList'>> => changeRows(ctx, { state, open, mine, text, before, limit: limit ?? 50 });

const LIMIT = 2000, VIA = 20;
/** Alle Baugruppen über den betroffenen Teilen, jede einmal mit dem kürzesten Weg. Gesperrte erscheinen ohne Nummer. */
export async function readImpact(ctx: Ctx, { id }: Input<'changeImpact'>): Promise<Output<'changeImpact'>> {
  await loadChange(ctx, id);
  const items = (await loadItems(ctx.db, id)).filter(i => canSee(ctx.actor, i.areaId)), found = new Map<number, { level: number; top: boolean; via: number[] }>();
  for (const i of items) for (const p of ctx.structure.parents(i.partId, true)) {
    const known = found.get(p.parentRevisionId);
    if (!known) found.set(p.parentRevisionId, { level: p.level, top: p.top, via: [i.partId] }); else { known.level = Math.min(known.level, p.level); if (known.via.length < VIA) known.via.push(i.partId); }
  }
  const own = new Set(items.map(i => i.partId)), chosen = [...found].sort((a, b) => a[1].level - b[1].level).slice(0, LIMIT), rows = await rowsOf(ctx, chosen.map(([revision]) => revision));
  return { total: found.size, rows: chosen.map(([revision, f]): ImpactRow => { const parent = rows.get(revision)!; return { parent, ...f, inChange: own.has(parent.id) }; }).sort((a, b) => a.level - b.level || a.parent.number.localeCompare(b.parent.number)) };
}
