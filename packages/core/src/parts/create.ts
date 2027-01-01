// Neue Bauteile. Alle Wege laufen hier durch: von Hand, als Kopie, aus einer 3D-Datei, aus Excel und über die Schnittstelle.
import type { Attrs, Input, Problem } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { checkPatch, entriesOf, isEmpty, lookup, normalizeAttrs, validateAttrs } from '../config/attributes.ts';
import { buildName, nameRuleOf } from '../config/naming.ts';
import { nextNumbers, revisionCode } from '../numbers.ts';
import { ProblemError, type Field } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Ctx } from '../runtime.ts';
import { copyLines } from './copies.ts';
import { findDuplicates } from './duplicates.ts';
import { lockParts, notMerged, readRevisions, type PartData, type RevisionData } from './store.ts';
import { syncUnique } from './unique.ts';
import { applyName, checkReferences, splitAttrs } from './values.ts';

/** `number`: schon vergebene Nummer, nur beim Einlesen. Sonst kommt sie aus dem Nummernkreis der Klasse. */
export type NewPart = Input<'partCreate'>['body'] & { number?: string | undefined };
export interface Plan { input: NewPart; attrs: Attrs; name: string; names: Record<string, string>; baseUnit: string; source?: { part: PartData; revision: RevisionData }; errors: Field[] }
export interface Created { partId: number; revisionId: number; number: string }
const field = (path: string, code: string, de: string, en: string): Field => ({ path, code, message: { de, en } as Problem['message'] });

/** Prüft neue Bauteile, ohne etwas zu schreiben. Fehler stehen je Teil in `errors`, damit eine Einleseliste sie zeilenweise zeigen kann. */
export async function planParts(ctx: Ctx, inputs: readonly NewPart[]): Promise<Plan[]> {
  const { config, actor, db } = ctx, { classes, defs } = lookup(config), units = new Set(config.units.map(u => u.code)), areas = new Map(config.areas.map(a => [a.id, a]));
  const wanted = [...new Set(inputs.flatMap(i => i.copyFrom?.revisionId ?? []))], revisions = await readRevisions(db, wanted), originals = wanted.length ? await lockParts(db, [...new Set([...revisions.values()].map(r => r.partId))]) : new Map<number, PartData>();
  const plans: Plan[] = [];
  for (const input of inputs) {
    const errors: Field[] = [], cls = classes.get(input.classKey), area = areas.get(input.areaId);
    if (!cls) errors.push(field('classKey', 'unknown', 'Diese Klasse gibt es nicht.', 'This class does not exist.'));
    else if (!cls.active || !cls.selectable) errors.push(field('classKey', 'not_allowed', `„${cls.label.de}“ ist keine Klasse für Bauteile. Bitte eine genauere wählen.`, `“${cls.label.en ?? cls.label.de}” cannot be used for parts. Please choose a more specific class.`));
    if (!area || !canSee(actor, area.id)) errors.push(field('areaId', 'not_found', 'Diesen Bereich gibt es nicht.', 'This area does not exist.'));
    else { demand(actor, 'part.edit', area.id); if (!area.active) errors.push(field('areaId', 'inactive', 'Dieser Bereich ist stillgelegt.', 'This area is no longer in use.')); }
    const baseUnit = input.baseUnit ?? cls?.defaultUnit ?? 'Stk';
    if (!units.has(baseUnit)) errors.push(field('baseUnit', 'unknown', `Die Einheit „${baseUnit}“ gibt es nicht.`, `The unit “${baseUnit}” does not exist.`));

    let source: Plan['source'];
    if (input.copyFrom) {
      const revision = revisions.get(input.copyFrom.revisionId), part = revision && originals.get(revision.partId);
      if (!revision || !part || !canSee(actor, part.areaId)) throw new ProblemError('not_found');
      notMerged(part);
      if (input.copyFrom.ebom) demand(actor, 'ebom.edit', input.areaId);
      source = { part, revision };
    }
    if (!cls) { plans.push({ input, attrs: {}, name: '', names: {}, baseUnit, errors, ...(source && { source }) }); continue; }

    const entries = entriesOf(config, cls.key), values: Attrs = {};
    if (source) {
      // Was nur zum Original gehört, bleibt dort: eindeutige Werte und Werte aus anderen Systemen
      const from: Attrs = { ...source.part.attrs, ...source.revision.attrs };
      for (const { def } of entries) if (Object.hasOwn(from, def.key) && !def.isUnique && def.origin === 'manual') values[def.key] = from[def.key]!;
    } else for (const { def, rule } of entries) if (rule.defaultValue !== undefined && def.origin === 'manual') values[def.key] = rule.defaultValue;
    for (const [key, value] of Object.entries(input.attrs)) if (isEmpty(value)) delete values[key]; else values[key] = value!;
    const attrs = normalizeAttrs(config, cls.key, values);
    // Ein ausdrücklich angegebener Wert darf nicht still verschwinden, weil er bei den übrigen Angaben nicht vorgesehen ist
    for (const [key, value] of Object.entries(input.attrs)) if (!isEmpty(typeof value === 'string' ? value.trim() : value) && !Object.hasOwn(attrs, key) && defs.get(key)?.dataType !== 'computed') { const l = defs.get(key)?.label ?? { de: key }; errors.push(field(key, 'not_visible', `${l.de} ist bei diesen Angaben nicht vorgesehen.`, `${l.en ?? l.de} does not apply to these values.`)); }
    errors.push(...checkPatch(config, input.attrs, actor.roles));
    errors.push(...validateAttrs(config, cls.key, attrs, 'in_work').filter(e => !errors.some(x => x.path === e.path)), ...await checkReferences(ctx, attrs));

    const rule = nameRuleOf(config, cls.key), auto = { name: rule ? buildName(config, cls.key, attrs, 'de') : '', names: (rule ? { en: buildName(config, cls.key, attrs, 'en') } : {}) as Record<string, string> };
    // Eine Kopie ohne Regel übernimmt den Namen des Originals, wenn niemand einen anderen angibt
    const start = !rule && source && input.name === undefined ? { name: source.revision.name, names: source.revision.names } : auto;
    const named = applyName(config, cls.key, attrs, start, { name: input.name?.trim() ? input.name : start.name || '' });
    errors.push(...named.errors);
    plans.push({ input, attrs, name: named.name, names: named.name === auto.name ? auto.names : named.names, baseUnit, errors, ...(source && { source }) });
  }
  return plans;
}

