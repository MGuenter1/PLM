import type { Loader } from './loader.ts';

/** Erfundene Personen: je Grundrolle eine, dazu eine mit allen Rollen für die Vorschau und eine mit eingeschränkter Sicht. */
export const PEOPLE = [
  { subject: 'dev:alle', name: 'Alex Berger', roles: ['designer', 'bom', 'approver', 'admin'] }, { subject: 'dev:konstruktion', name: 'Kim Lang', roles: ['designer'] }, { subject: 'dev:stueckliste', name: 'Robin Maurer', roles: ['bom'] },
  { subject: 'dev:freigabe', name: 'Toni Weiß', roles: ['approver'] }, { subject: 'dev:administration', name: 'Sascha Vogt', roles: ['admin'] }, { subject: 'dev:leser', name: 'Jo Winter', roles: ['reader'] },
  /** sieht das Kundenprojekt nicht */
  { subject: 'dev:getriebe', name: 'Mika Sommer', roles: ['designer'], area: 'getriebe' },
] as const;
export type Subject = (typeof PEOPLE)[number]['subject'];

export interface Base { user: Record<Subject, number>; area: Record<'getriebe' | 'normteile' | 'kundenprojekt', number> }
export function addPeople(load: Loader): Base {
  const area = {
    getriebe: load.insert('area', { key: 'getriebe', name: { de: 'Getriebe', en: 'Gear units' }, parent_id: null, restricted: false, active: true }),
    normteile: load.insert('area', { key: 'normteile', name: { de: 'Norm- und Kaufteile', en: 'Standard and purchased parts' }, parent_id: null, restricted: false, active: true }),
    kundenprojekt: load.insert('area', { key: 'kundenprojekt', name: { de: 'Kundenprojekt Nord', en: 'Customer project North' }, parent_id: null, restricted: true, active: true }),
  };
  const user = Object.fromEntries(PEOPLE.map(p => {
    const id = load.insert('app_user', { subject: p.subject, display_name: p.name, email: null, locale: 'de', active: true, settings: {} });
    for (const role_key of p.roles) load.insert('role_assignment', { user_id: id, role_key, area_id: 'area' in p ? area[p.area] : null });
    return [p.subject, id];
  })) as Record<Subject, number>;
  return { user, area };
}
/** Feste, wiederholbare UUID aus einem Text, damit jeder Lauf dieselben Kennungen ergibt */
export function uid(text: string): string {
  const h = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  for (let i = 0; i < text.length; i++) for (let k = 0; k < 4; k++) { h[k] = Math.imul(h[k]! ^ (text.charCodeAt(i) + k * 7), 0x01000193 + k * 2); h[k]! ^= h[k]! >>> 13; }
  const x = h.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-8${x.slice(17, 20)}-${x.slice(20, 32)}`;
}
