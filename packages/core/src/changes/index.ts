// AP12 Änderungen, Freigabe, Kommentare, Benachrichtigungen. Neue Routen hier eintragen, der Verteiler findet sie von selbst.
import type { Handlers } from '../runtime.ts';
import { createComment, listComments, resolveComment } from './comments.ts';

export const handlers: Handlers = {
  commentList: listComments, commentCreate: createComment, commentResolve: resolveComment,
  // `payload` hat die Form { text: { de, en }, partId?, changeId? }, so zeigt sie die Glocke im Kopf an.
  notificationList: async ({ db, actor }, { before, limit }) => (await db.query<{ id: number; kind: string; payload: unknown; created_at: string; read_at: string | null }>(
    'select id, kind, payload, created_at, read_at from notification where user_id = $1 and ($2::bigint is null or id < $2) order by id desc limit $3', [actor.id, before ?? null, limit ?? 50]))
    .map(n => ({ id: n.id, kind: n.kind, payload: n.payload, createdAt: n.created_at, ...(n.read_at && { readAt: n.read_at }) })),
  // Ob jemand etwas gelesen hat, ist keine Änderung an den Daten und gehört deshalb nicht ins Protokoll
  async notificationRead({ db, actor }, { body }) { await db.query('update notification set read_at = now() where user_id = $1 and id <= $2 and read_at is null', [actor.id, body.upTo]); return {}; },
};
