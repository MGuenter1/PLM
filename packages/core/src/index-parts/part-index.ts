// Filter, Trefferzahlen, Suche und Sortieren. Rechnet nur mit den Nummern der Werte, nie mit den Werten selbst.
import type { AttributeDef, AttrValue, PartRow, PartsQuery, PartsResult } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { lookup } from '../config/attributes.ts';
import type { Column } from '../index-store/dictionary.ts';
import { fold, searchWords } from '../index-store/fold.ts';
import { isSearched, line, SYSTEM_TEXT } from '../index-store/kinds.ts';
import { NONE, type Store } from '../index-store/store.ts';
import { ProblemError } from '../problem.ts';
import type { Actor } from '../runtime.ts';
import { reach, rootOf, type Baselines } from '../index-structure/structure.ts';

type Filter = PartsQuery['filters'][number];
export type Selection = Pick<PartsQuery, 'text' | 'filters' | 'within' | 'rule'>;
type Facet = PartsResult['facets'][string];
type Codes = Column['codes'];
type Table = Uint8Array<ArrayBuffer>;
const FACET_LIMIT = 200, BINS = 20;

/** Darf diese Person den Wert des Attributs sehen? */
const mayRead = (def: AttributeDef | undefined, actor: Actor): boolean => !def?.readRoles?.length || def.readRoles.some(r => actor.roles.has(r));

function readableColumn(s: Store, key: string, actor: Actor): Column | undefined {
  if (key[0] === '~') return undefined;
  return key[0] === '$' || mayRead(lookup(s.config).defs.get(key), actor) ? s.columns.get(key) : undefined;
}
/** Eine unbekannte Einschränkung still wegzulassen ergäbe falsche Treffer. Deshalb ist sie ein Fehler. */
function demandColumn(s: Store, key: string, actor: Actor, path: string): Column {
  const column = readableColumn(s, key, actor);
  if (column) return column;
  const text = { de: 'Nach diesem Attribut lässt sich nicht filtern. Es wurde entfernt, ist gerade erst entstanden, oder dir fehlt das Leserecht.', en: 'This attribute cannot be used here. It was removed, has only just been created, or you are not allowed to read it.' };
  throw new ProblemError('validation', { fields: [{ path, code: 'unknown', message: text }] });
}

/** 1 bei jedem Wert, der eine einzelne Einschränkung erfüllt. Stelle 0 steht für „leer“. */
function accepted(s: Store, { dictionary: d }: Column, f: Filter): Table {
  const out = new Uint8Array(d.size);
  switch (f.op) {
    case 'empty': out[0] = 1; return out;
    case 'not_empty': return out.fill(1, 1);
    case 'contains': { const text = line(f.text ?? '').trim(); if (!text) return out.fill(1, 1); for (const spelling of new Set([text, text.replace(/([aou])e/g, '$1')])) d.search(spelling, out); return out; }
    case 'range': {
      const min = f.min ?? -Infinity, max = f.max ?? Infinity;
      return d.where(v => {
        // Ein Bereich passt, wenn er alles Verlangte abdeckt: „geeignet für 60 °C“
        if (typeof v === 'object' && !Array.isArray(v)) return (v.min ?? -Infinity) <= (f.min ?? max) && (v.max ?? Infinity) >= (f.max ?? min);
        const n = d.kind.number(v); return n >= min && n <= max;
      });
    }
    case 'in': case 'not_in': {
      const values = f.values ?? [], { defs, classes } = lookup(s.config);
      let hit = out;
      if (f.key === '$class') { const wanted = new Set<unknown>(values); hit = d.where(v => { for (let at: string | undefined = String(v), n = 0; at && n < 50; at = classes.get(at)?.parentKey, n++) if (wanted.has(at)) return true; return false; }); }
      else if (defs.get(f.key)?.dataType === 'multilist') { const wanted = new Set<unknown>(values); hit = d.where(v => Array.isArray(v) ? v.some(x => wanted.has(x)) : wanted.has(v)); }
      else for (const v of values) { const code = d.find(v); if (code) out[code] = 1; }
      if (f.op === 'not_in') for (let c = 0; c < hit.length; c++) hit[c] = hit[c]! ^ 1;
      return hit;
    }
  }
}

