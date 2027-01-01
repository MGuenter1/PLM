// Stückliste aus einer Tabelle abgleichen, ein- oder mehrstufig. Geschrieben wird über editSheets, also mit Kreisprüfung, Protokoll und Rückgängig.
import type { Attrs, AttrValue, EbomOp, TableImport, TableImportReport } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { editSheets, LOCKED, type EditOutcome } from '../bom/edit.ts';
import { loadParts, loadSheets, push, sees, type Line, type PartInfo, type Sheet as Bom } from '../bom/sheet.ts';
import { isEmpty, lookup, type AttrPatch } from '../config/attributes.ts';
import { ProblemError, type Text } from '../problem.ts';
import type { Ctx } from '../runtime.ts';
import { AS_REQUIRED, cellError, HIDDEN, loadNames, parse, readNumber, render, sameCell, tidy } from './cells.ts';
import { unitByText, type Sheet } from './columns.ts';
import { cellText } from './csv.ts';
import { Notes, type Counts } from './import-parts.ts';
import { isBlank, type Cell } from './table.ts';

type Sample = TableImportReport['samples'][number];
type Row = Sheet['rows'][number];
interface Item { row: Row; level: number; number: string; part: PartInfo | undefined; findNo: number | null; children: Item[] }
export interface EbomPlan { counts: Counts; print: unknown[]; run(): Promise<{ undo?: TableImportReport['undo'] }> }
const say = (de: string, en: string): Text => ({ de, en });
const REQUIRED = new Set([...Object.values(AS_REQUIRED), 'n. B.', 'n.B.', 'nB', 'AR', 'a/r'].map(tidy));
/** Namen der Fehlerfelder aus editSheets → Spalten */
const FIELD: Record<string, string> = { partId: '$number', quantity: '$quantity', unit: '$unit', findNo: '$findNo', substitutes: '$substitutes', partIds: '$substitutes' };

