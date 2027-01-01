// Benachrichtigungen: wer sie bekommt und in welcher Form. Niemand erfährt von sich selbst oder von etwas, das er nicht sehen darf.
import type { NoticePayload, Permission } from '@plm/contracts';
import { canSee, loadAccess, type Access } from '../access/actor.ts';
import type { Ctx, Db } from '../runtime.ts';

export type Notice = NoticePayload & { kind: string; areaId: number; to: readonly (number | null | undefined)[] };
type Sender = Pick<Ctx, 'db'> & { actor?: { id: number } | undefined };

/** Ohne Zugang zum Bereich oder stillgelegt: bekommt nichts */
export function mayRead(access: Access, userId: number, areaId: number): boolean {
  try { const { actor } = access.actor(userId); return actor.can('read') && canSee(actor, areaId); } catch { return false; }
}

export async function notify({ db, actor }: Sender, notices: readonly Notice[], known?: Access): Promise<void> {
  if (!notices.some(n => n.to.some(id => id != null && id !== actor?.id))) return;
  const access = known ?? await loadAccess(db), rows = notices.flatMap(({ kind, areaId, to, ...payload }) => [...new Set(to)].filter((id): id is number => id != null && id !== actor?.id && mayRead(access, id, areaId)).map(user_id => ({ user_id, kind, payload })));
  if (rows.length) await db.query('insert into notification (user_id, kind, payload) select user_id, kind, payload from jsonb_to_recordset($1::jsonb) as x(user_id bigint, kind text, payload jsonb)', [JSON.stringify(rows)]);
}

/** Alle, die in diesem Bereich entscheiden dürfen. Die Administration zählt nicht von selbst dazu. */
export async function peopleWith(db: Db, access: Access, permission: Permission, areaId: number): Promise<number[]> {
  const users = await db.query<{ id: number }>('select id from app_user where active order by id');
  return users.map(u => u.id).filter(id => { try { const { actor } = access.actor(id); return actor.can(permission, areaId) && canSee(actor, areaId); } catch { return false; } });
}
export const subscribersOf = async (db: Db, partIds: readonly number[]): Promise<{ user: number; part: number }[]> =>
  db.query('select user_id as "user", part_id as part from subscription where part_id = any($1::bigint[]) order by user_id, part_id', [partIds]);

/** Kurzer Auszug in einer Zeile */
export const excerpt = (text: string, length = 120): string => { const line = text.replace(/\s+/g, ' ').trim(); return line.length > length ? `${line.slice(0, length - 1).trimEnd()}…` : line; };
