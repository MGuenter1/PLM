import type { AttributeDef, Attrs, AttrValue } from '@plm/contracts';
import { entriesOf, lookup, scopeOf } from './attributes.ts';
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
 * Fehlen Angaben, bleiben keine losen Trennzeichen stehen: aus „Welle 20× – “ wird „Welle 20“. Ein fehlendes Maß in der Mitte bleibt als „?“ sichtbar.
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
  return text.replace(/\s+/g, ' ').replace(/(×\s*)+(?=[–,]|$)/gu, ' ').replace(/×(?=\s*×)/gu, '×?').replace(/(^|\s)×(?=\S)/gu, '$1?×').replace(/–(\s*–)+/gu, '–').replace(/\s+/g, ' ').replace(/(\s*[×–,/·-])+\s*$/u, '').trim() || fallback;
}

const words = (text: string) => text.toLowerCase().replaceAll('ß', 'ss').split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
/** Übliche Wörter für Klassen des Startkatalogs, zusätzlich zu deren Namen */
const CALLED: Record<string, string[]> = {
  zylinderschraube: ['innensechskantschraube'], mutter: ['sechskantmutter', 'hutmutter'], scheibe: ['unterlegscheibe', 'u-scheibe', 'washer'], stift: ['zylinderstift', 'passstift', 'spannstift', 'kegelstift', 'pin'], lager: ['kugellager', 'rillenkugellager', 'kegelrollenlager', 'zylinderrollenlager', 'nadellager', 'wälzlager', 'bearing'],
  dichtung: ['o-ring', 'dichtring', 'wellendichtring', 'radialwellendichtring'], normteil: ['schraube', 'passfeder', 'sicherungsring', 'din', 'iso'], zahnrad: ['ritzel', 'stirnrad'], motor: ['getriebemotor', 'drehstrommotor', 'servomotor'],
};
/**
 * Klasse, die zu einem Namen aus dem CAD passt: „Zylinderschraube ISO 4762 M5x16“ ist kein Fertigungsteil. Ohne Anhaltspunkt die erste übliche. Nur ganze Wörter zählen, ein Lagerbock ist kein Lager.
 * Verlangt die genaue Klasse schon beim Anlegen Maße, die das CAD nicht liefert, gilt die nächste Oberklasse, die ohne auskommt.
 */
export function guessClass(config: Snapshot, name: string, kind: 'part' | 'assembly'): string | undefined {
  const usable = config.classes.filter(c => c.active && c.selectable && (c.kind === 'assembly') === (kind === 'assembly')), said = new Set(words(name));
  const fits = usable.filter(c => c.parentKey && [c.label.de, c.label.en ?? '', ...CALLED[c.key] ?? []].some(n => { const w = words(n); return w.length > 0 && w.every(x => said.has(x)); }));
  // „DIN“ und „ISO“ sagen nur Normteil, ein genauerer Treffer geht vor
  const exact = fits.filter(c => !fits.some(o => o !== c && o.parentKey === c.key)), plain = usable.filter(c => c.parentKey && c.kind === (kind === 'assembly' ? 'assembly' : 'component'));
  const ready = (key: string) => !entriesOf(config, key).some(e => e.rule.requiredFrom === 'in_work' && e.rule.defaultValue === undefined && e.def.origin === 'manual' && e.def.dataType !== 'computed');
  for (let at = exact[0]; at; at = usable.find(c => c.key === at!.parentKey)) if (ready(at.key)) return at.key;
  return [...plain].sort((a, b) => a.sort - b.sort).sort((a, b) => Number(ready(b.key)) - Number(ready(a.key)))[0]?.key;
}
