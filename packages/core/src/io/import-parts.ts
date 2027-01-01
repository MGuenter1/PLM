// Bauteile aus einer Tabelle anlegen und ändern. Der Prüflauf rechnet dasselbe aus wie das Einlesen und schreibt nur nicht.
import type { Attrs, AttrValue, TableImport, TableImportReport, TableNote } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { isEmpty, lookup, type AttrPatch } from '../config/attributes.ts';
import type { Field, Text } from '../problem.ts';
import { fold } from '../index-store/fold.ts';
import type { Ctx } from '../runtime.ts';
import { createParts, planParts, type NewPart } from '../parts/create.ts';
import { findDuplicates } from '../parts/duplicates.ts';
import { difference, lockParts, readParts, readRevisions, writeParts, writeRevisions, type PartData, type PartEdit, type RevisionData, type RevisionEdit } from '../parts/store.ts';
import { applyName, planValues } from '../parts/values.ts';
import { cellError, loadNames, parse, render, sameCell } from './cells.ts';
import { areaByText, areaLabel, classByText, classLabel, unitByText, usageByText, type Sheet, type Usage } from './columns.ts';
import { cellText } from './csv.ts';
import { breathe, isBlank, type Cell } from './table.ts';

export type Counts = Omit<TableImportReport, 'columns' | 'targets' | 'token' | 'done' | 'rows'>;
type Sample = TableImportReport['samples'][number];
/** Sammelt Meldungen und zählt jede fehlerhafte Zeile einmal */
export class Notes {
  readonly errors: TableNote[] = []; readonly warnings: TableNote[] = []; readonly failed = new Set<number>();
  fail(row: number, message: Text, column?: string): void { this.failed.add(row); if (this.errors.length < 1000) this.errors.push({ row, ...(column !== undefined && { column }), message }); }
  warn(row: number, message: Text, column?: string): void { if (this.warnings.length < 200) this.warnings.push({ row, ...(column !== undefined && { column }), message }); }
}
const say = (de: string, en: string): Text => ({ de, en });
interface Update { row: number; part: PartData; revision: RevisionData; next: Partial<PartData>; values: Partial<RevisionData>; before: Sample['before']; after: Sample['after'] }
interface Fresh { row: number; input: NewPart; usage: Usage | undefined }
export interface PartsPlan { updates: Update[]; fresh: Fresh[]; counts: Counts; /** Was die Datei bewirkt, für den Abdruck */ print: unknown[]; /** ausführen, in der laufenden Transaktion */ run(): Promise<{ undoToken?: string }> }

