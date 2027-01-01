// Wer sich anmeldet und welche Person das hier ist: Einladungen, Sitzungen und die Zuordnung zum Firmenkonto.
import { ProblemError } from '../problem.ts';
import { record } from '../record.ts';
import type { Db } from '../runtime.ts';
import { hashSecret, randomSecret } from '../secret.ts';
import { keepManager, lock } from './manage.ts';

const INVITE_HOURS = 24;

/** Einmaliger Link zum Festlegen des Kennworts. Ein neuer macht den alten ungültig. */
export async function createInvite(db: Db, o: { userId: number; by: number | null; requestId: string; now: Date }): Promise<{ secret: string; expiresAt: string }> {
  const secret = randomSecret(), expiresAt = new Date(o.now.getTime() + INVITE_HOURS * 3_600_000).toISOString();
  await db.query('insert into invite (user_id, token_hash, created_by, expires_at) values ($1, $2, $3, $4::timestamptz) on conflict (user_id) do update set token_hash = excluded.token_hash, created_by = excluded.created_by, created_at = now(), expires_at = excluded.expires_at', [o.userId, await hashSecret(secret), o.by, expiresAt]);
  await record(db, { actorId: o.by, objectType: 'user', objectId: o.userId, action: 'invited', requestId: o.requestId });
  return { secret, expiresAt };
}
export async function readInvite(db: Db, secret: string): Promise<{ userId: number; name: string; email: string | null }> {
  const [row] = await db.query<{ userId: number; name: string; email: string | null }>('select u.id as "userId", u.display_name as name, u.email from invite i join app_user u on u.id = i.user_id where i.token_hash = $1 and i.expires_at > now() and u.active', [await hashSecret(secret)]);
  if (!row) throw new ProblemError('not_found', { text: { de: 'Dieser Link ist abgelaufen oder wurde schon benutzt. Die Administration kann einen neuen erstellen.', en: 'This link has expired or has already been used. An administrator can create a new one.' } });
  return row;
}
export const endSessions = async (db: Db, userId: number, exceptId?: number): Promise<void> => {
  await db.query('delete from session where user_id = $1 and id is distinct from $2', [userId, exceptId ?? null]);
  await db.query('delete from sign_proof where user_id = $1', [userId]);
  if (exceptId === undefined) await db.query('delete from invite where user_id = $1', [userId]);
};
/** Kennwort festlegen, `hash` kommt fertig vom Server. Alle anderen Sitzungen enden. */
export async function setPassword(db: Db, userId: number, hash: string, keepSession?: number): Promise<void> {
  await db.query('insert into account (user_id, password_hash) values ($1, $2) on conflict (user_id) do update set password_hash = excluded.password_hash, changed_at = now()', [userId, hash]);
  await endSessions(db, userId, keepSession);
  await record(db, { actorId: userId, objectType: 'user', objectId: userId, action: 'password_set', requestId: crypto.randomUUID() });
}

/** Erstes Konto und Notzugang, nur über die Befehlszeile des Servers. */
export async function ensureAdmin(db: Db, email: string, name?: string): Promise<{ userId: number; created: boolean; secret: string; expiresAt: string }> {
  const mail = email.trim().toLowerCase(), requestId = crypto.randomUUID();
  return db.tx(async tx => {
    await lock(tx);
    const [role] = await tx.query<{ key: string }>("select key from role where 'user.manage' = any(permissions) order by key <> 'admin', key limit 1");
    if (!role) throw new Error('Es gibt keine Rolle, die Personen verwalten darf.');
    const [known] = await tx.query<{ id: number }>('select id from app_user where lower(email) = $1', [mail]);
    const id = known?.id ?? (await tx.query<{ id: number }>('insert into app_user (subject, display_name, email) values ($1, $2, $3) returning id', [`email:${mail}`, name?.trim() || mail, mail]))[0]!.id;
    if (known) await tx.query('update app_user set active = true where id = $1', [id]);
    await tx.query('insert into role_assignment (user_id, role_key, area_id) values ($1, $2, null) on conflict (user_id, role_key, area_id) do update set from_group = false', [id, role.key]);
    await record(tx, { actorId: null, objectType: 'user', objectId: id, action: known ? 'changed' : 'created', after: { active: true, roles: [{ roleKey: role.key, areaId: null }] }, note: 'Befehlszeile des Servers', requestId });
    return { userId: id, created: !known, ...await createInvite(tx, { userId: id, by: null, requestId, now: new Date() }) };
  });
}

export interface CompanyIdentity { /** fest je Person und Anbieter */ subject: string; name: string; email?: string | undefined; groups: readonly string[] }
/** Gruppe → Rollen, je „rolle“ für alle Bereiche oder „rolle@bereich“ */
export type GroupRoles = Readonly<Record<string, readonly string[]>>;

