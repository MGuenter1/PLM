// AP5 Filterindex. Die Routen reichen an den Index weiter, die Arbeit steckt in part-index.ts und im gemeinsamen Speicher index-store.
import type { Handlers } from '../runtime.ts';

const MATCH_LIMIT = 200_000;
export const handlers: Handlers = {
  async partsQuery(ctx, { body }) { await ctx.parts.prepare([...body.filters, ...body.sort].map(x => x.key).concat(body.facets)); return ctx.parts.query(body, ctx.actor); },
  partsRows: async (ctx, { body }) => ctx.parts.rows(body.revisionIds, body.columns, ctx.actor),
  async partsMatch(ctx, { body }) { await ctx.parts.prepare(body.filters.map(f => f.key)); const ids = ctx.parts.match(body, ctx.actor); return { revisionIds: Array.from(ids.subarray(0, MATCH_LIMIT)), truncated: ids.length > MATCH_LIMIT, indexVersion: ctx.parts.version }; },
  async partsValues(ctx, { body }) { await ctx.parts.prepare([body.key]); return { values: ctx.parts.values(body.revisionIds, body.key, ctx.actor) }; },
  suggest: async (ctx, { q, limit }) => ctx.parts.suggest(q.slice(0, 200), limit ?? 8, ctx.actor),
};
