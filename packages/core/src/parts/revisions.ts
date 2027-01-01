// Neue Revisionen: übernehmen Werte, Stückliste, Zuordnung, Dokumente und Modellstände der Vorgängerin.
import type { Attrs, Input, Output } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { lookup, normalizeAttrs } from '../config/attributes.ts';
import { dropModelStates, openModelStates } from '../design/states.ts';
import { revisionCode } from '../numbers.ts';
import { ProblemError } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Ctx, Db } from '../runtime.ts';
import { copyAttachments, copyLines } from './copies.ts';
import { readPartDetail } from './read.ts';
import { lockParts, notMerged, readRevisions, type RevisionData } from './store.ts';
import { syncUnique } from './unique.ts';
import { splitAttrs } from './values.ts';

/** `latest` zeigt auf die höchste nicht verworfene Revision, `released` auf die gültige freigegebene. Nach jedem Statuswechsel aufrufen. */
export const refreshPointers = (db: Db, partIds: readonly number[]) => db.query(
  `update part p set latest_revision_id = (select id from part_revision r where r.part_id = p.id order by (r.state = 'withdrawn' and r.released_at is null), r.seq desc limit 1),
     released_revision_id = (select id from part_revision r where r.part_id = p.id and r.state = 'released' order by r.seq desc limit 1) where p.id = any($1::bigint[])`, [partIds]);

/** Eine Änderung, der Revisionen zugeordnet werden: sichtbar, noch nicht zur Prüfung gegeben, mit Recht */
export async function openChange(ctx: Ctx, id: number): Promise<void> {
  const [change] = await ctx.db.query<{ area: number; state: string }>('select area_id as area, state from change_order where id = $1 for share', [id]);
  if (!change || !canSee(ctx.actor, change.area)) throw new ProblemError('validation', { fields: [{ path: 'changeId', code: 'not_found', message: { de: 'Diese Änderung gibt es nicht.', en: 'This change does not exist.' } }] });
  demand(ctx.actor, 'change.edit', change.area);
  if (change.state !== 'draft') throw new ProblemError('locked', { text: { de: 'Diese Änderung ist nicht mehr in Arbeit. Bitte eine andere wählen.', en: 'This change is no longer in work. Please choose another one.' } });
}

export interface NewRevision { fromRevisionId: number; reason: string; changeId?: number | undefined }
export interface MadeRevision { partId: number; fromRevisionId: number; toRevisionId: number; code: string }