export async function planEbomImport(ctx: Ctx, sheet: Sheet, body: TableImport, file: string): Promise<EbomPlan> {
  const { config, actor, db } = ctx, { defs } = lookup(config), locale = config.me.locale, notes = new Notes(), { used, comma } = sheet, rootId = body.revisionId;
  if (rootId === undefined) throw new ProblemError('validation', { fields: [{ path: 'revisionId', code: 'required', message: say('Bitte die Baugruppe wählen.', 'Please choose the assembly.') }] });
  const column = (key: string) => used.get(key)?.header, cellOf = (r: Row, key: string): Cell => { const u = used.get(key); return u ? r.cells[u.at] ?? null : null; }, written = (r: Row, key: string) => cellText(cellOf(r, key), 'de').trim();
  const fail = (r: Row, key: string, de: string, en: string) => { notes.fail(r.row, say(de, en), column(key)); }, attrs = [...used.values()].filter(u => u.target.def);
  const root = (await loadSheets(db, [rootId])).get(rootId);
  if (!root || !canSee(actor, root.areaId)) throw new ProblemError('not_found');
  const empty: Counts = { created: 0, updated: 0, unchanged: 0, removed: 0, missing: 0, failed: 0, errors: [], warnings: [], samples: [] };
  if (!used.has('$number')) return { counts: empty, print: [], run: async () => ({}) };

  // Zeilen zu Baugruppen ordnen: eine Zeile gehört zur letzten davor, die eine Ebene höher steht
  const subs = (r: Row) => written(r, '$substitutes').split(/[;\n]/).map(s => s.trim()).filter(Boolean), numbers = [...new Set(sheet.rows.flatMap(r => [written(r, '$number'), ...subs(r)]).filter(Boolean))];
  const byNumber = new Map([...(await loadParts(db, (await db.query<{ id: number }>('select id from part where number = any($1::text[])', [numbers])).map(p => p.id))).values()].map(p => [p.number, p])), top: Item[] = [], stack: Item[] = [];
  for (const row of sheet.rows) {
    for (const u of used.values()) { const c = row.cells[u.at]; if (!u.target.def && typeof c === 'object' && c && 'error' in c) notes.fail(row.row, cellError(c.error), u.header); }
    const levelCell = cellOf(row, '$level'), level = used.has('$level') ? levelOf(levelCell) : 1, number = written(row, '$number'), findCell = cellOf(row, '$findNo'), findNo = isBlank(findCell) ? null : readNumber(findCell, comma);
    if (level === null || level > stack.length + 1) { fail(row, '$level', `Die Ebene „${cellText(levelCell, 'de')}“ passt nicht. Unter der vorigen Zeile geht es höchstens eine Ebene tiefer.`, `Level “${cellText(levelCell, 'en')}” does not fit. It can only be one level below the previous row.`); continue; }
    if (level === 0) { if (number && number !== root.number) fail(row, '$number', `Die Datei beschreibt ${number}, gewählt ist ${root.number}.`, `The file describes ${number}, but ${root.number} is selected.`); stack.length = 0; continue; }
    if (!isBlank(findCell) && (findNo === null || !Number.isInteger(findNo))) fail(row, '$findNo', `„${cellText(findCell, 'de')}“ ist keine Positionsnummer.`, `“${cellText(findCell, 'en')}” is not an item number.`);
    const part = byNumber.get(number), item: Item = { row, level, number, part: part && canSee(actor, part.areaId) ? part : undefined, findNo: findNo !== null && Number.isInteger(findNo) ? findNo : null, children: [] };
    stack.length = level - 1;
    (stack.at(-1)?.children ?? top).push(item);
    stack.push(item);
    if (number && number !== HIDDEN.de && number !== HIDDEN.en && !item.part) fail(row, '$number', /^\d+$/.test(number) ? `Das Bauteil ${number} gibt es nicht. Hat Excel vielleicht führende Nullen gestrichen?` : `Das Bauteil „${number}“ gibt es nicht.`, `Part “${number}” does not exist.`);
  }

  // Jede Baugruppe einmal. Steht sie mehrmals in der Datei, muss überall dasselbe stehen.
  const groups = new Map<number, { items: Item[]; text: string }>([[rootId, { items: top, text: '' }]]);
  const textOf = (items: Item[]) => JSON.stringify(items.map(i => [...used.values()].filter(u => u.target.key !== '$level').map(u => cellText(i.row.cells[u.at] ?? null, 'de').trim())));
  const collect = (items: Item[]) => { for (const i of items) {
    if (!i.children.length) continue;
    if (i.part) {
      const text = textOf(i.children), known = groups.get(i.part.latest);
      if (!known) groups.set(i.part.latest, { items: i.children, text }); else if (known.text !== text) { fail(i.row, '$number', `${i.number} steht mehrmals in der Datei, aber mit verschiedenen Positionen darunter.`, `${i.number} appears several times in the file with different items below it.`); continue; } else continue;
    }
    collect(i.children);
  } };
  collect(top);
  const sheets = await loadSheets(db, [...groups.keys()], { lock: !body.dryRun }), all = [...sheets.values()], parts = await loadParts(db, [...all.flatMap(s => s.lines.flatMap(l => [l.partId, ...l.substitutes])), ...[...byNumber.values()].map(p => p.id)]);
  const texts = new Map(attrs.filter(u => u.target.def!.dataType === 'reference').map(u => [u.target.key, sheet.rows.map(r => cellText(r.cells[u.at] ?? null, 'de')).filter(Boolean)]));
  const names = await loadNames(ctx, attrs.map(u => u.target.def!), all.flatMap(s => s.lines.map(l => l.attrs)), texts), partNames = new Map((await db.query<{ id: number; name: string }>('select r.part_id as id, r.name from part p join part_revision r on r.id = p.latest_revision_id where p.id = any($1::bigint[])', [[...parts.keys()]])).map(r => [r.id, r.name]));

  const edits: { revisionId: number; version: number; ops: EbomOp[]; rows: number[] }[] = [], samples: Sample[] = [], counts = { ...empty };
  for (const [revisionId, { items }] of groups) {
    const bom = sheets.get(revisionId);
    if (bom) planSheet(bom, items);
  }

  function planSheet(bom: Bom, items: Item[]): void {
    const ops: EbomOp[] = [], rows: number[] = [], open = new Set(bom.lines.filter(l => sees(actor, parts.get(l.partId)))), pairs = new Map<Item, Line>(), shown = new Set(bom.lines.filter(l => !open.has(l)).map(l => l.findNo));
    const real = items.filter(i => {
      // Gesperrte Positionen stehen in einer Ausgabe ohne Nummer und bleiben beim Einlesen unberührt
      if (!i.part && (!i.number || i.number === HIDDEN.de || i.number === HIDDEN.en)) { if (i.findNo !== null && shown.has(i.findNo)) counts.unchanged++; else fail(i.row, '$number', 'Die Nummer des Bauteils fehlt.', 'The part number is missing.'); return false; }
      return i.part !== undefined;
    });
    const step = (find: (i: Item) => Line | undefined) => { for (const i of real) if (!pairs.has(i)) { const l = find(i); if (l) { pairs.set(i, l); open.delete(l); } } };
    const key = (findNo: number, partId: number) => `${findNo}|${partId}`, both = new Map([...open].map(l => [key(l.findNo, l.partId), l])), byFind = new Map([...open].map(l => [l.findNo, l]));
    step(i => i.findNo === null ? undefined : take(both.get(key(i.findNo, i.part!.id))));
    const byPart = new Map<number, Line[]>();
    for (const l of open) push(byPart, l.partId, l);
    step(i => take(byPart.get(i.part!.id)?.shift()));
    step(i => i.findNo === null ? undefined : take(byFind.get(i.findNo)));
    function take(l: Line | undefined) { return l && open.has(l) ? l : undefined; }

    const editable = config.states.find(s => s.key === bom.state)?.editable, allowed = actor.can('ebom.edit', bom.areaId), add = (row: number, op: EbomOp) => { ops.push(op); rows.push(row); };
    for (const i of real) {
      const r = i.row, line = pairs.get(i), before: Sample['before'] = {}, after: Sample['after'] = {}, was = ops.length, bad = notes.failed.size;
      const change = (k: string, a: AttrValue | null, b: AttrValue | null) => { before[k] = a; after[k] = b; };
      // Menge
      const q = cellOf(r, '$quantity'), required = typeof q === 'string' && REQUIRED.has(tidy(q)), quantity = isBlank(q) || required ? null : readNumber(q, comma);
      if (!isBlank(q) && !required && quantity === null && !(typeof q === 'object' && q && 'error' in q)) fail(r, '$quantity', `„${cellText(q, 'de')}“ ist keine eindeutige Menge. Möglich sind eine Zahl ohne Tausenderpunkt oder „nach Bedarf“.`, `“${cellText(q, 'en')}” is not a clear quantity. Use a number or “as required”.`);
      const unitText = written(r, '$unit'), unit = unitText ? unitByText(config, unitText)?.code : undefined;
      if (unitText && !unit) fail(r, '$unit', `Die Einheit „${unitText}“ gibt es nicht.`, `The unit “${unitText}” does not exist.`);
      // Alternativteile
      const wanted = subs(r), had = line?.substitutes ?? [], shownSubs = had.map(s => sees(actor, parts.get(s)) ? parts.get(s)!.number : HIDDEN[locale]);
      let substitutes: number[] | undefined;
      if (used.has('$substitutes') && (wanted.length || (body.clearEmpty && had.length)) && wanted.join('|') !== shownSubs.join('|')) {
        if (shownSubs.includes(HIDDEN[locale])) fail(r, '$substitutes', 'Hier ist ein Alternativteil eingetragen, das für dich nicht einsehbar ist. Die Liste lässt sich deshalb nicht ändern.', 'One of the substitutes is not accessible to you, so this list cannot be changed.');
        const ids = wanted.map(n => { const p = byNumber.get(n); if (p && canSee(actor, p.areaId)) return p.id; fail(r, '$substitutes', `Das Bauteil „${n}“ gibt es nicht.`, `Part “${n}” does not exist.`); return 0; });
        substitutes = [...new Set(ids)];
      }
      // Angaben an der Position
      const set: AttrPatch = {};
      for (const u of attrs) {
        const def = u.target.def!, cell = r.cells[u.at] ?? null, old = line && Object.hasOwn(line.attrs, def.key) ? line.attrs[def.key]! : null;
        if (isBlank(cell)) { if (body.clearEmpty && old !== null) set[def.key] = null; continue; }
        if (old !== null && !u.unit && sameCell(cell, render(config, def, old, locale, names), comma)) continue;
        const out = parse(config, def, cell, { comma, unit: u.unit, names });
        if ('error' in out) notes.fail(r.row, out.error, u.header); else if (JSON.stringify(out.value) !== JSON.stringify(old)) { set[def.key] = out.value; if (out.rounded) notes.warn(r.row, say('Der Wert wird auf die vorgesehenen Nachkommastellen gerundet.', 'The value will be rounded to the configured decimal places.'), u.header); }
      }
      if (notes.failed.size > bad || notes.failed.has(r.row)) continue;
      if (!line) {
        const given = Object.fromEntries(Object.entries(set).filter(([, v]) => !isEmpty(v))) as Attrs;
        add(r.row, { op: 'add', partId: i.part!.id, ...(i.findNo !== null && { findNo: i.findNo }), ...(quantity !== null && { quantity }), ...(required && { asRequired: true }), ...(unit && { unit }), ...(Object.keys(given).length && { attrs: given }), ...(substitutes?.length && { substitutes }) });
        Object.assign(after, { ...(i.findNo !== null && { $findNo: i.findNo }), $quantity: required ? AS_REQUIRED[locale] : quantity, ...(unit && { $unit: unit }), ...given });
      } else {
        const op: Extract<EbomOp, { op: 'update' }> = { op: 'update', lineUid: line.uid };
        if (line.partId !== i.part!.id) { op.partId = i.part!.id; change('$number', parts.get(line.partId)!.number, i.number); }
        if (i.findNo !== null && i.findNo !== line.findNo) { op.findNo = i.findNo; change('$findNo', line.findNo, i.findNo); }
        const old = line.asRequired ? AS_REQUIRED[locale] : line.quantity;
        if (required && !line.asRequired) { op.asRequired = true; op.quantity = null; change('$quantity', old, AS_REQUIRED[locale]); } else if (quantity !== null && (line.asRequired || quantity !== line.quantity)) { op.quantity = quantity; change('$quantity', old, quantity); }
        if (unit && unit !== line.unit) { op.unit = unit; change('$unit', line.unit, unit); }
        if (Object.keys(set).length) { op.set = set; for (const [k, v] of Object.entries(set)) change(k, Object.hasOwn(line.attrs, k) ? line.attrs[k]! : null, v); }
        if (Object.keys(op).length > 2) add(r.row, op);
        if (substitutes) { add(r.row, { op: 'substitutes', lineUid: line.uid, partIds: substitutes }); change('$substitutes', shownSubs.join('; ') || null, wanted.join('; ') || null); }
      }
      if (ops.length === was) { counts.unchanged++; continue; }
      if (line) counts.updated++; else counts.created++;
      samples.push({ row: r.row, action: line ? 'updated' : 'created', number: i.number, name: partNames.get(i.part!.id) ?? '', before, after });
    }
    // Was die Datei nicht nennt
    if (body.removeMissing) for (const l of open) { ops.push({ op: 'remove', lineUid: l.uid }); rows.push(0); counts.removed++; samples.push({ row: 0, action: 'removed', number: parts.get(l.partId)!.number, name: partNames.get(l.partId) ?? '', before: { $findNo: l.findNo, $quantity: l.asRequired ? AS_REQUIRED[locale] : l.quantity, $unit: l.unit }, after: {} }); } else counts.missing += open.size;
    if (!ops.length) return;
    if (!allowed || !editable) { const row = rows.find(Boolean) ?? 0; notes.fail(row, allowed ? say(`${bom.number}: ${LOCKED.de}`, `${bom.number}: ${LOCKED.en}`) : say(`Die Stückliste von ${bom.number} darfst du nicht ändern.`, `You are not allowed to change the parts list of ${bom.number}.`), column('$number')); return; }
    edits.push({ revisionId: bom.id, version: bom.version, ops, rows });
  }

  /** Meldungen aus dem Bearbeiten der Stückliste an ihre Zeile bringen */
  const place = (error: unknown): boolean => {
    if (!(error instanceof ProblemError) || !['validation', 'cycle', 'duplicate', 'locked', 'forbidden'].includes(error.code)) return false;
    for (const f of error.fields ?? []) { const m = /^(\d+)\.(\d+)(?:\.([^.]+)(?:\.(.+))?)?$/.exec(f.path), row = m ? edits[Number(m[1])]?.rows[Number(m[2])] ?? 0 : 0, k = m?.[3] === 'attrs' || m?.[3] === 'set' ? m[4] : m?.[3]; notes.fail(row, f.message, k ? column(FIELD[k] ?? k) : undefined); }
    if (!error.fields?.length) notes.fail(0, error.text);
    return true;
  };
  const options = { note: `Eingelesen aus ${file}`, path: String }, write = (dryRun: boolean): Promise<EditOutcome> => editSheets(ctx, edits.map(({ revisionId, version, ops }) => ({ revisionId, version, ops })), { ...options, dryRun });
  if (body.dryRun && !notes.errors.length && edits.length) try { await write(true); } catch (error) { if (!place(error)) throw error; }
  const seen = (k: string) => { const d = defs.get(k); return !d?.readRoles?.length || d.readRoles.some(x => actor.roles.has(x)); }, clean = (v: Sample['before']) => Object.fromEntries(Object.entries(v).filter(([k]) => seen(k)));
  return {
    counts: { ...counts, failed: notes.failed.size, errors: notes.errors.sort((a, b) => a.row - b.row), warnings: notes.warnings, samples: samples.slice(0, 200).map(s => ({ ...s, before: clean(s.before), after: clean(s.after) })) },
    print: edits.map(({ revisionId, version, ops }) => [revisionId, version, ops]),
    async run() {
      if (!edits.length) return {};
      const out = await write(false);
      return { undo: out.edits.filter(e => e.undo.length).map(e => ({ revisionId: e.revisionId, version: e.version, ops: e.undo })) };
    },
  };
}

/** „2“, „..2“ oder „1.2.3“ nicht: eine Gliederungsnummer wie 1.2.3 ist keine Ebene */
function levelOf(cell: Cell): number | null {
  if (typeof cell === 'number') return Number.isInteger(cell) && cell >= 0 ? cell : null;
  const m = typeof cell === 'string' ? /^[.\s\-+]*(\d{1,2})$/.exec(cell.trim()) : null;
  return m ? Number(m[1]) : null;
}
