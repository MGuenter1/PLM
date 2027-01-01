// Zwischen gespeicherten Werten und Zellen: Überschriften, Darstellung und Lesen. Was hier herauskommt, versteht das Einlesen wieder als denselben Wert.
import type { AttributeDef, Attrs, AttrValue, Config } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { isDay, isEmpty, lookup } from '../config/attributes.ts';
import { converterFor, convertUnit, type Convert } from '../config/convert.ts';
import { roundTo } from '../config/expression.ts';
import { displayValue, type Locale } from '../config/naming.ts';
import type { Text } from '../problem.ts';
import type { Ctx } from '../runtime.ts';
import { isBlank, type Cell } from './table.ts';
import { fitText } from './xlsx.ts';

export const tidy = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');
const inLocale = (label: { de: string; en?: string }, locale: Locale) => (locale === 'en' && label.en) || label.de;
export const HIDDEN: Record<Locale, string> = { de: '(nicht einsehbar)', en: '(no access)' };
export const AS_REQUIRED: Record<Locale, string> = { de: 'nach Bedarf', en: 'as required' };

/** Ziele von Verweisen: Nummer des Bauteils oder Modells, Name der Person */
export interface Names { show(def: AttributeDef, id: number, locale: Locale): string; find(def: AttributeDef, text: string): number | null }
const targetOf = (def: AttributeDef) => def.refTarget ?? 'part';
/** Liest alle Namen vor, die in diesen Werten oder in Texten aus der Datei vorkommen. */
export async function loadNames(ctx: Ctx, defs: readonly AttributeDef[], values: readonly Attrs[], texts: ReadonlyMap<string, readonly string[]> = new Map()): Promise<Names> {
  const refs = defs.filter(d => d.dataType === 'reference'), byId = new Map<string, string | null>(), byText = new Map<string, number | null>();
  for (const target of new Set(refs.map(targetOf))) {
    const own = refs.filter(d => targetOf(d) === target), ids = [...new Set(values.flatMap(v => own.flatMap(d => Object.hasOwn(v, d.key) && typeof v[d.key] === 'number' ? [v[d.key] as number] : [])))], wanted = [...new Set(own.flatMap(d => texts.get(d.key) ?? []).map(tidy))];
    if (!ids.length && !wanted.length) continue;
    const rows = target === 'user' ? await ctx.db.query<{ id: number; name: string; area: number | null; active: boolean }>('select id, display_name as name, null::bigint as area, active from app_user where id = any($1::bigint[]) or lower(display_name) = any($2::text[])', [ids, wanted])
      : await ctx.db.query<{ id: number; name: string; area: number | null; active: boolean }>(`select id, number as name, area_id as area, true as active from ${target === 'design' ? 'design' : 'part'} where id = any($1::bigint[]) or lower(number) = any($2::text[])`, [ids, wanted]);
    for (const r of rows) {
      const seen = r.area === null || canSee(ctx.actor, r.area), key = `${target}|${tidy(r.name)}`;
      byId.set(`${target}|${r.id}`, seen ? r.name : null);
      if (seen && r.active) byText.set(key, byText.has(key) ? null : r.id);   // zwei Personen mit demselben Namen: lieber nachfragen als raten
    }
  }
  return { show: (def, id, locale) => byId.get(`${targetOf(def)}|${id}`) ?? HIDDEN[locale], find: (def, text) => byText.get(`${targetOf(def)}|${tidy(text)}`) ?? null };
}

/** Überschriften der Attribute, mit Einheit. Tragen zwei dieselbe Beschriftung, steht der Schlüssel dabei. */
export function headersOf(defs: readonly AttributeDef[], locale: Locale, taken: readonly string[] = []): string[] {
  const label = (d: AttributeDef) => inLocale(d.label, locale), count = new Map<string, number>(taken.map(t => [tidy(t), 1]));
  for (const d of defs) count.set(tidy(label(d)), (count.get(tidy(label(d))) ?? 0) + 1);
  return defs.map(d => `${label(d)}${count.get(tidy(label(d)))! > 1 ? ` (${d.key})` : ''}${d.unit && d.unit !== '1' ? ` [${d.unit}]` : ''}`);
}

export function render(config: Config, def: AttributeDef, value: AttrValue | null | undefined, locale: Locale, names: Names): Cell {
  if (isEmpty(value)) return null;
  const v = value as AttrValue;
  if (def.dataType === 'reference') return typeof v === 'number' ? names.show(def, v, locale) : String(v);
  if (def.dataType === 'date' && typeof v === 'string' && isDay(v)) return { day: v };
  if (typeof v === 'boolean') return locale === 'de' ? (v ? 'Ja' : 'Nein') : v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.map(k => displayValue(config, def, k, locale)).join('; ');
  return typeof v === 'number' ? v : fitText(displayValue(config, def, v, locale));
}

