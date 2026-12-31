// Filter- und Strukturindex gegen SQL: zufällige Fragen, die beide gleich beantworten müssen. Die SQL-Seite benutzt nichts aus dem Index.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttributeDef, AttrValue, EbomTree, PartsQuery, PartsResult } from '@plm/contracts';
import type { Actor, PartIndex, StructureIndex } from '@plm/core/runtime';
import type { Db } from '@plm/core/runtime';
import { generateParts } from '@plm/testdata/generator';
import { startSystem, type TestSystem } from '@plm/testdata/testing';

type Filter = PartsQuery['filters'][number];
let s: TestSystem, parts: PartIndex, structure: StructureIndex, all: Actor, limited: Actor, baseline: number, attributes: AttributeDef[];
// Andere Zufallsfolge: PLM_TEST_SEED=…
let seed = Number(process.env.PLM_TEST_SEED ?? 7);
const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!, some = <T>(list: readonly T[], most: number): T[] => [...new Set(Array.from({ length: 1 + Math.floor(rnd() * most) }, () => pick(list)))];

/** Macht den erzeugten Bestand schwierig: gesperrte Bereiche, fehlende Mengen, andere Einheiten, Stichtage, eine Baseline mit Lücken */
async function complicate(db: Db): Promise<void> {
  await generateParts(db, { parts: 1500, seed: 11 });
  const tables = ['part', 'part_revision', 'ebom_line'];
  for (const t of tables) await db.query(`alter table ${t} disable trigger user`);
  await db.query("update part set area_id = (select id from area where key = 'kundenprojekt') where id % 9 = 4");
  await db.query("update part p set base_unit = 'm' where id % 5 = 0 and base_unit = 'Stk' and not exists (select 1 from ebom_line l join part_revision r on r.id = l.revision_id where r.part_id = p.id)");
  await db.query("update ebom_line l set unit = (array['m', 'mm', 'cm'])[1 + l.id % 3] from part p where p.id = l.child_part_id and p.base_unit = 'm'");
  await db.query("update ebom_line set quantity = null, as_required = true where id % 41 = 0");
  await db.query("update ebom_line set child_revision_id = null where id % 6 = 0");
  await db.query("update part_revision set withdrawn_at = released_at + interval '200 days' where released_at is not null and id % 7 = 0");
  await db.query("update part_revision set valid_from = (released_at + interval '90 days')::date where released_at is not null and id % 8 = 0");
  await db.query("update part_revision set names = json_build_object('en', 'Shaft no ' || id)::jsonb where id % 10 = 0");
  await db.query("update part_revision set updated_at = timestamptz '2024-01-01 12:00Z' + (id % 700) * interval '1 day'");
  // Nach einem Typwechsel steht noch Text in Zahlenattributen: zählt als leer
  await db.query("update part_revision set attrs = attrs || '{\"laenge\":\"Halle 3\"}' where id % 31 = 0");
  for (const t of tables) await db.query(`alter table ${t} enable trigger user`);
  await db.query("with b as (insert into baseline (name, kind, root_revision_id, rule, created_by) select 'Muster', 'milestone', min(r.id), 'latest', min(r.created_by) from part_revision r returning id) insert into baseline_item (baseline_id, part_id, revision_id) select b.id, r.part_id, min(r.id) from b, part_revision r where r.part_id % 3 > 0 group by b.id, r.part_id");
}

