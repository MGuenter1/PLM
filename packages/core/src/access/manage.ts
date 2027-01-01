// Personen, Rollen und Bereiche verwalten
import type { Input, Output } from '@plm/contracts';
import { redrawAssemblies } from '../design/thumbnail.ts';
import { ProblemError, type Field, type Text } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx, Db, Handlers } from '../runtime.ts';
import { demand } from './actor.ts';
import { createInvite, endSessions } from './identity.ts';

type User = Output<'userList'>[number];
interface UserRow { id: number; display_name: string; email: string | null; active: boolean; last_login_at: string | null; roles: User['roles'] | null }

/** Rechte gelten für das ganze System. Wer nur einen Bereich verwaltet, könnte sich sonst selbst mehr geben. */
const demandAll = (ctx: Ctx) => demand(ctx.actor, 'user.manage', null);
const wrong = (path: string, code: string, de: string, en: string) => new ProblemError('validation', { text: { de, en }, fields: [{ path, code, message: { de, en } } satisfies Field] });
const refuse = (text: Text) => new ProblemError('conflict', { text });

async function readUsers(db: Db, id?: number): Promise<User[]> {
  const rows = await db.query<UserRow>(`select u.id, u.display_name, u.email, u.active, u.last_login_at,
      (select json_agg(json_build_object('roleKey', a.role_key, 'areaId', a.area_id) order by a.area_id nulls first, a.role_key) from role_assignment a where a.user_id = u.id) as roles
    from app_user u ${id === undefined ? '' : 'where u.id = $1'} order by u.display_name, u.id`, id === undefined ? [] : [id]);
  return rows.map(u => ({ id: u.id, displayName: u.display_name, active: u.active, roles: u.roles ?? [], ...(u.email !== null && { email: u.email }), ...(u.last_login_at !== null && { lastLoginAt: u.last_login_at }) }));
}

/** Alle Änderungen an Rechten nacheinander, damit zwei gleichzeitige nicht zusammen die letzte Administration entfernen */
export const lock = (db: Db) => db.query('select pg_advisory_xact_lock(7463)');
/** Ohne jemanden, der Rechte vergeben darf, käme niemand mehr in die Verwaltung */
export async function keepManager(db: Db): Promise<void> {
  const [row] = await db.query<{ n: number }>("select count(distinct u.id)::int as n from app_user u join role_assignment a on a.user_id = u.id and a.area_id is null join role r on r.key = a.role_key where u.active and 'user.manage' = any(r.permissions)");
  if (!row!.n) throw refuse({ de: 'Danach könnte niemand mehr Personen und Rechte verwalten. Bitte zuerst einer anderen Person dieses Recht in allen Bereichen geben.', en: 'Nobody could manage people and permissions afterwards. Please give another person this permission in all areas first.' });
}

async function setRoles(ctx: Ctx, userId: number, roles: Input<'userSave'>['body']['roles']): Promise<void> {
  const known = new Set((await ctx.db.query<{ key: string }>('select key from role')).map(r => r.key)), areas = new Set((await ctx.db.query<{ id: number }>('select id from area')).map(a => a.id));
  for (const r of roles) if (!known.has(r.roleKey) || (r.areaId !== null && !areas.has(r.areaId))) throw wrong('roles', 'unknown', 'Diese Rolle oder diesen Bereich gibt es nicht mehr.', 'This role or area no longer exists.');
  const unique = [...new Map(roles.map(r => [`${r.roleKey} ${r.areaId}`, { role_key: r.roleKey, area_id: r.areaId }])).values()];
  // Was bleibt, behält seine Herkunft aus einer Gruppe
  await ctx.db.query('delete from role_assignment a where user_id = $1 and not exists (select 1 from jsonb_to_recordset($2::jsonb) as x(role_key text, area_id bigint) where x.role_key = a.role_key and x.area_id is not distinct from a.area_id)', [userId, JSON.stringify(unique)]);
  if (unique.length) await ctx.db.query('insert into role_assignment (user_id, role_key, area_id) select $1, x.role_key, x.area_id from jsonb_to_recordset($2::jsonb) as x(role_key text, area_id bigint) on conflict do nothing', [userId, JSON.stringify(unique)]);
}

