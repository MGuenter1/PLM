// Wandelt vorhandene Werte um, wenn ein Attribut einen anderen Typ, eine andere Einheit oder eine andere Liste bekommt.
// Grundsatz: lieber stehen lassen als raten. Was nicht eindeutig ist, bleibt unverändert und wird im Probelauf gemeldet.
import type { AttributeDef, AttrValue } from '@plm/contracts';
import { isDay } from './attributes.ts';
import { roundTo } from './expression.ts';
import { displayValue } from './naming.ts';
import type { Snapshot } from './snapshot.ts';

type Unit = Snapshot['units'][number];
type List = Snapshot['lists'][number];
export interface Converted { value: AttrValue; /** Beim Umrechnen der Einheit gerundet */ rounded?: true }
/** null = lässt sich nicht umwandeln */
export type Convert = (value: AttrValue) => Converted | null;

const NUMERIC = new Set(['number', 'integer', 'range', 'computed']);
const tidy = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/** Liest eine Zahl, wie Menschen sie schreiben: „12,5“, „12.5“, „1.234,5“, „1,234.5“. „1.234“ kann beides heißen und ergibt deshalb null. */
export function parseNumber(text: string): number | null {
  const m = /^([-+−–]?)\s*([\d.,'\s\u00a0\u202f]+)$/.exec(text.trim());
  if (!m) { const e = text.trim(); return /^[-+]?\d+(\.\d+)?e[-+]?\d+$/i.test(e) ? Number(e) : null; }
  const s = m[2]!.trim().replace(/(\d)['\s\u00a0\u202f](?=\d{3}(?!\d))/g, '$1');
  const digits = /^\d+$/.test(s) ? s
    : /^\d{1,3}(\.\d{3})+,\d+$/.test(s) ? s.replaceAll('.', '').replace(',', '.') : /^\d{1,3}(,\d{3})+\.\d+$/.test(s) ? s.replaceAll(',', '')
    : /^\d{1,3}(\.\d{3}){2,}$/.test(s) ? s.replaceAll('.', '') : /^\d{1,3}(,\d{3}){2,}$/.test(s) ? s.replaceAll(',', '')
    : /^\d*,\d+$/.test(s) ? s.replace(',', '.') : /^\d*\.\d+$/.test(s) && !/^[1-9]\d{0,2}\.\d{3}$/.test(s) ? s : null;
  return digits === null ? null : Number(digits) * (m[1] && m[1] !== '+' ? -1 : 1) || 0;
}

/** Rechnet zwischen zwei Einheiten derselben Messgröße um, sonst null. */
export const convertUnit = (value: number, from: Unit, to: Unit): number | null =>
  from.dimension !== to.dimension ? null : from.code === to.code ? value : Number(((value * from.factor + from.shift - to.shift) / to.factor).toPrecision(12));

const YES = new Set(['ja', 'yes', 'true', 'wahr', 'j', 'y', 'x', '1']), NO = new Set(['nein', 'no', 'false', 'falsch', 'n', '0']);

/** Liefert null, wenn vorhandene Werte so bleiben können, wie sie sind. */
export function converterFor(from: { config: Snapshot; def: AttributeDef }, to: { config: Snapshot; def: AttributeDef }): Convert | null {
  const a = from.def, b = to.def;
  if (b.dataType === 'computed') return null;   // rechnet der Auftrag danach neu
  const units = new Map(to.config.units.map(u => [u.code, u])), unitA = units.get(a.unit ?? ''), unitB = units.get(b.unit ?? '');
  const newUnit = NUMERIC.has(a.dataType) && NUMERIC.has(b.dataType) && unitA && unitB && unitA.code !== unitB.code && unitA.dimension === unitB.dimension;
  const isText = (t: string) => t === 'text' || t === 'longtext', listKind = (t: string) => t === 'list' || t === 'multilist';
  const newList = listKind(a.dataType) && listKind(b.dataType) && a.listKey !== b.listKey;
  if (!newUnit && !newList && (a.dataType === b.dataType || (a.dataType === 'text' && b.dataType === 'longtext') || (a.dataType === 'integer' && b.dataType === 'number'))) return null;

  const list: List | undefined = to.config.lists.find(l => l.key === b.listKey);
  const find = (text: string): string | null => {
    const wanted = tidy(text), hits = (list?.items ?? []).filter(i => [i.key, i.label.de, i.label.en].some(x => x !== undefined && tidy(x) === wanted));
    const open = hits.filter(i => i.active), pick = open.length ? open : hits;
    return pick.length === 1 ? pick[0]!.key : null;
  };
  /** Zahl in der neuen Einheit. `unit` = am Text gefundene Einheit, sonst gilt die alte. */
  const scaled = (v: number, unit = unitA): number | null => unit && unitB ? convertUnit(v, unit, unitB) : v;
  const fit = (v: number | null, changed: boolean): { v: number; rounded: boolean } | null => {
    if (v === null || !Number.isFinite(v)) return null;
    const r = changed && b.decimals !== undefined ? roundTo(v, b.decimals) : v;
    return { v: r, rounded: r !== v };
  };
  const done = (value: AttrValue, rounded = false): Converted => ({ value, ...(rounded && { rounded: true as const }) });
  const asNumber = (n: ReturnType<typeof fit>): Converted | null => !n || (b.dataType === 'integer' && !Number.isInteger(n.v)) ? null : done(n.v, n.rounded);
  /** „12,5 mm“ → 12,5 in der Einheit des Attributs */
  const measured = (text: string): ReturnType<typeof fit> => {
    const m = /^(.*?[\d])\s*([^\d\s.,'][^\d]*[²³]?)?$/.exec(text.trim()), v = m ? parseNumber(m[1]!) : null;
    if (!m || v === null) return null;
    const suffix = m[2]?.trim();
    if (!suffix) return fit(v, false);
    const unit = units.get(suffix) ?? to.config.units.find(u => [u.label.de, u.label.en].some(l => l !== undefined && tidy(l) === tidy(suffix)));
    return unit && unitB ? fit(scaled(v, unit), unit.code !== unitB.code) : null;
  };
  const asRange = (text: string): Converted | null => {
    const one = /^(≤|<=|bis|max\.?|≥|>=|ab|min\.?)\s*(.+)$/i.exec(text.trim());
    if (one) { const n = measured(one[2]!); return n && done(/^(≤|<=|bis|max)/i.test(one[1]!) ? { max: n.v } : { min: n.v }, n.rounded); }
    const two = /^(.*?\d.*?)\s*(?:…|\.{2,3}|\bbis\b|\bto\b|–|\s-\s|(?<=\d)-(?=\d))\s*(.+)$/.exec(text.trim());
    if (!two) { const n = measured(text); return n && done({ min: n.v, max: n.v }, n.rounded); }
    // „10 bis 20 cm“: die Einheit am Ende gilt für beide
    const unit = /[^\d\s.,'][^\d]*$/.exec(two[2]!)?.[0] ?? '', low = measured(/\d$/.test(two[1]!.trim()) ? `${two[1]} ${unit}` : two[1]!), high = measured(two[2]!);
    return low && high && low.v <= high.v ? done({ min: low.v, max: high.v }, low.rounded || high.rounded) : null;
  };
  const asDay = (text: string): string | null => {
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text.trim()), day = m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : text.trim();
    return isDay(day) ? day : null;
  };
  const fromText = (text: string): Converted | null => {
    const wrap = (v: AttrValue | null) => v === null ? null : done(v);
    switch (b.dataType) {
      case 'text': return /[\r\n]/.test(text) ? null : done(text);
      case 'longtext': return done(text);
      case 'number': case 'integer': return asNumber(measured(text));
      case 'range': return asRange(text);
      case 'boolean': return wrap(YES.has(tidy(text)) ? true : NO.has(tidy(text)) ? false : null);
      case 'date': return wrap(asDay(text));
      case 'link': return /^https?:\/\/[^\s]+$/i.test(text.trim()) ? done(text.trim()) : null;
      case 'list': return wrap(find(text));
      case 'multilist': { const whole = find(text); if (whole) return done([whole]); const keys = text.split(/[,;]/).filter(x => x.trim()).map(find); return keys.length && keys.every(k => k !== null) ? done([...new Set(keys as string[])]) : null; }
      default: return null;
    }
  };

  return value => {
    if (a.dataType === 'reference' || b.dataType === 'reference') return null;   // eine Nummer im System sagt niemandem etwas
    if (typeof value === 'number') {
      if (b.dataType === 'number' || b.dataType === 'integer') return asNumber(fit(scaled(value), !!newUnit));
      if (b.dataType === 'range') { const n = fit(scaled(value), !!newUnit); return n && done({ min: n.v, max: n.v }, n.rounded); }
      if (b.dataType === 'boolean' || b.dataType === 'date' || b.dataType === 'link') return null;
      return fromText(displayValue(from.config, a, value, 'de'));
    }
    if (Array.isArray(value)) {
      if (listKind(b.dataType)) {
        const keys = newList ? value.map(k => find(displayValue(from.config, a, k, 'de')) ?? find(k)) : value;
        return keys.some(k => k === null) ? null : b.dataType === 'multilist' ? done(keys as string[]) : keys.length === 1 ? done(keys[0]!) : null;
      }
      return isText(b.dataType) ? done(displayValue(from.config, a, value, 'de')) : null;
    }
    if (typeof value === 'object') {
      if (b.dataType === 'range') {
        const low = value.min === undefined ? undefined : fit(scaled(value.min), !!newUnit), high = value.max === undefined ? undefined : fit(scaled(value.max), !!newUnit);
        return low === null || high === null ? null : done({ ...(low && { min: low.v }), ...(high && { max: high.v }) }, !!(low?.rounded || high?.rounded));
      }
      if (b.dataType === 'number' || b.dataType === 'integer') return value.min !== undefined && value.min === value.max ? asNumber(fit(scaled(value.min), !!newUnit)) : null;
      return isText(b.dataType) ? done(displayValue(from.config, a, value, 'de')) : null;
    }
    if (typeof value === 'boolean') return isText(b.dataType) || listKind(b.dataType) ? fromText(displayValue(from.config, a, value, 'de')) : null;
    if (listKind(a.dataType)) {
      if (listKind(b.dataType)) { const key = newList ? find(displayValue(from.config, a, value, 'de')) ?? find(value) : value; return key === null ? null : done(b.dataType === 'multilist' ? [key] : key); }
      return fromText(displayValue(from.config, a, value, 'de'));
    }
    return fromText(value);
  };
}
