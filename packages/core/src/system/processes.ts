// Lebenszeichen: so sieht jeder Server auch die anderen und den Umwandler
import type { Db } from '../runtime.ts';

export interface Beat { id: string; kind: 'server' | 'converter'; name: string; version: string; startedAt: string; calls?: number; errors?: number; p95Ms?: number; memoryBytes?: number }
export async function beat(db: Db, p: Beat): Promise<void> {
  await db.query(`insert into server_process (id, kind, name, version, started_at, calls, errors, p95_ms, memory_bytes) values ($1::uuid, $2, $3, $4, $5::timestamptz, $6, $7, $8, $9)
    on conflict (id) do update set seen_at = now(), calls = excluded.calls, errors = excluded.errors, p95_ms = excluded.p95_ms, memory_bytes = excluded.memory_bytes`, [p.id, p.kind, p.name, p.version, p.startedAt, p.calls ?? 0, p.errors ?? 0, p.p95Ms ?? 0, p.memoryBytes ?? 0]);
  // Abgestürzte Server verschwinden nach einer Stunde, ein fehlender Umwandler bleibt eine Woche lang eine Störung
  await db.query("delete from server_process where seen_at < now() - case kind when 'server' then interval '1 hour' else interval '7 days' end or (kind = 'converter' and seen_at < now() - interval '5 minutes' and exists (select 1 from server_process s where s.kind = 'converter' and s.seen_at > now() - interval '2 minutes'))");
}
export const leave = (db: Db, id: string): Promise<unknown> => db.query('delete from server_process where id = $1::uuid', [id]);
