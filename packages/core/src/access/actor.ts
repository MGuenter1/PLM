import type { Static } from '@sinclair/typebox';
import type { Area, Config, Me, Permission, Role } from '@plm/contracts';
import { ProblemError } from '../problem.ts';
import type { Actor, Db } from '../runtime.ts';

type MeData = Static<typeof Me>;
interface UserRow { id: number; display_name: string; locale: 'de' | 'en'; settings: Record<string, unknown>; active: boolean }
interface Grant { role_key: string; area_id: number | null }

/** Benutzer, Rollen und Bereiche aus dem Arbeitsspeicher. Wird bei jeder Meldung auf `plm_access` neu gelesen. */
export interface Access {
  areas: Static<typeof Area>[];
  roles: Static<typeof Role>[];
  actor(userId: number): { actor: Actor; me: MeData };
}

export async function loadAccess(db: Db): Promise<Access> {
  const users = new Map((await db.query<UserRow>('select id, display_name, locale, settings, active from app_user')).map(u => [u.id, u]));
  const roles = (await db.query<{ key: string; label: { de: string }; permissions: Permission[] }>('select key, label, permissions from role order by key'));
  const areas = (await db.query<{ id: number; key: string; name: { de: string }; parent_id: number | null; restricted: boolean; active: boolean; single_person: boolean }>('select id, key, name, parent_id, restricted, active, single_person from area order by id'));
  const grants = new Map<number, Grant[]>();
  for (const g of await db.query<Grant & { user_id: number }>('select user_id, role_key, area_id from role_assignment')) grants.set(g.user_id, [...grants.get(g.user_id) ?? [], g]);
  const permissionsOf = new Map(roles.map(r => [r.key, r.permissions]));
  const parentOf = new Map(areas.map(a => [a.id, a.parent_id]));

  const build = (userId: number) => {
    const user = users.get(userId);
    if (!user?.active) throw new ProblemError('unauthenticated');
    const everywhere = new Set<Permission>(), perArea = new Map<number, Set<Permission>>();
    for (const g of grants.get(userId) ?? []) {
      const target = g.area_id === null ? everywhere : perArea.get(g.area_id) ?? perArea.set(g.area_id, new Set()).get(g.area_id)!;
      permissionsOf.get(g.role_key)?.forEach(p => target.add(p));
    }
    const anywhere = new Set([...everywhere, ...[...perArea.values()].flatMap(set => [...set])]);
    const can = (permission: Permission, areaId?: number | null): boolean => {
      if (everywhere.has(permission)) return true;
      if (areaId === undefined) return anywhere.has(permission);
      for (let id: number | null | undefined = areaId; id != null; id = parentOf.get(id)) if (perArea.get(id)?.has(permission)) return true;
      return false;
    };
    // Offene Bereiche sieht jeder mit Leserecht. Ein gesperrter Bereich verlangt eine Rolle dort oder in allen Bereichen.
    const locked = (id: number | null | undefined): boolean => { for (; id != null; id = parentOf.get(id)) if (areas.find(a => a.id === id)?.restricted) return true; return false; };
    const visibleAreas = everywhere.has('read') ? 'all' as const : new Set(areas.filter(a => can('read', a.id) || (anywhere.has('read') && !locked(a.id))).map(a => a.id));
    const actor: Actor = { id: user.id, can, visibleAreas, roles: new Set((grants.get(userId) ?? []).map(g => g.role_key)) };
    const me: MeData = {
      id: user.id, displayName: user.display_name, locale: user.locale, settings: user.settings,
      grants: [...(everywhere.size ? [{ areaId: null, permissions: [...everywhere] }] : []), ...[...perArea].map(([areaId, set]) => ({ areaId, permissions: [...set] }))],
    };
    return { actor, me };
  };
  const cache = new Map<number, { actor: Actor; me: MeData }>();
  return {
    roles,
    areas: areas.map(a => ({ id: a.id, key: a.key, name: a.name, restricted: a.restricted, active: a.active, ...(a.single_person && { singlePerson: true }), ...(a.parent_id !== null && { parentId: a.parent_id }) })),
    actor: userId => cache.get(userId) ?? cache.set(userId, build(userId)).get(userId)!,
  };
}

export const canSee = (actor: Actor, areaId: number): boolean => actor.visibleAreas === 'all' || actor.visibleAreas.has(areaId);
/** Liegt dieser Bereich in einem gesperrten? */
export function isLocked(areas: readonly Static<typeof Area>[], id: number): boolean {
  for (let at = areas.find(a => a.id === id), n = 0; at && n < 50; at = at.parentId === undefined ? undefined : areas.find(a => a.id === at!.parentId), n++) if (at.restricted) return true;
  return false;
}
/** Sichtbare Bereiche als Liste für Abfragen, `null` = alle */
export const areasOf = (actor: Actor): number[] | null => actor.visibleAreas === 'all' ? null : [...actor.visibleAreas];

/** Wirft `forbidden`, wenn das Recht im Bereich fehlt. */
export function demand(actor: Actor, permission: Permission, areaId?: number | null): void {
  if (!actor.can(permission, areaId)) throw new ProblemError('forbidden');
}

/** Rechte, die jemand an einem Objekt dieses Bereichs hat. Die Oberfläche blendet danach Aktionen aus. */
export const allowedIn = (actor: Actor, config: Config, areaId: number): Permission[] =>
  [...new Set(config.roles.flatMap(r => r.permissions))].filter(p => actor.can(p, areaId));
