// AP5 Filterindex. Die Routen reichen an den Index weiter, die Arbeit steckt in der Umsetzung von `PartIndex`.
import type { Handlers } from '../runtime.ts';

const MATCH_LIMIT = 200_000;
export const handlers: Handlers = {
  partsQuery: async (ctx, { body }) => ctx.parts.query(body, ctx.actor),
  partsRows: async (ctx, { body }) => ctx.parts.rows(body.revisionIds, body.columns, ctx.actor),
  async partsMatch(ctx, { body }) { const ids = ctx.parts.match(body, ctx.actor); return { revisionIds: Array.from(ids.subarray(0, MATCH_LIMIT)), truncated: ids.length > MATCH_LIMIT, indexVersion: ctx.parts.version }; },
  partsValues: async (ctx, { body }) => ({ values: ctx.parts.values(body.revisionIds, body.key, ctx.actor) }),
  suggest: async (ctx, { q, limit }) => q.trim() ? ctx.parts.query({ text: q.slice(0, 200), filters: [], sort: [], columns: [], facets: [], offset: 0, limit: limit ?? 8 }, ctx.actor).rows : [],
};
export { createSimplePartIndex, fold } from './simple.ts';
