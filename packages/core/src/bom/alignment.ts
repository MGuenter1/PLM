// Abgleich zwischen Design-BOM und EBOM: laden, Vorschläge bilden, übernehmen, Abweichungen begründen
import type { Alignment, AlignmentRow, AlignmentTree, EbomOp } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { ProblemError, type Field } from '../problem.ts';
import { record } from '../record.ts';
import type { AlignmentService, Ctx, Db } from '../runtime.ts';
import { align, type AlignLine, type AlignResult, type Deviation } from './align.ts';
import { demandEditable, editSheets, writePaths, type EditOutcome, type SheetEdit } from './edit.ts';
import { ModelReader, modelStates, type Model } from './model.ts';
import { loadParts, loadSheets, push, rowsOf, type Line, type PartInfo, type Sheet } from './sheet.ts';

type ALine = Line & AlignLine;
type Unit = { code: string; dimension: string; factor: number };
interface Exception { id: number; revision: number; uid: string | null; path: string | null; deviation: Deviation; basis: Record<string, unknown>; reason: string; by: number; at: string }
/** Beide verglichenen Werte. Ändert sich einer, gilt eine Begründung nicht mehr. */
interface Basis { designPart: number | null; designCount: number; ebomPart: number | null; ebomQuantity: number | null; unit: string | null }
interface Judged extends AlignResult<ALine> { basis: Basis; exception?: Exception & { stale: boolean } }
interface Compared { sheet: Sheet; /** null = keine Design-BOM zum Vergleichen */ model: Model | null; rows: Judged[] }

const basisOf = (r: AlignResult<ALine>): Basis => ({ designPart: r.partId ?? null, designCount: r.places.length, ebomPart: r.line?.partId ?? null, ebomQuantity: r.line?.quantity ?? null, unit: r.line?.unit ?? null });
const sameBasis = (a: Basis, b: Record<string, unknown>) => (Object.keys(a) as (keyof Basis)[]).every(k => a[k] === (b[k] ?? null));
const split = (path: string) => path.split('/');

class Aligner {
  readonly reader: ModelReader;
  units: Map<string, Unit> = new Map();
  private readonly db: Db;
  constructor(db: Db) { this.db = db; this.reader = new ModelReader(db); }

  async compare(sheets: ReadonlyMap<number, Sheet>): Promise<Map<number, Compared>> {
    const ids = [...sheets.keys()];
    const [states, exceptions, units] = await Promise.all([
      modelStates(this.db, ids),
      this.db.query<Exception>(`select id, revision_id as revision, line_uid::text as uid, array_to_string(position_path, '/') as path, deviation, basis, reason, decided_by as by, decided_at as at from alignment_exception where revision_id = any($1::bigint[]) order by id desc`, [ids]),
      this.units.size ? [] : this.db.query<Unit>('select code, dimension, factor from unit'),
    ]);
    for (const u of units) this.units.set(u.code, u);
    const models = await this.reader.read(states), reasons = new Map<number, Exception[]>(), out = new Map<number, Compared>();
    for (const e of exceptions) push(reasons, e.revision, e);
    for (const sheet of sheets.values()) {
      const model = models.get(sheet.id) ?? null;
      if (!model || (!model.places.length && !sheet.lines.some(l => l.paths.length))) { out.set(sheet.id, { sheet, model: null, rows: [] }); continue; }
      const rows = align(sheet.lines.map((l): ALine => { const u = this.units.get(l.unit); return { ...l, pieces: u?.dimension === 'count' && l.quantity !== null && !l.asRequired ? l.quantity * u.factor : null }; }), model.places);
      out.set(sheet.id, { sheet, model, rows: this.judge(rows, reasons.get(sheet.id) ?? []) });
    }
    return out;
  }
  private judge(rows: AlignResult<ALine>[], exceptions: Exception[]): Judged[] {
    const byLine = new Map<string, Exception>(), byPath = new Map<string, Exception>();
    for (const e of exceptions) if (e.uid) { if (!byLine.has(e.uid)) byLine.set(e.uid, e); } else if (e.path && !byPath.has(e.path)) byPath.set(e.path, e);
    return rows.map(r => {
      const basis = basisOf(r), at = r.deviation === 'none' ? undefined : r.line ? byLine.get(r.line.uid) : byPath.size ? r.places.map(p => byPath.get(p.path)).find(Boolean) : undefined;
      return { ...r, basis, ...(at && { exception: { ...at, stale: at.deviation !== r.deviation || !sameBasis(basis, at.basis) } }) };
    });
  }
}