beforeAll(async () => {
  s = await startSystem({}, complicate);
  const context = s.app.context(s.user['dev:alle']);
  ({ parts, structure, actor: all } = context); limited = s.app.context(s.user['dev:getriebe']).actor;
  attributes = context.config.attributes.filter(a => (a.scope.includes('part') || a.scope.includes('revision')) && !['longtext', 'link', 'reference'].includes(a.dataType));
  baseline = (await s.db.query<{ id: number }>("select id from baseline where name = 'Muster'"))[0]!.id;
  // Beschriftungen und Suchtexte einmal vorab, in SQL gerechnet
  await s.db.query(`create table test_label as select d.key, i.key as item, ${folded("i.label ->> 'de' || ' ' || coalesce(i.label ->> 'en', '')")} as text from attribute_def d join value_list_item i on i.list_key = d.list_key`);
  await s.db.query('create index on test_label (key, item)');
  await s.db.query(`create table test_text as select r.id as revision, concat_ws(E'\\n', ${folded('p.number')}, ${folded('r.name')}, (select string_agg(${folded('n.value')}, E'\\n') from jsonb_each_text(r.names) n),
    (select string_agg(case when d.data_type = 'text' then ${folded("a.value #>> '{}'")} else ${labels('d.key', 'a.value')} end, E'\\n') from jsonb_each(p.attrs || r.attrs) a join attribute_def d on d.key = a.key where d.data_type in ('text', 'list', 'multilist'))) as hay from part p join part_revision r on r.part_id = p.id`);
  await structure.prepare(`baseline:${baseline}`);
}, 120_000);
afterAll(() => s?.stop());

// ---------- Die SQL-Seite ----------
/** Revision eines Teils `p` nach der Ansichtsregel. „Wie freigegeben“ hängt an der EBOM-Zeile, siehe `child`. */
const revisionOf = (rule: string): string => {
  const [kind, value] = rule.split(':');
  if (kind === 'released') return 'coalesce(p.released_revision_id, p.latest_revision_id)';
  if (kind === 'date') return `coalesce((select r.id from part_revision r where r.part_id = p.id and (r.released_at at time zone 'UTC')::date <= '${value}' and (r.valid_from is null or r.valid_from <= '${value}') and (r.withdrawn_at is null or (r.withdrawn_at at time zone 'UTC')::date > '${value}') order by r.seq desc limit 1), p.latest_revision_id)`;
  if (kind === 'baseline') return `coalesce((select i.revision_id from baseline_item i where i.baseline_id = ${value} and i.part_id = p.id), p.released_revision_id, p.latest_revision_id)`;
  return 'p.latest_revision_id';
};
const view = (rule: string, actor: Actor) => `chosen as materialized (select p.id as part, ${revisionOf(rule)} as revision, ${actor.visibleAreas === 'all' ? 'true' : `p.area_id = any('{${[...actor.visibleAreas].join()}}')`} as visible from part p)`;
const child = (rule: string) => rule === 'as_released' ? 'coalesce(l.child_revision_id, c.revision)' : 'c.revision';
const rules = () => ['latest', 'released', 'as_released', 'date:2021-06-30', `baseline:${baseline}`];