/** Legt neue Revisionen in Arbeit an, alle oder keine. Je Bauteil gibt es höchstens eine offene. */
export async function createRevisions(ctx: Ctx, items: readonly NewRevision[]): Promise<MadeRevision[]> {
  if (!items.length) return [];
  const { db, actor, config, requestId } = ctx, { classes } = lookup(config), sources = await readRevisions(db, items.map(i => i.fromRevisionId));
  const parts = await lockParts(db, [...new Set([...sources.values()].map(r => r.partId))]);
  for (const id of new Set(items.flatMap(i => i.changeId ?? []))) await openChange(ctx, id);
  const taken = new Map((await db.query<{ part: number; seq: number; codes: string[]; open: string | null }>(
    `select part_id as part, max(seq) as seq, array_agg(code) as codes, max(code) filter (where state in ('in_work', 'in_review')) as open from part_revision where part_id = any($1::bigint[]) group by 1`, [[...parts.keys()]])).map(r => [r.part, r]));
  const rows: { part_id: number; code: string; seq: number; name: string; names: Record<string, string>; attrs: Attrs; reason: string; change_id: number | null; from: RevisionData }[] = [];
  for (const item of items) {
    const from = sources.get(item.fromRevisionId), part = from && parts.get(from.partId);
    if (!from || !part || !canSee(actor, part.areaId)) throw new ProblemError('not_found');
    demand(actor, 'part.edit', part.areaId);
    notMerged(part);
    const known = taken.get(part.id)!;
    if (known.open !== null) throw new ProblemError('duplicate', { text: { de: `${part.number} hat schon die offene Revision ${known.open}. Bitte dort weiterarbeiten.`, en: `${part.number} already has the open revision ${known.open}. Please continue there.` }, current: await readPartDetail(ctx, part.id) });
    const alphabet = config.revisionSchemes.find(s => s.key === classes.get(part.classKey)?.revisionScheme)?.alphabet ?? 'ABCDEFGHJKLMNPRTUVWY';
    // Verworfene Kennungen kommen nicht noch einmal vor
    let n = known.seq + 1, code = revisionCode(alphabet, n);
    while (known.codes.includes(code)) code = revisionCode(alphabet, ++n);
    known.open = code;
    const attrs = splitAttrs(config, normalizeAttrs(config, part.classKey, { ...part.attrs, ...from.attrs }), part.attrs).revision;
    rows.push({ part_id: part.id, code, seq: known.seq + 1, name: from.name, names: from.names, attrs, reason: item.reason.trim(), change_id: item.changeId ?? null, from });
  }
  const made: MadeRevision[] = [];
  for (let i = 0; i < rows.length; i += 5000) {
    const ids = new Map((await db.query<{ id: number; part: number }>(
      `insert into part_revision (part_id, code, seq, state, name, names, attrs, reason, change_id, created_by)
       select part_id, code, seq, 'in_work', name, names, attrs, reason, change_id, $2 from jsonb_to_recordset($1::jsonb) as x(part_id bigint, code text, seq int, name text, names jsonb, attrs jsonb, reason text, change_id bigint) returning id, part_id as part`,
      [JSON.stringify(rows.slice(i, i + 5000).map(({ from: _, ...r }) => r)), actor.id])).map(r => [r.part, r.id]));
    made.push(...rows.slice(i, i + 5000).map(r => ({ partId: r.part_id, fromRevisionId: r.from.id, toRevisionId: ids.get(r.part_id)!, code: r.code })));
  }
  const pairs = made.map(m => ({ from: m.fromRevisionId, to: m.toRevisionId }));
  await copyLines(ctx, pairs, true);
  await copyAttachments(ctx, pairs);
  await openModelStates(ctx, made);
  await db.query(
    `insert into change_item (change_id, part_id, action, from_revision_id, to_revision_id) select r.change_id, r.part_id, 'revise', x.source, r.id from jsonb_to_recordset($1::jsonb) as x(source bigint, target bigint) join part_revision r on r.id = x.target where r.change_id is not null
     on conflict (change_id, part_id) do update set from_revision_id = excluded.from_revision_id, to_revision_id = excluded.to_revision_id`, [JSON.stringify(pairs.map(p => ({ source: p.from, target: p.to })))]);
  await db.query('update part p set latest_revision_id = r.id from part_revision r where r.id = any($1::bigint[]) and p.id = r.part_id', [made.map(m => m.toRevisionId)]);
  await recordAll(db, made.map((m, i) => ({ actorId: actor.id, requestId, objectType: 'revision', objectId: m.toRevisionId, partId: m.partId, action: 'created', after: { code: m.code, name: rows[i]!.name, reason: rows[i]!.reason, copiedFrom: { revisionId: m.fromRevisionId, code: rows[i]!.from.code } }, ...(items[i]!.changeId && { changeId: items[i]!.changeId! }) })));
  await syncUnique(ctx, made.map(m => m.partId));
  return made;
}

export async function createRevision(ctx: Ctx, { id, body }: Input<'revisionCreate'>): Promise<Output<'revisionCreate'>> {
  const from = (await readRevisions(ctx.db, [body.fromRevisionId])).get(body.fromRevisionId);
  if (from?.partId !== id) throw new ProblemError('not_found');
  if (!body.reason.trim()) throw new ProblemError('validation', { fields: [{ path: 'reason', code: 'required', message: { de: 'Bitte den Grund der neuen Revision angeben.', en: 'Please give the reason for the new revision.' } }] });
  const [made] = await createRevisions(ctx, [body]);
  return readPartDetail(ctx, id, { revision: made!.toRevisionId });
}

/** Löscht neue Revisionen in Arbeit wieder, an denen noch niemand gearbeitet hat. Ob das so ist, prüft der Aufrufer. */
export async function dropRevisions(ctx: Ctx, revisions: readonly RevisionData[], note: string): Promise<void> {
  const { db, actor, requestId } = ctx, ids = revisions.map(r => r.id), partIds = revisions.map(r => r.partId);
  await dropModelStates(ctx, ids);
  await db.query('delete from change_item where to_revision_id = any($1::bigint[])', [ids]);
  await db.query("update part p set latest_revision_id = (select id from part_revision r where r.part_id = p.id and r.id <> all($2::bigint[]) order by (r.state = 'withdrawn' and r.released_at is null), r.seq desc limit 1) where id = any($1::bigint[])", [partIds, ids]);
  await db.query('delete from part_revision where id = any($1::bigint[])', [ids]);
  await refreshPointers(db, partIds);
  await recordAll(db, revisions.map(r => ({ actorId: actor.id, requestId, objectType: 'revision', objectId: r.id, partId: r.partId, action: 'deleted', before: { code: r.code }, note })));
}
