import type { AttributeDef, AttrValue, Config } from '@plm/contracts';
import { lookup } from '../config/attributes.ts';
import { displayValue } from '../config/naming.ts';
import type { Kind } from './dictionary.ts';
import { fold, sortKey } from './fold.ts';

const DAY = 86_400_000;
const days = new Map<number, string>();
/** Tag als „JJJJ-MM-TT“. Wenige Tausend verschiedene Tage kommen immer wieder vor, deshalb gemerkt. */
export const dayText = (day: number): string => { let text = days.get(day); if (text === undefined) { text = new Date(day * DAY).toISOString().slice(0, 10); if (days.size < 50_000) days.set(day, text); } return text; };
export const dayNumber = (value: AttrValue): number => typeof value === 'string' && /^\d{4}-\d\d-\d\d/.test(value) ? Math.floor(Date.parse(value.slice(0, 10)) / DAY) : NaN;
const plainNumber = (value: AttrValue): number => typeof value === 'number' ? value : NaN;
/** Vereinheitlichter Text in einer Zeile, für das Suchfeld und „enthält“ */
export const line = (text: string): string => fold(text).replace(/\s+/g, ' ');

/** Interne Spalten, die niemand abfragen kann */
export const NAMES = '~names', OLD_NUMBERS = '~old_numbers', THUMBNAIL = '~thumbnail';
/** In diesen Feldern sucht das Suchfeld neben den Attributen mit Text und Listen */
export const SYSTEM_TEXT = ['$number', '$name', NAMES, OLD_NUMBERS];
const SEARCHED = new Set<AttributeDef['dataType']>(['text', 'list', 'multilist']);
export const isSearched = (def: AttributeDef): boolean => SEARCHED.has(def.dataType);

/** Nach einem Typwechsel kann noch „Halle 3“ in einem Zahlenattribut stehen. `check.ts` prüft in SQL nach derselben Regel. */
function fits(type: AttributeDef['dataType'], value: AttrValue): boolean {
  switch (type) {
    case 'number': case 'integer': return typeof value === 'number';
    case 'boolean': return typeof value === 'boolean';
    case 'date': return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);
    case 'range': return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'multilist': return Array.isArray(value) || typeof value === 'string';
    case 'text': case 'longtext': case 'list': return typeof value === 'string';
    default: return true;
  }
}

function attributeKind(config: Config, def: AttributeDef): Kind {
  const show = (value: AttrValue) => displayValue(config, def, value, 'de'), number = def.dataType === 'date' ? dayNumber : plainNumber;
  return {
    // Beide Sprachen: „steel“ findet „Stahl“ auch in einer deutschen Oberfläche
    text(value) { const de = show(value), en = def.listKey || typeof value === 'boolean' ? displayValue(config, def, value, 'en') : de; return line(en === de ? de : `${de} ${en}`); },
    number,
    order(value) { if (typeof value === 'object' && !Array.isArray(value)) return value.min ?? -Infinity; const n = typeof value === 'boolean' ? Number(value) : number(value); return Number.isNaN(n) ? sortKey(show(value)) : n; },
    spread: ['number', 'integer', 'date', 'range', 'computed'].includes(def.dataType),
    fits: value => fits(def.dataType, value),
  };
}

/** Spalten für Systemfelder und alle Attribute, die ein Bauteil tragen kann */
export function kindsOf(config: Config): Map<string, Kind> {
  const { classes, stage } = lookup(config), areas = new Map(config.areas.map(a => [a.id, a.name.de])), states = new Map(config.states.map(s => [s.key as string, s.label]));
  const plain = (label: (value: AttrValue) => string = String, order: (value: AttrValue) => number | string = v => sortKey(label(v)), spread = false, number: Kind['number'] = plainNumber): Kind => ({ text: v => line(label(v)), number, order, spread });
  const counted = plain(String, Number, true), yesNo = plain(v => v ? 'ja' : 'nein', Number);
  return new Map<string, Kind>([
    ['$class', plain(v => { const label = classes.get(String(v))?.label; return `${label?.de ?? v} ${label?.en ?? ''}`; })],
    ['$state', plain(v => { const label = states.get(String(v)); return `${label?.de ?? v} ${label?.en ?? ''}`; }, v => stage.get(String(v)) ?? 99)],
    ['$area', plain(v => areas.get(Number(v)) ?? '')], ['$usage', plain(String, v => ['active', 'phase_out', 'blocked'].indexOf(String(v)))],
    ['$revision', plain()], ['$number', plain()], ['$name', plain()], ['$updated_at', plain(String, dayNumber, true, dayNumber)], ['$created_by', plain(String, Number)],
    ['$has_geometry', yesNo], ['$used', yesNo], ['$open_change', yesNo], ['$missing', counted], [NAMES, plain()], [OLD_NUMBERS, plain()], [THUMBNAIL, plain()],
    ...config.attributes.filter(a => a.scope.includes('part') || a.scope.includes('revision')).map(a => [a.key, attributeKind(config, a)] as const),
  ]);
}
