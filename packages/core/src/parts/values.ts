// Was eine Änderung an Werten bewirkt: prüfen, neu berechnen, auf Bauteil und Revision verteilen, Benennung nachführen. Rechnet nur und schreibt nichts.
import type { Attrs, AttrValue, ConfigSnapshot } from '@plm/contracts';
import type { Static } from '@sinclair/typebox';
import { canSee } from '../access/actor.ts';
import { applyPatch, checkPatch, computeAttrs, entriesOf, isEmpty, lookup, normalizeAttrs, validateAttrs, type AttrPatch } from '../config/attributes.ts';
import { compile, references } from '../config/expression.ts';
import { buildName, nameRuleOf } from '../config/naming.ts';
import type { Field } from '../problem.ts';
import type { Ctx } from '../runtime.ts';
import type { PartData, RevisionData } from './store.ts';

type Snapshot = Pick<Static<typeof ConfigSnapshot>, 'attributes' | 'classes' | 'lists' | 'states'>;
type State = RevisionData['state'];
const own = (attrs: Attrs, key: string): AttrValue | undefined => Object.hasOwn(attrs, key) ? attrs[key] : undefined;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Gehört das Attribut zum Bauteil statt zur Revision? Gilt es für beide, entscheidet, wo der Wert schon steht. */
export const isPartValue = (config: Snapshot, key: string, partAttrs: Attrs = {}): boolean => {
  const scope = lookup(config).defs.get(key)?.scope ?? [];
  return scope.includes('part') && !scope.includes('revision') || (scope.includes('part') || !scope.includes('revision')) && Object.hasOwn(partAttrs, key);
};
export function splitAttrs(config: Snapshot, all: Attrs, partAttrs: Attrs = {}): { part: Attrs; revision: Attrs } {
  const out = { part: {} as Attrs, revision: {} as Attrs };
  for (const [key, value] of Object.entries(all)) out[isPartValue(config, key, partAttrs) ? 'part' : 'revision'][key] = value;
  return out;
}

/** Hängt ein berechnetes Attribut der Klasse von einem dieser Werte ab? */
export function feedsFormula(config: Snapshot, classKey: string, keys: readonly string[]): boolean {
  return entriesOf(config, classKey).some(({ def }) => { if (!def.formula) return false; try { const used = references(compile(def.formula)); return keys.some(k => used.has(k)); } catch { return false; } });
}

/** Verweise auf Bauteile, Modelle und Personen: das Ziel muss es geben und es muss sichtbar sein. */
export async function checkReferences(ctx: Ctx, values: Attrs): Promise<Field[]> {
  const { defs } = lookup(ctx.config), out: Field[] = [];
  for (const [key, value] of Object.entries(values)) {
    const def = defs.get(key);
    if (def?.dataType !== 'reference' || typeof value !== 'number') continue;
    const [hit] = def.refTarget === 'user' ? await ctx.db.query<{ area: number | null }>('select null::bigint as area from app_user where id = $1 and active', [value])
      : await ctx.db.query<{ area: number | null }>(`select area_id as area from ${def.refTarget === 'design' ? 'design' : 'part'} where id = $1`, [value]);
    if (!hit || (hit.area !== null && !canSee(ctx.actor, hit.area))) out.push({ path: key, code: 'not_found', message: { de: `${def.label.de}: Das Ziel gibt es nicht.`, en: `${def.label.en ?? def.label.de}: The target does not exist.` } });
  }
  return out;
}

const locked = (config: Snapshot, key: string): Field => { const label = lookup(config).defs.get(key)!.label; return { path: key, code: 'locked', message: { de: `${label.de} ist in diesem Stand gesperrt.`, en: `${label.en ?? label.de} is locked in this version.` } }; };

export interface Planned { attrs: Attrs; part: Attrs; revision: Attrs; name: string; names: Record<string, string>; errors: Field[]; /** nur Gesperrtes steht im Weg */ locked: boolean }
export interface PlanInput {
  config: Snapshot; roles: ReadonlySet<string>; part: Pick<PartData, 'classKey' | 'attrs' | 'everReleased'>; revision: Pick<RevisionData, 'attrs' | 'name' | 'names' | 'state'>; patch: AttrPatch;
  /** neue Klasse: was dort keinen Platz hat, entfällt */
  classKey?: string | undefined;
  /** Diese neuen Werte gehören zum Bauteil, auch wenn das Attribut für beide Ebenen gilt */
  atPart?: boolean | undefined;
}

/**
 * Wendet eine Änderung an und prüft sie. Fehler gibt es nur für Werte, die sich dabei ändern: eine alte Lücke hält niemanden davon ab, etwas anderes zu verbessern.
 * In einer gesperrten Revision geht nur, was nach der Freigabe pflegbar ist, und nichts anderes ändert sich mit.
 */