/** Gibt es dieses Teil vielleicht schon? Das hält niemanden auf, verlangt aber einen Grund. */
async function askForReason(ctx: Ctx, { input, attrs, name }: Plan): Promise<void> {
  if (input.duplicateNote?.trim()) return;
  const [shape] = input.designRevisionId ? await ctx.db.query<{ hash: string }>('select g.shape_hash as hash from design_revision dr join geometry g on g.id = dr.geometry_id where dr.id = $1', [input.designRevisionId]) : [];
  const hits = await findDuplicates(ctx, { classKey: input.classKey, name, attrs, shapeHash: shape?.hash }, true);
  if (!hits.length) return;
  const first = hits[0]!.part, more = hits.length - 1;
  throw new ProblemError('duplicate', {
    text: { de: `Dieses Teil gibt es wohl schon: ${first.number} ${first.name}${more ? ` und ${more} weitere` : ''}. Wenn es trotzdem ein neues sein soll, nenne bitte den Grund.`, en: `This part probably exists already: ${first.number} ${first.name}${more ? ` and ${more} more` : ''}. If you still need a new one, please give the reason.` },
    fields: [field('duplicateNote', 'required', 'Bitte den Grund für ein neues Teil angeben.', 'Please give the reason for a new part.')], current: hits,
  });
}

