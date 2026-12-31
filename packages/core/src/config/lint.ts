// Prüft einen Entwurf für sich: Passt alles zusammen? Braucht keine Datenbank und läuft deshalb auch im Browser beim Tippen.
import type { AttributeDef, ConfigCheck, PartClass, Problem } from '@plm/contracts';
import { checkValue, entriesOf, lookup } from './attributes.ts';
import { canonical } from './compare.ts';
import { check, compile, ExpressionError, references, type Expr, type ValueType } from './expression.ts';
import { checkPattern } from '../numbers.ts';
import type { Snapshot } from './snapshot.ts';

export type Finding = ConfigCheck['findings'][number];
type Text = Problem['message'];
const RESERVED = new Set(['and', 'or', 'not', 'if', 'min', 'max', 'round', 'concat', 'true', 'false', 'null']);
const NUMERIC = new Set(['number', 'integer', 'range']), LISTED = new Set(['list', 'multilist']), UNIQUE = new Set(['text', 'number', 'integer', 'date', 'reference']);
const PERMISSIONS = new Set(['read', 'comment', 'part.edit', 'design.edit', 'ebom.edit', 'revision.submit', 'revision.release', 'change.edit', 'change.approve', 'config.manage', 'user.manage', 'system.operate', 'system']);
export const nameOf = (x: { key: string; label: Text } | undefined, fallback = ''): { de: string; en: string } => ({ de: x?.label.de || x?.key || fallback, en: x?.label.en || x?.label.de || x?.key || fallback });

/** Typ eines Attributs in einem Ausdruck. Berechnete Attribute haben den Typ ihrer Formel. */
function typeOf(defs: Map<string, AttributeDef>, key: string, seen = new Set<string>()): ValueType | undefined {
  const def = defs.get(key);
  if (!def || def.state !== 'active') return undefined;
  switch (def.dataType) {
    case 'number': case 'integer': case 'reference': return 'number';
    case 'boolean': return 'boolean';
    case 'range': return 'any';
    case 'computed': if (seen.has(key)) return 'any'; seen.add(key); try { return check(compile(def.formula ?? ''), k => typeOf(defs, k, seen)); } catch { return 'any'; }
    default: return 'text';
  }
}

/** Vergleiche mit einem Listeneintrag, den es nicht gibt, sind immer ein Tippfehler. */
function unknownEntries(e: Expr, look: ReturnType<typeof lookup>): { entry: string; list: string }[] {
  if (e.t === 'un') return unknownEntries(e.a, look);
  if (e.t === 'call') return e.args.flatMap(a => unknownEntries(a, look));
  if (e.t !== 'bin') return [];
  const pair = (ref: Expr, value: Expr) => {
    if (ref.t !== 'ref' || value.t !== 'const' || typeof value.v !== 'string') return [];
    const listKey = look.defs.get(ref.key)?.listKey;
    return listKey && !look.lists.get(listKey)?.has(value.v) ? [{ entry: value.v, list: listKey }] : [];
  };
  return e.op === '=' || e.op === '!=' ? [...pair(e.a, e.b), ...pair(e.b, e.a)] : [...unknownEntries(e.a, look), ...unknownEntries(e.b, look)];
}