interface Group { key: string; codes: Codes; ok: Table }
/** Mehrere Einschränkungen desselben Attributs: Auswahlen gelten als „oder“ („M8“ oder leer), Ausschlüsse („nicht in“, „nicht leer“) kommen als „und“ dazu. Verschiedene Attribute gelten immer als „und“. */
function groupFilters(s: Store, filters: readonly Filter[], actor: Actor): Group[] {
  const byKey = new Map<string, { column: Column; any: Table | null; all: Table | null }>();
  filters.forEach((f, i) => {
    const column = byKey.get(f.key)?.column ?? demandColumn(s, f.key, actor, `filters.${i}.key`), g = byKey.get(f.key) ?? { column, any: null, all: null }, next = accepted(s, column, f);
    byKey.set(f.key, g);
    if (f.op === 'not_in' || f.op === 'not_empty') g.all = g.all ? g.all.map((v, c) => v & next[c]!) : next; else g.any = g.any ? g.any.map((v, c) => v | next[c]!) : next;
  });
  return [...byKey].map(([key, { column, any, all }]) => ({ key, codes: column.codes, ok: any && all ? any.map((v, c) => v & all[c]!) : (any ?? all)! }));
}

const keep = (rows: Uint32Array, test: (row: number, i: number) => boolean): Uint32Array => { const out = new Uint32Array(rows.length); let n = 0; for (let i = 0; i < rows.length; i++) if (test(rows[i]!, i)) out[n++] = rows[i]!; return out.subarray(0, n); };

/** Alles, was vor den Filtern feststeht: Ansichtsregel, „verbaut in“, Sichtbarkeit und Suchtext */
function candidates(s: Store, q: Selection, actor: Actor, baselines: Baselines): Uint32Array {
  let rows: Uint32Array;
  if (q.within) {
    const part = s.partSlots.get(q.within.partId), root = part < 0 ? NONE : rootOf(s, part, q.within.rule, baselines);
    if (root === NONE || !canSee(actor, Number(s.value(root, '$area')))) throw new ProblemError('not_found');
    const marks = reach(s, root, q.within.rule, actor, baselines);
    if (q.rule) { const parts = new Uint8Array(s.parts); for (let r = 0; r < marks.length; r++) if (marks[r]) parts[s.partOf[r]!] = 1; rows = keep(s.view(q.rule), r => parts[s.partOf[r]!] === 1); }
    // Ohne eigene Regel zählen genau die Revisionen, die in der Struktur stehen: so passt der Filter zu Stückliste und 3D
    else rows = s.ordered(marks);
  } else rows = s.view(q.rule ?? 'latest');
  if (actor.visibleAreas !== 'all') { const { dictionary, codes } = s.column('$area'), ok = dictionary.where(v => canSee(actor, Number(v))); rows = keep(rows, r => ok[codes[r]!] === 1); }
  const words = searchWords(q.text ?? '');
  if (!words.length) return rows;
  const { defs } = lookup(s.config), searched = [...SYSTEM_TEXT, ...[...defs.values()].filter(d => isSearched(d) && mayRead(d, actor)).map(d => d.key)].flatMap(key => s.columns.get(key) ?? []);
  for (const spellings of words) {
    const hit = new Uint8Array(rows.length);
    let open = rows.length;
    for (const { dictionary, codes } of searched) {
      if (!open) break;
      const ok = new Uint8Array(dictionary.size);
      let any = false;
      for (const word of spellings) any = dictionary.search(word, ok) || any;
      if (any) open -= mark(rows, codes, ok, hit);
    }
    rows = keep(rows, (_, i) => hit[i] === 1);
  }
  return rows;
}
function mark(rows: Uint32Array, codes: Codes, ok: Uint8Array, hit: Uint8Array): number { let n = 0; for (let i = 0; i < rows.length; i++) if (!hit[i] && ok[codes[rows[i]!]!]) { hit[i] = 1; n++; } return n; }
/** `miss`: 0 = passt, 1 = genau ein Attribut passt nicht, mehr = mehrere. `which` nennt das letzte davon. */
function check(rows: Uint32Array, { codes, ok }: Group, nr: number, miss: Uint8Array, which: Uint8Array): void { for (let i = 0; i < rows.length; i++) if (!ok[codes[rows[i]!]!]) { miss[i] = miss[i]! << 1 | 1; which[i] = nr; } }
function countAll(rows: Uint32Array, codes: Codes, out: Uint32Array): void { for (let i = 0; i < rows.length; i++) out[codes[rows[i]!]!]!++; }
function countOwn(rows: Uint32Array, codes: Codes, miss: Uint8Array, which: Uint8Array, own: number, out: Uint32Array): void { for (let i = 0; i < rows.length; i++) if (miss[i] === 1 && which[i] === own) out[codes[rows[i]!]!]!++; }