export function planValues({ config, roles, part, revision, patch, classKey = part.classKey, atPart = false }: PlanInput): Planned {
  const { defs } = lookup(config), home: Attrs = atPart ? { ...part.attrs, ...patch as Attrs } : part.attrs, editable = revision.state === 'in_work', before: Attrs = { ...part.attrs, ...revision.attrs }, keys = Object.keys(patch);
  const errors = checkPatch(config, patch, roles), known = keys.filter(k => defs.has(k));
  const barred = known.filter(k => !defs.get(k)!.editableAfterRelease && (isPartValue(config, k, home) ? part.everReleased : !editable) && !same(own(before, k) ?? null, patch[k] ?? null));
  const trimmed = Object.fromEntries(Object.entries(patch).map(([k, v]) => { const value = typeof v === 'string' ? v.trim() : v; return [k, isEmpty(value) ? null : value]; }));
  let attrs = applyPatch(before, trimmed);
  if (classKey !== part.classKey) { const allowed = new Set(entriesOf(config, classKey).map(e => e.def.key)); attrs = Object.fromEntries(Object.entries(attrs).filter(([k]) => allowed.has(k))); }
  if (editable) attrs = normalizeAttrs(config, classKey, attrs);
  else if (feedsFormula(config, classKey, known)) attrs = computeAttrs(config, classKey, attrs);
  // Pflicht ist hier nur, was die Änderung selbst leert. Was sonst noch fehlt, zeigt `missing`.
  const stage: State = part.everReleased && known.some(k => isPartValue(config, k, home)) ? 'released' : revision.state;
  // Neue Klasse: engere Grenzen melden, Lücken nicht. Die füllt man danach.
  if (classKey !== part.classKey) errors.push(...validateAttrs(config, classKey, { ...applyPatch({}, trimmed), ...attrs }, 'in_work').filter(e => e.code !== 'required' && !errors.some(x => x.path === e.path)));
  else errors.push(...validateAttrs(config, classKey, attrs, stage, { before }).filter(e => !errors.some(x => x.path === e.path) && !same(own(before, e.path), own(attrs, e.path))));
  const isLocked = errors.length === 0 && barred.length > 0;
  errors.push(...barred.filter(k => !errors.some(e => e.path === k)).map(k => locked(config, k)));

  // Eine Benennung nach Regel folgt den Werten, eine eigene bleibt
  let { name, names } = revision;
  if (editable && nameRuleOf(config, classKey)) {
    if (name === buildName(config, part.classKey, before, 'de') && nameRuleOf(config, part.classKey)) name = buildName(config, classKey, attrs, 'de');
    if (own(names, 'en') !== undefined && names['en'] === buildName(config, part.classKey, before, 'en')) names = { ...names, en: buildName(config, classKey, attrs, 'en') };
  }
  const split = splitAttrs(config, attrs, home);
  return { attrs, part: split.part, revision: split.revision, name, names, errors, locked: isLocked };
}

const NAME_LIMIT = 200;
export function checkName(name: string, path = 'name'): Field[] {
  if (!name) return [{ path, code: 'required', message: { de: 'Die Benennung fehlt.', en: 'The name is missing.' } }];
  if (name.length > NAME_LIMIT) return [{ path, code: 'max_length', message: { de: `Die Benennung hat ${name.length} Zeichen, höchstens ${NAME_LIMIT} sind möglich.`, en: `The name has ${name.length} characters, at most ${NAME_LIMIT} are possible.` } }];
  return /\p{Cc}/u.test(name) ? [{ path, code: 'type', message: { de: 'Die Benennung muss in eine Zeile passen.', en: 'The name must fit on one line.' } }] : [];
}

export interface NameInput { name?: string | undefined; names?: Record<string, string> | undefined }
/** Setzt eine Benennung von Hand. Eine leere Angabe heißt: wieder nach der Regel der Klasse. Leere Übersetzungen entfallen. */
export function applyName(config: Snapshot, classKey: string, attrs: Attrs, was: { name: string; names: Record<string, string> }, input: NameInput): { name: string; names: Record<string, string>; errors: Field[] } {
  let name = was.name, names = { ...was.names };
  const errors: Field[] = [], rule = nameRuleOf(config, classKey);
  if (input.name !== undefined) {
    name = input.name.replace(/[ \t]+/g, ' ').trim();
    // Die Übersetzung nach Regel passt nicht mehr zu einem eigenen Namen
    if (names['en'] === buildName(config, classKey, attrs, 'en')) delete names['en'];
    if (!name && rule) { name = buildName(config, classKey, attrs, 'de'); names['en'] = buildName(config, classKey, attrs, 'en'); }
    errors.push(...checkName(name));
  }
  for (const [locale, text] of Object.entries(input.names ?? {})) {
    if (!/^[a-z]{2}$/.test(locale)) { errors.push({ path: `names.${locale}`, code: 'pattern', message: { de: `„${locale}“ ist keine Sprache.`, en: `“${locale}” is not a language.` } }); continue; }
    const value = text.trim();
    if (value) { names = { ...names, [locale]: value }; errors.push(...checkName(value, `names.${locale}`)); } else delete names[locale];
  }
  return { name, names, errors };
}
