// Was unterscheidet zwei Stände der Konfiguration? Für den Entwurf, das Protokoll und das Zurücknehmen.
import { resolveClasses, type Snapshot } from './snapshot.ts';

export type ElementKind = 'unit' | 'list' | 'group' | 'attribute' | 'class' | 'numberScheme' | 'revisionScheme' | 'state' | 'transition';
export interface ConfigChange { kind: ElementKind; key: string; action: 'added' | 'changed' | 'retired'; /** Feld → vorher und nachher, bei Listen je Eintrag */ fields: Record<string, [unknown, unknown]> }

/** Gleich, egal in welcher Reihenfolge die Schlüssel stehen. Fehlend und leer sind dasselbe. */
export const canonical = (value: unknown): string => JSON.stringify(value, (_, v: unknown) =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null).sort(([a], [b]) => a < b ? -1 : 1)) : v) ?? 'null';

type Element = Record<string, unknown>;
const byKey = <T extends { key: string }>(list: T[], look: (x: T) => Element = x => ({ ...x })) => new Map(list.map(x => [x.key, look(x)]));
const parts = (s: Snapshot): Record<ElementKind, Map<string, Element>> => ({
  unit: new Map(s.units.map(u => [u.code, { ...u }])),
  list: byKey(s.lists, ({ items, ...l }) => ({ ...l, ...Object.fromEntries(items.map(i => [`items.${i.key}`, i])) })),
  group: byKey(s.groups), attribute: byKey(s.attributes),
  // Nur eigene Angaben: ein neues Attribut an der Oberklasse ist eine Änderung und nicht zwanzig
  class: byKey(s.classes, ({ attributes, ...c }) => ({ ...c, ...Object.fromEntries(attributes.filter(a => !a.inheritedFrom).map(a => [`attributes.${a.attributeKey}`, a])) })),
  // Der nächste Wert zählt im Betrieb weiter und gehört nicht zur Konfiguration
  numberScheme: byKey(s.numberSchemes, ({ nextValue: _, ...n }) => n), revisionScheme: byKey(s.revisionSchemes), state: byKey(s.states),
  transition: new Map(s.transitions.map(t => [`${t.from}>${t.to}`, { ...t }])),
});
const isOff = (x: Element) => x['state'] === 'retired' || x['active'] === false;

export function compareSnapshots(from: Snapshot, to: Snapshot): ConfigChange[] {
  const a = parts(from), b = parts(to), out: ConfigChange[] = [];
  for (const kind of Object.keys(a) as ElementKind[]) {
    for (const [key, now] of b[kind]) {
      const old = a[kind].get(key), fields: ConfigChange['fields'] = {};
      for (const f of new Set([...Object.keys(old ?? {}), ...Object.keys(now)])) if (canonical(old?.[f] ?? null) !== canonical(now[f] ?? null)) fields[f] = [old?.[f] ?? null, now[f] ?? null];
      if (Object.keys(fields).length) out.push({ kind, key, action: !old ? 'added' : isOff(now) && !isOff(old) ? 'retired' : 'changed', fields });
    }
    for (const [key, old] of a[kind]) if (!b[kind].has(key)) out.push({ kind, key, action: 'retired', fields: Object.fromEntries(Object.entries(old).map(([f, v]) => [f, [v, null]])) });
  }
  return out;
}

/**
 * Ergänzt einen Entwurf um alles, was es schon gibt und was in ihm fehlt: stillgelegt statt gelöscht, denn alte Revisionen zeigen die Werte weiter.
 * Danach steht im Entwurf genau das, was nach dem Veröffentlichen gilt. Den Zählerstand der Nummernkreise bestimmt immer der Betrieb.
 */
export function completeSnapshot(draft: Snapshot, live: Snapshot): Snapshot {
  const missing = <T>(all: T[], own: T[], key: (x: T) => string) => { const known = new Set(own.map(key)); return all.filter(x => !known.has(key(x))); };
  const attributes = [...draft.attributes, ...missing(live.attributes, draft.attributes, a => a.key).map(a => ({ ...a, state: 'retired' as const }))];
  const usedGroups = new Set(attributes.map(a => a.groupKey)), liveLists = new Map(live.lists.map(l => [l.key, l])), counters = new Map(live.numberSchemes.map(n => [n.key, n.nextValue]));
  return {
    units: [...draft.units, ...missing(live.units, draft.units, u => u.code)],
    lists: [
      ...draft.lists.map(l => ({ ...l, items: [...l.items, ...missing(liveLists.get(l.key)?.items ?? [], l.items, i => i.key).map(i => ({ ...i, active: false }))] })),
      ...missing(live.lists, draft.lists, l => l.key).map(l => ({ ...l, active: false })),
    ],
    groups: [...draft.groups, ...missing(live.groups, draft.groups, g => g.key).filter(g => usedGroups.has(g.key))],
    attributes,
    classes: resolveClasses([...draft.classes, ...missing(live.classes, draft.classes, c => c.key).map(c => ({ ...c, active: false }))]),
    numberSchemes: [...draft.numberSchemes.map(n => ({ ...n, nextValue: counters.get(n.key) ?? n.nextValue })), ...missing(live.numberSchemes, draft.numberSchemes, n => n.key)],
    revisionSchemes: [...draft.revisionSchemes, ...missing(live.revisionSchemes, draft.revisionSchemes, r => r.key)],
    states: [...draft.states, ...missing(live.states, draft.states, s => s.key)],
    transitions: draft.transitions,
  };
}