export async function planPartsImport(ctx: Ctx, sheet: Sheet, body: TableImport, file: string): Promise<PartsPlan> {
  const { config, actor, db } = ctx, { defs } = lookup(config), locale = config.me.locale, notes = new Notes(), { used, comma } = sheet;
  const column = (key: string) => used.get(key)?.header, cellOf = (r: Sheet['rows'][number], key: string): Cell => { const u = used.get(key); return u ? r.cells[u.at] ?? null : null; }, written = (r: Sheet['rows'][number], key: string) => cellText(cellOf(r, key), 'de').trim();
  const attrs = [...used.values()].filter(u => u.target.def);

  // Vorhandene Teile holen, beim Ausführen gleich sperren
  const numbers = [...new Set(sheet.rows.map(r => written(r, '$number')).filter(Boolean))];
  const ids = (await db.query<{ id: number }>('select id from part where number = any($1::text[])', [numbers])).map(r => r.id);
  const parts = new Map([...(body.dryRun ? await readParts(db, ids) : await lockParts(db, ids)).values()].map(p => [p.number, p])), revisions = await readRevisions(db, [...parts.values()].map(p => p.latest));
  // Excel streicht führende Nullen und die Schreibweise kann abweichen: dann ist es wohl kein neues Teil
  const unknown = numbers.filter(n => !parts.has(n)), near = new Map<string, string>();
  if (unknown.length) for (const r of await db.query<{ number: string; area: number }>(`select number, area_id as area from part where (number like '0%' and ltrim(number, '0') = any($1::text[])) or lower(number) = any($2::text[])`, [unknown.filter(n => /^\d+$/.test(n)).map(n => n.replace(/^0+/, '')), unknown.map(n => n.toLowerCase())])) if (canSee(actor, r.area)) { near.set(r.number.replace(/^0+/, ''), r.number); near.set(r.number.toLowerCase(), r.number); }
  const texts = new Map(attrs.filter(u => u.target.def!.dataType === 'reference').map(u => [u.target.key, sheet.rows.map(r => cellText(r.cells[u.at] ?? null, 'de')).filter(Boolean)]));
  const names = await loadNames(ctx, attrs.map(u => u.target.def!), [...parts.values()].map(p => ({ ...p.attrs, ...revisions.get(p.latest)!.attrs })), texts);

  const updates: Update[] = [], fresh: Fresh[] = [], seen = new Map<string, number>(), area = config.areas.find(a => a.id === body.areaId);
  let unchanged = 0;
  const failAll = (row: number, fields: readonly Field[]) => { for (const f of fields) notes.fail(row, f.message, column(FIELD[f.path] ?? f.path)); };

  for (const [at, r] of sheet.rows.entries()) {
    if (at % 500 === 499) await breathe();
    const number = written(r, '$number'), before = notes.failed.size, fail = (key: string, de: string, en: string) => { notes.fail(r.row, say(de, en), column(key)); }, failed = () => notes.failed.has(r.row);
    for (const u of used.values()) { const c = r.cells[u.at]; if (!u.target.def && typeof c === 'object' && c && 'error' in c) notes.fail(r.row, cellError(c.error), u.header); }
    if (notes.failed.size > before) continue;
    if (number) {
      const twin = seen.get(number);
      if (twin !== undefined) { fail('$number', `${number} steht schon in Zeile ${twin}.`, `${number} is already in row ${twin}.`); continue; }
      seen.set(number, r.row);
    }
    const part = parts.get(number), cls = written(r, '$class'), where = written(r, '$area'), use = written(r, '$usage'), unit = written(r, '$unit'), name = cellOf(r, '$name'), usage = use ? usageByText(use) : undefined;
    if (use && !usage) fail('$usage', `„${use}“ gibt es nicht. Möglich sind Aktiv, Läuft aus und Gesperrt.`, `“${use}” is not known. Use Active, Phasing out or Blocked.`);

    if (!part) {
      const like = near.get(number.replace(/^0+/, '')) ?? near.get(number.toLowerCase());
      if (number && like) { fail('$number', `${number} gibt es nicht, aber ${like}. Gemeint ist wohl dieses Teil. Die Spalte bitte als Text formatieren.`, `${number} does not exist, but ${like} does. That is probably what is meant. Please format the column as text.`); continue; }
      if (number && (/\s|\p{Cc}/u.test(number) || number.length > 60)) fail('$number', `„${number.slice(0, 60)}“ kann keine Nummer sein. Möglich sind höchstens 60 Zeichen ohne Leerzeichen.`, `“${number.slice(0, 60)}” cannot be a number. Use at most 60 characters without spaces.`);
      const newClass = cls ? classByText(config, cls)?.key : body.classKey, newArea = where ? areaByText(ctx, where) : area, newUnit = unit ? unitByText(config, unit)?.code : undefined;
      if (cls && !newClass) fail('$class', `Die Klasse „${cls}“ gibt es nicht.`, `The class “${cls}” does not exist.`);
      if (!cls && !newClass) fail('$class', 'Für ein neues Teil fehlt die Klasse.', 'A new part needs a class.');
      if (where && !newArea) fail('$area', `Den Bereich „${where}“ gibt es nicht.`, `The area “${where}” does not exist.`);
      if (!where && !newArea) fail('$area', 'Für ein neues Teil fehlt der Bereich.', 'A new part needs an area.');
      if (newArea && !actor.can('part.edit', newArea.id)) fail('$area', `Im Bereich „${newArea.name.de}“ darfst du keine Teile anlegen.`, `You are not allowed to create parts in “${newArea.name.en ?? newArea.name.de}”.`);
      if (unit && !newUnit) fail('$unit', `Die Einheit „${unit}“ gibt es nicht.`, `The unit “${unit}” does not exist.`);
      const values: Attrs = {};
      for (const u of attrs) { const out = parse(config, u.target.def!, r.cells[u.at] ?? null, { comma, unit: u.unit, names }); if ('error' in out) notes.fail(r.row, out.error, u.header); else if (!isEmpty(out.value)) { values[u.target.key] = out.value!; if (out.rounded) notes.warn(r.row, ROUNDED, u.header); } }
      if (!failed()) fresh.push({ row: r.row, usage, input: { ...(number && { number }), classKey: newClass!, areaId: newArea!.id, attrs: values, ...(!isBlank(name) && { name: cellText(name, 'de') }), ...(newUnit && { baseUnit: newUnit }), duplicateNote: `Eingelesen aus ${file}` } });
      continue;
    }

    const revision = revisions.get(part.latest)!;
    if (!canSee(actor, part.areaId)) { fail('$number', `Die Nummer ${number} ist vergeben, das Teil ist für dich nicht einsehbar.`, `Number ${number} is taken by a part you do not have access to.`); continue; }
    const home: Attrs = { ...part.attrs, ...revision.attrs }, patch: AttrPatch = {};
    for (const u of attrs) {
      const def = u.target.def!, cell = r.cells[u.at] ?? null, had = Object.hasOwn(home, def.key) ? home[def.key]! : null;
      if (isBlank(cell)) { if (body.clearEmpty && had !== null) patch[def.key] = null; continue; }
      if (had !== null && !u.unit && sameCell(cell, render(config, def, had, locale, names), comma)) continue;
      const out = parse(config, def, cell, { comma, unit: u.unit, names });
      if ('error' in out) { notes.fail(r.row, out.error, u.header); continue; }
      if (JSON.stringify(out.value) === JSON.stringify(had)) continue;
      patch[def.key] = out.value;
      if (out.rounded) notes.warn(r.row, ROUNDED, u.header);
    }
    const plan = Object.keys(patch).length ? planValues({ config, roles: actor.roles, part, revision, patch }) : null;
    if (plan) {
      failAll(r.row, plan.errors);
      for (const [key, value] of Object.entries(patch)) if (!isEmpty(value) && !Object.hasOwn(plan.attrs, key) && !plan.errors.some(e => e.path === key)) { const l = defs.get(key)!.label; notes.fail(r.row, say(`${l.de} ist bei diesen Angaben nicht vorgesehen.`, `${l.en ?? l.de} does not apply to these values.`), column(key)); }
    }
    const next: Partial<PartData> = plan ? { attrs: plan.part } : {}, values: Partial<RevisionData> = plan ? { attrs: plan.revision, name: plan.name, names: plan.names } : {};
    if (!isBlank(name) && !sameCell(name, revision.name, comma)) {
      const named = applyName(config, part.classKey, plan?.attrs ?? home, { name: plan?.name ?? revision.name, names: plan?.names ?? revision.names }, { name: cellText(name, 'de') });
      if (revision.state !== 'in_work') fail('$name', 'Die Benennung ist in diesem Stand gesperrt.', 'The name is locked in this version.'); else failAll(r.row, named.errors);
      values.name = named.name; values.names = named.names;
    }
    if (usage && usage !== part.usage) next.usage = usage;
    if (where && where !== areaLabel(config, part.areaId, locale)) {
      const to = areaByText(ctx, where);
      if (!to) fail('$area', `Den Bereich „${where}“ gibt es nicht.`, `The area “${where}” does not exist.`);
      else if (to.id !== part.areaId) { if (!actor.can('part.edit', to.id)) fail('$area', `Im Bereich „${to.name.de}“ darfst du nichts ändern.`, `You are not allowed to change “${to.name.en ?? to.name.de}”.`); next.areaId = to.id; }
    }
    if (cls && cls !== classLabel(config, part.classKey, locale) && classByText(config, cls)?.key !== part.classKey) fail('$class', `${number} hat die Klasse „${classLabel(config, part.classKey, 'de')}“. Sie lässt sich nur am Teil selbst ändern.`, `${number} has the class “${classLabel(config, part.classKey, 'en')}”. It can only be changed on the part itself.`);
    if (unit && unitByText(config, unit)?.code !== part.baseUnit) fail('$unit', `${number} wird in ${part.baseUnit} geführt. Das lässt sich hier nicht ändern.`, `${number} is managed in ${part.baseUnit}. This cannot be changed here.`);
    if (failed()) continue;
    const a = difference(part as unknown as Record<string, unknown>, next), b = difference(revision as unknown as Record<string, unknown>, values);
    if (!a && !b) { unchanged++; continue; }
    const code = written(r, '$revision');
    if (!actor.can('part.edit', part.areaId)) fail('$number', `${number} darfst du nicht ändern.`, `You are not allowed to change ${number}.`);
    else if (part.mergedInto !== null) fail('$number', `${number} wurde mit einem anderen Bauteil zusammengeführt.`, `${number} has been merged into another part.`);
    // Eine Liste von gestern darf einen neueren Stand nicht überschreiben
    else if (code && code !== revision.code) fail('$revision', `Die Zeile gehört zu Revision ${code}, inzwischen gibt es ${revision.code}.`, `This row belongs to revision ${code}, the latest is ${revision.code}.`);
    if (failed()) continue;
    const flat = (side: 'before' | 'after') => { const p = a?.[side] ?? {}, q = b?.[side] ?? {}; return { ...p['attrs'] as Attrs, ...q['attrs'] as Attrs, ...('usage' in p && { $usage: p['usage'] as string }), ...('areaId' in p && { $area: p['areaId'] as number }), ...('name' in q && { $name: q['name'] as string }) }; };
    updates.push({ row: r.row, part, revision, next, values, before: flat('before'), after: flat('after') });
  }

  // Neue Teile prüfen wie beim Anlegen von Hand
  const planned = await planParts(ctx, fresh.map(f => f.input)), good: Fresh[] = [], plans = new Map<number, (typeof planned)[number]>();
  planned.forEach((p, i) => { const f = fresh[i]!; if (p.errors.length) failAll(f.row, p.errors); else { good.push(f); plans.set(f.row, p); } });
  await checkTaken(ctx, notes, column, [...updates.map(u => ({ row: u.row, partId: u.part.id, attrs: u.after })), ...good.map(f => ({ row: f.row, partId: 0, attrs: plans.get(f.row)!.attrs }))]);
  const goodUpdates = updates.filter(u => !notes.failed.has(u.row)), goodFresh = good.filter(f => !notes.failed.has(f.row));
  for (const f of goodFresh.slice(0, 200)) {
    const p = plans.get(f.row)!, [hit] = await findDuplicates(ctx, { classKey: f.input.classKey, name: p.name, attrs: p.attrs }, true);
    if (hit) notes.warn(f.row, say(`Dieses Teil gibt es wohl schon: ${hit.part.number} ${hit.part.name}.`, `This part probably exists already: ${hit.part.number} ${hit.part.name}.`));
  }

  // Zweimal dieselbe Zeile, oft ein Versehen beim Kopieren
  const same = new Map<string, number>();
  for (const f of goodFresh) {
    const p = plans.get(f.row)!, key = JSON.stringify([f.input.classKey, fold(p.name).replace(/\s+/g, ''), Object.entries(p.attrs).sort(([a], [b]) => a < b ? -1 : 1)]), first = same.get(key);
    if (first === undefined) same.set(key, f.row); else notes.warn(f.row, say(`Dieselben Angaben stehen schon in Zeile ${first}. So entstehen zwei gleiche Bauteile.`, `Row ${first} already has the same values. This creates two identical parts.`));
  }

  const samples: Sample[] = [...goodUpdates.slice(0, 200).map((u): Sample => ({ row: u.row, action: 'updated', number: u.part.number, name: u.values.name ?? u.revision.name, before: u.before, after: u.after })),
    ...goodFresh.slice(0, 200).map((f): Sample => ({ row: f.row, action: 'created', number: f.input.number ?? '', name: plans.get(f.row)!.name, before: {}, after: { $class: classLabel(config, f.input.classKey, locale), $area: f.input.areaId, ...plans.get(f.row)!.attrs } }))].sort((a, b) => a.row - b.row).slice(0, 200)
    .map(s => ({ ...s, before: visible(s.before), after: visible(s.after) }));
  /** Berechnetes kann sich mitändern, ohne dass die Person es sehen darf */
  function visible(values: Record<string, AttrValue | null>) { return Object.fromEntries(Object.entries(values).filter(([k]) => { const d = defs.get(k); return !d?.readRoles?.length || d.readRoles.some(x => actor.roles.has(x)); })); }

  return {
    updates: goodUpdates, fresh: goodFresh,
    counts: { created: goodFresh.length, updated: goodUpdates.length, unchanged, removed: 0, missing: 0, failed: notes.failed.size, errors: notes.errors.sort((a, b) => a.row - b.row), warnings: notes.warnings.sort((a, b) => a.row - b.row), samples },
    print: [goodUpdates.map(u => [u.part.id, u.part.version, u.revision.id, u.revision.version, u.after]), goodFresh.map(f => [f.input, f.usage]), [...notes.failed]],
    async run() {
      const options = { note: `Eingelesen aus ${file}` };
      await writeRevisions(ctx, goodUpdates.map((u): RevisionEdit => ({ row: u.revision, next: u.values })), options);
      await writeParts(ctx, goodUpdates.map((u): PartEdit => ({ row: u.part, next: u.next })), options);
      if (goodFresh.length) {
        const made = await createParts(ctx, goodFresh.map(f => f.input)), given = await readParts(db, made.map(m => m.partId)), marked = goodFresh.flatMap((f, i) => f.usage && f.usage !== 'active' ? [{ id: made[i]!.partId, usage: f.usage }] : []), rows = await readParts(db, marked.map(m => m.id));
        // Das Ergebnis nennt die vergebenen Nummern
        const numberOf = new Map(goodFresh.map((f, i) => [f.row, given.get(made[i]!.partId)!.number]));
        for (const s of samples) if (s.action === 'created') s.number = numberOf.get(s.row) ?? s.number;
        await writeParts(ctx, marked.map((m): PartEdit => ({ row: rows.get(m.id)!, next: { usage: m.usage } })), options);
        return {};
      }
      if (!goodUpdates.length) return {};
      const [saved] = await db.query<{ id: string }>("insert into bulk_change (user_id, input, revision_ids, print, request_id, executed_at) values ($1, '{}'::jsonb, $2::bigint[], '', $3::uuid, now()) returning id", [actor.id, goodUpdates.map(u => u.revision.id), ctx.requestId]);
      return { undoToken: saved!.id };
    },
  };
}

