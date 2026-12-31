// Probelauf: Was macht der Entwurf mit den vorhandenen Daten? Prüft alle Revisionen mit denselben Regeln, die beim Speichern gelten.
import type { AttributeDef, Attrs, AttrValue, ConfigCheck, PartClass } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import type { Actor, Db } from '../runtime.ts';
import { checkValue, entriesOf, isEmpty, isVisible, lookup, normalizeAttrs, type Entry } from './attributes.ts';
import { canonical, compareSnapshots, type ConfigChange } from './compare.ts';
import { converterFor, type Convert } from './convert.ts';
import { compile, references } from './expression.ts';
import { lintSnapshot, nameOf, type Finding } from './lint.ts';
import type { Snapshot } from './snapshot.ts';

/** Wo Attributwerte liegen. `part` = Ausdruck für die Nummer des Bauteils, zu dem die Zeile gehört. */
export const STORES = [
  { scope: 'part', table: 'part', object: 'part', part: 't.id' }, { scope: 'revision', table: 'part_revision', object: 'revision', part: 't.part_id' },
  { scope: 'ebom_line', table: 'ebom_line', object: 'ebom_line', part: '(select r.part_id from part_revision r where r.id = t.revision_id)' },
  { scope: 'design', table: 'design_revision', object: 'design_revision', part: 'null::bigint' }, { scope: 'change', table: 'change_order', object: 'change', part: 'null::bigint' },
] as const satisfies readonly { scope: AttributeDef['scope'][number]; table: string; object: string; part: string }[];
export type Store = (typeof STORES)[number];

/** Originale früherer Umwandlungen: „012“ wurde 12 und wird beim Zurücknehmen wieder „012“. Schlüssel: Art, Nummer und Attribut. */
export type Originals = Map<string, { was: AttrValue; now: string }>;
export async function loadOriginals(db: Db, keys: string[]): Promise<Originals> {
  if (!keys.length) return new Map();
  const rows = await db.query<{ object_type: string; object_id: string; key: string; was: AttrValue | null; now: AttrValue }>(
    `select distinct on (e.object_type, e.object_id, k.key) e.object_type, e.object_id, k.key, e.before -> k.key as was, e.after -> k.key as now
     from event e, unnest($1::text[]) k(key) where e.action = 'value_converted' and e.after ? k.key order by e.object_type, e.object_id, k.key, e.id desc`, [keys]);
  return new Map(rows.flatMap(r => r.was === null ? [] : [[`${r.object_type} ${r.object_id} ${r.key}`, { was: r.was, now: canonical(r.now) }]]));
}

const plain = (def: AttributeDef): Entry => ({ def, rule: { attributeKey: def.key, sort: 0 } });
export interface Conversions { keys: string[]; /** null = bleibt stehen, undefined = nichts zu tun */ apply(object: string, id: number, key: string, value: AttrValue): AttrValue | null | undefined; rounded(key: string, value: AttrValue): boolean }
/** Alle Attribute, deren vorhandene Werte sich ändern. Probelauf und Veröffentlichen benutzen dieselbe Umwandlung. */
export async function planConversions(db: Db, live: Snapshot, next: Snapshot): Promise<Conversions> {
  const olds = lookup(live).defs, all = new Map<string, { convert: Convert; def: AttributeDef }>();
  for (const def of next.attributes) { const old = olds.get(def.key), convert = old && converterFor({ config: live, def: old }, { config: next, def }); if (convert) all.set(def.key, { convert, def }); }
  const keys = [...all.keys()], originals = await loadOriginals(db, keys);
  return {
    keys,
    rounded: (key, value) => all.get(key)?.convert(value)?.rounded === true,
    apply(object, id, key, value) {
      const hit = all.get(key);
      if (!hit) return undefined;
      const known = originals.get(`${object} ${id} ${key}`);
      if (known && known.now === canonical(value) && fits(next, hit.def, known.was)) return known.was;
      return hit.convert(value)?.value ?? null;
    },
  };
}
const fits = (config: Snapshot, def: AttributeDef, value: AttrValue) => !['type', 'not_in_list'].includes(checkValue(config, plain(def), value)?.code ?? '');

