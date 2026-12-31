// Verwendungsnachweis: in welchen Baugruppen ein Teil steckt, nach derselben Ansichtsregel wie die Struktur
import type { Output, WhereUsedRow } from '@plm/contracts';
import type { Static } from '@sinclair/typebox';
import { canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx, Db } from '../runtime.ts';
import { loadParts, revisionChooser, rowsOf } from './sheet.ts';

const LIMIT = 2000;
interface Place { revisionId: number; partId: number; quantity: number | null }

/** „Wie freigegeben“: Stände, die in einer neuesten Revision noch vorkommen. `top` = keiner davon enthält diesen Stand. */
async function inReleasedView(db: Db, start: number[]): Promise<Map<number, { top: boolean }>> {
  const above = new Map<number, number[]>(start.map(id => [id, []])), latest = new Set<number>();
  for (let open = start; open.length;) {
    for (const r of await db.query<{ id: number }>('select latest_revision_id as id from part where latest_revision_id = any($1::bigint[])', [open])) latest.add(r.id);
    const links = await db.query<{ child: number; parent: number }>(
      `select distinct r.id as child, l.revision_id as parent from part_revision r join part p on p.id = r.part_id join ebom_line l on l.child_part_id = p.id
       where r.id = any($1::bigint[]) and coalesce(l.child_revision_id, p.latest_revision_id) = r.id`, [open]);
    const next = new Set<number>();
    for (const { child, parent } of links) { above.get(child)!.push(parent); if (!above.has(parent)) next.add(parent); }
    for (const id of next) above.set(id, []);
    open = [...next];
  }
  // Von den neuesten Ständen aus nach unten: was darüber gilt, gilt auch darunter
  const below = new Map<number, number[]>(), alive = new Set<number>(latest);
  for (const [child, parents] of above) for (const p of parents) (below.get(p) ?? below.set(p, []).get(p)!).push(child);
  for (const id of alive) for (const child of below.get(id) ?? []) alive.add(child);
  return new Map(start.filter(id => alive.has(id)).map(id => [id, { top: !above.get(id)!.some(p => alive.has(p)) }]));
}

/** Stellen, an denen das Teil nur als Alternativteil eingetragen ist. Der Strukturindex kennt sie nicht. */
async function asSubstitute({ db, structure }: Ctx, partId: number, baseUnit: string, rule: string): Promise<{ revisionId: number; quantity: number | null; top: boolean }[]> {
  const found = await db.query<Place>(
    `select l.revision_id as "revisionId", r.part_id as "partId", sum(l.quantity * u.factor / b.factor) as quantity
     from ebom_substitute s join ebom_line l on l.id = s.line_id join part_revision r on r.id = l.revision_id join unit u on u.code = l.unit join unit b on b.code = $2 where s.part_id = $1 group by l.revision_id, r.part_id`, [partId, baseUnit]);
  if (!found.length) return [];
  if (rule === 'as_released') {
    const view = await inReleasedView(db, found.map(f => f.revisionId));
    return found.flatMap(({ revisionId, quantity }) => { const v = view.get(revisionId); return v ? [{ revisionId, quantity, top: v.top }] : []; });
  }
  const choose = await revisionChooser(db, rule, await loadParts(db, found.map(f => f.partId)));
  return found.filter(f => choose(f.partId) === f.revisionId).map(({ revisionId, partId: parent, quantity }) => ({ revisionId, quantity, top: !structure.parents(parent, false, rule).length }));
}

export async function readWhereUsed(ctx: Ctx, partId: number, all: boolean, rule = 'latest'): Promise<Output<'whereUsed'>> {
  const part = (await loadParts(ctx.db, [partId])).get(partId);
  if (!part || !canSee(ctx.actor, part.areaId)) throw new ProblemError('not_found');
  const direct = ctx.structure.parents(partId, all, rule).map(p => ({ revisionId: p.parentRevisionId, quantity: p.quantity, level: p.level, top: p.top, substitute: false }));
  const found = [...direct, ...(await asSubstitute(ctx, partId, part.baseUnit, rule)).map(s => ({ ...s, level: 1, substitute: true }))].sort((a, b) => a.level - b.level || Number(a.substitute) - Number(b.substitute));
  const shown = found.slice(0, LIMIT), rows = await rowsOf(ctx, shown.map(p => p.revisionId));
  return {
    total: found.length,
    rows: shown.map((p): Static<typeof WhereUsedRow> => ({ parent: rows.get(p.revisionId)!, quantity: p.quantity, unit: part.baseUnit, level: p.level, top: p.top, ...(p.substitute && { substitute: true }) }))
      .sort((a, b) => a.level - b.level || Number(a.substitute ?? false) - Number(b.substitute ?? false) || a.parent.number.localeCompare(b.parent.number) || a.parent.revisionId - b.parent.revisionId),
  };
}