describe('Struktur', () => {
  it.each(['latest', 'released', 'as_released', 'date', 'baseline'])('200 zufällige Strukturen gleichen der Abfrage: %s', async kind => {
    const rule = rules().find(r => r.startsWith(kind))!, heads = (await s.db.query<{ id: number }>('select distinct revision_id as id from ebom_line order by id')).map(r => r.id);
    let nodes = 0;
    for (const [actor, count] of [[all, 140], [limited, 60]] as const) {
      const roots = [...new Set(Array.from({ length: count * 3 }, () => pick(heads)))].slice(0, count);
      expect(roots).toHaveLength(count);
      const expected = await s.db.query<{ root: number; list: unknown[] }>(`with recursive ${view(rule, actor)},
        tree as (
          select l.revision_id as root, l.id as line, ${child(rule)} as revision, c.visible, 1 as level, array[l.find_no] as path, l.quantity, l.unit from ebom_line l join chosen c on c.part = l.child_part_id where l.revision_id = any($1::bigint[])
          union all select t.root, l.id, ${child(rule)}, c.visible, t.level + 1, t.path || l.find_no, l.quantity, l.unit from tree t join ebom_line l on l.revision_id = t.revision join chosen c on c.part = l.child_part_id where t.visible)
        select root, json_agg(json_build_array(line, revision, level, quantity, unit, visible) order by path) as list from tree group by root`, [roots]);
      expect(expected).toHaveLength(count);
      for (const { root, list } of expected) { const tree = structure.explode(root, rule, actor); expect(flat(tree)).toEqual(list); expect(tree.truncated).toBe(false); nodes += list.length; }
    }
    expect(nodes).toBeGreaterThan(5000);
  });
  const flat = ({ nodes: n, parts: p }: EbomTree) => { const level: number[] = []; return n.lineId.map((line, i) => { const up = n.parent[i]!, slot = n.part[i]!; level.push(up < 0 ? 1 : level[up]! + 1); return [line, p.revisionId[slot], level[i], n.quantity[i], n.unit[i], !p.hidden.includes(slot)]; }); };

  it.each(['latest', 'released', 'as_released', 'date', 'baseline'])('Verwendung aller Teile gleicht der Abfrage: %s', async kind => {
    const rule = rules().find(r => r.startsWith(kind))!, amount = 'l.quantity::float8 * u.factor / b.factor', from = 'ebom_line l join chosen c on c.part = l.child_part_id join part k on k.id = l.child_part_id join unit u on u.code = l.unit join unit b on b.code = k.base_unit';
    // Ausgangspunkte sind alle Revisionen, die unter der Regel gelten; bei „wie freigegeben“ auch die eingefrorenen darunter
    const rowsOf = await s.db.query<{ part: number; root: number; level: number; total: number | null; direct: number | null; is_direct: boolean; top: boolean }>(`with recursive ${view(rule, all)},
      heads as (select revision from chosen union select ${child(rule)} from heads h join ebom_line l on l.revision_id = h.revision join chosen c on c.part = l.child_part_id),
      tree as (select h.revision as root, ${child(rule)} as revision, l.child_part_id as part, 1 as level, ${amount} as q from heads h join ${from} on l.revision_id = h.revision
        union all select t.root, ${child(rule)}, l.child_part_id, t.level + 1, t.q * ${amount} from tree t join ${from} on l.revision_id = t.revision),
      below as materialized (select distinct revision from tree where level = 1),
      sums as materialized (select part, root, min(level) as level, case when bool_or(q is null) then null else sum(q) end as total, case when bool_or(q is null) filter (where level = 1) then null else sum(q) filter (where level = 1) end as direct, bool_or(level = 1) as is_direct from tree group by part, root)
      select sums.*, not exists (select 1 from below where revision = root) as top from sums`);
    const byPart = Map.groupBy(rowsOf, r => r.part), round = (v: number | null) => v === null ? null : Number(v.toPrecision(9)), sorted = <T extends { parentRevisionId: number }>(list: T[]) => list.sort((a, b) => a.parentRevisionId - b.parentRevisionId);
    expect(byPart.size).toBeGreaterThan(900);
    for (const [part, list] of byPart) {
      const used = (every: boolean) => sorted(structure.parents(part, every, rule)).map(u => ({ ...u, quantity: round(u.quantity) }));
      expect(used(true)).toEqual(sorted(list.map(r => ({ parentRevisionId: r.root, quantity: round(r.total), level: r.level, top: r.top }))));
      expect(used(false)).toEqual(sorted(list.filter(r => r.is_direct).map(r => ({ parentRevisionId: r.root, quantity: round(r.direct), level: 1, top: r.top }))));
    }
  });
  it('Kreisprüfung gleicht der Abfrage', async () => {
    const pairs = await s.db.query<{ up: number; down: number }>(`with recursive link as (select distinct p.id as up, l.child_part_id as down from part p join ebom_line l on l.revision_id in (p.latest_revision_id, p.released_revision_id)), reach as (select up, down from link union select r.up, l.down from reach r join link l on l.up = r.down) select up, down from reach`);
    const known = new Set(pairs.map(p => `${p.up}>${p.down}`)), ids = [...new Set(pairs.flatMap(p => [p.up, p.down]))];
    for (const p of pairs) if (!structure.contains(p.up, p.down)) throw new Error(`${p.up} enthält ${p.down}`);
    for (let i = 0; i < 5000; i++) { const up = pick(ids), down = pick(ids); expect(structure.contains(up, down)).toBe(up === down || known.has(`${up}>${down}`)); }
  });
});

