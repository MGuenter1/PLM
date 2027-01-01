// Änderungen am Entwurf als reine Funktionen: alter Stand hinein, neuer heraus
import type { AttributeDef, PartClass } from '@plm/contracts';
import { nameRuleOf } from '@plm/core/naming';
import { resolveClasses, type Snapshot } from '@plm/core/config-draft';

export type DataType = AttributeDef['dataType'];
export type Rule = PartClass['attributes'][number];
export type List = Snapshot['lists'][number];
export type Item = List['items'][number];
export const TYPES: readonly DataType[] = ['text', 'longtext', 'number', 'integer', 'list', 'multilist', 'boolean', 'date', 'range', 'reference', 'link', 'computed'];
export const isNumeric = (t: DataType) => t === 'number' || t === 'integer' || t === 'range';
export const isListed = (t: DataType) => t === 'list' || t === 'multilist';
export const canBeUnique = (def: AttributeDef) => ['text', 'number', 'integer', 'date', 'reference'].includes(def.dataType) && def.scope.every(s => s === 'part' || s === 'revision');

/** `undefined` entfernt eine Angabe */
export const patched = <T extends object>(value: T, patch: { [K in keyof T]?: T[K] | undefined }): T => Object.fromEntries(Object.entries({ ...value, ...patch }).filter(([, v]) => v !== undefined)) as T;
const RESERVED = new Set(['and', 'or', 'not', 'if', 'min', 'max', 'round', 'concat', 'true', 'false', 'null']);
export const slug = (text: string): string => text.trim().toLowerCase().replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue').replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);
/** Schlüssel aus einem Namen: lesbar, erlaubt und noch frei */
export function freeKey(label: string, taken: Iterable<string>): string {
  const all = new Set(taken), base = slug(label);
  let key = /^[a-z]/.test(base) ? base : `x_${base || 'neu'}`;
  if (key.length < 2 || RESERVED.has(key)) key += '_wert';
  for (let n = 2, start = key; all.has(key); n++) key = `${start}_${n}`;
  return key;
}
/** Einträge einer Liste dürfen mit einer Ziffer beginnen, zum Beispiel „8_8“ */
export function freeItemKey(label: string, taken: ReadonlySet<string>): string { const start = slug(label) || 'eintrag'; let key = start; for (let n = 2; taken.has(key); n++) key = `${start}_${n}`; return key; }

const nextSort = (list: readonly { sort: number }[]) => list.reduce((n, x) => Math.max(n, x.sort), 0) + 10;
const withClasses = (s: Snapshot, classes: PartClass[]): Snapshot => ({ ...s, classes: resolveClasses(classes) });
export const ownRules = (c: PartClass) => c.attributes.filter(a => !a.inheritedFrom);