const text = (cell: Cell): string => cell === null ? '' : typeof cell === 'object' ? 'day' in cell ? cell.day : cell.error : String(cell);
const plain = (cell: string) => cell.replace(/\r\n?/g, '\n').trim();
/** Steht in der Zelle dasselbe wie gespeichert? Aus CSV kommt alles als Text, deshalb zählt auch die geschriebene Form. */
export function sameCell(cell: Cell, shown: Cell, comma: boolean): boolean {
  if (isBlank(cell) || isBlank(shown)) return isBlank(cell) && isBlank(shown);
  if (typeof shown === 'number') return typeof cell === 'number' ? Math.abs(cell - shown) <= 1e-12 * Math.abs(shown) : typeof cell === 'string' && readNumber(cell, comma) === shown;
  if (typeof shown === 'object' && shown && 'day' in shown) return dayOf(cell) === shown.day;
  return typeof cell === 'object' ? false : plain(text(cell)) === plain(text(shown));
}

/** Ein Tag aus einer Datumszelle oder aus Text: 01.03.2027, 1.3.2027, 2027-03-01 */
export function dayOf(cell: Cell): string | null {
  if (typeof cell === 'object') return cell && 'day' in cell ? cell.day : null;
  if (typeof cell !== 'string') return null;
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T]00:00(?::00)?)?$/.exec(cell.trim()), day = m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : cell.trim().replace(/[ T]00:00(:00)?$/, '');
  return isDay(day) ? day : null;
}

/** Bringt Zahlen in Texten auf das Dezimalkomma. In einer Datei mit Dezimalpunkt ist „1.234“ eindeutig, „1,234“ meint dort tausend. */
const toComma = (s: string, comma: boolean) => comma ? s : s.replace(/\d{1,3}(?:,\d{3})+(?![\d,])/g, n => n.replaceAll(',', '')).replace(/(\d|^)\.(?=\d)/g, '$1,');
const NUMBER: AttributeDef = { key: 'x', label: { de: 'x' }, sort: 0, scope: ['part'], dataType: 'number', isUnique: false, filterable: false, facet: false, editableAfterRelease: false, origin: 'manual', state: 'active' };
const asText = (def: AttributeDef): AttributeDef => { const { unit: _unit, listKey: _list, ...rest } = def; return { ...rest, dataType: 'text' }; };
const converters = new WeakMap<object, Map<string, Convert>>();
function fromText(config: Config, def: AttributeDef): Convert {
  const known = converters.get(config.attributes) ?? converters.set(config.attributes, new Map()).get(config.attributes)!, key = `${def.key}|${def.dataType}`;
  return known.get(key) ?? known.set(key, converterFor({ config, def: asText(def) }, { config, def: { ...def, dataType: def.dataType === 'text' ? 'longtext' : def.dataType } }) ?? (value => ({ value }))).get(key)!;
}
const EMPTY = { units: [], lists: [], attributes: [], classes: [] } as unknown as Config, number = converterFor({ config: EMPTY, def: asText(NUMBER) }, { config: EMPTY, def: NUMBER })!;
/** null = keine eindeutige Zahl. In einer deutschen Datei kann „1.234“ beides heißen. */
export const readNumber = (cell: Cell, comma: boolean): number | null => {
  if (typeof cell === 'number') return Number.isFinite(cell) ? Number(cell.toPrecision(15)) : null;
  const value = typeof cell === 'string' ? number(toComma(cell.trim(), comma))?.value : null;
  return typeof value === 'number' ? value : null;
};
export const twoReadings = (cell: Cell, comma: boolean) => comma && typeof cell === 'string' && /^\s*[-+]?[1-9]\d{0,2}\.\d{3}(?![\d.,])/.test(cell);

export type Parsed = { value: AttrValue | null; rounded?: true } | { error: Text };
const wrong = (de: string, en: string): Parsed => ({ error: { de, en } });
export const cellError = (error: string): Text => ({ de: `In der Zelle steht ein Fehler von Excel (${error}).`, en: `The cell contains an Excel error (${error}).` });
const short = (cell: Cell) => { const s = plain(text(cell)); return s.length > 60 ? `${s.slice(0, 57)}…` : s; };