// ---------- Filter ----------
const SPECIAL = "'äöüàáâéèêíóôúñç×⌀øµ–—'", PLAIN = "'aouaaaeeeioouncxoou--'";
const folded = (sql: string) => `regexp_replace(replace(replace(translate(lower(${sql}), ${SPECIAL}, ${PLAIN}), 'ß', 'ss'), ',', '.'), '\\s+', ' ', 'g')`;
const same = (text: string) => { let t = text.toLowerCase(); [...SPECIAL].forEach((c, i) => { if (c !== "'") t = t.replaceAll(c, PLAIN[i]!); }); return t.replaceAll('ß', 'ss').replaceAll(',', '.').replace(/\s+/g, ' ').trim(); };
const SYSTEM = ['$class', '$state', '$area', '$usage', '$revision', '$created_by', '$updated_at', '$has_geometry', '$used', '$number', '$name'];
/** Sieht ein Attribut wie eine Spalte der Abfrage aus: v = Wert als JSON, null = leer */
const valueSql = (key: string) => ({
  $class: 'to_jsonb(x.class_key)', $state: 'to_jsonb(x.state)', $area: 'to_jsonb(x.area_id)', $usage: 'to_jsonb(x.usage_state)', $revision: 'to_jsonb(x.code)', $created_by: 'to_jsonb(x.created_by)', $updated_at: "to_jsonb((x.updated_at at time zone 'UTC')::date)", $number: 'to_jsonb(x.number)', $name: 'to_jsonb(x.name)',
  $has_geometry: 'to_jsonb(exists (select 1 from revision_design d join design_revision m on m.id = d.design_revision_id where d.revision_id = x.revision and coalesce(m.geometry_id, m.file_id) is not null))', $used: 'to_jsonb(exists (select 1 from ebom_line l join part a on a.latest_revision_id = l.revision_id where l.child_part_id = x.part))',
} as Record<string, string>)[key] ?? (['number', 'integer'].includes(typeOf(key)) ? `case when jsonb_typeof(x.attrs -> '${key}') = 'number' then x.attrs -> '${key}' end` : `x.attrs -> '${key}'`);
const typeOf = (key: string) => key[0] === '$' ? { $updated_at: 'date', $has_geometry: 'boolean', $used: 'boolean', $area: 'integer', $created_by: 'integer' }[key] ?? 'text' : attributes.find(a => a.key === key)!.dataType;
const numberSql = (key: string) => typeOf(key) === 'date' ? `((${valueSql(key)}) #>> '{}')::date - date '1970-01-01'` : `((${valueSql(key)}) #>> '{}')::float8`;
const labels = (key: string, v: string) => `(select string_agg(t.text, ' ') from test_label t where t.key = ${key} and case jsonb_typeof(${v}) when 'array' then ${v} ? t.item else t.item = ${v} #>> '{}' end)`;

function condition(f: Filter, param: (v: unknown) => string): string {
  const v = `(${valueSql(f.key)})`, type = typeOf(f.key);
  switch (f.op) {
    case 'empty': return `${v} is null`;
    case 'not_empty': return `${v} is not null`;
    case 'range': {
      if (type === 'range') return `(${v} is not null and coalesce((${v} ->> 'min')::float8, '-Infinity') <= ${f.min ?? f.max} and coalesce((${v} ->> 'max')::float8, 'Infinity') >= ${f.max ?? f.min})`;
      return `(${v} is not null and ${[...(f.min === undefined ? [] : [`${numberSql(f.key)} >= ${f.min}`]), ...(f.max === undefined ? [] : [`${numberSql(f.key)} <= ${f.max}`])].join(' and ')})`;
    }
    case 'contains': {
      const text = same(f.text!), hay = type === 'list' || type === 'multilist' ? labels(`'${f.key}'`, v) : folded(`${v} #>> '{}'`);
      return `coalesce(${hay} like '%' || (${param(text)} #>> '{}') || '%' or ${hay} like '%' || (${param(text.replace(/([aou])e/g, '$1'))} #>> '{}') || '%', false)`;
    }
    case 'in': case 'not_in': {
      const values = param(f.values);
      const hit = f.key === '$class' ? `exists (with recursive up as (select key, parent_key from part_class where key = x.class_key union all select c.key, c.parent_key from part_class c join up on c.key = up.parent_key) select 1 from up where ${values} ? up.key)`
        : type === 'multilist' ? `coalesce((select bool_or(${values} @> e) from jsonb_array_elements(${v}) e), false)` : `coalesce(${values} @> ${v}, false)`;
      return f.op === 'in' ? hit : `not ${hit}`;
    }
  }
}