export function newAttribute(s: Snapshot, label: string, dataType: DataType, key = freeKey(label, s.attributes.map(a => a.key))): AttributeDef {
  return applyType({ key, label: { de: label.trim() }, sort: nextSort(s.attributes), scope: ['revision'], dataType: 'text', isUnique: false, filterable: true, facet: false, editableAfterRelease: false, origin: 'manual', state: 'active' }, dataType);
}
/** Wechselt die Art und entfernt alles, was nicht mehr dazu passt */
export function applyType(def: AttributeDef, dataType: DataType): AttributeDef {
  const number = isNumeric(dataType) || dataType === 'computed', text = dataType === 'text' || dataType === 'longtext', next = patched({ ...def, dataType }, {
    listKey: isListed(dataType) ? def.listKey : undefined, refTarget: dataType === 'reference' ? def.refTarget ?? 'part' : undefined, unit: number ? def.unit : undefined, decimals: number && dataType !== 'integer' ? def.decimals : undefined,
    minValue: isNumeric(dataType) ? def.minValue : undefined, maxValue: isNumeric(dataType) ? def.maxValue : undefined, maxLength: text ? def.maxLength : undefined, pattern: text ? def.pattern : undefined, remindDays: dataType === 'date' ? def.remindDays : undefined,
    formula: dataType === 'computed' ? def.formula ?? '' : undefined, origin: dataType === 'computed' ? 'computed' : def.origin === 'computed' ? 'manual' : def.origin, facet: def.filterable && !text && !['link', 'date', 'reference'].includes(dataType),
  });
  return next.isUnique && !canBeUnique(next) ? { ...next, isUnique: false } : next;
}
export const setAttribute = (s: Snapshot, key: string, patch: { [K in keyof AttributeDef]?: AttributeDef[K] | undefined }): Snapshot => ({ ...s, attributes: s.attributes.map(a => a.key === key ? patched(a, patch) : a) });
export function setType(s: Snapshot, key: string, dataType: DataType): Snapshot {
  const next = { ...s, attributes: s.attributes.map(a => a.key === key ? applyType(a, dataType) : a) };
  // Vorgabe, erlaubte Einträge und Grenzen der Klassen gehören zur alten Art
  return withClasses(next, s.classes.map(c => ({ ...c, attributes: c.attributes.map(r => r.attributeKey === key ? patched(r, { defaultValue: undefined, allowed: undefined, ...(!isNumeric(dataType) && { minValue: undefined, maxValue: undefined }) }) : r) })));
}
export const addToClass = (s: Snapshot, classKey: string, attributeKey: string): Snapshot => withClasses(s, s.classes.map(c => c.key === classKey && !ownRules(c).some(r => r.attributeKey === attributeKey) ? { ...c, attributes: [...ownRules(c), { ...without(c.attributes.find(r => r.attributeKey === attributeKey)), attributeKey, sort: c.attributes.find(r => r.attributeKey === attributeKey)?.sort ?? nextSort(c.attributes) }] } : c));
const without = (r: Rule | undefined) => { if (!r) return {}; const { inheritedFrom: _, ...rest } = r; return rest; };
export const removeFromClass = (s: Snapshot, classKey: string, attributeKey: string): Snapshot => withClasses(s, s.classes.map(c => c.key === classKey ? { ...c, attributes: c.attributes.filter(r => r.inheritedFrom || r.attributeKey !== attributeKey) } : c));
/** Ändert die Regel der Klasse. Eine geerbte wird dabei zur eigenen, für die Oberklasse ändert sich nichts. */
export const setRule = (s: Snapshot, classKey: string, attributeKey: string, patch: { [K in keyof Rule]?: Rule[K] | undefined }): Snapshot => { const next = addToClass(s, classKey, attributeKey); return withClasses(next, next.classes.map(c => c.key === classKey ? { ...c, attributes: c.attributes.map(r => r.attributeKey === attributeKey && !r.inheritedFrom ? patched(r, patch) : r) } : c)); };
/** Verschiebt ein eigenes Attribut um einen Platz unter den eigenen der Klasse */
export function moveRule(s: Snapshot, classKey: string, attributeKey: string, by: 1 | -1): Snapshot {
  const c = s.classes.find(x => x.key === classKey), own = c ? ownRules(c) : [], at = own.findIndex(r => r.attributeKey === attributeKey), to = at + by;
  if (!c || at < 0 || to < 0 || to >= own.length) return s;
  const sorts = own.map(r => r.sort);
  for (let i = 1; i < sorts.length; i++) if (sorts[i]! <= sorts[i - 1]!) sorts[i] = sorts[i - 1]! + 1;
  own.splice(to, 0, own.splice(at, 1)[0]!);
  return withClasses(s, s.classes.map(x => x === c ? { ...c, attributes: own.map((r, i) => ({ ...r, sort: sorts[i]! })) } : x));
}
/** Im Entwurf neue Elemente verschwinden ganz, gültige werden stillgelegt */
export function dropAttribute(s: Snapshot, live: Snapshot, key: string): Snapshot {
  if (live.attributes.some(a => a.key === key)) return setAttribute(s, key, { state: 'retired' });
  return withClasses({ ...s, attributes: s.attributes.filter(a => a.key !== key) }, s.classes.map(c => ({ ...c, attributes: c.attributes.filter(r => r.attributeKey !== key) })));
}
/** Setzt ein Attribut samt seinen Regeln auf den gültigen Stand zurück */
export function resetAttribute(s: Snapshot, live: Snapshot, key: string): Snapshot {
  const old = live.attributes.find(a => a.key === key), was = new Map(live.classes.map(c => [c.key, ownRules(c).find(r => r.attributeKey === key)]));
  if (!old) return s;
  return withClasses({ ...s, attributes: s.attributes.map(a => a.key === key ? old : a) }, s.classes.map(c => { const rule = was.get(c.key), rest = ownRules(c).filter(r => r.attributeKey !== key); return { ...c, attributes: rule ? [...rest, rule] : rest }; }));
}
export const classesWith = (s: Snapshot, attributeKey: string): PartClass[] => s.classes.filter(c => ownRules(c).some(r => r.attributeKey === attributeKey));

