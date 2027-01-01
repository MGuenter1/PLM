// Regeln für Attributwerte. Laufen unverändert im Browser beim Tippen und auf dem Server beim Speichern.
import type { Static } from '@sinclair/typebox';
import type { AttributeDef, Attrs, AttrValue, ConfigSnapshot, MissingItem, PartClass, Problem } from '@plm/contracts';
import type { Field } from '../problem.ts';
import { compile, evaluate, references, roundTo, type Scope, type Value } from './expression.ts';

type Snapshot = Pick<Static<typeof ConfigSnapshot>, 'attributes' | 'classes' | 'lists' | 'states'>;
type State = Snapshot['states'][number]['key'];
type ClassAttribute = PartClass['attributes'][number];
type Text = Problem['message'];
export type AttrPatch = Record<string, AttrValue | null>;

export interface Entry { def: AttributeDef; rule: ClassAttribute }
interface Lookup { defs: Map<string, AttributeDef>; classes: Map<string, PartClass>; lists: Map<string, Map<string, Snapshot['lists'][number]['items'][number]>>; stage: Map<string, number>; entries: Map<string, Entry[]> }
const lookups = new WeakMap<object, WeakMap<object, { lists: object; hit: Lookup }>>();
/** Nachschlagetabellen je Konfigurationsstand, entstehen beim ersten Gebrauch. */
export function lookup(config: Snapshot): Lookup {
  // Im Entwurf ändert sich oft nur eines davon: alle drei gehören zum Schlüssel
  const byClasses = lookups.get(config.attributes) ?? lookups.set(config.attributes, new WeakMap()).get(config.attributes)!, known = byClasses.get(config.classes);
  if (known?.lists === config.lists) return known.hit;
  const hit: Lookup = {
    defs: new Map(config.attributes.map(a => [a.key, a])), classes: new Map(config.classes.map(c => [c.key, c])), entries: new Map(),
    lists: new Map(config.lists.map(l => [l.key, new Map(l.items.map(i => [i.key, i]))])), stage: new Map(config.states.map(s => [s.key, s.sort])),
  };
  byClasses.set(config.classes, { lists: config.lists, hit });
  return hit;
}
/** Aktive Attribute einer Klasse, eigene und geerbte, in Anzeigereihenfolge. */
export function entriesOf(config: Snapshot, classKey: string): Entry[] {
  const look = lookup(config);
  let hit = look.entries.get(classKey);
  if (!hit) {
    hit = (look.classes.get(classKey)?.attributes ?? []).flatMap(rule => { const def = look.defs.get(rule.attributeKey); return def?.state === 'active' ? [{ def, rule }] : []; });
    look.entries.set(classKey, hit);
  }
  return hit;
}

export const isEmpty = (v: unknown): boolean => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && (v as { min?: number }).min === undefined && (v as { max?: number }).max === undefined);
/** Nur eigene Werte: ein Attribut darf auch „constructor“ heißen */
export const scopeOf = (attrs: Attrs): Scope => ({ get: key => Object.hasOwn(attrs, key) ? attrs[key]! : null });

/** Ist das Attribut bei diesen Werten zu sehen? Ein unsichtbares Attribut ist nie Pflicht und trägt keinen Wert. */
export function isVisible(def: AttributeDef, attrs: Attrs): boolean {
  if (!def.visibleIf) return true;
  try { return evaluate(compile(def.visibleIf), scopeOf(attrs)) === true; } catch { return true; }   // ein fehlerhafter Ausdruck darf keine Angabe verstecken
}

/** Gehört das Attribut zum Bauteil statt zur Revision? Gilt es für beide, entscheidet, wo der Wert schon steht. */
export const isPartValue = (config: Snapshot, key: string, partAttrs: Attrs = {}): boolean => {
  const scope = lookup(config).defs.get(key)?.scope ?? [];
  return scope.includes('part') && !scope.includes('revision') || (scope.includes('part') || !scope.includes('revision')) && Object.hasOwn(partAttrs, key);
};

/** Wendet eine Änderung an: null löscht, alles andere setzt. */
export function applyPatch(attrs: Attrs, patch: AttrPatch): Attrs {
  const out = { ...attrs };
  for (const [key, value] of Object.entries(patch)) if (value === null) delete out[key]; else out[key] = value;
  return out;
}