/** Welche Prüfungen gegenüber dem veröffentlichten Stand strenger geworden sind, als Fehlerkennungen von `checkValue`. */
function tighter(live: Snapshot, old: Entry | undefined, next: Snapshot, now: Entry, converted: boolean): Set<string> {
  const all = new Set(['type', 'min', 'max', 'decimals', 'max_length', 'pattern', 'not_in_list', 'inactive', 'not_allowed', 'order', 'twice']);
  if (converted || !old || old.def.dataType !== now.def.dataType) return all;
  const out = new Set<string>(), low = (e: Entry) => Math.max(e.rule.minValue ?? -Infinity, e.def.minValue ?? -Infinity), high = (e: Entry) => Math.min(e.rule.maxValue ?? Infinity, e.def.maxValue ?? Infinity);
  if (low(now) > low(old)) out.add('min');
  if (high(now) < high(old)) out.add('max');
  if ((now.def.decimals ?? 99) < (old.def.decimals ?? 99)) out.add('decimals');
  if ((now.def.maxLength ?? Infinity) < (old.def.maxLength ?? Infinity)) out.add('max_length');
  if (now.def.pattern !== undefined && now.def.pattern !== old.def.pattern) out.add('pattern');
  if (now.def.listKey !== undefined) {
    const before = lookup(live).lists.get(old.def.listKey ?? ''), after = lookup(next).lists.get(now.def.listKey);
    if (now.def.listKey !== old.def.listKey) out.add('not_in_list').add('inactive');
    if ([...before ?? []].some(([k, i]) => i.active && !after?.get(k)?.active)) out.add('inactive');
    if (now.rule.allowed && (!old.rule.allowed || old.rule.allowed.some(k => !now.rule.allowed!.includes(k)))) out.add('not_allowed');
  }
  return out;
}

interface Probe { key: string; old: Entry | undefined; now: Entry | undefined; tight: Set<string>; required: boolean; reveals: boolean; gone: boolean; computed: 'recalculated' | 'overwritten' | null; /** Klasse, an der die Änderung steht. Leer = am Attribut selbst */ classKey: string | undefined }

/** Klassen, in denen sich berechnete Werte ändern können */
export function classesToRecompute(live: Snapshot, next: Snapshot, converted: readonly string[]): string[] {
  const print = (config: Snapshot, c: PartClass) => {
    const entries = entriesOf(config, c.key), known = new Map(entries.map(e => [e.def.key, e.def])), inputs = new Set<string>();
    const computed = entries.filter(e => e.def.dataType === 'computed');
    for (const { def } of computed) for (const text of [def.formula, def.visibleIf]) if (text) try { references(compile(text)).forEach(k => inputs.add(k)); } catch { /* meldet der Entwurf selbst */ }
    return { some: computed.length > 0, text: canonical([computed.map(({ def }) => [def.key, def.formula, def.decimals, def.visibleIf, def.scope]).sort(), [...inputs].sort().map(k => [k, known.get(k)?.dataType, known.get(k)?.visibleIf])]), inputs };
  };
  const olds = lookup(live).classes;
  return next.classes.filter(c => { const now = print(next, c), old = olds.get(c.key); return now.some && old !== undefined && (print(live, old).text !== now.text || converted.some(k => now.inputs.has(k))); }).map(c => c.key);
}

function planClass(live: Snapshot, next: Snapshot, classKey: string, converted: ReadonlySet<string>, recompute: boolean): Probe[] {
  const level = lookup(next).stage, olds = new Map(entriesOf(live, classKey).map(e => [e.def.key, e])), news = new Map(entriesOf(next, classKey).map(e => [e.def.key, e]));
  const liveDefs = lookup(live).defs, nextDefs = lookup(next).defs, out: Probe[] = [];
  for (const key of new Set([...olds.keys(), ...news.keys()])) {
    const old = olds.get(key), now = news.get(key), def = now?.def, was = liveDefs.get(key);
    const refs = def?.visibleIf ? (() => { try { return [...references(compile(def.visibleIf!))]; } catch { return []; } })() : [];
    const reveals = !!old && !!def?.visibleIf && (def.visibleIf !== old.def.visibleIf || refs.some(k => converted.has(k) || liveDefs.get(k)?.dataType !== nextDefs.get(k)?.dataType));
    const from = now?.rule.requiredFrom, before = old?.rule.requiredFrom;
    const required = !!from && (!before || level.get(from)! < level.get(before)! || (old!.def.visibleIf !== def!.visibleIf));
    // Ein ganz neuer Schlüssel hat noch keine Werte. Ein wiederbelebter kann welche haben.
    const tight = now && was && def!.dataType !== 'computed' ? tighter(live, old, next, now, converted.has(key)) : new Set<string>();
    const computed = def?.dataType === 'computed' && was && recompute ? was.dataType === 'computed' ? 'recalculated' as const : 'overwritten' as const : null;
    const gone = !!old && !now;
    // Liegt die Änderung am Attribut, gilt sie überall und braucht nur eine Meldung
    const ruleOnly = (e: Entry | undefined) => e && canonical({ ...e.rule, sort: 0, inheritedFrom: undefined }), sameDef = was && def && canonical({ ...was, sort: 0 }) === canonical({ ...def, sort: 0 });
    const classWide = gone ? nextDefs.get(key)?.state === 'active' : required || (!!sameDef && ruleOnly(old) !== ruleOnly(now) && !(tight.has('inactive') || tight.has('not_in_list')));
    if (tight.size || required || reveals || gone || computed || converted.has(key)) out.push({ key, old, now, tight, required, reveals, gone, computed, classKey: classWide ? now?.rule.inheritedFrom ?? (gone ? old?.rule.inheritedFrom : undefined) ?? classKey : undefined });
  }
  return out;
}