function facetOf(s: Store, key: string, { dictionary: d }: Column, counts: Uint32Array, chosen: readonly Filter[]): Facet {
  const empty = counts[0]!;
  if (d.kind.spread) {
    const spans: [low: number, high: number, count: number][] = [];
    let min = Infinity, max = -Infinity;
    for (let c = 1; c < counts.length; c++) {
      if (!counts[c]) continue;
      const v = d.values[c]!, range = typeof v === 'object' && !Array.isArray(v), low = range ? v.min ?? NaN : d.kind.number(v), high = range ? v.max ?? NaN : low;
      if (Number.isNaN(low) && Number.isNaN(high)) continue;
      min = Math.min(min, Number.isNaN(low) ? high : low); max = Math.max(max, Number.isNaN(high) ? low : high);
      spans.push([low, high, counts[c]!]);
    }
    if (!spans.length) return { kind: 'range', min: null, max: null, histogram: [], empty };
    const histogram = new Array<number>(BINS).fill(0), bin = (v: number) => max === min ? 0 : Math.min(BINS - 1, Math.floor((v - min) / (max - min) * BINS));
    // Ein Bereich zählt in jedem Abschnitt, den er berührt. Ein offenes Ende reicht bis zum Rand.
    for (const [low, high, count] of spans) for (let b = Number.isNaN(low) ? 0 : bin(low), end = Number.isNaN(high) ? bin(max) : bin(high); b <= end; b++) histogram[b]! += count;
    return { kind: 'range', min, max, histogram, empty };
  }
  type Value = string | number | boolean;
  let items: { value: Value; count: number }[] = [], more = 0, countOf = (value: Value): number => { const code = d.find(value); return code ? counts[code]! : 0; };
  if (lookup(s.config).defs.get(key)?.dataType === 'multilist') {
    const sums = new Map<Value, number>();
    for (let c = 1; c < counts.length; c++) if (counts[c]) { const v = d.values[c]!; for (const x of Array.isArray(v) ? v : [v]) if (typeof x !== 'object') sums.set(x, (sums.get(x) ?? 0) + counts[c]!); }
    items = [...sums].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || (String(a.value) < String(b.value) ? -1 : 1));
    more = Math.max(0, items.length - FACET_LIMIT); items = items.slice(0, FACET_LIMIT); countOf = value => sums.get(value) ?? 0;
  } else {
    // Häufigste zuerst, bei Gleichstand in Sortierreihenfolge. Beides steckt in einer Zahl, die sich schnell sortieren lässt.
    const rank = d.ranks(), size = d.size, order = new Float64Array(size), at = new Uint32Array(size + 1);
    let n = 0;
    for (let c = 1; c < size; c++) if (counts[c]) { order[n++] = counts[c]! * size + (size - rank[c]!); at[size - rank[c]!] = c; }
    const list = order.subarray(0, n).sort();
    more = Math.max(0, n - FACET_LIMIT);
    for (let i = n - 1; i >= more; i--) { const c = at[list[i]! % size]!, v = d.values[c]!; if (typeof v !== 'object') items.push({ value: v, count: counts[c]! }); }
  }
  // Gewählte Werte bleiben immer sichtbar, sonst ließe sich ihre Auswahl nicht zurücknehmen
  const shown = new Set(items.map(i => i.value));
  for (const f of chosen) for (const value of f.values ?? []) if (!shown.has(value)) { shown.add(value); items.push({ value, count: countOf(value) }); }
  return { kind: 'values', items, more, empty };
}

/** Ordnet stabil nach dem Rang der Werte. Leere stehen immer am Ende. */
function sortRows(rows: Uint32Array, { dictionary: d, codes }: Column, descending: boolean): Uint32Array {
  const rank = d.ranks(), size = d.size, place = (r: number) => { const c = codes[r]!; return c === 0 ? size : descending ? size - rank[c]! : rank[c]!; };
  if (rows.length * 8 < size) return Uint32Array.from([...rows].map(r => [r, place(r)] as const).sort((a, b) => a[1] - b[1]).map(x => x[0]));
  const start = new Uint32Array(size + 2), out = new Uint32Array(rows.length);
  for (let i = 0; i < rows.length; i++) start[place(rows[i]!) + 1]!++;
  for (let i = 1; i < start.length; i++) start[i]! += start[i - 1]!;
  for (let i = 0; i < rows.length; i++) out[start[place(rows[i]!)]!++] = rows[i]!;
  return out;
}

export function select(s: Store, q: Selection, actor: Actor, baselines: Baselines): Uint32Array {
  let rows = candidates(s, q, actor, baselines);
  for (const { codes, ok } of groupFilters(s, q.filters, actor)) rows = keep(rows, r => ok[codes[r]!] === 1);
  return rows;
}

