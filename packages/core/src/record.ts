import type { Db, Record_, RecordEntry } from './runtime.ts';

const json = (value: unknown) => value === undefined ? null : JSON.stringify(value);

/** Schreibt eine Änderung ins Protokoll. Immer mit dem `db` der laufenden Transaktion aufrufen, kein Paket schreibt an `event` vorbei. */
export const record: Record_ = async (db, e) => {
  await db.query(
    'insert into event (actor_id, request_id, object_type, object_id, part_id, action, before, after, change_id, note) values ($1, $2::uuid, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)',
    [e.actorId, e.requestId, e.objectType, String(e.objectId), e.partId ?? null, e.action, json(e.before), json(e.after), e.changeId ?? null, e.note ?? null]);
};

/** Wie `record` für viele Änderungen auf einmal: 5.000 Einträge je Abfrage, in der übergebenen Reihenfolge. */
export async function recordAll(db: Db, entries: readonly RecordEntry[]): Promise<void> {
  for (let i = 0; i < entries.length; i += 5000) await db.query(
    `insert into event (actor_id, request_id, object_type, object_id, part_id, action, before, after, change_id, note)
     select e."actorId", e."requestId", e."objectType", e."objectId", e."partId", e.action, e.before, e.after, e."changeId", e.note
     from jsonb_to_recordset($1::jsonb) as e("actorId" bigint, "requestId" uuid, "objectType" text, "objectId" text, "partId" bigint, action text, before jsonb, after jsonb, "changeId" bigint, note text)`,
    [JSON.stringify(entries.slice(i, i + 5000))]);
}