/**
 * Findet die Person zum Firmenkonto: nach der festen Kennung, beim ersten Mal nach der E-Mail-Adresse, sonst entsteht sie neu,
 * sofern eine ihrer Gruppen hier eine Rolle gibt. Danach stimmen die Rollen aus Gruppen wieder mit dem Firmenkonto überein.
 */
export async function personFor(db: Db, who: CompanyIdentity, groupRoles: GroupRoles, log: (text: string) => void = () => {}): Promise<number> {
  return db.tx(async tx => {
    await lock(tx);
    const requestId = crypto.randomUUID(), mail = who.email?.trim().toLowerCase();
    const roles = new Set((await tx.query<{ key: string }>('select key from role')).map(r => r.key)), areas = new Map((await tx.query<{ id: number; key: string }>('select id, key from area')).map(a => [a.key, a.id]));
    const wanted = new Map<string, { role_key: string; area_id: number | null }>();
    for (const entry of who.groups.flatMap(g => Object.hasOwn(groupRoles, g) ? groupRoles[g]! : [])) {
      const [role = '', area] = entry.split('@'), areaId = area === undefined ? null : areas.get(area);
      if (!roles.has(role) || areaId === undefined) { log(`PLM_OIDC_GROUPS: „${entry}“ gibt es hier nicht und wird übergangen.`); continue; }
      wanted.set(entry, { role_key: role, area_id: areaId });
    }
    let [person] = await tx.query<{ id: number; active: boolean }>('select id, active from app_user where subject = $1', [who.subject]);
    if (!person && mail) {
      // Nur eine Person, die noch mit keinem Firmenkonto verbunden ist. Sonst übernähme ein neu vergebenes Postfach ein altes Konto.
      [person] = await tx.query<{ id: number; active: boolean }>("update app_user set subject = $1 where lower(email) = $2 and subject like 'email:%' returning id, active", [who.subject, mail]);
      if (person) await record(tx, { actorId: person.id, objectType: 'user', objectId: person.id, action: 'linked', requestId });
    }
    if (!person) {
      if (!wanted.size) throw new ProblemError('forbidden', { text: { de: 'Für dieses Firmenkonto gibt es hier noch keinen Zugang. Bitte an die Administration wenden.', en: 'There is no access for this company account yet. Please contact an administrator.' } });
      const taken = mail && (await tx.query('select 1 from app_user where lower(email) = $1', [mail])).length;
      if (taken) throw new ProblemError('forbidden', { text: { de: 'Zu dieser E-Mail-Adresse gehört hier schon ein anderes Firmenkonto. Bitte an die Administration wenden.', en: 'This email address already belongs to another company account. Please contact an administrator.' } });
      [person] = await tx.query<{ id: number; active: boolean }>('insert into app_user (subject, display_name, email) values ($1, $2, $3) returning id, active', [who.subject, who.name.slice(0, 200) || mail || who.subject, mail ?? null]);
      await record(tx, { actorId: null, objectType: 'user', objectId: person!.id, action: 'created', after: { displayName: who.name, active: true }, note: 'Firmenkonto', requestId });
    }
    const { id, active } = person!;
    if (!active) throw new ProblemError('forbidden', { text: { de: 'Dieses Konto ist gesperrt. Bitte an die Administration wenden.', en: 'This account is deactivated. Please contact an administrator.' } });
    const list = JSON.stringify([...wanted.values()]), source = 'jsonb_to_recordset($2::jsonb) as x(role_key text, area_id bigint)';
    const sync = async (db: Db) => {
      const gone = await db.query(`delete from role_assignment a where user_id = $1 and from_group and not exists (select 1 from ${source} where x.role_key = a.role_key and x.area_id is not distinct from a.area_id) returning role_key, area_id`, [id, list]);
      const fresh = await db.query(`insert into role_assignment (user_id, role_key, area_id, from_group) select $1, x.role_key, x.area_id, true from ${source} on conflict do nothing returning role_key, area_id`, [id, list]);
      if (gone.length) await keepManager(db);
      if (gone.length || fresh.length) await record(db, { actorId: null, objectType: 'user', objectId: id, action: 'changed', before: { groupRoles: gone }, after: { groupRoles: fresh }, note: 'Gruppen des Firmenkontos', requestId });
    };
    // Die letzte Administration verliert ihre Rolle auch dann nicht, wenn im Firmenkonto eine Gruppe fehlt
    try { await tx.tx(sync); } catch (error) { if (!(error instanceof ProblemError)) throw error; log(`Rollen von Person ${id} bleiben, wie sie sind: ${error.message}`); }
    return id;
  });
}