/**
 * Bringt Werte in die gespeicherte Form: Text ohne Leerzeichen am Rand, leere Werte fehlen, unsichtbare Attribute tragen keinen Wert, berechnete sind neu berechnet.
 * Vor dem Prüfen und vor dem Speichern aufrufen.
 */
export function normalizeAttrs(config: Snapshot, classKey: string, attrs: Attrs): Attrs {
  let out: Attrs = {};
  for (const [key, value] of Object.entries(attrs)) { const v = typeof value === 'string' ? value.trim() : value; if (!isEmpty(v)) out[key] = v; }
  out = computeAttrs(config, classKey, out);
  // Eine Sichtbarkeit kann von einem Wert abhängen, der selbst gerade verschwindet: bis zur Ruhe wiederholen
  for (let round = 0; round < 5; round++) {
    const hidden = entriesOf(config, classKey).filter(({ def }) => out[def.key] !== undefined && !isVisible(def, out));
    if (!hidden.length) break;
    for (const { def } of hidden) delete out[def.key];
    out = computeAttrs(config, classKey, out);
  }
  return out;
}

/** Rechnet alle berechneten Attribute neu. Formeln dürfen aufeinander aufbauen, ein Kreis ergibt leere Werte. */
export function computeAttrs(config: Snapshot, classKey: string, attrs: Attrs): Attrs {
  const computed = entriesOf(config, classKey).filter(e => e.def.dataType === 'computed' && e.def.formula);
  if (!computed.length) return attrs;
  const open = new Map(computed.map(e => [e.def.key, e.def])), busy = new Set<string>(), out: Attrs = { ...attrs };
  for (const key of open.keys()) delete out[key];
  const resolve = (def: AttributeDef) => {
    if (!open.has(def.key) || busy.has(def.key)) return;
    busy.add(def.key);
    let value: Value = null;
    try {
      const formula = compile(def.formula!);
      for (const key of references(formula)) { const other = open.get(key); if (other) resolve(other); }
      value = evaluate(formula, scopeOf(out));
    } catch { /* fehlerhafte Formel: Wert bleibt leer, der Probelauf meldet sie vor dem Veröffentlichen */ }
    if (typeof value === 'number' && def.decimals !== undefined) value = roundTo(value, def.decimals);
    if (!isEmpty(value)) out[def.key] = value!;
    busy.delete(def.key);
    open.delete(def.key);
  };
  for (const { def } of computed) resolve(def);
  return out;
}

const number = (v: number, lang: string) => v.toLocaleString(lang, { maximumFractionDigits: 10, useGrouping: false });
const t = (def: AttributeDef, de: string, en: string): Text => ({ de: `${def.label.de}: ${de}`, en: `${def.label.en ?? def.label.de}: ${en}` });
export const isDay = (v: string) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v); if (!m) return false; const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); };

