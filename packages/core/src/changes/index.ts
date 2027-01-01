// AP12 Änderungen, Freigabe, Kommentare, Benachrichtigungen. Neue Routen hier eintragen, der Verteiler findet sie von selbst.
import type { NoticePayload } from '@plm/contracts';
import type { Handlers } from '../runtime.ts';
import { createComment, listComments, resolveComment } from './comments.ts';
import { newChange, patchChange } from './edit.ts';
import { moveChange } from './flow.ts';
import { listChanges, readChange, readImpact } from './read.ts';
import { subscribe, workList } from './work.ts';

export const handlers: Handlers = {
  changeList: listChanges, changeCreate: newChange, changeGet: (ctx, { id }) => readChange(ctx, id), changePatch: patchChange, changeTransition: moveChange, changeImpact: readImpact,
  workList, subscribe,
  commentList: listComments, commentCreate: createComment, commentResolve: resolveComment,
  notificationList: async ({ db, actor }, { before, limit }) => (await db.query<{ id: number; kind: string; payload: NoticePayload; created_at: string; read_at: string | null }>(
    'select id, kind, payload, created_at, read_at from notification where user_id = $1 and ($2::bigint is null or id < $2) order by id desc limit $3', [actor.id, before ?? null, limit ?? 50]))
    .map(n => ({ id: n.id, kind: n.kind, payload: n.payload, createdAt: n.created_at, ...(n.read_at && { readAt: n.read_at }) })),
  // Ob jemand etwas gelesen hat, ist keine Änderung an den Daten und gehört deshalb nicht ins Protokoll
  async notificationRead({ db, actor }, { body }) { await db.query('update notification set read_at = now() where user_id = $1 and id <= $2 and read_at is null', [actor.id, body.upTo]); return {}; },
};
