// AP4 Bauteile und Revisionen
import { normalizeAttrs } from '../config/attributes.ts';
import { buildName } from '../config/naming.ts';
import type { Handlers } from '../runtime.ts';
import { bulkExecute, bulkPreview, bulkUndo } from './bulk.ts';
import { mergeParts, replacePart } from './combine.ts';
import { compareRevisions } from './compare.ts';
import { createParts } from './create.ts';
import { findDuplicates } from './duplicates.ts';
import { addAttachment, deletePart, patchPart, patchRevision, removeAttachment } from './edit.ts';
import { partHistory } from './history.ts';
import { readPartDetail } from './read.ts';
import { createRevision } from './revisions.ts';
import { transitionRevision } from './transition.ts';

export const handlers: Handlers = {
  partGet: (ctx, { id, revision, rule }) => readPartDetail(ctx, id, { revision, rule }),
  partCreate: async (ctx, { body }) => { const [made] = await createParts(ctx, [body]); return readPartDetail(ctx, made!.partId); },
  partPatch: patchPart, partDelete: deletePart, partHistory, revisionPatch: patchRevision, attachmentAdd: addAttachment, attachmentRemove: removeAttachment,
  revisionCreate: createRevision, revisionTransition: transitionRevision, revisionCompare: compareRevisions,
  partMerge: mergeParts, partReplace: replacePart, bulkPreview, bulkExecute, bulkUndo,
  duplicates: (ctx, { body }) => findDuplicates(ctx, body),
  namePreview: async (ctx, { body }) => ({ name: buildName(ctx.config, body.classKey, normalizeAttrs(ctx.config, body.classKey, body.attrs), 'de') }),
};
