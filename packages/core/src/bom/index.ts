// AP6 Stücklisten und Abgleich
import type { Static } from '@sinclair/typebox';
import type { WhereUsedRow } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx, Handlers } from '../runtime.ts';
import { applyAlignment, readAlignment, readAlignmentTree, setException } from './alignment.ts';
import { createBaseline, listBaselines } from './baseline.ts';
import { compareBoms } from './compare.ts';
import { editSheets } from './edit.ts';
import { loadParts, loadSheets, rowsOf, toLines, type Sheet } from './sheet.ts';
import { readTotals } from './totals.ts';

const WHERE_USED_LIMIT = 2000;

/** Stückliste einer Revision, die der Benutzer sehen darf. */
async function visibleSheet({ db, actor }: Ctx, revisionId: number): Promise<Sheet> {
  const sheet = (await loadSheets(db, [revisionId])).get(revisionId);
  if (!sheet || !canSee(actor, sheet.areaId)) throw new ProblemError('not_found');
  return sheet;
}

export const handlers: Handlers = {
  async ebomLines(ctx, { id, rule }) {
    const sheet = await visibleSheet(ctx, id);
    return { version: sheet.version, lines: await toLines(ctx, sheet, rule) };
  },
  async ebomEdit(ctx, { id, body: { version, ops, dryRun } }) {
    const { edits: [own], sheets } = await editSheets(ctx, [{ revisionId: id, version, ops }], { dryRun });
    return { version: own!.version, lines: await toLines(ctx, sheets.get(id)!), undo: own!.undo };
  },
  async ebomEditMany(ctx, { body: { edits, dryRun } }) {
    const { edits: done } = await editSheets(ctx, edits, { dryRun, path: i => `edits.${i}.ops` });
    return { edits: done };
  },
  async whereUsed(ctx, { id, all = false }) {
    const { db, actor } = ctx, part = (await loadParts(db, [id])).get(id);
    if (!part || !canSee(actor, part.areaId)) throw new ProblemError('not_found');
    const found = ctx.structure.parents(id, all).map(p => ({ ...p, revisionId: p.parentRevisionId, substitute: false }));
    const substitutes = await db.query<{ revisionId: number; quantity: number | null; top: boolean }>(
      `select l.revision_id as "revisionId", sum(l.quantity * u.factor / b.factor) as quantity, not exists (select 1 from ebom_line x join part o on o.latest_revision_id = x.revision_id where x.child_part_id = p.id) as top
       from ebom_substitute s join ebom_line l on l.id = s.line_id join part p on p.latest_revision_id = l.revision_id join unit u on u.code = l.unit join unit b on b.code = $2 where s.part_id = $1 group by l.revision_id, p.id`, [id, part.baseUnit]);
    const all_ = [...found, ...substitutes.map(s => ({ ...s, level: 1, substitute: true }))].sort((a, b) => a.level - b.level || Number(a.substitute) - Number(b.substitute));
    const rows = await rowsOf(ctx, all_.slice(0, WHERE_USED_LIMIT).map(p => p.revisionId));
    return {
      total: all_.length,
      rows: all_.slice(0, WHERE_USED_LIMIT).map((p): Static<typeof WhereUsedRow> => ({ parent: rows.get(p.revisionId)!, quantity: p.quantity, unit: part.baseUnit, level: p.level, top: p.top, ...(p.substitute && { substitute: true }) }))
        .sort((a, b) => a.level - b.level || Number(a.substitute ?? false) - Number(b.substitute ?? false) || a.parent.number.localeCompare(b.parent.number)),
    };
  },
  async ebomTotals(ctx, { id, rule }) {
    const [root] = await ctx.db.query<{ partId: number; area: number }>('select p.id as "partId", p.area_id as area from part_revision r join part p on p.id = r.part_id where r.id = $1', [id]);
    if (!root || !canSee(ctx.actor, root.area)) throw new ProblemError('not_found');
    return readTotals(ctx, id, root.partId, rule);
  },
  async bomCompare(ctx, { body }) { return compareBoms(ctx, body); },
  async baselineCreate(ctx, { body }) { return createBaseline(ctx, body); },
  async baselineList(ctx, { id }) { return listBaselines(ctx, id); },
  async alignmentGet(ctx, { id }) { return readAlignment(ctx, await visibleSheet(ctx, id)); },
  async alignmentTree(ctx, { id }) { return readAlignmentTree(ctx, await visibleSheet(ctx, id)); },
  // Die Version prüft hier niemand: die Kennung jeder Zeile gilt ohnehin nur für genau den Stand, den die Person gesehen hat
  async alignmentApply(ctx, { id, body: { rowIds, dryRun } }) {
    const { edits: [own], sheets } = await applyAlignment(ctx, [{ revisionId: id, rowIds }], { dryRun });
    return { version: own!.version, lines: await toLines(ctx, sheets.get(id)!), undo: own!.undo };
  },
  async alignmentTreeApply(ctx, { body: { items, dryRun } }) { return { edits: (await applyAlignment(ctx, items, { dryRun, path: i => `items.${i}.rowIds` })).edits }; },
  async alignmentException(ctx, { id, body: { rowId, reason } }) { return setException(ctx, id, rowId, reason); },
};