export const handlers: Handlers = {
  async userList(ctx) { demandAll(ctx); return readUsers(ctx.db); },
  async userCreate(ctx, { body }) {
    demandAll(ctx);
    const name = body.displayName.trim(), email = body.email.trim().toLowerCase();
    if (!name) throw wrong('displayName', 'required', 'Bitte einen Namen angeben.', 'Please enter a name.');
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw wrong('email', 'pattern', 'Bitte eine gültige E-Mail-Adresse angeben.', 'Please enter a valid email address.');
    await lock(ctx.db);
    if ((await ctx.db.query('select 1 from app_user where lower(email) = $1', [email])).length) throw wrong('email', 'duplicate', 'Zu dieser E-Mail-Adresse gibt es schon eine Person.', 'There already is a person with this email address.');
    // Bis zur ersten Anmeldung mit dem Firmenkonto ist die E-Mail-Adresse die Kennung, siehe `identity.ts`
    const [row] = await ctx.db.query<{ id: number }>('insert into app_user (subject, display_name, email, locale) values ($1, $2, $3, $4) returning id', [`email:${email}`, name, email, ctx.config.me.locale]);
    await setRoles(ctx, row!.id, body.roles);
    const [user] = await readUsers(ctx.db, row!.id);
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'user', objectId: row!.id, action: 'created', after: { displayName: name, active: true, roles: user!.roles }, requestId: ctx.requestId });
    return user!;
  },
  async userSave(ctx, { id, body }) {
    demandAll(ctx);
    await lock(ctx.db);
    const [before] = await readUsers(ctx.db, id);
    if (!before) throw new ProblemError('not_found');
    if (id === ctx.actor.id && !body.active) throw refuse({ de: 'Die eigene Person lässt sich nicht sperren.', en: 'You cannot deactivate yourself.' });
    await ctx.db.query('update app_user set active = $2 where id = $1', [id, body.active]);
    await setRoles(ctx, id, body.roles);
    await keepManager(ctx.db);
    if (!body.active) await endSessions(ctx.db, id);
    const [after] = await readUsers(ctx.db, id);
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'user', objectId: id, action: 'changed', before: { active: before.active, roles: before.roles }, after: { active: after!.active, roles: after!.roles }, requestId: ctx.requestId });
    return after!;
  },
  async userInvite(ctx, { id }) {
    demandAll(ctx);
    const [user] = await ctx.db.query<{ active: boolean }>('select active from app_user where id = $1', [id]);
    if (!user) throw new ProblemError('not_found');
    if (!user.active) throw refuse({ de: 'Diese Person ist gesperrt. Bitte zuerst wieder freigeben.', en: 'This person is deactivated. Please activate them first.' });
    return createInvite(ctx.db, { userId: id, by: ctx.actor.id, requestId: ctx.requestId, now: ctx.now });
  },
  async roleSave(ctx, { key, body }) {
    demandAll(ctx);
    if (body.key !== key || key.startsWith('$')) throw wrong('key', 'pattern', 'Der Schlüssel der Rolle passt nicht.', 'The key of the role does not fit.');
    if (!body.label.de.trim()) throw wrong('label', 'required', 'Bitte einen Namen angeben.', 'Please enter a name.');
    if (!body.permissions.includes('read')) throw wrong('permissions', 'required', 'Ohne das Recht „Ansehen“ ist jede Rolle wirkungslos.', 'A role has no effect without the permission to view.');
    await lock(ctx.db);
    const [before] = await ctx.db.query('select label, permissions from role where key = $1', [key]), permissions = [...new Set(body.permissions)];
    await ctx.db.query('insert into role (key, label, permissions) values ($1, $2::jsonb, $3::text[]) on conflict (key) do update set label = excluded.label, permissions = excluded.permissions', [key, JSON.stringify(body.label), permissions]);
    await keepManager(ctx.db);
    const after = { label: body.label, permissions };
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'role', objectId: key, action: before ? 'changed' : 'created', ...(before && { before }), after, requestId: ctx.requestId });
    return { key, ...after };
  },
  async areaSave(ctx, { body }) {
    demandAll(ctx);
    const key = body.key.trim();
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(key)) throw wrong('key', 'pattern', 'Der Schlüssel braucht Kleinbuchstaben, Ziffern, Unterstrich oder Bindestrich.', 'The key needs lower-case letters, digits, underscore or hyphen.');
    if (!body.name.de.trim()) throw wrong('name', 'required', 'Bitte einen Namen angeben.', 'Please enter a name.');
    await lock(ctx.db);
    const all = new Map((await ctx.db.query<{ id: number; key: string; name: unknown; parent_id: number | null; restricted: boolean; single_person: boolean; active: boolean }>('select id, key, name, parent_id, restricted, single_person, active from area')).map(a => [a.id, a])), before = body.id === undefined ? undefined : all.get(body.id);
    if (body.id !== undefined && !before) throw new ProblemError('not_found');
    if ([...all.values()].some(a => a.key === key && a.id !== body.id)) throw wrong('key', 'duplicate', 'Diesen Schlüssel hat schon ein anderer Bereich.', 'Another area already has this key.');
    for (let at = body.parentId, steps = 0; at !== undefined; at = all.get(at)?.parent_id ?? undefined) {
      if (!all.has(at)) throw wrong('parentId', 'unknown', 'Den übergeordneten Bereich gibt es nicht.', 'The parent area does not exist.');
      if (at === body.id || steps++ > 50) throw wrong('parentId', 'cycle', 'Ein Bereich kann nicht unter sich selbst liegen.', 'An area cannot be below itself.');
    }
    const after = { key, name: body.name, parentId: body.parentId ?? null, restricted: body.restricted, singlePerson: body.singlePerson ?? false, active: body.active }, values = [key, JSON.stringify(body.name), after.parentId, after.restricted, after.singlePerson, after.active];
    const [row] = before ? await ctx.db.query<{ id: number }>('update area set key = $1, name = $2::jsonb, parent_id = $3, restricted = $4, single_person = $5, active = $6 where id = $7 returning id', [...values, before.id])
      : await ctx.db.query<{ id: number }>('insert into area (key, name, parent_id, restricted, single_person, active) values ($1, $2::jsonb, $3, $4, $5, $6) returning id', values);
    if (before && (before.restricted !== after.restricted || before.parent_id !== after.parentId)) await redrawAssemblies(ctx.db, ctx.actor.id);
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'area', objectId: row!.id, action: before ? 'changed' : 'created', ...(before && { before: { key: before.key, name: before.name, parentId: before.parent_id, restricted: before.restricted, singlePerson: before.single_person, active: before.active } }), after, requestId: ctx.requestId });
    return { id: row!.id, key, name: body.name, restricted: after.restricted, active: after.active, ...(after.parentId !== null && { parentId: after.parentId }), ...(after.singlePerson && { singlePerson: true }) };
  },
};