/** Prüft einen einzelnen Wert. `before` = voriger Wert, ein stillgelegter Listeneintrag darf dort stehen bleiben. */
export function checkValue(config: Snapshot, { def, rule }: Entry, value: AttrValue, before?: AttrValue): Field | null {
  const fail = (code: string, de: string, en: string): Field => ({ path: def.key, code, message: t(def, de, en) });
  const unit = def.unit && def.unit !== '1' ? ` ${def.unit}` : '';
  const min = Math.max(rule.minValue ?? -Infinity, def.minValue ?? -Infinity), max = Math.min(rule.maxValue ?? Infinity, def.maxValue ?? Infinity);
  const inLimits = (v: number): Field | null =>
    !Number.isFinite(v) ? fail('type', 'bitte eine Zahl eingeben', 'please enter a number')
    : v < min ? fail('min', `mindestens ${number(min, 'de')}${unit}`, `at least ${number(min, 'en')}${unit}`)
    : v > max ? fail('max', `höchstens ${number(max, 'de')}${unit}`, `at most ${number(max, 'en')}${unit}`)
    : def.decimals !== undefined && roundTo(v, def.decimals) !== v ? fail('decimals', def.decimals ? `höchstens ${def.decimals} Nachkommastellen` : 'bitte eine ganze Zahl eingeben', def.decimals ? `at most ${def.decimals} decimal places` : 'please enter a whole number') : null;
  const listed = (key: string): Field | null => {
    const item = lookup(config).lists.get(def.listKey ?? '')?.get(key), kept = before === key || (Array.isArray(before) && before.includes(key));
    if (!item) return fail('not_in_list', `„${key}“ steht nicht in der Liste`, `“${key}” is not in the list`);
    if (kept) return null;   // ein stillgelegter Eintrag bleibt, wo er schon steht, lässt sich aber nicht neu wählen
    return !item.active ? fail('inactive', `„${item.label.de}“ ist nicht mehr wählbar`, `“${item.label.en ?? item.label.de}” is no longer available`)
      : rule.allowed && !rule.allowed.includes(key) ? fail('not_allowed', `„${item.label.de}“ ist für diese Klasse nicht vorgesehen`, `“${item.label.en ?? item.label.de}” is not allowed for this class`) : null;
  };
  switch (def.dataType) {
    case 'text': case 'longtext': {
      if (typeof value !== 'string') return fail('type', 'bitte Text eingeben', 'please enter text');
      if (def.dataType === 'text' && /[\r\n]/.test(value)) return fail('type', 'bitte in eine Zeile schreiben', 'please use a single line');
      if (def.maxLength && value.length > def.maxLength) return fail('max_length', `höchstens ${def.maxLength} Zeichen, es sind ${value.length}`, `at most ${def.maxLength} characters, currently ${value.length}`);
      if (def.pattern) { let ok = true; try { ok = new RegExp(`^(?:${def.pattern})$`, 'u').test(value); } catch { /* ungültiges Muster sperrt niemanden aus */ } if (!ok) return fail('pattern', 'hat nicht die vorgesehene Form', 'does not have the expected format'); }
      return null;
    }
    case 'link': return typeof value === 'string' && /^https?:\/\/[^\s]+$/i.test(value) ? null : fail('type', 'bitte eine Adresse eingeben, die mit https:// beginnt', 'please enter an address starting with https://');
    case 'number': return typeof value === 'number' ? inLimits(value) : fail('type', 'bitte eine Zahl eingeben', 'please enter a number');
    case 'integer': return typeof value !== 'number' || !Number.isInteger(value) ? fail('type', 'bitte eine ganze Zahl eingeben', 'please enter a whole number') : inLimits(value);
    case 'boolean': return typeof value === 'boolean' ? null : fail('type', 'bitte Ja oder Nein wählen', 'please choose yes or no');
    case 'date': return typeof value === 'string' && isDay(value) ? null : fail('type', 'bitte ein gültiges Datum wählen', 'please choose a valid date');
    case 'list': return typeof value === 'string' ? listed(value) : fail('type', 'bitte einen Eintrag wählen', 'please choose an entry');
    case 'multilist': {
      if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) return fail('type', 'bitte Einträge wählen', 'please choose entries');
      if (new Set(value).size !== value.length) return fail('twice', 'ein Eintrag ist doppelt', 'an entry appears twice');
      return value.map(listed).find(Boolean) ?? null;
    }
    case 'reference': return typeof value === 'number' && Number.isInteger(value) && value > 0 ? null : fail('type', 'bitte ein Ziel wählen', 'please choose a target');
    case 'range': {
      if (typeof value !== 'object' || Array.isArray(value)) return fail('type', 'bitte einen Bereich eingeben', 'please enter a range');
      if (value.min !== undefined && value.max !== undefined && value.min > value.max) return fail('order', 'der Anfang liegt über dem Ende', 'the start is above the end');
      return [value.min, value.max].filter(v => v !== undefined).map(inLimits).find(Boolean) ?? null;
    }
    case 'computed': return null;
  }
}

export interface ValidateOptions {
  /** Nur Attribute dieser Ebene erwarten und zulassen. Ohne Angabe gelten Bauteil und Revision gemeinsam. */
  scope?: 'part' | 'revision';
  /** Vorige Werte: stillgelegte Attribute und Listeneinträge dürfen unverändert stehen bleiben. */
  before?: Attrs;
  /** Alle Werte für bedingte Sichtbarkeit, wenn `attrs` nur eine Ebene enthält. */
  context?: Attrs;
}