const ROUNDED = say('Der Wert wird auf die vorgesehenen Nachkommastellen gerundet.', 'The value will be rounded to the configured decimal places.');
/** Felder beim Anlegen → Spalten */
const FIELD: Record<string, string> = { classKey: '$class', areaId: '$area', baseUnit: '$unit', name: '$name' };

/** Eindeutige Werte vorab prüfen: in der Datei und gegen alle Bauteile, damit die Meldung die Zeile nennt. Die Datenbank prüft beim Schreiben noch einmal. */
async function checkTaken(ctx: Ctx, notes: Notes, column: (key: string) => string | undefined, rows: readonly { row: number; partId: number; attrs: Record<string, AttrValue | null> }[]): Promise<void> {
  const unique = ctx.config.attributes.filter(a => a.isUnique && a.state === 'active');
  for (const def of unique) {
    const wanted = new Map<string, { row: number; partId: number }>();
    for (const r of rows) {
      const v = Object.hasOwn(r.attrs, def.key) ? r.attrs[def.key] : null;
      if (isEmpty(v)) continue;
      const key = String(v).toLowerCase(), other = wanted.get(key);
      if (other) notes.fail(r.row, say(`${def.label.de}: „${String(v)}“ steht schon in Zeile ${other.row}.`, `${def.label.en ?? def.label.de}: “${String(v)}” is already in row ${other.row}.`), column(def.key)); else wanted.set(key, r);
    }
    if (!wanted.size) continue;
    const moving = new Set(rows.filter(r => Object.hasOwn(r.attrs, def.key)).map(r => r.partId));
    for (const t of await ctx.db.query<{ value: string; part: number; number: string; area: number }>('select u.value, u.part_id as part, p.number, p.area_id as area from unique_value u join part p on p.id = u.part_id where u.attribute_key = $1 and u.value = any($2::text[])', [def.key, [...wanted.keys()]])) {
      const r = wanted.get(t.value)!;
      if (r.partId === t.part) continue;
      const who = canSee(ctx.actor, t.area) ? [`das Bauteil ${t.number}`, `part ${t.number}`] : ['ein anderes Bauteil', 'another part'];
      notes.fail(r.row, moving.has(t.part) ? say(`${def.label.de}: „${t.value}“ wechselt in dieser Datei das Bauteil. Bitte erst beim alten Teil leeren und dann in einem zweiten Schritt vergeben.`, `${def.label.en ?? def.label.de}: “${t.value}” moves between parts in this file. Please clear it first and assign it in a second step.`)
        : say(`${def.label.de}: „${t.value}“ hat schon ${who[0]}.`, `${def.label.en ?? def.label.de}: “${t.value}” is already used by ${who[1]}.`), column(def.key));
    }
  }
}