/** Sammelt Befunde. Jedes Bauteil zählt je Befund einmal, auch wenn mehrere Revisionen betroffen sind. */
class Tally {
  readonly all = new Map<string, { code: string; key: string; classKey: string | undefined; count: number; last: number; latest: number; lastLatest: number; open: number; samples: number[]; limits: Set<number>; values: Map<string, { from: AttrValue; to: AttrValue | null; count: number; last: number }> }>();
  hit(code: string, key: string, classKey: string | undefined, id: number, o: { sample: boolean; latest?: boolean; open?: boolean; limit?: number | undefined; from?: AttrValue; to?: AttrValue | null }) {
    const at = `${code} ${key} ${classKey ?? ''}`;
    let f = this.all.get(at);
    if (!f) this.all.set(at, f = { code, key, classKey, count: 0, last: -1, latest: 0, lastLatest: -1, open: 0, samples: [], limits: new Set(), values: new Map() });
    if (f.last !== id) { f.last = id; f.count++; if (o.sample && f.samples.length < 20) f.samples.push(id); }
    if (o.latest && f.lastLatest !== id) { f.lastLatest = id; f.latest++; if (o.open) f.open++; }
    if (o.limit !== undefined && f.limits.size < 2) f.limits.add(o.limit);
    if (o.from !== undefined && o.sample) {
      const text = canonical(o.from);
      let v = f.values.get(text);
      if (!v) { if (f.values.size >= 20_000) return; f.values.set(text, v = { from: typeof o.from === 'string' && o.from.length > 200 ? `${o.from.slice(0, 200)} …` : o.from, to: o.to ?? null, count: 0, last: -1 }); }
      if (v.last !== id) { v.last = id; v.count++; }
    }
  }
}

const PAGE = 4000;
interface PartRow { id: number; class_key: string; area_id: number; merged: boolean; latest_revision_id: number; attrs: Attrs }
interface RevisionRow { id: number; part_id: number; state: Snapshot['states'][number]['key']; attrs: Attrs }

