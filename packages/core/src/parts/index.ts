// AP4 Bauteile und Revisionen. Lesen steht, Schreiben kommt mit AP4.
import { buildName } from '../config/naming.ts';
import type { Handlers } from '../runtime.ts';
import { readPartDetail } from './read.ts';

export const handlers: Handlers = {
  partGet: (ctx, { id, revision, rule }) => readPartDetail(ctx, id, { revision, rule }),
  namePreview: async (ctx, { body }) => ({ name: buildName(ctx.config, body.classKey, body.attrs, 'de') }),
};