export interface LintOptions { /** veröffentlichter Stand */ live?: Snapshot; /** vorhandene Rollen */ roles?: readonly string[] }
export function lintSnapshot(s: Snapshot, { live, roles }: LintOptions = {}): Finding[] {
  const out: Finding[] = [], look = lookup(s);
  const add = (severity: Finding['severity'], code: string, de: string, en: string, at: { attributeKey?: string; classKey?: string } = {}) => { out.push({ severity, code, message: { de, en }, count: 0, samplePartIds: [], ...at }); };
  const twice = (what: [string, string], keys: string[], at: (key: string) => object = () => ({})) => { const seen = new Set<string>(); for (const k of keys) { if (seen.has(k)) add('error', 'duplicate_key', `${what[0]} „${k}“ gibt es doppelt.`, `${what[1]} “${k}” exists twice.`, at(k)); seen.add(k); } };
  twice(['Das Attribut', 'Attribute'], s.attributes.map(a => a.key), attributeKey => ({ attributeKey })); twice(['Die Klasse', 'Class'], s.classes.map(c => c.key), classKey => ({ classKey })); twice(['Die Liste', 'List'], s.lists.map(l => l.key)); twice(['Die Gruppe', 'Group'], s.groups.map(g => g.key)); twice(['Die Einheit', 'Unit'], s.units.map(u => u.code));
  twice(['Der Nummernkreis', 'Number range'], s.numberSchemes.map(n => n.key)); twice(['Das Revisionsschema', 'Revision scheme'], s.revisionSchemes.map(r => r.key)); twice(['Der Statuswechsel', 'Status change'], s.transitions.map(t => `${t.from} → ${t.to}`));

  const units = new Map(s.units.map(u => [u.code, u])), groups = new Set(s.groups.map(g => g.key)), numbers = new Set(s.numberSchemes.map(n => n.key)), schemes = new Set(s.revisionSchemes.map(r => r.key));
  const blank = (label: Text) => !label.de.trim();

  // ---------- Listen, Einheiten, Nummern ----------
  for (const l of s.lists) {
    const n = nameOf(l);
    if (blank(l.label)) add('error', 'label', `Die Liste „${l.key}“ hat keinen Namen.`, `List “${l.key}” has no name.`);
    twice([`${n.de}: Der Eintrag`, `${n.en}: entry`], l.items.map(i => i.key));
    const items = new Map(l.items.map(i => [i.key, i]));
    for (const i of l.items) {
      if (blank(i.label)) add('error', 'label', `${n.de}: Der Eintrag „${i.key}“ hat keinen Namen.`, `${n.en}: entry “${i.key}” has no name.`);
      let at: string | undefined = i.parentKey, steps = 0;
      while (at !== undefined && steps++ < 20) at = items.get(at)?.parentKey;
      if ((i.parentKey !== undefined && !items.has(i.parentKey)) || steps >= 20) add('error', 'parent', `${n.de}: Der Eintrag „${nameOf(i).de}“ hat keinen gültigen Obereintrag.`, `${n.en}: entry “${nameOf(i).en}” has no valid parent.`);
    }
  }
  for (const u of s.units) {
    if (!(u.factor > 0) || !Number.isFinite(u.shift)) add('error', 'unit_factor', `Einheit ${u.code}: Der Umrechnungsfaktor muss größer als 0 sein.`, `Unit ${u.code}: the conversion factor must be above 0.`);
    const old = live?.units.find(x => x.code === u.code);
    if (old && (old.factor !== u.factor || old.shift !== u.shift || old.dimension !== u.dimension)) add('error', 'unit_changed', `Einheit ${u.code}: Umrechnung und Messgröße lassen sich nicht mehr ändern, sonst bekämen vorhandene Werte eine andere Bedeutung. Bitte eine neue Einheit anlegen.`, `Unit ${u.code}: conversion and quantity cannot be changed because existing values would change their meaning. Please add a new unit.`);
  }
  for (const n of s.numberSchemes) { const bad = checkPattern(n.pattern); if (bad) add('error', 'number_pattern', `Nummernkreis „${nameOf(n).de}“: ${bad.de}`, `Number range “${nameOf(n).en}”: ${bad.en ?? bad.de}`); }
  for (const r of s.revisionSchemes) {
    if (new Set(r.alphabet).size !== r.alphabet.length || r.alphabet.length < 2) add('error', 'alphabet', `Revisionsschema „${nameOf(r).de}“: Es braucht mindestens zwei verschiedene Zeichen, jedes nur einmal.`, `Revision scheme “${nameOf(r).en}”: at least two different characters are needed, each only once.`);
    const old = live?.revisionSchemes.find(x => x.key === r.key);
    if (old && old.alphabet !== r.alphabet) add('warning', 'alphabet_changed', `Revisionsschema „${nameOf(r).de}“: Vorhandene Revisionen behalten ihre Bezeichnung, neue folgen der neuen Zeichenfolge.`, `Revision scheme “${nameOf(r).en}”: existing revisions keep their code, new ones follow the new sequence.`);
  }

  // ---------- Attribute ----------
  const expression = (def: AttributeDef, text: string, what: [string, string], want?: ValueType): Expr | null => {
    const n = nameOf(def);
    try {
      const e = compile(text), type = check(e, k => typeOf(look.defs, k));
      if (want && type !== want && type !== 'any') throw new ExpressionError(0, 'Hier wird eine Bedingung gebraucht, zum Beispiel laenge > 100', 'A condition is needed here, for example laenge > 100');
      for (const u of unknownEntries(e, look)) add('error', 'unknown_entry', `${n.de}, ${what[0]}: „${u.entry}“ steht nicht in der Liste ${nameOf(s.lists.find(l => l.key === u.list)).de}.`, `${n.en}, ${what[1]}: “${u.entry}” is not in the list ${nameOf(s.lists.find(l => l.key === u.list)).en}.`, { attributeKey: def.key });
      return e;
    } catch (error) {
      if (!(error instanceof ExpressionError)) throw error;
      add('error', 'expression', `${n.de}, ${what[0]}: ${error.text.de} (Stelle ${error.at + 1}).`, `${n.en}, ${what[1]}: ${error.text.en} (position ${error.at + 1}).`, { attributeKey: def.key });
      return null;
    }
  };
  const reads = new Map<string, Set<string>>();
  for (const def of s.attributes) {
    const n = nameOf(def), at = { attributeKey: def.key };
    const wrong = (code: string, de: string, en: string) => add('error', code, `${n.de}: ${de}`, `${n.en}: ${en}`, at);
    if (!/^[a-z][a-z0-9_]{1,62}$/.test(def.key) || RESERVED.has(def.key)) wrong('key', `„${def.key}“ geht nicht als Schlüssel. Erlaubt sind 2 bis 63 Zeichen: Kleinbuchstaben, Ziffern und Unterstrich, vorn ein Buchstabe, keine Wörter der Formelsprache.`, `“${def.key}” cannot be used as a key. Use 2 to 63 characters: lower-case letters, digits and underscore, starting with a letter, no words of the formula language.`);
    if (def.state === 'retired') continue;   // wird nur noch angezeigt
    if (blank(def.label)) wrong('label', 'der Name fehlt.', 'the name is missing.');
    if (def.groupKey && !groups.has(def.groupKey)) wrong('group', `die Gruppe „${def.groupKey}“ gibt es nicht.`, `group “${def.groupKey}” does not exist.`);
    if (def.scope.includes('part') && def.scope.includes('revision')) wrong('scope', 'ein Attribut gilt entweder für das ganze Bauteil oder je Revision, nicht für beides.', 'an attribute applies either to the whole part or to each revision, not to both.');
    if (LISTED.has(def.dataType)) { const list = s.lists.find(l => l.key === def.listKey); if (!list) wrong('list', 'bitte eine Liste wählen.', 'please choose a list.'); else if (!list.active) wrong('list', `die Liste ${nameOf(list).de} ist stillgelegt.`, `the list ${nameOf(list).en} is retired.`); }
    else if (def.listKey) wrong('list', 'eine Liste passt nur zu den Typen Liste und Mehrfachauswahl.', 'a list only fits the types list and multiple choice.');
    if (def.isUnique && !(UNIQUE.has(def.dataType) && def.scope.every(x => x === 'part' || x === 'revision'))) wrong('unique', 'eindeutig können nur Texte, Zahlen, Daten und Verweise an Bauteilen und Revisionen sein.', 'only texts, numbers, dates and references of parts and revisions can be unique.');
    if (def.dataType === 'reference' && !def.refTarget) wrong('target', 'bitte wählen, worauf der Verweis zeigt.', 'please choose what the reference points to.');
    if (def.unit !== undefined && !units.has(def.unit)) wrong('unit', `die Einheit „${def.unit}“ gibt es nicht.`, `unit “${def.unit}” does not exist.`);
    if (def.unit !== undefined && !NUMERIC.has(def.dataType) && def.dataType !== 'computed') wrong('unit', 'eine Einheit passt nur zu Zahlen.', 'a unit only fits numbers.');
    if (def.minValue !== undefined && def.maxValue !== undefined && def.minValue > def.maxValue) wrong('limits', 'die Untergrenze liegt über der Obergrenze.', 'the lower limit is above the upper limit.');
    if (def.maxLength !== undefined && def.maxLength < 1) wrong('limits', 'die Höchstlänge muss mindestens 1 sein.', 'the maximum length must be at least 1.');
    if (def.pattern !== undefined) {
      try { new RegExp(`^(?:${def.pattern})$`, 'u'); } catch { wrong('pattern', 'das Muster ist kein gültiger regulärer Ausdruck.', 'the pattern is not a valid regular expression.'); }
      // Eine unbegrenzte Wiederholung in einer unbegrenzten Wiederholung kann den Server minutenlang beschäftigen
      if (def.pattern.length > 500 || /\((?:[^()\\]|\\.)*(?:[+*]|\{\d+,\})(?:[^()\\]|\\.)*\)(?:[+*]|\{\d+,\})/.test(def.pattern)) wrong('pattern', 'das Muster ist zu aufwendig. Bitte keine Wiederholung in einer Wiederholung verwenden.', 'the pattern is too expensive. Please avoid a repetition inside a repetition.');
    }
    if ((def.dataType === 'computed') !== (def.formula !== undefined)) wrong('formula', def.formula === undefined ? 'die Formel fehlt.' : 'eine Formel passt nur zum Typ Berechnet.', def.formula === undefined ? 'the formula is missing.' : 'a formula only fits the type calculated.');
    if ((def.dataType === 'computed') !== (def.origin === 'computed')) wrong('origin', 'die Herkunft „berechnet“ gehört genau zu den berechneten Attributen.', 'the origin “calculated” belongs to calculated attributes only.');
    if (def.dataType === 'computed' && def.formula !== undefined) {
      const e = expression(def, def.formula, ['Formel', 'formula']);
      if (e) {
        const keys = references(e);
        reads.set(def.key, keys);
        const foreign = def.scope.includes('part') ? [...keys].filter(k => !look.defs.get(k)?.scope.includes('part')) : [];
        if (foreign.length) wrong('formula_scope', `die Formel gilt für das ganze Bauteil, ${nameOf(look.defs.get(foreign[0]!), foreign[0]).de} gehört aber zur Revision.`, `the formula applies to the whole part, but ${nameOf(look.defs.get(foreign[0]!), foreign[0]).en} belongs to the revision.`);
      }
    }
    if (def.visibleIf !== undefined) { const e = expression(def, def.visibleIf, ['Bedingung', 'condition'], 'boolean'); if (e && references(e).has(def.key)) wrong('visible_self', 'die Sichtbarkeit kann nicht vom eigenen Wert abhängen.', 'the visibility cannot depend on its own value.'); }
    if (roles) for (const r of [...def.readRoles ?? [], ...def.writeRoles ?? []]) if (!roles.includes(r)) add('warning', 'role', `${n.de}: Die Rolle „${r}“ gibt es hier nicht.`, `${n.en}: role “${r}” does not exist here.`, at);
  }
  // Formeln, die sich im Kreis drehen
  const state = new Map<string, 'open' | 'done'>();
  const walk = (key: string, path: string[]) => {
    if (state.get(key) === 'done') return;
    if (state.get(key) === 'open') { const loop = path.slice(path.indexOf(key)); add('error', 'formula_cycle', `Diese Formeln drehen sich im Kreis: ${[...loop, key].map(k => nameOf(look.defs.get(k), k).de).join(' → ')}.`, `These formulas form a loop: ${[...loop, key].map(k => nameOf(look.defs.get(k), k).en).join(' → ')}.`, { attributeKey: key }); return; }
    state.set(key, 'open');
    for (const next of reads.get(key) ?? []) if (reads.has(next)) walk(next, [...path, key]);
    state.set(key, 'done');
  };
  for (const key of reads.keys()) walk(key, []);

  // ---------- Klassen ----------
  const lost = new Map<string, PartClass[]>();
  for (const c of s.classes) {
    const n = nameOf(c), at = { classKey: c.key }, wrong = (code: string, de: string, en: string, attributeKey?: string) => add('error', code, `${n.de}: ${de}`, `${n.en}: ${en}`, { ...at, ...(attributeKey && { attributeKey }) });
    if (!c.active) continue;
    if (blank(c.label)) wrong('label', 'der Name fehlt.', 'the name is missing.');
    let up: string | undefined = c.parentKey, steps = 0;
    while (up !== undefined && steps++ < 30) up = look.classes.get(up)?.parentKey;
    if (steps >= 30) { wrong('class_cycle', 'die Oberklassen drehen sich im Kreis.', 'the parent classes form a loop.'); continue; }
    if (c.parentKey !== undefined && !look.classes.has(c.parentKey)) wrong('parent', `die Oberklasse „${c.parentKey}“ gibt es nicht.`, `parent class “${c.parentKey}” does not exist.`);
    else if (c.parentKey !== undefined && !look.classes.get(c.parentKey)!.active) wrong('parent', `die Oberklasse ${nameOf(look.classes.get(c.parentKey)).de} ist stillgelegt.`, `the parent class ${nameOf(look.classes.get(c.parentKey)).en} is retired.`);
    if (!numbers.has(c.numberScheme)) wrong('number_scheme', `den Nummernkreis „${c.numberScheme}“ gibt es nicht.`, `number range “${c.numberScheme}” does not exist.`);
    if (!schemes.has(c.revisionScheme)) wrong('revision_scheme', `das Revisionsschema „${c.revisionScheme}“ gibt es nicht.`, `revision scheme “${c.revisionScheme}” does not exist.`);
    if (c.defaultUnit !== undefined && !units.has(c.defaultUnit)) wrong('unit', `die Einheit „${c.defaultUnit}“ gibt es nicht.`, `unit “${c.defaultUnit}” does not exist.`);
    const own = c.attributes.filter(a => !a.inheritedFrom);
    twice([`${n.de}: Das Attribut`, `${n.en}: attribute`], own.map(a => a.attributeKey), () => at);
    for (const rule of own) {
      const def = look.defs.get(rule.attributeKey);
      if (!def) { wrong('attribute', `das Attribut „${rule.attributeKey}“ gibt es nicht.`, `attribute “${rule.attributeKey}” does not exist.`); continue; }
      if (def.state === 'retired') continue;
      const a = nameOf(def), bad = (code: string, de: string, en: string) => wrong(code, `${a.de}: ${de}`, `${a.en}: ${en}`, def.key);
      if (rule.requiredFrom === 'superseded' || rule.requiredFrom === 'withdrawn') bad('required_from', 'Pflicht geht nur ab der Anlage, ab der Prüfung oder ab der Freigabe.', 'a value can only be required from creation, review or release.');
      if (!def.scope.includes('part') && !def.scope.includes('revision')) bad('scope', 'dieses Attribut gilt nicht für Bauteile und passt deshalb zu keiner Klasse.', 'this attribute does not apply to parts and cannot be used in a class.');
      if ((rule.minValue !== undefined || rule.maxValue !== undefined) && !NUMERIC.has(def.dataType)) bad('limits', 'Grenzen passen nur zu Zahlen.', 'limits only fit numbers.');
      if ((rule.minValue !== undefined || rule.maxValue !== undefined) && Math.max(rule.minValue ?? -Infinity, def.minValue ?? -Infinity) > Math.min(rule.maxValue ?? Infinity, def.maxValue ?? Infinity)) bad('limits', 'zwischen Unter- und Obergrenze bleibt kein Wert übrig.', 'no value fits between the lower and the upper limit.');
      if (rule.allowed) {
        if (!LISTED.has(def.dataType)) bad('allowed', 'eine Auswahl von Einträgen passt nur zu Listen.', 'a selection of entries only fits lists.');
        else { const items = look.lists.get(def.listKey ?? ''), gone = rule.allowed.filter(k => !items?.has(k)); if (gone.length) bad('allowed', `„${gone[0]}“ steht nicht in der Liste.`, `“${gone[0]}” is not in the list.`); else if (!rule.allowed.some(k => items?.get(k)?.active)) bad('allowed', 'es bleibt kein wählbarer Eintrag übrig.', 'no entry is left to choose from.'); }
      }
      if (rule.defaultValue !== undefined) { if (def.dataType === 'computed') bad('default', 'ein berechnetes Attribut hat keinen Vorgabewert.', 'a calculated attribute has no default value.'); else { const e = checkValue(s, { def, rule }, rule.defaultValue); if (e) add('error', 'default', `${n.de}, Vorgabewert. ${e.message.de}.`, `${n.en}, default value. ${e.message.en ?? e.message.de}.`, { ...at, attributeKey: def.key }); } }
    }
    const entries = new Set(entriesOf(s, c.key).map(e => e.def.key));
    if (c.nameRule !== undefined) {
      try { check(compile(c.nameRule), k => k === '$class' ? 'text' : entries.has(k) ? typeOf(look.defs, k) : undefined); }
      catch (error) { if (!(error instanceof ExpressionError)) throw error; wrong('name_rule', `Benennung: ${error.text.de} (Stelle ${error.at + 1}).`, `naming: ${error.text.en} (position ${error.at + 1}).`); }
    }
    // Eine Formel oder Bedingung, der in dieser Klasse eine Angabe fehlt, liefert nie etwas
    for (const { def } of entriesOf(s, c.key)) for (const text of [def.formula, def.visibleIf]) {
      if (text === undefined) continue;
      try { for (const k of references(compile(text))) if (!entries.has(k) && look.defs.get(k)?.state === 'active') { const id = `${def.key} ${k}`; lost.set(id, [...lost.get(id) ?? [], c]); } } catch { /* schon gemeldet */ }
    }
  }
  for (const [id, classes] of lost) {
    const [key, needs] = id.split(' ') as [string, string], a = nameOf(look.defs.get(key)), b = nameOf(look.defs.get(needs)), some = (lang: 'de' | 'en') => classes.slice(0, 3).map(c => nameOf(c)[lang]).join(', ') + (classes.length > 3 ? ' …' : '');
    add('warning', 'input_missing', `${a.de} braucht ${b.de}, das es in diesen Klassen nicht gibt: ${some('de')}.`, `${a.en} needs ${b.en}, which does not exist in these classes: ${some('en')}.`, { attributeKey: key });
  }

  // ---------- Lebenszyklus: Der Schutz freigegebener Stände ist nicht einstellbar ----------
  const states = new Map(s.states.map(x => [x.key, x])), locked = (k: string) => { const x = states.get(k as never); return !!x && (x.released || x.final); };
  const fixed: Record<string, [boolean, boolean, boolean]> = { in_work: [true, false, false], in_review: [false, false, false], released: [false, true, false], superseded: [false, true, true], withdrawn: [false, false, true] };
  for (const [key, flags] of Object.entries(fixed)) { const x = states.get(key as never); if (!x || canonical([x.editable, x.released, x.final]) !== canonical(flags)) add('error', 'state', `Status „${x?.label.de ?? key}“: Name und Farbe sind frei, was gesperrt ist, liegt fest.`, `Status “${x?.label.en ?? key}”: name and colour can be changed, what is locked cannot.`); }
  for (const t of s.transitions) {
    const name = `${nameOf(states.get(t.from), t.from).de} → ${nameOf(states.get(t.to), t.to).de}`, en = `${nameOf(states.get(t.from), t.from).en} → ${nameOf(states.get(t.to), t.to).en}`;
    if (!PERMISSIONS.has(t.permission)) add('error', 'permission', `${name}: Das Recht „${t.permission}“ gibt es nicht.`, `${en}: permission “${t.permission}” does not exist.`);
    if (locked(t.from) && !locked(t.to)) add('error', 'unlock', `${name}: Ein freigegebener Stand lässt sich nicht wieder öffnen. Dafür gibt es neue Revisionen.`, `${en}: a released version cannot be reopened. Use a new revision instead.`);
  }
  for (const [from, to] of [['in_work', 'in_review'], ['in_review', 'released'], ['released', 'superseded']]) if (!s.transitions.some(t => t.from === from && t.to === to)) add('error', 'transition', `Der Statuswechsel ${nameOf(states.get(from as never), from).de} → ${nameOf(states.get(to as never), to).de} fehlt, ohne ihn lässt sich nichts freigeben.`, `The status change ${nameOf(states.get(from as never), from).en} → ${nameOf(states.get(to as never), to).en} is missing, nothing could be released without it.`);
  return out;
}
