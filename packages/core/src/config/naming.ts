import type { AttributeDef, Attrs, AttrValue } from '@plm/contracts';
import { lookup, scopeOf } from './attributes.ts';
import { compile, evaluate } from './expression.ts';

type Snapshot = Parameters<typeof lookup>[0];
export type Locale = 'de' | 'en';

const formats = new Map<string, Intl.NumberFormat>();
const formatter = (locale: Locale) => formats.get(locale) ?? formats.set(locale, new Intl.NumberFormat(locale, { maximumFractionDigits: 10, useGrouping: false })).get(locale)!;

/** Stellt einen Wert so dar, wie er in einer Benennung steht: Beschriftung statt Schlüssel, Dezimalkomma im Deutschen, ohne Einheit. */
export function displayValue(config: Snapshot, def: AttributeDef | undefined, value: AttrValue | null, locale: Locale): string {
  const label = (key: string) => { const item = def?.listKey ? lookup(config).lists.get(def.listKey)?.get(key) : undefined; return item ? (locale === 'en' && item.label.en) || item.label.de : key; };
  const num = (v: number) => formatter(locale).format(v);
  if (value === null) return '';
  if (typeof value === 'number') return num(value);
  if (typeof value === 'boolean') return locale === 'de' ? (value ? 'ja' : 'nein') : value ? 'yes' : 'no';
  if (Array.isArray(value)) return value.map(label).join(', ');
  if (typeof value === 'object') return value.min === undefined ? `≤ ${num(value.max!)}` : value.max === undefined ? `≥ ${num(value.min)}` : `${num(value.min)} … ${num(value.max)}`;
  return label(value);
}

/** Benennungsregel der Klasse, sonst die der nächsten Oberklasse mit Regel */
export function nameRuleOf(config: Snapshot, classKey: string): string | undefined {
  const { classes } = lookup(config);
  for (let at = classes.get(classKey), n = 0; at && n < 50; at = at.parentKey ? classes.get(at.parentKey) : undefined, n++) if (at.nameRule) return at.nameRule;
  return undefined;
}

/**
 * Setzt die Benennung nach der Regel der Klasse zusammen, sonst nach der nächsten Oberklasse mit Regel.
 * Fehlen Angaben, bleiben keine losen Trennzeichen stehen: aus „Welle 20× – “ wird „Welle 20“.
 */
export function buildName(config: Snapshot, classKey: string, attrs: Attrs, locale: Locale = 'de'): string {
  const { classes, defs } = lookup(config);
  const own = classes.get(classKey), rule = nameRuleOf(config, classKey);
  const fallback = own ? (locale === 'en' && own.label.en) || own.label.de : '';
  if (!rule) return fallback;
  let text: string;
  try {
    const out = evaluate(compile(rule), { get: key => key === '$class' ? fallback : scopeOf(attrs).get(key), text: (key, value) => displayValue(config, key ? defs.get(key) : undefined, value, locale) });
    text = out === null ? '' : displayValue(config, undefined, out, locale);
  } catch { return fallback; }
  return text.replace(/\s+/g, ' ').replace(/(\s*[×–,/·-])+\s*$/u, '').trim() || fallback;
}