/** Legt Bauteile mit ihrer ersten Revision an, alle oder keines. Bei mehreren Teilen beginnt `path` im Fehler mit der Stelle in der Liste, ab 0. */
export async function createParts(ctx: Ctx, inputs: readonly NewPart[]): Promise<Created[]> {
  const { db, config, actor, requestId } = ctx, plans = await planParts(ctx, inputs), { classes } = lookup(config);
  const errors = plans.flatMap((p, i) => p.errors.map(e => plans.length > 1 ? { ...e, path: `${i}.${e.path}` } : e));
  if (errors.length) throw new ProblemError('validation', { fields: errors.slice(0, 200) });
  for (const plan of plans) await askForReason(ctx, plan);

  const numbers = plans.map(p => p.input.number ?? ''), byScheme = Map.groupBy(plans.flatMap((p, i) => p.input.number ? [] : [{ i, scheme: classes.get(p.input.classKey)!.numberScheme }]), x => x.scheme);
  for (const scheme of [...byScheme.keys()].sort()) { const list = byScheme.get(scheme)!, got = await nextNumbers(db, scheme, list.length, ctx.now); list.forEach(({ i }, k) => { numbers[i] = got[k]!; }); }
  const codeOf = (classKey: string) => revisionCode(config.revisionSchemes.find(s => s.key === classes.get(classKey)!.revisionScheme)?.alphabet ?? 'ABCDEFGHJKLMNPRTUVWY', 1);
  const rows = plans.map((p, i) => { const { part, revision } = splitAttrs(config, p.attrs); return { number: numbers[i], class_key: p.input.classKey, base_unit: p.baseUnit, area_id: p.input.areaId, predecessor_id: p.source?.part.id ?? null, part_attrs: part, code: codeOf(p.input.classKey), name: p.name, names: p.names, attrs: revision }; });
  const out: Created[] = [];
  for (let i = 0; i < rows.length; i += 5000) {
    const text = JSON.stringify(rows.slice(i, i + 5000));
    await db.query(`insert into part (number, class_key, base_unit, area_id, predecessor_id, attrs, created_by) select number, class_key, base_unit, area_id, predecessor_id, part_attrs, $2 from jsonb_to_recordset($1::jsonb) as x(number text, class_key text, base_unit text, area_id bigint, predecessor_id bigint, part_attrs jsonb)`, [text, actor.id]);
    const made = await db.query<Created>(`insert into part_revision (part_id, code, seq, state, name, names, attrs, created_by) select p.id, x.code, 1, 'in_work', x.name, x.names, x.attrs, $2 from jsonb_to_recordset($1::jsonb) as x(number text, code text, name text, names jsonb, attrs jsonb) join part p using (number)
      returning id as "revisionId", part_id as "partId", (select number from part where part.id = part_id) as number`, [text, actor.id]);
    await db.query('update part p set latest_revision_id = r.id from part_revision r where r.part_id = p.id and p.id = any($1::bigint[])', [made.map(m => m.partId)]);
    const at = new Map(made.map(m => [m.number, m]));
    out.push(...rows.slice(i, i + 5000).map(r => at.get(r.number!)!));
  }
  await recordAll(db, plans.map((p, i) => ({
    actorId: actor.id, requestId, objectType: 'revision', objectId: out[i]!.revisionId, partId: out[i]!.partId, action: 'created', ...(p.input.duplicateNote?.trim() && { note: p.input.duplicateNote.trim() }),
    after: { code: rows[i]!.code, name: p.name, number: numbers[i], classKey: p.input.classKey, areaId: p.input.areaId, baseUnit: p.baseUnit, attrs: p.attrs, ...(p.source && { copiedFrom: { partId: p.source.part.id, number: p.source.part.number, code: p.source.revision.code } }) },
  })));
  await syncUnique(ctx, out.map(o => o.partId));
  await linkDesigns(ctx, plans.flatMap((p, i) => p.input.designRevisionId ? [{ ...out[i]!, designRevisionId: p.input.designRevisionId }] : []));
  await copyLines(ctx, plans.flatMap((p, i) => p.source && p.input.copyFrom?.ebom ? [{ from: p.source.revision.id, to: out[i]!.revisionId }] : []), false);
  return out;
}

/** Das neue Bauteil beschreibt ein vorhandenes 3D-Modell. Ein Modell darf mehrere Bauteile haben, zum Beispiel drei Farben derselben Abdeckung. */
async function linkDesigns(ctx: Ctx, links: (Created & { designRevisionId: number })[]): Promise<void> {
  if (!links.length) return;
  const found = new Map((await ctx.db.query<{ id: number; design: number; area: number }>('select dr.id, dr.design_id as design, d.area_id as area from design_revision dr join design d on d.id = dr.design_id where dr.id = any($1::bigint[])', [links.map(l => l.designRevisionId)])).map(d => [d.id, d]));
  for (const l of links) {
    const design = found.get(l.designRevisionId);
    if (!design || !canSee(ctx.actor, design.area)) throw new ProblemError('validation', { fields: [field('designRevisionId', 'not_found', 'Diesen Modellstand gibt es nicht.', 'This model version does not exist.')] });
    await ctx.db.query('insert into part_design (part_id, design_id) values ($1, $2)', [l.partId, design.design]);
    await ctx.db.query('insert into revision_design (revision_id, design_revision_id) values ($1, $2)', [l.revisionId, l.designRevisionId]);
  }
}
