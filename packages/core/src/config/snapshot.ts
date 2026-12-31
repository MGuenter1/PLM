import type { Static } from '@sinclair/typebox';
import type { AttributeDef, ClassAttribute, ConfigSnapshot, PartClass } from '@plm/contracts';
import type { Db } from '../runtime.ts';

export type Snapshot = Static<typeof ConfigSnapshot>;
type OwnAttribute = Static<typeof ClassAttribute>;

/** Lässt leere Spalten weg: im Vertrag heißt ein fehlender Schlüssel „leer“. */
const lean = <T extends object>(row: T): T => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null && v !== undefined)) as T;

/**
 * Löst die Vererbung auf: eine Klasse bekommt alle Attribute ihrer Oberklassen dazu.
 * Nennt sie selbst dasselbe Attribut, gilt ihre eigene Angabe vollständig, Werte werden nicht vermischt.
 */
export function resolveClasses(classes: PartClass[]): PartClass[] {
  const own = new Map(classes.map(c => [c.key, { ...c, attributes: c.attributes.filter(a => !a.inheritedFrom) }]));
  return classes.map(c => {
    const found = new Map<string, OwnAttribute>(), seen = new Set<string>();
    for (let at = own.get(c.key); at && !seen.has(at.key); at = at.parentKey ? own.get(at.parentKey) : undefined) {
      seen.add(at.key);
      for (const a of at.attributes) if (!found.has(a.attributeKey)) found.set(a.attributeKey, at.key === c.key ? a : { ...a, inheritedFrom: at.key });
    }
    return { ...c, attributes: [...found.values()].sort((a, b) => a.sort - b.sort || (a.attributeKey < b.attributeKey ? -1 : 1)) };
  });
}

/** Liest den veröffentlichten Stand der Konfiguration. Die Tabellen enthalten nie einen Entwurf. */
export async function readSnapshot(db: Db): Promise<Snapshot> {
  type Row = Record<string, unknown>;
  const all = <T = Row>(sql: string) => db.query<T>(sql);
  const items = Map.groupBy(await all<{ list: string }>('select list_key as list, key, label, sort, parent_key as "parentKey", color, active from value_list_item order by list_key, sort, key'), r => r.list);
  const links = Map.groupBy(await all<{ class: string }>('select class_key as class, attribute_key as "attributeKey", required_from as "requiredFrom", default_value as "defaultValue", allowed, min_value as "minValue", max_value as "maxValue", sort from class_attribute order by class_key, sort, attribute_key'), r => r.class);
  const strip = (key: string) => (row: Row) => { const { [key]: _, ...rest } = row; return lean(rest); };
  const classes = (await all<{ key: string }>('select key, parent_key as "parentKey", label, icon, sort, kind, selectable, default_unit as "defaultUnit", name_rule as "nameRule", number_scheme as "numberScheme", revision_scheme as "revisionScheme", active from part_class order by sort, key'))
    .map(c => ({ ...lean(c), attributes: (links.get(c.key) ?? []).map(strip('class')) })) as unknown as PartClass[];
  return {
    units: await all('select code, dimension, label, factor, shift from unit order by dimension, factor, code') as Snapshot['units'],
    lists: (await all<{ key: string }>('select key, label, active from value_list order by key')).map(l => ({ ...l, items: (items.get(l.key) ?? []).map(strip('list')) })) as Snapshot['lists'],
    groups: await all('select key, label, sort from attribute_group order by sort, key') as Snapshot['groups'],
    attributes: (await all('select key, label, help, group_key as "groupKey", sort, scope, data_type as "dataType", list_key as "listKey", ref_target as "refTarget", unit, decimals, min_value as "minValue", max_value as "maxValue", max_length as "maxLength", pattern, is_unique as "isUnique", filterable, facet, editable_after_release as "editableAfterRelease", origin, formula, visible_if as "visibleIf", read_roles as "readRoles", write_roles as "writeRoles", remind_days as "remindDays", state from attribute_def order by sort, key')).map(lean) as unknown as AttributeDef[],
    classes: resolveClasses(classes),
    numberSchemes: await all('select key, label, pattern, next_value as "nextValue" from number_scheme order by key') as Snapshot['numberSchemes'],
    revisionSchemes: await all('select key, label, alphabet from revision_scheme order by key') as Snapshot['revisionSchemes'],
    states: await all('select key, label, color, sort, editable, released, final from lifecycle_state order by sort') as Snapshot['states'],
    transitions: await all('select from_state as "from", to_state as "to", label, permission, comment_required as "commentRequired", second_person as "secondPerson", signature, checks from lifecycle_transition order by from_state, to_state') as Snapshot['transitions'],
  };
}

const chunk = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
/** Schreibt Zeilen als ein JSON-Feld. So bleibt es bei einem Parameter, egal wie viele Zeilen es sind. */
async function upsert(db: Db, table: string, columns: string, conflict: string, update: string, rows: object[]): Promise<void> {
  for (const part of chunk(rows, 2000)) await db.query(`insert into ${table} (${columns}) select ${columns} from jsonb_populate_recordset(null::plm.${table}, $1::jsonb) on conflict (${conflict}) do update set ${update}`, [JSON.stringify(part)]);
}
const setAll = (columns: string, except: string[]) => columns.split(', ').filter(c => !except.includes(c)).map(c => `${c} = excluded.${c}`).join(', ');

/**
 * Macht eine vollständige Konfiguration zum gültigen Stand. Was darin fehlt, wird stillgelegt und nicht gelöscht, denn alte Revisionen zeigen es weiter.
 * `nextValue` eines vorhandenen Nummernkreises bleibt, damit nie eine Nummer doppelt vergeben wird.
 */
