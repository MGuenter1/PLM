// Leserechte je Attribut: an einer Stelle für alle Antworten, damit keine Route sie vergessen kann.
import type { Config } from '@plm/contracts';
import type { Actor } from '../runtime.ts';

type Json = Record<string, unknown>;
/** Attribute, deren Werte diese Person nicht lesen darf */
export const unreadableKeys = (config: Pick<Config, 'attributes'>, actor: Pick<Actor, 'roles'>): Set<string> => new Set(config.attributes.filter(a => a.readRoles?.length && !a.readRoles.some(r => actor.roles.has(r))).map(a => a.key));

/** Hier stehen Werte nach dem Schlüssel ihres Attributs */
const KEYED = new Set(['attrs', 'set', 'before', 'after']);
/** Nimmt die Werte aus einer Antwort heraus. Lässt alles Unveränderte, wie es ist, und kopiert nur, was sich ändert. */
export function redact<T>(value: T, keys: ReadonlySet<string>): T {
  const visit = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      if (typeof v[0] !== 'object') return v;   // Zahlen und Texte, in großen Strukturen sehr viele
      const list = v.filter(x => !isComparison(x) || !keys.has(x.key)).map(visit);
      return list.length === v.length && list.every((x, i) => x === v[i]) ? v : list;
    }
    if (typeof v !== 'object' || v === null) return v;
    let out: Json | undefined;
    for (const [key, x] of Object.entries(v)) {
      let next = visit(x);
      if (KEYED.has(key) && typeof next === 'object' && next !== null && !Array.isArray(next) && Object.keys(next).some(k => keys.has(k))) next = Object.fromEntries(Object.entries(next).filter(([k]) => !keys.has(k)));
      if (key === 'fields' && Array.isArray(next) && next.some(f => keys.has(f as string))) next = next.filter(f => !keys.has(f as string));
      if (next !== x) (out ??= { ...v as Json })[key] = next;
    }
    return out ?? v;
  };
  return keys.size ? visit(value) as T : value;
}
/** Eine Zeile aus dem Vergleich zweier Revisionen */
const isComparison = (x: unknown): x is { key: string } => typeof x === 'object' && x !== null && 'key' in x && 'left' in x;