/** Prüft Werte gegen Klasse und Attribute. `path` ist der Schlüssel des Attributs. `stage` = Status, dessen Pflichtangaben verlangt werden. */
export function validateAttrs(config: Snapshot, classKey: string, attrs: Attrs, stage: State, { scope, before, context }: ValidateOptions = {}): Field[] {
  const entries = entriesOf(config, classKey), byKey = new Map(entries.map(e => [e.def.key, e])), look = lookup(config), errors: Field[] = [];
  const all = { ...context, ...attrs };
  for (const [key, value] of Object.entries(attrs)) {
    if (isEmpty(value)) continue;
    const entry = byKey.get(key), known = look.defs.get(key);
    if (!entry || (scope && !entry.def.scope.includes(scope))) {
      if (before && JSON.stringify(before[key]) === JSON.stringify(value)) continue;
      const name = { de: known?.label.de ?? key, en: known?.label.en ?? known?.label.de ?? key };
      errors.push(entry ? { path: key, code: 'wrong_scope', message: scope === 'part' ? { de: `${name.de} gehört zur Revision, nicht zum Bauteil.`, en: `${name.en} belongs to the revision, not to the part.` } : { de: `${name.de} gehört zum Bauteil, nicht zur Revision.`, en: `${name.en} belongs to the part, not to the revision.` } }
        : { path: key, code: 'unknown', message: { de: `${name.de}: dieses Attribut gibt es in der Klasse nicht.`, en: `${name.en}: this attribute does not exist in the class.` } });
      continue;
    }
    const error = checkValue(config, entry, value, before?.[key]);
    if (error) errors.push(error);
  }
  for (const def of missingDefs(config, classKey, all, stage)) if (!scope || def.scope.includes(scope)) errors.push({ path: def.key, code: 'required', message: { de: `${def.label.de} fehlt.`, en: `${def.label.en ?? def.label.de} is missing.` } });
  return errors;
}

function missingDefs(config: Snapshot, classKey: string, attrs: Attrs, stage: State): AttributeDef[] {
  const level = lookup(config).stage;
  return entriesOf(config, classKey).filter(({ def, rule }) => rule.requiredFrom && level.get(rule.requiredFrom)! <= level.get(stage)! && isEmpty(attrs[def.key]) && isVisible(def, attrs)).map(e => e.def);
}

/** Fehlende Pflichtangaben für einen Status. `attrs` = Werte von Bauteil und Revision zusammen. */
export function missingFor(config: Snapshot, revision: { classKey: string; attrs: Attrs }, state: State): Static<typeof MissingItem>[] {
  return missingDefs(config, revision.classKey, revision.attrs, state).map(def => ({ check: 'required_attributes', attributeKey: def.key, message: { de: `${def.label.de} fehlt.`, en: `${def.label.en ?? def.label.de} is missing.` } }));
}

/** Eine offene Revision steuert immer auf die Freigabe zu: schon „Zur Prüfung geben“ verlangt alles, was die Freigabe verlangt. */
export const goalOf = (state: State): State | null => state === 'in_work' || state === 'in_review' ? 'released' : null;

/** Darf jemand diese Attribute von Hand setzen? Berechnete und fremde Werte nie, andere je nach Rolle. */
export function checkPatch(config: Snapshot, patch: AttrPatch, roles: ReadonlySet<string>): Field[] {
  const { defs } = lookup(config);
  return Object.keys(patch).flatMap((key): Field[] => {
    const def = defs.get(key);
    if (!def) return [{ path: key, code: 'unknown', message: { de: `${key}: dieses Attribut gibt es nicht.`, en: `${key}: this attribute does not exist.` } }];
    if (def.dataType === 'computed' || def.origin !== 'manual') return [{ path: key, code: 'read_only', message: def.dataType === 'computed' ? t(def, 'wird berechnet und lässt sich nicht von Hand ändern', 'is calculated and cannot be edited') : t(def, 'kommt aus einem anderen System und lässt sich hier nicht ändern', 'comes from another system and cannot be edited here') }];
    return def.writeRoles?.length && !def.writeRoles.some(r => roles.has(r)) ? [{ path: key, code: 'forbidden', message: t(def, 'dafür fehlt dir das Recht', 'you are not allowed to change this') }] : [];
  });
}