export function query(s: Store, q: PartsQuery, actor: Actor, baselines: Baselines): Pick<PartsResult, 'total' | 'rows' | 'facets'> {
  const groups = groupFilters(s, q.filters, actor), sort = q.sort.map((x, i) => ({ column: demandColumn(s, x.key, actor, `sort.${i}.key`), descending: x.dir === 'desc' })), wanted = q.facets.map((key, i) => ({ key, column: demandColumn(s, key, actor, `facets.${i}`) }));
  const pool = candidates(s, q, actor, baselines), miss = new Uint8Array(pool.length), which = new Uint8Array(pool.length);
  groups.forEach((g, nr) => check(pool, g, nr, miss, which));
  const found = groups.length ? keep(pool, (_, i) => miss[i] === 0) : pool, facets: PartsResult['facets'] = {};
  for (const { key, column } of wanted) {
    const counts = new Uint32Array(column.dictionary.size), own = groups.findIndex(g => g.key === key);
    countAll(found, column.codes, counts);
    // Trefferzahl eines Attributs ohne dessen eigene Einschränkung, sonst verschwänden die anderen Werte
    if (own >= 0) countOwn(pool, column.codes, miss, which, own, counts);
    facets[key] = facetOf(s, key, column, counts, q.filters.filter(f => f.key === key && f.op === 'in'));
  }
  const page = sort.reduceRight((rows, { column, descending }) => sortRows(rows, column, descending), found).subarray(q.offset, q.offset + q.limit), columns = q.columns.filter(key => readableColumn(s, key, actor));
  return { total: found.length, rows: Array.from(page, r => s.row(r, columns)), facets };
}

export function rows(s: Store, revisionIds: readonly number[], columns: readonly string[], actor: Actor): PartRow[] {
  const allowed = columns.filter(key => readableColumn(s, key, actor));
  return revisionIds.flatMap((id): PartRow[] => {
    const r = s.revisionSlots.get(id);
    if (r < 0) return [];
    const row = s.row(r, allowed);
    if (canSee(actor, row.areaId)) return [row];
    const { thumbnail: _, ...rest } = row;
    return [{ ...rest, number: '', name: '', revision: '', attrs: {}, missing: 0, hidden: true }];
  });
}

export function values(s: Store, revisionIds: readonly number[], key: string, actor: Actor): (AttrValue | null)[] {
  const column = demandColumn(s, key, actor, 'key'), area = s.column('$area'), ok = area.dictionary.where(v => canSee(actor, Number(v)));
  return revisionIds.map(id => { const r = s.revisionSlots.get(id); return r >= 0 && ok[area.codes[r]!] ? column.get(r) ?? null : null; });
}

/** Vorschläge beim Tippen: genaue Nummer, dann Anfang der Nummer, Anfang der Benennung, Anfang eines Wortes, dann der Rest. Gesperrtes und Auslaufendes steht hinten. */
export function suggest(s: Store, text: string, limit: number, actor: Actor, baselines: Baselines): PartRow[] {
  const wanted = fold(text).trim().replace(/\s+/g, ' ');
  if (!wanted) return [];
  const found = select(s, { text, filters: [] }, actor, baselines), name = s.column('$name'), number = s.column('$number'), usage = s.column('$usage'), first = wanted.split(' ')[0]!, active = usage.dictionary.find('active');
  const names = (fill: (out: Uint8Array) => void) => { const out = new Uint8Array(name.dictionary.size); fill(out); return out; };
  const start = names(out => name.dictionary.startsWith(wanted, out)), word = names(out => name.dictionary.startsWith(first, out)), inside = names(out => name.dictionary.search(` ${first}`, out)), nameScore = (code: number) => start[code] ? 4 : word[code] ? 6 : inside[code] ? 8 : 10;
  const buckets: number[][] = Array.from({ length: 12 }, () => []);
  for (const r of found) {
    const nr = String(number.get(r)).toLowerCase(), score = (nr === wanted ? 0 : nr.startsWith(wanted) ? 2 : nameScore(name.codes[r]!)) + (usage.codes[r] === active || nr === wanted ? 0 : 1), bucket = buckets[score]!;
    if (bucket.length < limit) bucket.push(r);
    // Besser als „Nummer beginnt so“ ist nur die genaue Nummer, und die steht in der Reihenfolge der Nummern davor
    else if (score === 2) break;
  }
  return buckets.flat().slice(0, limit).map(r => s.row(r, []));
}