/** Liest eine Zelle als Wert des Attributs. `unit` ist die Einheit aus der Überschrift, wenn sie von der des Attributs abweicht. */
export function parse(config: Config, def: AttributeDef, cell: Cell, { comma, unit, names }: { comma: boolean; unit?: string | undefined; names: Names }): Parsed {
  if (isBlank(cell)) return { value: null };
  if (typeof cell === 'object' && cell && 'error' in cell) return { error: cellError(cell.error) };
  const day = typeof cell === 'object' ? dayOf(cell) : null, units = config.units, from = units.find(u => u.code === unit), to = units.find(u => u.code === def.unit);
  const scale = (value: AttrValue, rounded?: boolean): Parsed => {
    if (!from || !to || from.code === to.code) return { value, ...(rounded && { rounded: true }) };
    let off = !!rounded;
    const one = (v: number) => { const exact = convertUnit(v, from, to) ?? v, r = def.decimals === undefined ? exact : roundTo(exact, def.decimals); off ||= r !== exact; return r; };
    const out = typeof value === 'number' ? one(value) : typeof value === 'object' && !Array.isArray(value) ? { ...(value.min !== undefined && { min: one(value.min) }), ...(value.max !== undefined && { max: one(value.max) }) } : value;
    return { value: out, ...(off && { rounded: true }) };
  };
  if (def.dataType === 'date') {
    const found = dayOf(cell);
    return found ? { value: found } : wrong(`„${short(cell)}“ ist kein Datum. Bitte als Tag.Monat.Jahr schreiben.`, `“${short(cell)}” is not a date. Please write it as year-month-day.`);
  }
  if (day) return wrong('Excel hat aus dieser Angabe ein Datum gemacht. Bitte die Zelle als Text formatieren und neu eingeben.', 'Excel has turned this value into a date. Please format the cell as text and enter it again.');
  if (def.dataType === 'reference') {
    const id = names.find(def, text(cell)), what = targetOf(def);
    if (id !== null) return { value: id };
    return what === 'user' ? wrong(`„${short(cell)}“ gibt es nicht oder mehrmals unter den Personen.`, `“${short(cell)}” does not match exactly one person.`) : wrong(`${what === 'part' ? 'Das Bauteil' : 'Das Modell'} „${short(cell)}“ gibt es nicht.`, `${what === 'part' ? 'Part' : 'Model'} “${short(cell)}” does not exist.`);
  }
  if (typeof cell === 'number' && (def.dataType === 'number' || def.dataType === 'integer' || def.dataType === 'range')) {
    const n = readNumber(cell, comma)!;
    return def.dataType === 'range' ? scale({ min: n, max: n }) : scale(n);
  }
  if (typeof cell === 'boolean' && def.dataType === 'boolean') return { value: cell };
  const written = typeof cell === 'number' ? String(cell) : typeof cell === 'boolean' ? (cell ? 'ja' : 'nein') : plain(text(cell));
  if (def.dataType === 'text' || def.dataType === 'longtext') return { value: written };
  const numeric = def.dataType === 'number' || def.dataType === 'integer' || def.dataType === 'range', convert = fromText(config, def);
  if (def.dataType === 'multilist') {
    const keys = written.split(';').filter(x => x.trim()).map(x => convert(x)?.value);
    if (keys.length && keys.every(k => Array.isArray(k))) return { value: [...new Set(keys.flat() as string[])] };
  }
  if (numeric && twoReadings(written, comma)) return wrong(`„${short(cell)}“ ist nicht eindeutig. Bitte ohne Tausenderpunkt und mit Dezimalkomma schreiben.`, `“${short(cell)}” is ambiguous. Please write it without a thousands separator.`);
  const hit = convert(numeric ? toComma(written, comma) : written) ?? (typeof cell === 'number' && !numeric ? convert(written.replace('.', ',')) : null);
  if (hit) return numeric && !/[^\d\s.,+\-−–'…]/.test(written) ? scale(hit.value, hit.rounded) : { value: hit.value, ...(hit.rounded && { rounded: true }) };
  switch (def.dataType) {
    case 'list': case 'multilist': return wrong(`„${short(cell)}“ steht nicht in der Liste „${lookup(config).lists.has(def.listKey ?? '') ? config.lists.find(l => l.key === def.listKey)!.label.de : def.label.de}“.`, `“${short(cell)}” is not in the list.`);
    case 'boolean': return wrong(`„${short(cell)}“ ist weder Ja noch Nein.`, `“${short(cell)}” is neither yes nor no.`);
    case 'link': return wrong(`„${short(cell)}“ ist keine Adresse mit https://.`, `“${short(cell)}” is not an address starting with https://.`);
    case 'range': return wrong(`„${short(cell)}“ ist kein Bereich. Möglich ist zum Beispiel „10 … 20“.`, `“${short(cell)}” is not a range. Try “10 … 20”.`);
    default: return wrong(`„${short(cell)}“ ist keine ${def.dataType === 'integer' ? 'ganze ' : ''}Zahl${def.unit && def.unit !== '1' ? ` in ${def.unit}` : ''}.`, `“${short(cell)}” is not a ${def.dataType === 'integer' ? 'whole ' : ''}number${def.unit && def.unit !== '1' ? ` in ${def.unit}` : ''}.`);
  }
}
