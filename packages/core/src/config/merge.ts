// Führt zwei Stände der Konfiguration zusammen, die aus demselben Ausgangsstand entstanden sind. Für gleichzeitiges Arbeiten am Entwurf und für „Rückgängig“.
import { canonical } from './compare.ts';
import { resolveClasses, type Snapshot } from './snapshot.ts';

type Item = Record<string, unknown>;
/** Woran ein Eintrag einer Liste zu erkennen ist. Listen ohne Kennung, zum Beispiel erlaubte Werte, gelten als ein einziger Wert. */
const idOf = (x: unknown): string | undefined => {
  if (typeof x !== 'object' || x === null) return undefined;
  const o = x as Item, id = o['key'] ?? o['code'] ?? o['attributeKey'] ?? (o['from'] !== undefined ? `${String(o['from'])}>${String(o['to'])}` : undefined);
  return id === undefined ? undefined : String(id);
};
const keyed = (x: unknown): x is Item[] => Array.isArray(x) && x.length > 0 && x.every(i => idOf(i) !== undefined), isObject = (x: unknown): x is Item => typeof x === 'object' && x !== null && !Array.isArray(x);

function merge(base: unknown, mine: unknown, theirs: unknown, path: string[], clash: (path: string[]) => void): unknown {
  if (canonical(mine) === canonical(base)) return theirs;
  if (canonical(theirs) === canonical(base) || canonical(mine) === canonical(theirs)) return mine;
  const lists = [base, mine, theirs];
  if (lists.every(Array.isArray) && lists.some(keyed) && lists.every(l => !(l as unknown[]).length || keyed(l))) {
    const [b, m, t] = lists.map(l => new Map((l as Item[]).map(i => [idOf(i)!, i]))) as [Map<string, Item>, Map<string, Item>, Map<string, Item>], out: unknown[] = [];
    for (const id of new Set([...t.keys(), ...m.keys()])) { const v = merge(b.get(id), m.get(id), t.get(id), [...path, id], clash); if (v !== undefined) out.push(v); }
    return out;
  }
  if (isObject(mine) && isObject(theirs)) {
    const out: Item = {}, from = isObject(base) ? base : {};
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) { const v = merge(from[key], mine[key], theirs[key], [...path, key], clash); if (v !== undefined) out[key] = v; }
    return out;
  }
  clash(path);
  return mine;
}

const ownOnly = (s: Snapshot): Snapshot => ({ ...s, classes: s.classes.map(c => ({ ...c, attributes: c.attributes.filter(a => !a.inheritedFrom) })) });
/**
 * Überträgt alles, was `mine` gegenüber `base` ändert, auf `theirs`. Wurde dieselbe Angabe auf beiden Seiten verschieden geändert, gilt `mine`, und `clashes` nennt sie.
 * Rückgängig ist derselbe Vorgang rückwärts: `mergeSnapshots(nachher, vorher, jetzt)`.
 */
export function mergeSnapshots(base: Snapshot, mine: Snapshot, theirs: Snapshot): { snapshot: Snapshot; clashes: string[][] } {
  const clashes: string[][] = [], out = merge(ownOnly(base), ownOnly(mine), ownOnly(theirs), [], path => clashes.push(path)) as Snapshot;
  return { snapshot: { ...out, classes: resolveClasses(out.classes) }, clashes };
}
