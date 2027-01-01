// Baselines: ein Produkt mit genau den Revisionen festhalten, die nach einer Ansichtsregel gelten
import type { Baseline, Input } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx } from '../runtime.ts';
import { loadParts, revisionChooser } from './sheet.ts';

const COLUMNS = 'id, name, kind, root_revision_id as "rootRevisionId", rule, note, created_at as "createdAt", created_by as "createdBy"';
type Row = Omit<Baseline, 'note'> & { note: string | null };
const toBaseline = ({ note, ...b }: Row): Baseline => ({ ...b, ...(note !== null && { note }) });

export async function createBaseline(ctx: Ctx, { name: given, rootRevisionId, rule, note }: Input<'baselineCreate'>['body'], kind: Baseline['kind'] = 'milestone', changeId?: number): Promise<Baseline> {
  const { db, actor } = ctx, name = given.trim();
  const [root] = await db.query<{ partId: number; areaId: number }>('select p.id as "partId", p.area_id as "areaId" from part_revision r join part p on p.id = r.part_id where r.id = $1', [rootRevisionId]);
  if (!root || !canSee(actor, root.areaId)) throw new ProblemError('not_found');
  // Bei einer Freigabe ist das Recht dazu schon geprüft
  if (kind === 'milestone') demand(actor, 'ebom.edit', root.areaId);
  if (!name) throw new ProblemError('validation', { fields: [{ path: 'name', code: 'required', message: { de: 'Diese Angabe fehlt.', en: 'This value is missing.' } }] });

  // Ebene für Ebene aus der Datenbank, nicht aus dem Index: die Baseline umfasst auch, was diese Person nicht sieht
  const items = new Map<number, number>([[root.partId, rootRevisionId]]), seen = new Set<number>();
  for (let open = [rootRevisionId]; open.length;) {
    for (const id of open) seen.add(id);
    const lines = await db.query<{ partId: number; frozen: number | null }>('select distinct child_part_id as "partId", child_revision_id as frozen from ebom_line where revision_id = any($1::bigint[])', [open]);
    const choose = await revisionChooser(db, rule, await loadParts(db, lines.map(l => l.partId))), next = lines.map(l => [l.partId, choose(l.partId, l.frozen)] as const);
    // Kommt ein Teil in zwei Revisionen vor, gilt die neuere: je Teil gibt es in einer Baseline nur eine
    for (const [partId, revisionId] of next) items.set(partId, Math.max(items.get(partId) ?? 0, revisionId));
    open = [...new Set(next.map(([, id]) => id))].filter(id => !seen.has(id));
  }

  const open = await db.query<{ revisionId: number; partId: number; number: string; areaId: number }>(
    `select r.id as "revisionId", p.id as "partId", p.number, p.area_id as "areaId" from part_revision r join part p on p.id = r.part_id where r.id = any($1::bigint[]) and r.state in ('in_work', 'in_review') order by p.number`, [[...items.values()]]);
  if (open.length) throw new ProblemError('checks_failed', {
    text: { de: 'Eine Baseline hält nur freigegebene Stände fest. Einige Teile sind noch in Arbeit oder in Prüfung.', en: 'A baseline can only contain released revisions. Some parts are still in work or in review.' },
    current: { missing: open.slice(0, 200).map(o => canSee(actor, o.areaId)
      ? { check: 'children_released', partId: o.partId, revisionId: o.revisionId, message: { de: `${o.number} ist noch nicht freigegeben.`, en: `${o.number} is not released yet.` } }
      : { check: 'children_released', message: { de: 'Ein Teil aus einem gesperrten Bereich ist noch nicht freigegeben.', en: 'A part from a restricted area is not released yet.' } }) },
  });

  const [row] = await db.query<Row>(`insert into baseline (name, kind, root_revision_id, rule, note, created_by) values ($1, $2, $3, $4, $5, $6) returning ${COLUMNS}`, [name, kind, rootRevisionId, rule, note?.trim() || null, actor.id]);
  await db.query('insert into baseline_item (baseline_id, part_id, revision_id) select $1, x.part, x.revision from jsonb_to_recordset($2::jsonb) as x(part bigint, revision bigint)', [row!.id, JSON.stringify([...items].map(([part, revision]) => ({ part, revision })))]);
  await record(db, { actorId: actor.id, objectType: 'baseline', objectId: row!.id, partId: root.partId, action: 'created', after: { name, rule, parts: items.size }, requestId: ctx.requestId, ...(changeId && { changeId }) });
  return toBaseline(row!);
}

/** Alle Baselines, in denen das Teil vorkommt und deren Produkt diese Person sehen darf, neueste zuerst */
export async function listBaselines({ db, actor }: Ctx, partId: number): Promise<Baseline[]> {
  const [part] = await loadParts(db, [partId]).then(m => [...m.values()]);
  if (!part || !canSee(actor, part.areaId)) throw new ProblemError('not_found');
  const rows = await db.query<Row & { areaId: number }>(
    `select b.*, p.area_id as "areaId" from (select ${COLUMNS} from baseline where id in (select baseline_id from baseline_item where part_id = $1)) b join part_revision r on r.id = b."rootRevisionId" join part p on p.id = r.part_id order by b."createdAt" desc, b.id desc`, [partId]);
  return rows.filter(b => canSee(actor, b.areaId)).map(({ areaId: _, ...b }) => toBaseline(b));
}

/** Hält nach einer Freigabe jede Baugruppe fest, die in keiner anderen aus demselben Schritt steckt. */
export async function releaseBaselines(ctx: Ctx, changeId: number, revisionIds: readonly number[]): Promise<void> {
  const roots = await ctx.db.query<{ id: number; number: string; code: string; change: string; title: string }>(
    `select r.id, p.number, r.code, c.number as change, c.title from part_revision r join part p on p.id = r.part_id join change_order c on c.id = $2 where r.id = any($1::bigint[]) and exists (select 1 from ebom_line where revision_id = r.id)
       and not exists (select 1 from ebom_line l where l.revision_id = any($1::bigint[]) and l.child_part_id = p.id) order by r.id`, [revisionIds, changeId]);
  for (const r of roots) {
    // Altbestand ohne eingefrorene Unterteile lässt sich nicht festhalten. Die Freigabe selbst ist davon nicht betroffen.
    try { await ctx.db.tx(db => createBaseline({ ...ctx, db }, { name: `${r.number} ${r.code}`, rootRevisionId: r.id, rule: 'as_released', note: `${r.change} ${r.title}` }, 'release', changeId)); }
    catch (error) { if (!(error instanceof ProblemError) || error.code !== 'checks_failed') throw error; }
  }
}
