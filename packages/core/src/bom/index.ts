// AP6 Stücklisten und Abgleich
import { canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx, Handlers } from '../runtime.ts';
import { applyAlignment, readAlignment, readAlignmentTree, setException } from './alignment.ts';
import { createBaseline, listBaselines } from './baseline.ts';
import { compareBoms } from './compare.ts';
import { editSheets } from './edit.ts';
import { loadSheets, toLines, type Sheet } from './sheet.ts';
import { readTotals } from './totals.ts';
import { readWhereUsed } from './where-used.ts';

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
  whereUsed: (ctx, { id, all = false, rule }) => readWhereUsed(ctx, id, all, rule),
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