describe('Filter', () => {
  it('500 zufällige Filter gleichen der Abfrage: Treffer, Reihenfolge und Trefferzahlen', async () => {
    const samples = await s.db.query<{ class_key: string; name: string; number: string; attrs: Record<string, AttrValue>; state: string; area: number; usage: string; code: string; author: number; day: string; part: number }>("select p.id as part, p.class_key, r.name, p.number, p.attrs || r.attrs as attrs, r.state, p.area_id as area, p.usage_state as usage, r.code, r.created_by as author, (r.updated_at at time zone 'UTC')::date as day from part p join part_revision r on r.part_id = p.id order by r.id");
    const system = (r: (typeof samples)[number], key: string): AttrValue => ({ $class: r.class_key, $state: r.state, $area: r.area, $usage: r.usage, $revision: r.code, $created_by: r.author, $updated_at: r.day, $has_geometry: rnd() < .5, $used: rnd() < .5, $number: r.number, $name: r.name } as Record<string, AttrValue>)[key]!;
    const values = new Map<string, AttrValue[]>([...SYSTEM.map(key => [key, samples.map(r => system(r, key))] as const), ...attributes.map(a => [a.key, samples.flatMap(r => r.attrs[a.key] === undefined || r.attrs[a.key] === 'Halle 3' ? [] : [r.attrs[a.key]!])] as const)].filter(([, list]) => list.length));
    const keys = [...values.keys()], assemblies = (await s.db.query<{ id: number }>('select distinct r.part_id as id from ebom_line l join part_revision r on r.id = l.revision_id order by id')).map(r => r.id), listNames = await s.db.query<{ list_key: string; key: string; name: string }>("select list_key, key, label ->> 'de' as name from value_list_item");
    const dayNumber = (v: AttrValue) => Date.parse(String(v)) / 86_400_000, number = (key: string) => { const v = pick(values.get(key)!); return typeOf(key) === 'date' ? dayNumber(v) : typeof v === 'object' && !Array.isArray(v) ? v.min ?? v.max ?? 0 : Number(v); };
    const cut = (text: string) => { const word = pick(text.split(/\s+/).filter(w => /^[\p{L}\d×.,/-]+$/u.test(w))) ?? text.slice(0, 1), from = rnd() < .5 ? 0 : Math.floor(rnd() * word.length); return word.slice(from, from + 1 + Math.floor(rnd() * 6)).replace(/[.,/-]+$/, '') || word.slice(0, 1); };
    const vary = (text: string) => pick([text, text.toUpperCase(), text.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue'), text.replaceAll('×', 'x')]);
    const shown = (key: string): string => { const v = pick(values.get(key)!), list = attributes.find(a => a.key === key)?.listKey, one = Array.isArray(v) ? pick(v) : v; return list ? listNames.find(l => l.list_key === list && l.key === one)!.name : String(one); };
    const randomFilter = (key: string): Filter => {
      const type = typeOf(key), op = pick<Filter['op']>(['number', 'integer', 'date', 'range', 'computed'].includes(type) && key !== '$area' && key !== '$created_by' ? ['range', 'range', 'range', 'range', 'in', 'empty', 'not_empty'] : type === 'boolean' ? ['in', 'not_in', 'empty', 'not_empty'] : ['list', 'multilist', 'text'].includes(type) && !['$class', '$state', '$usage'].includes(key) ? ['in', 'in', 'in', 'not_in', 'contains', 'empty', 'not_empty'] : ['in', 'in', 'not_in']);
      if (op === 'in' || op === 'not_in') { const list = some(values.get(key)!, 4).flatMap(v => Array.isArray(v) ? [pick(v)] : typeof v === 'object' ? [] : [v]); return { key, op, values: key === '$class' && rnd() < .3 ? ['normteil', ...list] : rnd() < .1 ? [...list, 'gibt es nicht'] : list }; }
      if (op === 'range') { const [a, b] = [number(key), number(key)].sort((x, y) => x - y) as [number, number]; return { key, op, ...(rnd() < .8 && { min: a }), ...(rnd() < .8 && { max: b }) }; }
      return op === 'contains' ? { key, op, text: vary(cut(shown(key))) } : { key, op };
    };
    let rowsFound = 0, empty = 0;
    for (let n = 0; n < 500; n++) {
      const actor = n % 3 === 2 ? limited : all, filters = Array.from({ length: Math.floor(rnd() * 3) + (n % 5 ? 1 : 0) }, () => randomFilter(pick(keys))).filter(f => f.op !== 'range' || f.min !== undefined || f.max !== undefined);
      if (filters.length && rnd() < .2) filters.push(randomFilter(filters[0]!.key));
      const rule = pick(['latest', 'latest', 'released', undefined] as const), within = rnd() < .2 ? { partId: pick(assemblies), rule: pick(rules()) } : undefined;
      const text = rnd() < .35 ? some(['$name', '$number', '$name', 'werkstoff', 'gewinde', 'norm'], 2).map(key => vary(cut(shown(key)))).join(' ') : undefined;
      const facets = [...new Set([...filters.slice(0, 1).map(f => f.key), pick(keys)])].filter(k => !['$number', '$name', '$updated_at'].includes(k) && typeOf(k) !== 'text'), numeric = keys.filter(k => ['number', 'integer', 'date'].includes(typeOf(k)) && k !== '$area' && k !== '$created_by'), sort = rnd() < .6 ? [{ key: pick(numeric), dir: pick(['asc', 'desc'] as const) }] : [];
      const q: PartsQuery = { filters: filters.filter(f => f.op !== 'range' || f.min !== undefined || f.max !== undefined), sort, facets, columns: [], offset: 0, limit: 500, ...(rule && { rule }), ...(within && { within }), ...(text && { text }) };

      const params: unknown[] = [], param = (v: unknown) => { params.push(JSON.stringify(v)); return `$${params.length}::jsonb`; }, byKey = Map.groupBy(q.filters, f => f.key);
      const groups = [...byKey].map(([key, list]) => { const loose = list.filter(f => !f.op.startsWith('not_')), strict = list.filter(f => f.op.startsWith('not_')); return { key, sql: [...(loose.length ? [`(${loose.map(f => condition(f, param)).join(' or ')})`] : []), ...strict.map(f => condition(f, param))].join(' and ') }; });
      const word = (w: string) => { const a = param(same(w)), b = param(same(w).replace(/([aou])e/g, '$1')); return `(x.hay like '%' || (${a} #>> '{}') || '%' or x.hay like '%' || (${b} #>> '{}') || '%')`; };
      const inside = within && `inner_view as materialized (select p.id as part, ${revisionOf(within.rule)} as revision, ${actor.visibleAreas === 'all' ? 'true' : `p.area_id = any('{${[...actor.visibleAreas].join()}}')`} as visible from part p),
        structure as (select v.revision, true as visible, true as root from inner_view v where v.part = ${within.partId} union select ${within.rule === 'as_released' ? 'coalesce(l.child_revision_id, c.revision)' : 'c.revision'}, c.visible, false from structure t join ebom_line l on l.revision_id = t.revision join inner_view c on c.part = l.child_part_id where t.visible),`;
      const chosen = !within ? `p.latest_revision_id is not null and r.id = ${revisionOf(rule ?? 'latest')}` : rule ? `r.id = ${revisionOf(rule)} and p.id in (select i.part_id from part_revision i join structure t on t.revision = i.id where not t.root)` : 'r.id in (select revision from structure where not root)';
      const sql = `with recursive ${inside ?? ''} x as materialized (
          select p.id as part, p.number, p.class_key, p.area_id, p.usage_state, r.id as revision, r.code, r.state, r.name, r.created_by, r.updated_at, p.attrs || r.attrs as attrs,
            t.hay
          from part p join part_revision r on r.part_id = p.id join test_text t on t.revision = r.id where ${chosen} ${actor.visibleAreas === 'all' ? '' : `and p.area_id = any('{${[...actor.visibleAreas].join()}}')`}),
        y as materialized (select x.*${groups.map((g, i) => `, (${g.sql}) as c${i}`).join('')} from x ${text ? `where ${text.split(/\s+/).filter(Boolean).map(word).join(' and ')}` : ''})
        select (select json_agg(x.revision order by ${sort.map(o => `${numberSql(o.key)} ${o.dir} nulls last,`).join('')} length(x.number), x.number, x.code) from y x where true ${groups.map((_, i) => `and x.c${i}`).join(' ')}) as ids
        ${facets.map((key, nr) => `, (select json_agg(json_build_array(z.v, z.n)) from (select ${typeOf(key) === 'multilist' ? 'e.value' : valueSql(key)} as v, count(*) as n from y x ${typeOf(key) === 'multilist' ? `left join lateral jsonb_array_elements(${valueSql(key)}) e on true` : ''} where true ${groups.map((g, i) => g.key === key ? '' : `and x.c${i}`).join(' ')} group by 1) z) as f${nr}`).join('')}`;
      const [expected] = await s.db.query<Record<string, unknown>>(sql, params), ids = (expected!['ids'] ?? []) as number[], hint = JSON.stringify({ q, limited: actor === limited });

      // Eine gesperrte Baugruppe verrät sich auch hier nicht
      if (within && actor === limited && samples.find(r => r.part === within.partId)!.area === s.app.context(s.user['dev:alle']).config.areas.find(a => a.key === 'kundenprojekt')!.id) { expect(() => parts.query(q, actor), hint).toThrowError(expect.objectContaining({ code: 'not_found' })); continue; }
      const out = parts.query(q, actor), sorted = (list: Iterable<number>) => [...list].sort((a, b) => a - b);
      expect(out.total, hint).toBe(ids.length);
      expect(out.rows.map(r => r.revisionId), hint).toEqual(ids.slice(0, 500));
      expect(sorted(parts.match(q, actor)), hint).toEqual(sorted(ids));
      facets.forEach((key, nr) => compareFacet(out.facets[key]!, (expected![`f${nr}`] ?? []) as [AttrValue | null, number][], key, `${key} ${hint}`));
      rowsFound += ids.length; if (!ids.length) empty++;
    }
    // Die Probe taugt nur, wenn viele Filter wirklich etwas finden
    expect(empty).toBeLessThan(250);
    expect(rowsFound).toBeGreaterThan(20_000);
  }, 180_000);

  function compareFacet(facet: PartsResult['facets'][string], pairs: [AttrValue | null, number][], key: string, hint: string): void {
    const filled = pairs.filter((p): p is [AttrValue, number] => p[0] !== null);
    expect(facet.empty, hint).toBe(pairs.find(p => p[0] === null)?.[1] ?? 0);
    if (facet.kind === 'values') {
      const line = (v: unknown, n: number) => `${JSON.stringify(v)} ${n}`;
      expect(facet.more, hint).toBe(Math.max(0, filled.length - 200));
      expect(facet.items.map(i => i.count), hint).toEqual(facet.items.map(i => i.count).sort((a, b) => b - a));
      if (!facet.more) expect(facet.items.filter(i => i.count).map(i => line(i.value, i.count)).sort(), hint).toEqual(filled.map(([v, n]) => line(v, n)).sort());
      return;
    }
    const spans = filled.map(([v, n]) => typeof v === 'object' && !Array.isArray(v) ? [v.min ?? v.max!, v.max ?? v.min!, n] as const : [0, 0, n] as const), at = (v: AttrValue) => typeOf(key) === 'date' ? Date.parse(String(v)) / 86_400_000 : Number(v), whole = typeOf(key) === 'range';
    const low = whole ? spans.map(x => x[0]) : filled.map(p => at(p[0])), high = whole ? spans.map(x => x[1]) : low;
    expect([facet.min, facet.max], hint).toEqual(filled.length ? [Math.min(...low), Math.max(...high)] : [null, null]);
    if (!whole) expect(facet.histogram.reduce((a, b) => a + b, 0), hint).toBe(filled.reduce((sum, p) => sum + p[1], 0));
  }
});
