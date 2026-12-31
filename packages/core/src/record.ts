import type { Record_ } from './runtime.ts';

const json = (value: unknown) => value === undefined ? null : JSON.stringify(value);

/** Schreibt eine Änderung ins Protokoll. Immer mit dem `db` der laufenden Transaktion aufrufen, kein Paket schreibt an `event` vorbei. */
export const record: Record_ = async (db, e) => {
  await db.query(
    'insert into event (actor_id, request_id, object_type, object_id, part_id, action, before, after, change_id, note) values ($1, $2::uuid, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)',
    [e.actorId, e.requestId, e.objectType, String(e.objectId), e.partId ?? null, e.action, json(e.before), json(e.after), e.changeId ?? null, e.note ?? null]);
};