const isOpen = (r: Judged) => r.deviation !== 'none' && (!r.exception || r.exception.stale);
export function tally(items: Iterable<Compared>): Pick<Alignment, 'clean' | 'counts'> {
  const counts = { none: 0, only_design: 0, only_ebom: 0, quantity: 0, other_part: 0, excepted: 0, open: 0 };
  for (const { rows } of items) for (const r of rows) if (r.deviation === 'none') counts.none++; else if (isOpen(r)) { counts[r.deviation]++; counts.open++; } else counts.excepted++;
  return { clean: counts.open === 0, counts };
}

/** Kennung einer Zeile aus ihrem Inhalt: wer etwas übernimmt, übernimmt genau das, was er gesehen hat. */
function idOf(r: Judged): string {
  const text = JSON.stringify([r.deviation, r.basis, r.line?.asRequired, r.line?.paths.length, r.places.map(p => p.path)]);
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13); }
  return `${r.line?.uid ?? `neu-${r.partId ?? `m${r.places[0]!.designId}`}`}.${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}

/** Schritte, die eine Abweichung beseitigen. Leer, wenn es keinen sinnvollen Vorschlag gibt. */
function proposalOf(ctx: Ctx, r: Judged, parts: ReadonlyMap<number, PartInfo>, units: ReadonlyMap<string, Unit>): EbomOp[] {
  const { line, places } = r, part = parts.get(r.partId ?? 0), positionPaths = places.map(p => split(p.path));
  const usable = part !== undefined && canSee(ctx.actor, part.areaId) && part.mergedInto === null && part.usage !== 'blocked', seen = !line || canSee(ctx.actor, parts.get(line.partId)!.areaId);
  if (!seen) return [];
  switch (r.deviation) {
    case 'none': return [];
    // Meterware hat im Modell keine verlässliche Menge
    case 'only_design': return usable ? [{ op: 'add', partId: part.id, ...(units.get(part.baseUnit)?.dimension === 'count' ? { quantity: places.length / units.get(part.baseUnit)!.factor } : { asRequired: true }), unit: part.baseUnit, origin: 'design', positionPaths }] : [];
    case 'quantity': return [{ op: 'update', lineUid: line!.uid, quantity: places.length / units.get(line!.unit)!.factor, positionPaths }];
    case 'other_part': return usable ? [{ op: 'update', lineUid: line!.uid, partId: part.id, ...(line!.pieces !== null && line!.pieces !== places.length && { quantity: places.length / units.get(line!.unit)!.factor }), positionPaths }] : [];
    // Was von Hand kam und nie im Modell war, bleibt in der EBOM und wird als „ohne Geometrie“ geführt
    case 'only_ebom': return line!.origin === 'design' || line!.paths.length ? [{ op: 'remove', lineUid: line!.uid }] : [{ op: 'update', lineUid: line!.uid, geometryExpected: false }];
  }
}
const partIdsOf = (rows: Iterable<Judged>) => [...rows].flatMap(r => [...(r.line ? [r.line.partId] : []), ...(r.partId !== undefined ? [r.partId] : [])]);

/** Form des Vertrags. `brief` lässt übereinstimmende Zeilen weg, außer Positionen ohne Geometrie. */
async function present(ctx: Ctx, items: readonly Compared[], { reader, units }: Aligner, brief = false): Promise<Alignment[]> {
  const shown = items.map(c => ({ ...c, rows: brief ? c.rows.filter(r => r.deviation !== 'none' || !r.places.length) : c.rows })).filter(c => !brief || c.rows.length);
  const parts = await loadParts(ctx.db, shown.flatMap(c => partIdsOf(c.rows))), revisionOf = (r: Judged) => r.line!.frozen ?? parts.get(r.line!.partId)!.latest;
  const rows = await rowsOf(ctx, shown.flatMap(c => [c.sheet.id, ...c.rows.flatMap(r => [...(r.line ? [revisionOf(r)] : []), ...(r.partId !== undefined ? [parts.get(r.partId)!.latest] : [])])]));
  const nameOf = (designId: number, name: string) => canSee(ctx.actor, reader.designs.get(designId)!.areaId) ? name : '';
  return shown.map(c => ({
    revisionId: c.sheet.id, part: rows.get(c.sheet.id)!, version: c.sheet.version, designRevisionId: c.model?.id ?? null, ...tally([c]),
    ignored: (c.model?.ignored ?? []).map(i => ({ positionPath: split(i.path), name: nameOf(i.designId, i.name) })),
    rows: c.rows.map((r): AlignmentRow => ({
      rowId: idOf(r), deviation: r.deviation, positionPaths: r.places.map(p => split(p.path)), unassigned: r.unassigned.size ? r.places.flatMap((p, i) => r.unassigned.has(p.path) ? [i] : []) : [],
      designCount: r.places.length, ebomQuantity: r.line?.quantity ?? null, proposal: proposalOf(ctx, r, parts, units),
      ...(r.line && { lineUid: r.line.uid, findNo: r.line.findNo, unit: r.line.unit, ebomPart: rows.get(revisionOf(r))! }),
      ...(r.places.length && r.partId !== undefined && { designPart: rows.get(parts.get(r.partId)!.latest)! }),
      ...(r.places.length && !r.places[0]!.parts.length && { model: { designId: r.places[0]!.designId, name: nameOf(r.places[0]!.designId, reader.designs.get(r.places[0]!.designId)!.name) } }),
      ...(r.exception && { exception: { reason: r.exception.reason, decidedBy: r.exception.by, decidedAt: r.exception.at, stale: r.exception.stale } }),
    })),
  }));
}

export async function readAlignment(ctx: Ctx, sheet: Sheet): Promise<Alignment> {
  const aligner = new Aligner(ctx.db), found = await aligner.compare(new Map([[sheet.id, sheet]]));
  return (await present(ctx, [...found.values()], aligner))[0]!;
}

/** Baugruppen unter den genannten Teilen, die eine EBOM oder eine Design-BOM haben. Gesperrte Teile bleiben verborgen. */
async function assembliesBelow({ db, actor }: Ctx, partIds: Iterable<number>, frozen: Iterable<number>): Promise<number[]> {
  const rows = await db.query<{ id: number }>(
    `select r.id from (select latest_revision_id as id from part where id = any($1::bigint[]) union select unnest($2::bigint[])) r join part_revision x on x.id = r.id join part p on p.id = x.part_id
     where ($3::bigint[] is null or p.area_id = any($3::bigint[])) and (exists (select 1 from ebom_line l where l.revision_id = r.id) or exists (select 1 from revision_design rd join design_position d on d.parent_revision_id = rd.design_revision_id where rd.revision_id = r.id)) order by r.id`,
    [[...partIds], [...frozen], actor.visibleAreas === 'all' ? null : [...actor.visibleAreas]]);
  return rows.map(r => r.id);
}

/** Alle Baugruppen eines Produkts, über EBOM und Design-BOM zugleich erreicht: so taucht auch auf, was in der EBOM noch ganz fehlt. */
export async function readAlignmentTree(ctx: Ctx, root: Sheet): Promise<AlignmentTree> {
  const aligner = new Aligner(ctx.db), all: Compared[] = [], seen = new Set([root.id]), known = new Set<number>();
  for (let sheets = new Map([[root.id, root]]); sheets.size;) {
    const found = [...(await aligner.compare(sheets)).values()], parts = new Set<number>(), frozen = new Set<number>();
    all.push(...found);
    for (const c of found) {
      for (const l of c.sheet.lines) if (l.frozen !== null) frozen.add(l.frozen); else if (!known.has(l.partId)) parts.add(l.partId);
      for (const r of c.rows) if (r.partId !== undefined && !r.line && !known.has(r.partId)) parts.add(r.partId);
    }
    for (const p of parts) known.add(p);
    const next = parts.size || frozen.size ? (await assembliesBelow(ctx, parts, frozen)).filter(id => !seen.has(id)) : [];
    for (const id of next) seen.add(id);
    sheets = await loadSheets(ctx.db, next);
  }
  return { rootRevisionId: root.id, ...tally(all), assemblies: all.filter(c => c.model).length, items: await present(ctx, all, aligner, true) };
}

/** Übernimmt Vorschläge in einer oder mehreren Baugruppen. Passende Einbauorte der übrigen Positionen werden dabei gleich mit zugeordnet. */
export async function applyAlignment(ctx: Ctx, items: readonly { revisionId: number; rowIds: readonly string[] }[], { dryRun, path = () => 'rowIds' }: { dryRun?: boolean | undefined; path?: (item: number) => string } = {}): Promise<EditOutcome> {
  const ids = items.map(i => i.revisionId), sheets = await loadSheets(ctx.db, ids, { lock: true });
  demandEditable(ctx, sheets, ids);
  const aligner = new Aligner(ctx.db), found = await aligner.compare(sheets), parts = await loadParts(ctx.db, [...found.values()].flatMap(c => partIdsOf(c.rows))), fields: Field[] = [], edits: SheetEdit[] = [];
  for (const [i, item] of items.entries()) {
    const compared = found.get(item.revisionId)!, rows = new Map(compared.rows.map(r => [r.deviation === 'none' ? '' : idOf(r), r])), chosen = new Set(item.rowIds), ops: EbomOp[] = [];
    for (const [n, rowId] of item.rowIds.entries()) {
      const row = rows.get(rowId);
      if (!row) throw new ProblemError('conflict', { text: { de: 'Der Abgleich hat sich inzwischen geändert. Bitte noch einmal ansehen.', en: 'The comparison has changed in the meantime. Please review it again.' }, current: (await present(ctx, [compared], aligner))[0] });
      const proposal = proposalOf(ctx, row, parts, aligner.units);
      if (!proposal.length) fields.push({ path: `${path(i)}.${n}`, code: 'no_proposal', message: { de: 'Für diese Abweichung gibt es keinen Vorschlag.', en: 'There is no proposal for this deviation.' } });
      if (chosen.delete(rowId)) ops.push(...proposal);
    }
    for (const r of compared.rows) if (r.deviation === 'none' && r.line && moved(r) && canSee(ctx.actor, parts.get(r.line.partId)!.areaId)) ops.push({ op: 'update', lineUid: r.line.uid, positionPaths: r.places.map(p => split(p.path)) });
    edits.push({ revisionId: item.revisionId, ops });
  }
  if (fields.length) throw new ProblemError('validation', { fields });
  return editSheets(ctx, edits, { dryRun });
}
/** Stimmt die gespeicherte Zuordnung einer passenden Zeile nicht mehr mit den gefundenen Orten überein? */
const moved = (r: Judged) => r.unassigned.size > 0 || r.places.length !== r.line!.paths.length;

/** Begründet eine Abweichung oder nimmt die Begründung mit `null` zurück. */
export async function setException(ctx: Ctx, revisionId: number, rowId: string, reason: string | null): Promise<Alignment> {
  const { db, actor } = ctx, sheets = await loadSheets(db, [revisionId], { lock: true });
  demandEditable(ctx, sheets, [revisionId]);
  const sheet = sheets.get(revisionId)!, aligner = new Aligner(db), compared = (await aligner.compare(sheets)).get(revisionId)!, row = compared.rows.find(r => r.deviation !== 'none' && idOf(r) === rowId);
  if (!row) throw new ProblemError('conflict', { text: { de: 'Der Abgleich hat sich inzwischen geändert. Bitte noch einmal ansehen.', en: 'The comparison has changed in the meantime. Please review it again.' }, current: (await present(ctx, [compared], aligner))[0] });
  const text = reason?.trim() ?? null, uid = row.line?.uid ?? null, paths = row.places.map(p => p.path);
  if (text !== null && text.length < 3) throw new ProblemError('validation', { fields: [{ path: 'reason', code: 'min_length', message: { de: 'Mindestens 3 Zeichen.', en: 'At least 3 characters.' } }] });
  await db.query(`delete from alignment_exception where revision_id = $1 and case when $2::uuid is null then line_uid is null and array_to_string(position_path, '/') = any($3::text[]) else line_uid = $2::uuid end`, [revisionId, uid, paths]);
  if (text !== null) await db.query(`insert into alignment_exception (revision_id, line_uid, position_path, deviation, basis, reason, decided_by) values ($1, $2::uuid, string_to_array($3, '/')::uuid[], $4, $5::jsonb, $6, $7)`, [revisionId, uid, uid ? null : paths[0], row.deviation, JSON.stringify(row.basis), text, actor.id]);
  if (text !== null || row.exception) {
    await db.query('update part_revision set version = version + 1, updated_at = now() where id = $1', [revisionId]);
    await record(db, { actorId: actor.id, objectType: 'ebom', objectId: revisionId, partId: sheet.partId, action: text === null ? 'exception_removed' : 'exception_added', after: { ...(uid && { lineUid: uid, findNo: row.line!.findNo }), partId: row.line?.partId ?? row.partId ?? null, deviation: row.deviation }, ...(text !== null && { note: text }), requestId: ctx.requestId });
  }
  return readAlignment(ctx, (await loadSheets(db, [revisionId])).get(revisionId)!);
}

/** Hält gefundene Zuordnungen fest, bevor eine Stückliste gesperrt wird. Danach erkennt die nächste Revision getauschte Teile wieder. */
export async function storeMatches(db: Db, revisionIds: readonly number[], userId: number): Promise<void> {
  const found = await new Aligner(db).compare(await loadSheets(db, revisionIds));
  await writePaths(db, [...found.values()].flatMap(c => c.rows.filter(r => r.line && r.deviation !== 'other_part' && r.places.length && moved(r)).map(r => ({ revision: c.sheet.id, uid: r.line!.uid, paths: r.places.map(p => p.path) }))), userId);
}

/** Zahl der offenen Abweichungen je Revision. Revisionen ohne offene Abweichung fehlen. */
export async function openDeviations(db: Db, revisionIds: readonly number[]): Promise<Map<number, number>> {
  const found = await new Aligner(db).compare(await loadSheets(db, revisionIds));
  return new Map([...found].flatMap(([id, c]) => { const n = c.rows.filter(isOpen).length; return n ? [[id, n] as const] : []; }));
}
/** Stand des Abgleichs für die Freigabe, ohne Rücksicht auf die Sicht einzelner Benutzer */
export const alignmentService: AlignmentService = { async status(db, revisionId) { return tally((await new Aligner(db).compare(await loadSheets(db, [revisionId]))).values()); } };