export interface DryRun { report: ConfigCheck; changes: ConfigChange[]; conversions: Conversions; recompute: string[]; /** Attribute, deren belegte Werte neu zu sammeln sind */ unique: string[] }
export async function dryRun(db: Db, live: Snapshot, next: Snapshot, actor: Actor, roles: readonly string[]): Promise<DryRun> {
  const changes = compareSnapshots(live, next), findings = lintSnapshot(next, { live, roles }), conversions = await planConversions(db, live, next), converted = new Set(conversions.keys);
  const recompute = classesToRecompute(live, next, conversions.keys), again = new Set(recompute), names = lookup(next), look = lookup(live);
  findings.push(...await meaning(db, live, next, actor));

  // ---------- Bauteile und Revisionen ----------
  const probes = new Map(live.classes.map(c => [c.key, planClass(live, next, c.key, converted, again.has(c.key))] as const).filter(([, p]) => p.length));
  // Werte können auch in Klassen liegen, die das Attribut nicht mehr haben. Umgewandelt werden sie trotzdem.
  if (converted.size) for (const { class_key } of await db.query<{ class_key: string }>('select distinct p.class_key from part_revision r join part p on p.id = r.part_id where r.attrs ?| $1::text[] or p.attrs ?| $1::text[]', [conversions.keys])) if (!probes.has(class_key)) probes.set(class_key, []);
  const unique = next.attributes.filter(a => a.state === 'active' && a.isUnique && look.defs.has(a.key) && (!look.defs.get(a.key)!.isUnique || look.defs.get(a.key)!.state !== 'active' || converted.has(a.key))).map(a => a.key), taken = new Map(unique.map(k => [k, new Map<string, { value: AttrValue; ids: number[] }>()])), closedParts = new Set<number>();
  const tally = new Tally(), classKeys = unique.length ? live.classes.map(c => c.key) : [...probes.keys()], stateOf = new Map(live.states.map(s => [s.key, s]));
  let checked = 0;
  const page = async (after: number) => {
    const parts = await db.query<PartRow>('select id, class_key, area_id, merged_into is not null as merged, latest_revision_id, attrs from part where id > $1 and class_key = any($2::text[]) order by id limit $3', [after, classKeys, PAGE]);
    return { parts, revisions: parts.length ? await db.query<RevisionRow>('select id, part_id, state, attrs from part_revision where part_id = any($1::bigint[]) order by part_id, seq', [parts.map(p => p.id)]) : [] };
  };
  if (classKeys.length) for (let { parts, revisions } = await page(0); parts.length; { parts, revisions } = await page(parts.at(-1)!.id)) {
    const byId = new Map(parts.map(p => [p.id, p]));
    checked += parts.length;
    for (const r of revisions) {
      const p = byId.get(r.part_id)!, before: Attrs = { ...p.attrs, ...r.attrs }, sample = canSee(actor, p.area_id), latest = r.id === p.latest_revision_id, state = stateOf.get(r.state)!, open = !state.released && !state.final, mark = { sample, latest, open };
      const list = probes.get(p.class_key) ?? [];
      let after = before;
      const stuck = new Set<string>();   // bleibt stehen, wie es ist, und ist damit schon gemeldet
      if (converted.size) for (const key of conversions.keys) {
        if (!Object.hasOwn(before, key)) continue;
        const from = before[key]!, inPart = !Object.hasOwn(r.attrs, key), to = conversions.apply(inPart ? 'part' : 'revision', inPart ? p.id : r.id, key, from);
        if (to === null || to === undefined) { stuck.add(key); tally.hit('not_convertible', key, undefined, p.id, { ...mark, from, to: null }); continue; }
        if (canonical(to) === canonical(from)) continue;
        if (after === before) after = { ...before };
        after[key] = to;
        tally.hit('converted', key, undefined, p.id, { ...mark, from, to });
        if (conversions.rounded(key, from)) tally.hit('rounded', key, undefined, p.id, mark);
      }
      const full = list.some(x => x.computed) ? normalizeAttrs(next, p.class_key, after) : after;
      for (const x of list) {
        const value = Object.hasOwn(after, x.key) ? after[x.key] : undefined, had = Object.hasOwn(before, x.key) && !isEmpty(before[x.key]);
        if (x.gone) { if (had) tally.hit(x.classKey ? 'left_class' : 'retired', x.key, x.classKey, p.id, mark); continue; }
        const now = x.now!;
        if (x.computed) { if (had && canonical(before[x.key]) !== canonical(full[x.key] ?? null)) tally.hit(x.computed, x.key, undefined, p.id, { ...mark, from: before[x.key]!, to: full[x.key] ?? null }); }
        else if (value !== undefined && x.tight.size && !stuck.has(x.key)) {
          const error = checkValue(next, now, value);
          if (error && x.tight.has(error.code)) tally.hit(error.code, x.key, x.classKey, p.id, { ...mark, limit: error.code === 'min' ? Math.max(now.rule.minValue ?? -Infinity, now.def.minValue ?? -Infinity) : error.code === 'max' ? Math.min(now.rule.maxValue ?? Infinity, now.def.maxValue ?? Infinity) : undefined, ...(now.def.listKey && { from: value, to: value }) });
        }
        if (latest && !p.merged && !state.final) {
          if (x.required && isEmpty(full[x.key]) && isVisible(now.def, full)) tally.hit('required', x.key, x.classKey, p.id, mark);
          if (x.reveals && had && open && isVisible(x.old!.def, before) && !isVisible(now.def, after)) tally.hit('hidden', x.key, undefined, p.id, mark);
        }
      }
      // Dieselbe Regel wie `parts/unique.ts`: jede nicht verworfene Revision zählt, Groß- und Kleinschreibung nicht
      if (!p.merged && r.state !== 'withdrawn') for (const key of unique) {
        const value = Object.hasOwn(after, key) ? after[key]! : undefined;
        if (value === undefined || isEmpty(value)) continue;
        const text = typeof value === 'string' ? value.toLowerCase() : canonical(value), all = taken.get(key)!, known = all.get(text);
        if (!known) all.set(text, { value, ids: [p.id] }); else if (known.ids.at(-1) !== p.id) known.ids.push(p.id);
        if (!sample) closedParts.add(p.id);
      }
    }
  }
  for (const [key, values] of taken) for (const { id, value } of [...values.values()].flatMap(v => v.ids.length > 1 ? v.ids.map(id => ({ id, value: v.value })) : []).sort((a, b) => a.id - b.id)) tally.hit('not_unique', key, undefined, id, { sample: !closedParts.has(id), from: value, to: value });
  for (const f of tally.all.values()) findings.push(describe(f, names, 'part'));

  // ---------- Positionen, Modellstände und Änderungen: dort gilt nur das Attribut selbst ----------
  for (const store of STORES.slice(2)) {
    const list = next.attributes.flatMap(def => { const old = look.defs.get(def.key); if (!old || !old.scope.includes(store.scope)) return []; const tight = def.state === 'active' ? tighter(live, plain(old), next, plain(def), converted.has(def.key)) : new Set<string>(); return tight.size || converted.has(def.key) ? [{ def, tight }] : []; });
    if (!list.length) continue;
    const found = new Tally(), keys = list.map(x => x.def.key);
    for (let last = 0, rows; (rows = await db.query<{ id: number; attrs: Attrs }>(`select t.id, t.attrs from ${store.table} t where t.id > $1 and t.attrs ?| $2::text[] order by t.id limit ${PAGE}`, [last, keys])).length; last = rows.at(-1)!.id) for (const row of rows) for (const { def, tight } of list) {
      if (!Object.hasOwn(row.attrs, def.key)) continue;
      const from = row.attrs[def.key]!, to = conversions.apply(store.object, row.id, def.key, from), mark = { sample: true };
      if (to === null) { found.hit('not_convertible', def.key, undefined, row.id, { ...mark, from, to }); continue; }
      if (to !== undefined && canonical(to) !== canonical(from)) found.hit('converted', def.key, undefined, row.id, { ...mark, from, to });
      const error = checkValue(next, plain(def), to ?? from);
      if (error && tight.has(error.code)) found.hit(error.code, def.key, undefined, row.id, { ...mark, limit: error.code === 'min' ? def.minValue : error.code === 'max' ? def.maxValue : undefined, ...(def.listKey && { from: to ?? from, to: to ?? from }) });
    }
    for (const f of found.all.values()) findings.push({ ...describe(f, names, store.scope), samplePartIds: [] });
  }

  // ---------- Klassen, die verschwinden ----------
  const closed = next.classes.filter(c => !c.active && look.classes.get(c.key)?.active).map(c => c.key);
  if (closed.length) for (const r of await db.query<{ class_key: string; n: number; ids: number[] }>('select class_key, count(*)::int as n, (array_agg(id order by id))[1:200] as ids from part where class_key = any($1::text[]) and merged_into is null group by class_key order by class_key', [closed])) {
    const c = nameOf(names.classes.get(r.class_key)), n = amount(r.n, 'part');
    findings.push({ severity: 'warning', code: 'class_retired', classKey: r.class_key, count: r.n, samplePartIds: await visible(db, actor, r.ids), message: { de: `${c.de} wird stillgelegt. ${n.de} dieser Klasse bleiben, neue lassen sich nicht mehr anlegen.`, en: `${c.en} will be retired. ${n.en} of this class remain, new ones can no longer be created.` } });
  }
  // Fehler zuerst, dann was die meisten Teile betrifft
  findings.sort((a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning') || b.count - a.count);
  const total = (action: ConfigChange['action']) => changes.filter(c => c.action === action).length;
  return { report: { ok: !findings.some(f => f.severity === 'error'), checked, added: total('added'), changed: total('changed'), retired: total('retired'), findings }, changes, conversions, recompute, unique };
}

const visible = async (db: Db, actor: Actor, ids: number[]): Promise<number[]> => ids.length ? (await db.query<{ id: number; area_id: number }>('select id, area_id from part where id = any($1::bigint[]) order by id', [ids])).filter(p => canSee(actor, p.area_id)).slice(0, 20).map(p => p.id) : [];

/** Änderungen, nach denen vorhandene Werte etwas anderes bedeuten würden. Sie sind nur erlaubt, solange es keine Werte gibt. */
async function meaning(db: Db, live: Snapshot, next: Snapshot, actor: Actor): Promise<Finding[]> {
  const out: Finding[] = [], olds = lookup(live).defs, dimension = (config: Snapshot, code: string | undefined) => config.units.find(u => u.code === code)?.dimension, numeric = new Set(['number', 'integer', 'range']);
  for (const def of next.attributes) {
    const old = olds.get(def.key);
    if (!old || def.state === 'retired') continue;
    const n = nameOf(def), lost = old.scope.filter(s => !def.scope.includes(s)), units = numeric.has(old.dataType) && numeric.has(def.dataType) && old.unit !== def.unit;
    const cases: { severity: Finding['severity']; code: string; stores: Store[]; de: string; en: string }[] = [];
    if (lost.length) cases.push({ severity: 'error', code: 'scope_in_use', stores: STORES.filter(s => lost.includes(s.scope)), de: 'Der Geltungsbereich lässt sich nicht mehr ändern, weil dort schon Werte stehen. Bitte ein neues Attribut anlegen.', en: 'The scope can no longer be changed because values already exist there. Please create a new attribute.' });
    if (old.dataType === 'reference' && def.dataType === 'reference' && old.refTarget !== def.refTarget) cases.push({ severity: 'error', code: 'target_in_use', stores: STORES.filter(s => old.scope.includes(s.scope)), de: 'Das Ziel des Verweises lässt sich nicht mehr ändern, weil schon Verweise bestehen. Bitte ein neues Attribut anlegen.', en: 'The target of the reference can no longer be changed because references exist. Please create a new attribute.' });
    if (units && old.unit && def.unit && dimension(live, old.unit) !== dimension(next, def.unit)) cases.push({ severity: 'error', code: 'dimension', stores: STORES.filter(s => old.scope.includes(s.scope)), de: `${old.unit} lässt sich nicht in ${def.unit} umrechnen, und es gibt schon Werte. Bitte ein neues Attribut anlegen.`, en: `${old.unit} cannot be converted into ${def.unit}, and values already exist. Please create a new attribute.` });
    else if (units && (!old.unit || !def.unit)) cases.push({ severity: 'warning', code: 'unit_meaning', stores: STORES.filter(s => old.scope.includes(s.scope)), de: def.unit ? `Vorhandene Zahlen gelten künftig in ${def.unit}. Sie werden nicht umgerechnet.` : `Vorhandene Zahlen verlieren ihre Einheit ${old.unit}.`, en: def.unit ? `Existing numbers will be read as ${def.unit}. They are not converted.` : `Existing numbers lose their unit ${old.unit}.` });
    for (const c of cases) {
      let count = 0;
      const ids: number[] = [];
      for (const s of c.stores) { const [row] = await db.query<{ n: number; ids: number[] | null }>(`select count(distinct coalesce(x.part, x.id))::int as n, (array_agg(distinct x.part) filter (where x.part is not null))[1:200] as ids from (select t.id, ${s.part} as part from ${s.table} t where t.attrs ? $1) x`, [def.key]); count += row!.n; ids.push(...row!.ids ?? []); }
      if (count) out.push({ severity: c.severity, code: c.code, attributeKey: def.key, count, samplePartIds: await visible(db, actor, ids), message: { de: `${n.de}: ${c.de}`, en: `${n.en}: ${c.en}` } });
    }
  }
  return out;
}

const NOUN: Record<string, [string, string, string, string]> = { part: ['Teil', 'Teile', 'part', 'parts'], ebom_line: ['Position', 'Positionen', 'line', 'lines'], design: ['Modellstand', 'Modellstände', 'model version', 'model versions'], change: ['Änderung', 'Änderungen', 'change', 'changes'] };
export const amount = (n: number, scope: string) => { const w = NOUN[scope]!; return { de: `${n.toLocaleString('de')} ${n === 1 ? w[0] : w[1]}`, en: `${n.toLocaleString('en')} ${n === 1 ? w[2] : w[3]}` }; };

type Hit = Tally['all'] extends Map<string, infer V> ? V : never;
/** Macht aus einer Zählung einen Satz, den man ohne Vorwissen versteht. */
function describe(f: Hit, names: ReturnType<typeof lookup>, scope: string): Finding {
  const def = names.defs.get(f.key)!, a = nameOf(def), c = f.classKey ? nameOf(names.classes.get(f.classKey)) : null, n = amount(f.count, scope), one = f.count === 1, unit = def.unit && def.unit !== '1' ? ` ${def.unit}` : '';
  const limit = f.limits.size === 1 ? [...f.limits][0]! : undefined, bound = (lang: string) => limit === undefined ? '' : ` ${lang === 'de' ? 'von' : 'of'} ${limit.toLocaleString(lang, { maximumFractionDigits: 10 })}${unit}`;
  const newest = scope === 'part' && f.latest !== f.count, de = newest ? `, davon ${f.latest.toLocaleString('de')} im neuesten Stand` : '', en = newest ? `, ${f.latest.toLocaleString('en')} of them in the latest version` : '';
  const items = names.lists.get(def.listKey ?? ''), top = [...f.values.values()].sort((x, y) => y.count - x.count || (canonical(x.from) < canonical(y.from) ? -1 : 1));
  const entries = (lang: 'de' | 'en') => { const all = new Map<string, number>(); for (const v of top) for (const k of Array.isArray(v.from) ? v.from : [String(v.from)]) if (f.code !== 'inactive' || !items?.get(k)?.active) all.set(k, (all.get(k) ?? 0) + v.count); const list = [...all].sort((x, y) => y[1] - x[1]); return list.length ? ` (${list.slice(0, 3).map(([k, x]) => `${items?.get(k)?.label[lang] ?? items?.get(k)?.label.de ?? k}: ${x.toLocaleString(lang)}`).join(', ')}${list.length > 3 ? ' …' : ''})` : ''; };
  const later = { de: 'Beim nächsten Ändern muss der Wert angepasst werden.', en: 'The value has to be corrected with the next change.' }, has = one ? 'hat' : 'haben', have = one ? 'has' : 'have';
  const stage = f.code === 'required' ? { in_work: ['ab der Anlage', 'from creation'], in_review: ['ab der Prüfung', 'from review'], released: ['ab der Freigabe', 'from release'] }[names.classes.get(f.classKey ?? '')?.attributes.find(x => x.attributeKey === f.key)?.requiredFrom as 'released'] ?? ['', ''] : ['', ''];
  const TEXT: Record<string, [string, string]> = {
    not_convertible: [`${n.de} ${has} einen Wert, der sich nicht umwandeln lässt${de}. Er bleibt unverändert stehen, der Filter findet ihn aber nicht. ${later.de}`, `${n.en} ${have} a value that cannot be converted${en}. It stays as it is, but filters will not find it. ${later.en}`],
    converted: [`Bei ${one ? n.de : dative(n.de)} wird der Wert umgewandelt${de}. Der bisherige Wert steht im Verlauf.`, `The value will be converted for ${n.en}${en}. The previous value is kept in the history.`],
    rounded: [`Bei ${one ? n.de : dative(n.de)} wird beim Umrechnen gerundet${de}. Mehr Nachkommastellen verhindern das.`, `The value will be rounded for ${n.en}${en}. More decimal places avoid this.`],
    min: [`${n.de} ${one ? 'liegt' : 'liegen'} unter der neuen Untergrenze${bound('de')}${de}. ${later.de}`, `${n.en} ${one ? 'is' : 'are'} below the new lower limit${bound('en')}${en}. ${later.en}`],
    max: [`${n.de} ${one ? 'liegt' : 'liegen'} über der neuen Obergrenze${bound('de')}${de}. ${later.de}`, `${n.en} ${one ? 'is' : 'are'} above the new upper limit${bound('en')}${en}. ${later.en}`],
    decimals: [`${n.de} ${has} mehr Nachkommastellen als künftig erlaubt${de}. ${later.de}`, `${n.en} ${have} more decimal places than allowed from now on${en}. ${later.en}`],
    max_length: [`${n.de} ${has} einen längeren Text als künftig erlaubt${de}. ${later.de}`, `${n.en} ${have} a longer text than allowed from now on${en}. ${later.en}`],
    pattern: [`${n.de} ${has} einen Wert, der nicht zum neuen Muster passt${de}. ${later.de}`, `${n.en} ${have} a value that does not match the new pattern${en}. ${later.en}`],
    inactive: [`${n.de} ${one ? 'verwendet' : 'verwenden'} einen Eintrag, der stillgelegt wird${entries('de')}${de}. Er bleibt dort stehen, lässt sich aber nicht mehr neu wählen.`, `${n.en} ${one ? 'uses' : 'use'} an entry that will be retired${entries('en')}${en}. It stays there but can no longer be chosen.`],
    not_in_list: [`${n.de} ${has} einen Eintrag, den es in der neuen Liste nicht gibt${entries('de')}${de}. ${later.de}`, `${n.en} ${have} an entry that does not exist in the new list${entries('en')}${en}. ${later.en}`],
    not_allowed: [`${n.de} ${one ? 'verwendet' : 'verwenden'} einen Eintrag, der hier nicht mehr vorgesehen ist${entries('de')}${de}. ${later.de}`, `${n.en} ${one ? 'uses' : 'use'} an entry that is no longer allowed here${entries('en')}${en}. ${later.en}`],
    required: [`Pflicht ${stage[0]}, aber bei ${one ? n.de : dative(n.de)} fehlt der Wert. ${f.open.toLocaleString('de')} davon ${f.open === 1 ? 'ist' : 'sind'} in Arbeit oder in Prüfung und ${f.open === 1 ? 'braucht' : 'brauchen'} ihn vor der Freigabe, freigegebene erst mit der nächsten Revision.`, `Required ${stage[1]}, but ${n.en} ${have} no value. ${f.open.toLocaleString('en')} of them ${f.open === 1 ? 'is' : 'are'} in work or in review and ${f.open === 1 ? 'needs' : 'need'} it before release, released ones only with their next revision.`],
    hidden: [`Die neue Bedingung blendet den Wert bei ${one ? n.de : dative(n.de)} in Arbeit aus. Beim nächsten Speichern entfällt er dort.`, `The new condition hides the value for ${n.en} in work. It will be removed there with the next change.`],
    retired: [`Das Attribut wird stillgelegt. ${n.de} ${one ? 'behält' : 'behalten'} den Wert, neu eintragen lässt er sich nicht mehr.`, `The attribute will be retired. ${n.en} ${one ? 'keeps' : 'keep'} the value, but it can no longer be entered.`],
    left_class: [`Das Attribut gehört nicht mehr zu dieser Klasse. ${n.de} ${one ? 'behält' : 'behalten'} den Wert, neu eintragen lässt er sich dort nicht mehr.`, `The attribute no longer belongs to this class. ${n.en} ${one ? 'keeps' : 'keep'} the value, but it can no longer be entered there.`],
    recalculated: [`Bei ${one ? n.de : dative(n.de)} ändert sich der berechnete Wert${de}, auch in freigegebenen Ständen. Der bisherige steht im Verlauf.`, `The calculated value will change for ${n.en}${en}, including released versions. The previous one is kept in the history.`],
    overwritten: [`Bei ${one ? n.de : dative(n.de)} ersetzt die Formel den eingetragenen Wert${de}, auch in freigegebenen Ständen. Der bisherige steht im Verlauf.`, `The formula replaces the entered value for ${n.en}${en}, including released versions. The previous one is kept in the history.`],
    not_unique: [`Kann nicht eindeutig werden, weil sich ${n.de} Werte teilen. Bitte zuerst die doppelten Werte bereinigen.`, `Cannot become unique because ${n.en} share values. Please resolve the duplicates first.`],
  };
  const text = TEXT[f.code] ?? [`${n.de} ${has} einen Wert, der nicht mehr passt${de}. ${later.de}`, `${n.en} ${have} a value that no longer fits${en}. ${later.en}`];
  const where = (x: { de: string; en: string }, lang: 'de' | 'en') => c ? `${x[lang]} (${c[lang]})` : x[lang], report = ['not_convertible', 'converted', 'recalculated', 'overwritten', 'not_unique'].includes(f.code);
  return { severity: f.code === 'not_unique' ? 'error' : 'warning', code: f.code, attributeKey: f.key, ...(f.classKey && { classKey: f.classKey }), message: { de: `${where(a, 'de')}: ${text[0]}`, en: `${where(a, 'en')}: ${text[1]}` }, count: f.count, samplePartIds: f.samples, ...(report && top.length && { values: top.slice(0, 50).map(({ from, to, count }) => ({ from, to, count })) }) };
}
/** „3 Teile“ → „3 Teilen“ */
const dative = (text: string) => /n$/.test(text) ? text : `${text}n`;
