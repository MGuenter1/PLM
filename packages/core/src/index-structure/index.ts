// AP5 Strukturindex
import { canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import type { Handlers } from '../runtime.ts';

export const handlers: Handlers = {
  async ebomTree(ctx, { id, rule, depth }) {
    const [root] = await ctx.db.query<{ area: number }>('select p.area_id as area from part_revision r join part p on p.id = r.part_id where r.id = $1', [id]);
    if (!root || !canSee(ctx.actor, root.area)) throw new ProblemError('not_found');
    return ctx.structure.explode(id, rule ?? 'latest', ctx.actor, depth);
  },
};
export { createSimpleStructureIndex } from './simple.ts';