export const setClass = (s: Snapshot, key: string, patch: { [K in keyof PartClass]?: PartClass[K] | undefined }): Snapshot => withClasses(s, s.classes.map(c => c.key === key ? patched(c, patch) : c));
export function addClass(s: Snapshot, label: string, parentKey: string | undefined): { snapshot: Snapshot; key: string } {
  const key = freeKey(label, s.classes.map(c => c.key)), parent = s.classes.find(c => c.key === parentKey);
  const made: PartClass = patched<PartClass>({ key, label: { de: label.trim() }, sort: nextSort(s.classes), kind: parent?.kind ?? 'component', selectable: true, numberScheme: parent?.numberScheme ?? s.numberSchemes[0]!.key, revisionScheme: parent?.revisionScheme ?? s.revisionSchemes[0]!.key, active: true, attributes: [] }, { parentKey, defaultUnit: parent?.defaultUnit });
  return { snapshot: withClasses(s, [...s.classes, made]), key };
}
export const dropClass = (s: Snapshot, live: Snapshot, key: string): Snapshot => live.classes.some(c => c.key === key) ? setClass(s, key, { active: false }) : withClasses(s, s.classes.filter(c => c.key !== key));
/** Die Klasse und alles darunter */
export function branch(s: Pick<Snapshot, 'classes'>, key: string): Set<string> { const out = new Set([key]); for (let n = -1; n !== out.size;) { n = out.size; for (const c of s.classes) if (c.parentKey !== undefined && out.has(c.parentKey)) out.add(c.key); } return out; }
export function classTree(classes: readonly PartClass[]): { cls: PartClass; level: number }[] {
  const known = new Set(classes.map(c => c.key)), children = Map.groupBy([...classes].sort((a, b) => a.sort - b.sort), c => c.parentKey !== undefined && known.has(c.parentKey) ? c.parentKey : ''), out: { cls: PartClass; level: number }[] = [], seen = new Set<string>();
  const walk = (key: string, level: number) => { for (const c of children.get(key) ?? []) if (!seen.has(c.key)) { seen.add(c.key); out.push({ cls: c, level }); walk(c.key, level + 1); } };
  walk('', 0);
  for (const c of classes) if (!seen.has(c.key)) { seen.add(c.key); out.push({ cls: c, level: 0 }); }   // im Kreis, der Probelauf meldet es
  return out;
}
/** Klassen, deren Benennungsregel sich ändert. Vorhandene Teile behalten ihren Namen. */
export const renamedClasses = (live: Snapshot, next: Snapshot): PartClass[] => next.classes.filter(c => c.active && live.classes.some(o => o.key === c.key) && nameRuleOf(live, c.key) !== nameRuleOf(next, c.key));

export const setList = (s: Snapshot, key: string, change: (l: List) => List): Snapshot => ({ ...s, lists: s.lists.map(l => l.key === key ? change(l) : l) });
export function addList(s: Snapshot, label: string): { snapshot: Snapshot; key: string } { const key = freeKey(label, s.lists.map(l => l.key)); return { key, snapshot: { ...s, lists: [...s.lists, { key, label: { de: label.trim() }, active: true, items: [] }] } }; }
export function addItems(l: List, labels: readonly string[]): List {
  const taken = new Set(l.items.map(i => i.key)), names = new Map(l.items.map(i => [i.label.de.toLowerCase(), i])), items = [...l.items];
  let sort = nextSort(l.items);
  for (const text of labels.map(x => x.trim()).filter(Boolean)) {
    const old = names.get(text.toLowerCase());
    if (old) { if (!old.active) items[items.indexOf(old)] = { ...old, active: true }; continue; }   // stillgelegt gewesen: wieder wählbar
    const key = freeItemKey(text, taken), item: Item = { key, label: { de: text }, sort, active: true };
    taken.add(key); names.set(text.toLowerCase(), item); items.push(item); sort += 10;
  }
  return { ...l, items };
}
export const setItem = (l: List, key: string, patch: { [K in keyof Item]?: Item[K] | undefined }): List => ({ ...l, items: l.items.map(i => i.key === key ? patched(i, patch) : i) });
export const dropItem = (l: List, live: List | undefined, key: string): List => live?.items.some(i => i.key === key) ? setItem(l, key, { active: false }) : { ...l, items: l.items.filter(i => i.key !== key).map(i => i.parentKey === key ? patched(i, { parentKey: undefined }) : i) };
export function moveItem(l: List, key: string, by: 1 | -1): List {
  const sorted = [...l.items].sort((a, b) => a.sort - b.sort), at = sorted.findIndex(i => i.key === key), to = at + by;
  if (at < 0 || to < 0 || to >= sorted.length) return l;
  sorted.splice(to, 0, sorted.splice(at, 1)[0]!);
  return { ...l, items: sorted.map((i, n) => i.sort === (n + 1) * 10 ? i : { ...i, sort: (n + 1) * 10 }) };
}