export async function writeSnapshot(db: Db, s: Snapshot): Promise<void> {
  const labelled = 'key, label, active';
  await upsert(db, 'unit', 'code, dimension, label, factor, shift', 'code', setAll('code, dimension, label, factor, shift', ['code']), s.units);
  await upsert(db, 'value_list', labelled, 'key', setAll(labelled, ['key']) + ', version = value_list.version + 1', s.lists);
  const item = 'list_key, key, label, sort, parent_key, color, active';
  await upsert(db, 'value_list_item', item, 'list_key, key', setAll(item, ['list_key', 'key']), s.lists.flatMap(l => l.items.map(i => ({ list_key: l.key, key: i.key, label: i.label, sort: i.sort, parent_key: i.parentKey, color: i.color, active: i.active }))));
  await upsert(db, 'attribute_group', 'key, label, sort', 'key', setAll('key, label, sort', ['key']), s.groups);
  const attr = 'key, label, help, group_key, sort, scope, data_type, list_key, ref_target, unit, decimals, min_value, max_value, max_length, pattern, is_unique, filterable, facet, editable_after_release, origin, formula, visible_if, read_roles, write_roles, remind_days, state';
  await upsert(db, 'attribute_def', attr, 'key', setAll(attr, ['key']) + ', version = attribute_def.version + 1', s.attributes.map(a => ({
    key: a.key, label: a.label, help: a.help, group_key: a.groupKey, sort: a.sort, scope: a.scope, data_type: a.dataType, list_key: a.listKey, ref_target: a.refTarget, unit: a.unit, decimals: a.decimals, min_value: a.minValue, max_value: a.maxValue, max_length: a.maxLength, pattern: a.pattern,
    is_unique: a.isUnique, filterable: a.filterable, facet: a.facet, editable_after_release: a.editableAfterRelease, origin: a.origin, formula: a.formula, visible_if: a.visibleIf, read_roles: a.readRoles, write_roles: a.writeRoles, remind_days: a.remindDays, state: a.state,
  })));
  await upsert(db, 'number_scheme', 'key, label, pattern, next_value', 'key', setAll('key, label, pattern', ['key']), s.numberSchemes.map(n => ({ key: n.key, label: n.label, pattern: n.pattern, next_value: n.nextValue })));
  await upsert(db, 'revision_scheme', 'key, label, alphabet', 'key', setAll('key, label, alphabet', ['key']), s.revisionSchemes);
  await upsert(db, 'lifecycle_state', 'key, label, color, sort, editable, released, final', 'key', setAll('key, label, color, sort, editable, released, final', ['key']), s.states);
  const step = 'from_state, to_state, label, permission, comment_required, second_person, signature, checks';
  await db.query('delete from lifecycle_transition');
  await upsert(db, 'lifecycle_transition', step, 'from_state, to_state', setAll(step, ['from_state', 'to_state']), s.transitions.map(t => ({ from_state: t.from, to_state: t.to, label: t.label, permission: t.permission, comment_required: t.commentRequired, second_person: t.secondPerson, signature: t.signature, checks: t.checks })));
  const cls = 'key, parent_key, label, icon, sort, kind, selectable, default_unit, name_rule, number_scheme, revision_scheme, active';
  // Oberklassen zuerst, sonst fehlt der Verweis
  const depth = (c: PartClass): number => { let n = 0; for (let k = c.parentKey; k && n < 50; n++) k = s.classes.find(x => x.key === k)?.parentKey; return n; };
  for (const [, level] of [...Map.groupBy(s.classes, depth)].sort(([a], [b]) => a - b)) await upsert(db, 'part_class', cls, 'key', setAll(cls, ['key']) + ', version = part_class.version + 1', level.map(c => ({
    key: c.key, parent_key: c.parentKey, label: c.label, icon: c.icon, sort: c.sort, kind: c.kind, selectable: c.selectable, default_unit: c.defaultUnit, name_rule: c.nameRule, number_scheme: c.numberScheme, revision_scheme: c.revisionScheme, active: c.active })));
  const link = 'class_key, attribute_key, required_from, default_value, allowed, min_value, max_value, sort';
  await db.query('delete from class_attribute');
  await upsert(db, 'class_attribute', link, 'class_key, attribute_key', setAll(link, ['class_key', 'attribute_key']), s.classes.flatMap(c => c.attributes.filter(a => !a.inheritedFrom).map(a => ({
    class_key: c.key, attribute_key: a.attributeKey, required_from: a.requiredFrom, default_value: a.defaultValue, allowed: a.allowed, min_value: a.minValue, max_value: a.maxValue, sort: a.sort }))));
  const gone = (table: string, set: string, keys: string[]) => db.query(`update ${table} set ${set} where not (key = any($1::text[]))`, [keys]);
  // Gruppen kennen kein Stilllegen: ohne Attribute darf eine weg
  await db.query('delete from attribute_group g where not (g.key = any($1::text[])) and not exists (select 1 from attribute_def a where a.group_key = g.key)', [s.groups.map(g => g.key)]);
  await gone('attribute_def', "state = 'retired'", s.attributes.map(a => a.key));
  await gone('part_class', 'active = false', s.classes.map(c => c.key));
  await gone('value_list', 'active = false', s.lists.map(l => l.key));
  await db.query("update value_list_item set active = false where not (list_key || ' ' || key = any($1::text[]))", [s.lists.flatMap(l => l.items.map(i => `${l.key} ${i.key}`))]);
}
