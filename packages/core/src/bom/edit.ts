// EBOM in Schritten bearbeiten: im Arbeitsspeicher anwenden, am Endstand prüfen, den Unterschied schreiben. Rückgängig und Protokoll entstehen aus demselben Unterschied.
import type { Attrs, Config, EbomOp, EbomEditManyResult, PartClass } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { applyPatch, checkPatch, lookup, normalizeAttrs, validateAttrs } from '../config/attributes.ts';
import { ProblemError, type Field, type Text } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Ctx, Db, RecordEntry } from '../runtime.ts';
import { loadParts, loadSheets, push, sees, toLines, type Line, type PartInfo, type Sheet } from './sheet.ts';

export interface SheetEdit { revisionId: number; /** fehlt = nicht auf gleichzeitige Änderungen prüfen */ version?: number | undefined; ops: readonly EbomOp[] }
export interface EditOptions { dryRun?: boolean | undefined; changeId?: number | undefined; note?: string | undefined; /** Stelle der Schritte in der Eingabe, für Fehler an Feldern */ path?: (edit: number) => string }
export interface EditOutcome extends EbomEditManyResult { sheets: Map<number, Sheet>; /** Version jeder Revision vor der Änderung */ was: Map<number, number> }
type Change = Partial<{ -readonly [K in keyof Line]: Line[K] }>;

const LINE_CLASS = '$line', lineConfigs = new WeakMap<object, Config>();
/** Attribute an Positionen gehören zu keiner Klasse: eine gedachte Klasse trägt sie alle, damit dieselben Regeln gelten. */
export function lineConfig(config: Config): Config {
  let hit = lineConfigs.get(config.attributes);
  if (!hit) {
    const attributes = config.attributes.filter(a => a.scope.includes('ebom_line'));
    const cls: PartClass = { key: LINE_CLASS, label: { de: 'Position' }, sort: 0, kind: 'component', selectable: false, numberScheme: 'x', revisionScheme: 'x', active: true, attributes: attributes.map(a => ({ attributeKey: a.key, sort: a.sort })) };
    lineConfigs.set(config.attributes, hit = { ...config, attributes, classes: [cls] });
  }
  return hit;
}

const samePaths = (a: Line, b: Line) => a.paths === b.paths || (a.paths.length === b.paths.length && a.paths.every(p => b.paths.includes(p)));
const sameSubs = (a: Line, b: Line) => a.substitutes === b.substitutes || (a.substitutes.length === b.substitutes.length && a.substitutes.every((s, i) => s === b.substitutes[i]));
const ownFields = ['partId', 'findNo', 'quantity', 'asRequired', 'unit', 'geometryExpected'] as const;
const sameAttrs = (a: Attrs, b: Attrs) => a === b || JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const split = (path: string) => path.split('/');
const fail = (path: string, code: string, de: string, en: string): Field => ({ path, code, message: { de, en } });

/** Wo eine verschobene Position herkommt oder hingegangen ist */
interface Spot { revisionId: number; uid: string }
/** Eine Stückliste in Arbeit. `lines` behält die Reihenfolge des Einfügens, `owner` nennt zu jedem Einbauort die Position. */
interface Work { sheet: Sheet; before: ReadonlyMap<string, Line>; lines: Map<string, Line>; owner: Map<string, string>; max: number; moved: Map<string, Spot>; arrived: Map<string, Spot> }

/** Angaben, die sich zwischen zwei Fassungen einer Position unterscheiden, als Schritte zurück zu `b` */
function backTo(uid: string, a: Line, b: Line): EbomOp[] {
  const set = Object.fromEntries([...new Set([...Object.keys(a.attrs), ...Object.keys(b.attrs)])].filter(k => JSON.stringify(a.attrs[k]) !== JSON.stringify(b.attrs[k])).map(k => [k, b.attrs[k] ?? null]));
  const back = { ...Object.fromEntries(ownFields.filter(f => a[f] !== b[f]).map(f => [f, b[f]])), ...(Object.keys(set).length && { set }), ...(!samePaths(a, b) && { positionPaths: b.paths.map(split) }) };
  return [...(Object.keys(back).length ? [{ op: 'update' as const, lineUid: uid, ...back }] : []), ...(sameSubs(a, b) ? [] : [{ op: 'substitutes' as const, lineUid: uid, partIds: [...b.substitutes] }])];
}

class Editor {
  readonly fields: Field[] = [];
  readonly works = new Map<number, Work>();
  readonly ctx: Ctx; readonly parts: ReadonlyMap<number, PartInfo>;
  /** Angefasste Positionen mit der Stelle in der Eingabe, geprüft wird am Schluss */
  private readonly touched = new Map<string, { work: Work; uid: string; path: string; checkPart: boolean }>();
  private readonly units: Map<string, Config['units'][number]>;
  constructor(ctx: Ctx, sheets: ReadonlyMap<number, Sheet>, parts: ReadonlyMap<number, PartInfo>) {
    this.ctx = ctx; this.parts = parts;
    this.units = new Map(ctx.config.units.map(u => [u.code, u]));
    for (const sheet of sheets.values()) {
      const before = new Map(sheet.lines.map(l => [l.uid, l]));
      this.works.set(sheet.id, { sheet, before, lines: new Map(before), owner: new Map(sheet.lines.flatMap(l => l.paths.map(p => [p, l.uid] as const))), max: sheet.lines.reduce((m, l) => Math.max(m, l.findNo), 0), moved: new Map(), arrived: new Map() });
    }
  }

  private mark(work: Work, uid: string, path: string, checkPart = false) { const key = `${work.sheet.id}|${uid}`; this.touched.set(key, { work, uid, path, checkPart: checkPart || (this.touched.get(key)?.checkPart ?? false) }); }
  private async find({ sheet, lines, before }: Work, uid: string, version: number | undefined, path: string): Promise<Line | undefined> {
    const at = lines.get(uid.toLowerCase());
    // Eine ältere Version stört nur, wenn sich genau diese Position seither geändert hat
    if (version !== undefined && version !== sheet.version && (!at || at.version > version || version > sheet.version)) throw new ProblemError('conflict', { current: { revisionId: sheet.id, version: sheet.version, lines: await toLines(this.ctx, { lines: [...before.values()] }) } });
    if (!at) { this.fields.push(fail(`${path}.lineUid`, 'unknown_line', 'Diese Position gibt es nicht mehr.', 'This item no longer exists.')); return undefined; }
    if (!sees(this.ctx.actor, this.parts.get(at.partId))) throw new ProblemError('forbidden', { text: { de: 'Diese Position gehört zu einem Bereich, den du nicht einsehen darfst.', en: 'This item belongs to an area you do not have access to.' } });
    return at;
  }
  private put(work: Work, line: Line): Line { work.lines.set(line.uid, line); work.max = Math.max(work.max, line.findNo); return line; }
  private take(work: Work, line: Line): void { work.lines.delete(line.uid); for (const p of line.paths) work.owner.delete(p); this.touched.delete(`${work.sheet.id}|${line.uid}`); }
  /** Ersetzt die Zuordnung einer Position. Ein Einbauort gehört höchstens zu einer Position und wird anderen weggenommen. */
  private assign(work: Work, line: Line, positionPaths: readonly (readonly string[])[]): Line {
    const paths = [...new Set(positionPaths.map(p => p.join('/').toLowerCase()))];
    for (const p of line.paths) work.owner.delete(p);
    for (const p of paths) {
      const other = work.lines.get(work.owner.get(p) ?? '');
      if (other) this.put(work, { ...other, paths: other.paths.filter(x => x !== p) });
      work.owner.set(p, line.uid);
    }
    return this.put(work, { ...line, paths });
  }
  private nextFindNo(work: Work): number { return Math.floor(work.max / 10) * 10 + 10; }

  async apply(work: Work, version: number | undefined, op: EbomOp, path: string): Promise<void> {
    switch (op.op) {
      case 'add': {
        const part = this.parts.get(op.partId), uid = op.lineUid?.toLowerCase() ?? crypto.randomUUID();
        if (work.lines.has(uid)) { this.fields.push(fail(`${path}.lineUid`, 'duplicate', 'Diese Position gibt es schon.', 'This item already exists.')); return; }
        const kind = lookup(this.ctx.config).classes.get(part?.classKey ?? '')?.kind, computed = lookup(this.ctx.config).defs;
        const given = Object.fromEntries(Object.entries(op.attrs ?? {}).filter(([k]) => computed.get(k)?.dataType !== 'computed'));   // rechnet sich beim Speichern neu
        const line = this.put(work, {
          id: 0, uid, findNo: op.findNo ?? this.nextFindNo(work), partId: op.partId, frozen: null, quantity: op.quantity ?? null, asRequired: op.asRequired ?? false, unit: op.unit ?? part?.baseUnit ?? '', origin: op.origin ?? 'manual',
          geometryExpected: op.geometryExpected ?? !(kind === 'consumable' || kind === 'software'), attrs: this.attrs({}, given, `${path}.attrs`), substitutes: [...new Set(op.substitutes ?? [])], paths: [], version: 0,
        });
        if (op.positionPaths) this.assign(work, line, op.positionPaths);
        return this.mark(work, uid, path, true);
      }
      case 'update': {
        const line = await this.find(work, op.lineUid, version, path);
        if (!line) return;
        const change: Change = {}, next = op.partId !== undefined ? this.parts.get(op.partId) : undefined;
        if (op.partId !== undefined && op.partId !== line.partId) {
          change.partId = op.partId; change.substitutes = line.substitutes.filter(s => s !== op.partId);
          if (next && this.units.get(next.baseUnit)?.dimension !== this.units.get(line.unit)?.dimension) change.unit = next.baseUnit;
        }
        if (op.quantity !== undefined) { change.quantity = op.quantity; if (op.quantity !== null) change.asRequired = false; }
        if (op.asRequired !== undefined) change.asRequired = op.asRequired;
        if (op.unit !== undefined) change.unit = op.unit;
        if (op.findNo !== undefined) change.findNo = op.findNo;
        if (op.geometryExpected !== undefined) change.geometryExpected = op.geometryExpected;
        if (op.set) change.attrs = this.attrs(line.attrs, op.set, `${path}.set`);
        const changed = this.put(work, { ...line, ...change });
        if (op.positionPaths) this.assign(work, changed, op.positionPaths);
        return this.mark(work, line.uid, path, change.partId !== undefined);
      }
      case 'remove': {
        const line = await this.find(work, op.lineUid, version, path);
        if (!line) return;
        this.take(work, line);
        const from = work.arrived.get(line.uid);
        if (from) { work.arrived.delete(line.uid); this.works.get(from.revisionId)!.moved.delete(from.uid); }
        return;
      }
      case 'substitutes': {
        const line = await this.find(work, op.lineUid, version, path);
        if (line) { this.put(work, { ...line, substitutes: [...new Set(op.partIds)] }); this.mark(work, line.uid, path); }
        return;
      }
      case 'renumber': {
        if (op.start < 1 || op.step < 1) { this.fields.push(fail(`${path}.${op.start < 1 ? 'start' : 'step'}`, 'min', 'Mindestens 1.', 'At least 1.')); return; }
        for (const [i, line] of [...work.lines.values()].sort((a, b) => a.findNo - b.findNo).entries()) {
          if (version !== undefined && line.version > version) await this.find(work, line.uid, version, path);
          if (line.findNo !== op.start + i * op.step) { this.put(work, { ...line, findNo: op.start + i * op.step }); this.mark(work, line.uid, path); }
        }
        work.max = [...work.lines.values()].reduce((m, l) => Math.max(m, l.findNo), 0);
        return;
      }
      case 'move': {
        const from = this.works.get(op.fromRevisionId ?? work.sheet.id), to = this.works.get(op.toRevisionId);
        if (!from || !to || (from !== work && to !== work)) { this.fields.push(fail(`${path}.toRevisionId`, 'unknown_revision', 'Eine Position lässt sich nur zwischen dieser und einer anderen Baugruppe verschieben.', 'An item can only be moved between this and another assembly.')); return; }
        const line = await this.find(from, op.lineUid, from === work ? version : undefined, path);
        if (!line) return;
        if (from === to) { if (op.findNo !== undefined) { this.put(from, { ...line, findNo: op.findNo }); this.mark(from, line.uid, path); } return; }
        this.take(from, line);
        // Herkunft über mehrere Schritte verfolgen, damit Rückgängig sie an ihren ersten Platz bringt
        const origin = from.arrived.get(line.uid) ?? (from.before.has(line.uid) ? { revisionId: from.sheet.id, uid: line.uid } : undefined);
        from.arrived.delete(line.uid);
        const home = origin?.revisionId === to.sheet.id && !to.lines.has(origin.uid) ? to.before.get(origin.uid) : undefined;
        // Einbauorte gelten ab der Baugruppe und lassen sich nicht mitnehmen. Eine Kopie derselben Position kann im Ziel schon stehen.
        const uid = home?.uid ?? (to.lines.has(line.uid) || to.before.has(line.uid) ? crypto.randomUUID() : line.uid);
        this.put(to, { ...line, id: home?.id ?? 0, uid, version: home?.version ?? 0, findNo: op.findNo ?? this.nextFindNo(to), paths: [] });
        if (home) to.moved.delete(home.uid); else if (origin) { this.works.get(origin.revisionId)!.moved.set(origin.uid, { revisionId: to.sheet.id, uid }); to.arrived.set(uid, origin); }
        return this.mark(to, uid, path, true);
      }
    }
  }

  private attrs(old: Attrs, patch: Record<string, Attrs[string] | null>, path: string): Attrs {
    if (!Object.keys(patch).length) return old;
    const config = lineConfig(this.ctx.config), next = normalizeAttrs(config, LINE_CLASS, applyPatch(old, patch));
    this.fields.push(...[...checkPatch(config, patch, this.ctx.actor.roles), ...validateAttrs(config, LINE_CLASS, next, 'in_work', { before: old })].map(f => ({ ...f, path: `${path}.${f.path}` })));
    return next;
  }

  /** Prüft den Endstand: Mengen, Einheiten, Teile und eindeutige Positionsnummern */
  check(): void {
    const { fields, parts, units, ctx } = this, numbers = new Map<Work, Map<number, number>>();
    const uses = (work: Work, findNo: number) => {
      let count = numbers.get(work);
      if (!count) { numbers.set(work, count = new Map()); for (const l of work.lines.values()) count.set(l.findNo, (count.get(l.findNo) ?? 0) + 1); }
      return count.get(findNo) ?? 0;
    };
    for (const { work, uid, path, checkPart } of this.touched.values()) {
      const at = work.lines.get(uid);
      if (!at) continue;
      const line = at.asRequired && at.quantity !== null ? this.put(work, { ...at, quantity: null }) : at, part = parts.get(line.partId);
      const usable = (id: number, field: string): boolean => {
        const p = parts.get(id), bad = (code: string, de: string, en: string) => { fields.push(fail(`${path}.${field}`, code, de, en)); return false; };
        if (!p || !canSee(ctx.actor, p.areaId)) return bad('unknown_part', 'Dieses Bauteil gibt es nicht.', 'This part does not exist.');
        if (p.mergedInto !== null) return bad('merged', `${p.number} wurde mit einem anderen Bauteil zusammengeführt.`, `${p.number} has been merged into another part.`);
        if (p.usage === 'blocked') return bad('blocked', `${p.number} ist für neue Stücklisten gesperrt.`, `${p.number} is blocked for new use.`);
        if (id === work.sheet.partId) throw new ProblemError('cycle');
        return true;
      };
      if (checkPart && !usable(line.partId, 'partId')) continue;
      line.substitutes.forEach((s, i) => {
        const field = line.id && !checkPart ? `partIds.${i}` : `substitutes.${i}`;
        if (s === line.partId) fields.push(fail(`${path}.${field}`, 'same_part', 'Das ist schon das Bauteil der Position.', 'This is already the part of this item.'));
        else if (!work.before.get(uid)?.substitutes.includes(s)) usable(s, field);
      });
      const own = units.get(line.unit), base = units.get(part!.baseUnit);
      if (!own || own.dimension !== base?.dimension) fields.push(fail(`${path}.unit`, 'unit', `Diese Einheit passt nicht. ${part!.number} wird in ${part!.baseUnit} geführt.`, `This unit does not fit. ${part!.number} is managed in ${part!.baseUnit}.`));
      if (!line.asRequired) {
        const q = line.quantity, bad = (code: string, de: string, en: string) => fields.push(fail(`${path}.quantity`, code, de, en));
        if (q === null) bad('required', 'Diese Angabe fehlt. Ohne Menge bitte „nach Bedarf“ wählen.', 'This value is missing. Choose “as required” if there is no quantity.');
        else if (!(q > 0)) bad('min', 'Die Menge muss größer als 0 sein.', 'The quantity must be greater than 0.');
        else if (q >= 1e10) bad('max', 'Diese Menge ist zu groß.', 'This quantity is too large.');
        else if (own?.dimension === 'count' && !Number.isInteger(q)) bad('decimals', 'Bitte eine ganze Zahl eingeben.', 'Please enter a whole number.');
        else if (Number(q.toFixed(4)) !== q) bad('decimals', 'Höchstens 4 Nachkommastellen.', 'At most 4 decimal places.');
      }
      if (line.findNo < 1 || line.findNo > 2_000_000_000) fields.push(fail(`${path}.findNo`, 'min', 'Die Positionsnummer muss größer als 0 sein.', 'The item number must be greater than 0.'));
      else if (uses(work, line.findNo) > 1) fields.push(fail(`${path}.findNo`, 'duplicate', `Die Positionsnummer ${line.findNo} ist schon vergeben.`, `Item number ${line.findNo} is already in use.`));
    }
    if (fields.length) throw new ProblemError('validation', { fields: fields.slice(0, 50) });
  }

  changes() {
    return [...this.works.values()].flatMap(work => {
      const { before, lines, sheet } = work, added = [...lines.values()].filter(l => !before.has(l.uid)), removed = [...before.values()].filter(l => !lines.has(l.uid));
      const changed = [...lines.values()].flatMap(after => { const b = before.get(after.uid); return b && b !== after && (ownFields.some(f => b[f] !== after[f]) || !sameAttrs(b.attrs, after.attrs) || !sameSubs(b, after) || !samePaths(b, after)) ? [{ before: b, after }] : []; });
      return added.length || removed.length || changed.length ? [{ sheet, work, added, removed, changed }] : [];
    });
  }

  /** Schritte, die aus dem jetzigen Stand einer Stückliste wieder den vorigen machen */
  undo(revisionId: number): EbomOp[] {
    const { before, lines, moved, arrived } = this.works.get(revisionId)!, ops: EbomOp[] = [];
    for (const uid of lines.keys()) if (!before.has(uid) && !arrived.has(uid)) ops.push({ op: 'remove', lineUid: uid });
    for (const b of before.values()) {
      const now = lines.get(b.uid), to = moved.get(b.uid);
      if (now) { if (now !== b) ops.push(...backTo(b.uid, now, b)); continue; }
      if (to) ops.push({ op: 'move', lineUid: to.uid, fromRevisionId: to.revisionId, toRevisionId: revisionId, findNo: b.findNo }, ...backTo(to.uid, { ...this.works.get(to.revisionId)!.lines.get(to.uid)!, findNo: b.findNo, paths: [] }, b));
      else ops.push({ op: 'add', lineUid: b.uid, partId: b.partId, ...(b.quantity !== null && { quantity: b.quantity }), asRequired: b.asRequired, unit: b.unit, findNo: b.findNo, attrs: b.attrs, origin: b.origin, geometryExpected: b.geometryExpected, ...(b.substitutes.length && { substitutes: [...b.substitutes] }), ...(b.paths.length && { positionPaths: b.paths.map(split) }) });
    }
    return ops;
  }
}
type Changes = ReturnType<Editor['changes']>;

/** Teile, die durch diese Änderung neu unter einer Baugruppe stehen, auch als Alternativteil */
const newChildren = ({ added, changed }: Changes[number]) => [...added.flatMap(l => [l.partId, ...l.substitutes]), ...changed.flatMap(({ before: b, after: a }) => [a.partId, ...a.substitutes].filter(p => p !== b.partId && !b.substitutes.includes(p)))];

/**
 * Hält gleichzeitige Änderungen auf, die zusammen einen Kreis ergäben. Die Baugruppe ist für andere als Unterteil gesperrt, solange sie selbst wächst.
 * Hat ein neues Unterteil schon eigene Positionen, kann der Kreis über mehrere Ebenen gehen: dann läuft nur eine solche Änderung zur Zeit.
 */
async function lockStructure(db: Db, changes: Changes): Promise<void> {
  const parents = [...new Set(changes.filter(c => newChildren(c).length).map(c => c.sheet.partId))], children = [...new Set(changes.flatMap(newChildren))];
  if (!children.length) return;
  const nested = await db.query('select 1 from ebom_line l join part_revision r on r.id = l.revision_id where r.part_id = any($1::bigint[]) limit 1', [children]);
  if (nested.length) await db.query('select pg_advisory_xact_lock(706001)');
  await db.query('select id from part where id = any($1::bigint[]) order by id for update', [parents]);
  await db.query('select id from part where id = any($1::bigint[]) order by id for key share', [children]);
}

/** Sucht nach dem Schreiben Kreise über neueste und freigegebene Revisionen. Alternativteile zählen mit, denn sie können verbaut werden. */
async function checkCycles(db: Db, changes: Changes, parts: ReadonlyMap<number, PartInfo>): Promise<void> {
  const grown = changes.filter(c => newChildren(c).length);
  if (!grown.length) return;
  const edges = await db.query<{ child: number; parent: number }>(
    `with recursive up(id) as (
       select unnest($1::bigint[])
       union select p.id from up cross join lateral (
         select revision_id from ebom_line where child_part_id = up.id union all select l.revision_id from ebom_substitute s join ebom_line l on l.id = s.line_id where s.part_id = up.id
       ) x join part_revision r on r.id = x.revision_id join part p on p.id = r.part_id and r.id in (p.latest_revision_id, p.released_revision_id))
     select distinct up.id as child, p.id as parent from up cross join lateral (
       select revision_id from ebom_line where child_part_id = up.id union all select l.revision_id from ebom_substitute s join ebom_line l on l.id = s.line_id where s.part_id = up.id
     ) x join part_revision r on r.id = x.revision_id join part p on p.id = r.part_id and r.id in (p.latest_revision_id, p.released_revision_id)`, [grown.map(c => c.sheet.partId)]);
  const above = new Map<number, number[]>();
  for (const e of edges) push(above, e.child, e.parent);
  for (const c of grown) {
    const wanted = new Set(newChildren(c)), seen = new Set<number>(), open = [c.sheet.partId];
    for (let id = open.pop(); id !== undefined; id = open.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (wanted.has(id)) { const child = parts.get(id)!; throw new ProblemError('cycle', { text: { de: `${child.number} enthält ${c.sheet.number} bereits. Eine Baugruppe kann sich nicht selbst enthalten.`, en: `${child.number} already contains ${c.sheet.number}. An assembly cannot contain itself.` } }); }
      open.push(...above.get(id) ?? []);
    }
  }
}

const brief = (l: Line) => ({ lineUid: l.uid, findNo: l.findNo, partId: l.partId, quantity: l.quantity, unit: l.unit, ...(l.asRequired && { asRequired: true }) });
function entriesOf(editor: Editor, changes: Changes, { changeId, note }: EditOptions): RecordEntry[] {
  const { actor, requestId } = editor.ctx, out: RecordEntry[] = [];
  for (const { sheet, work, added, removed, changed } of changes) {
    const add = (action: string, before: unknown, after: unknown) => out.push({ actorId: actor.id, objectType: 'ebom', objectId: sheet.id, partId: sheet.partId, action, before, after, requestId, ...(changeId !== undefined && { changeId }), ...(note !== undefined && { note }) });
    for (const l of removed) { const to = work.moved.get(l.uid); if (to) add('line_moved', { ...brief(l), revisionId: sheet.id }, { lineUid: to.uid, revisionId: to.revisionId }); else add('line_removed', brief(l), undefined); }
    for (const l of added) add('line_added', undefined, brief(l));
    for (const { before: b, after: a } of changed) {
      const parts = (l: Line) => ({ lineUid: l.uid, findNo: l.findNo, partId: l.partId, ...Object.fromEntries(ownFields.filter(f => a[f] !== b[f]).map(f => [f, l[f]])), ...(!sameAttrs(a.attrs, b.attrs) && { attrs: l.attrs }), ...(!sameSubs(a, b) && { substitutes: l.substitutes }), ...(!samePaths(a, b) && { positions: l.paths.length }) });
      add('line_changed', parts(b), parts(a));
    }
  }
  return out;
}

interface PathsOf { revision: number; uid: string; paths: readonly string[] }
/** Ersetzt die Zuordnung der genannten Positionen. `added` sind neue Positionen, dort gibt es nichts zu löschen. */
export async function writePaths(db: Db, changed: readonly PathsOf[], userId: number, added: readonly PathsOf[] = []): Promise<void> {
  if (changed.length) await db.query('delete from alignment a using jsonb_to_recordset($1::jsonb) as x(revision bigint, uid uuid) where a.revision_id = x.revision and a.line_uid = x.uid', [JSON.stringify(changed.map(({ revision, uid }) => ({ revision, uid })))]);
  const places = [...changed, ...added].flatMap(({ revision, uid, paths }) => paths.map(path => ({ revision, uid, path })));
  if (places.length) await db.query(`insert into alignment (revision_id, position_path, line_uid, created_by) select x.revision, string_to_array(x.path, '/')::uuid[], x.uid, $2 from jsonb_to_recordset($1::jsonb) as x(revision bigint, uid uuid, path text)`, [JSON.stringify(places), userId]);
}

async function write(db: Db, changes: Changes, userId: number): Promise<void> {
  const versions = new Map((await db.query<{ id: number; version: number }>('update part_revision set version = version + 1, updated_at = now() where id = any($1::bigint[]) returning id, version', [changes.map(c => c.sheet.id)])).map(r => [r.id, r.version]));
  for (const { sheet } of changes) sheet.version = versions.get(sheet.id)!;
  const gone = changes.flatMap(c => c.removed.map(l => l.id));
  if (gone.length) await db.query('delete from ebom_line where id = any($1::bigint[])', [gone]);
  const row = (sheet: Sheet, l: Line) => ({ id: l.id, revision: sheet.id, uid: l.uid, find: l.findNo, part: l.partId, quantity: l.quantity, required: l.asRequired, unit: l.unit, origin: l.origin, geometry: l.geometryExpected, attrs: l.attrs, version: sheet.version });
  const updated = changes.flatMap(c => c.changed.map(({ after }) => row(c.sheet, after))), added = changes.flatMap(c => c.added.map(l => row(c.sheet, l)));
  const columns = 'as x(id bigint, revision bigint, uid uuid, find int, part bigint, quantity numeric, required boolean, unit text, origin text, geometry boolean, attrs jsonb, version int)';
  if (updated.length) await db.query(`update ebom_line l set find_no = x.find, child_part_id = x.part, quantity = x.quantity, as_required = x.required, unit = x.unit, geometry_expected = x.geometry, attrs = x.attrs, version = x.version from jsonb_to_recordset($1::jsonb) ${columns} where l.id = x.id`, [JSON.stringify(updated)]);
  const fresh = added.length ? await db.query<{ id: number; revision: number; uid: string }>(
    `insert into ebom_line (revision_id, line_uid, find_no, child_part_id, quantity, as_required, unit, origin, geometry_expected, attrs, version)
     select x.revision, x.uid, x.find, x.part, x.quantity, x.required, x.unit, x.origin, x.geometry, x.attrs, x.version from jsonb_to_recordset($1::jsonb) ${columns} returning id, revision_id as revision, line_uid::text as uid`, [JSON.stringify(added)]) : [];
  const ids = new Map(fresh.map(r => [`${r.revision}|${r.uid}`, r.id])), idOf = (sheet: Sheet, l: Line) => l.id || ids.get(`${sheet.id}|${l.uid}`)!;

  const subs = changes.flatMap(c => [...c.added.filter(l => l.substitutes.length), ...c.changed.filter(({ before, after }) => !sameSubs(before, after)).map(x => x.after)].map(l => ({ id: idOf(c.sheet, l), parts: l.substitutes })));
  if (subs.length) {
    await db.query('delete from ebom_substitute where line_id = any($1::bigint[])', [subs.map(s => s.id)]);
    await db.query('insert into ebom_substitute (line_id, part_id, rank) select x.id, x.part, x.rank from jsonb_to_recordset($1::jsonb) as x(id bigint, part bigint, rank int)', [JSON.stringify(subs.flatMap(s => s.parts.map((part, i) => ({ id: s.id, part, rank: i + 1 }))))]);
  }
  await writePaths(db, changes.flatMap(c => c.changed.filter(({ before, after }) => !samePaths(before, after)).map(({ after }) => ({ revision: c.sheet.id, uid: after.uid, paths: after.paths }))), userId, changes.flatMap(c => c.added.map(l => ({ revision: c.sheet.id, uid: l.uid, paths: l.paths }))));
  // Der gespeicherte Stand, damit der Aufrufer ihn ausgeben kann, ohne neu zu lesen
  for (const { sheet, work, added, changed } of changes) { const news = new Set([...added, ...changed.map(x => x.after)]); sheet.lines = [...work.lines.values()].map(l => news.has(l) ? { ...l, id: idOf(sheet, l), version: sheet.version } : l).sort((a, b) => a.findNo - b.findNo); }
}

/** Bricht eine Transaktion ab und bringt das Ergebnis trotzdem heraus */
class DryRun extends Error { readonly value: unknown; constructor(value: unknown) { super('Vorschau'); this.value = value; } }
/** Führt eine Änderung wirklich aus und nimmt sie bei `dry` wieder zurück. So prüft die Vorschau genau das, was später passiert. */
export async function preview<T>(ctx: Ctx, dry: boolean | undefined, run: (ctx: Ctx) => Promise<T>): Promise<T> {
  if (!dry) return run(ctx);
  try { return await ctx.db.tx(async db => { throw new DryRun(await run({ ...ctx, db })); }); } catch (e) { if (e instanceof DryRun) return e.value as T; throw e; }
}

export const LOCKED: Text = { de: 'Diese Stückliste ist gesperrt. Für eine Änderung bitte eine neue Revision anlegen.', en: 'This parts list is locked. Please create a new revision to change it.' };
/** Prüft Sicht, Recht und Status für jede Baugruppe, die sich ändern soll. */
export function demandEditable(ctx: Ctx, sheets: ReadonlyMap<number, Sheet>, revisionIds: Iterable<number>): void {
  for (const id of revisionIds) {
    const s = sheets.get(id);
    if (!s || !canSee(ctx.actor, s.areaId)) throw new ProblemError('not_found');
    demand(ctx.actor, 'ebom.edit', s.areaId);
    if (!ctx.config.states.find(x => x.key === s.state)?.editable) throw new ProblemError('locked', { text: LOCKED });
  }
}

/** Ändert eine oder mehrere Stücklisten, ganz oder gar nicht. Muss in einer Transaktion laufen. */
export async function editSheets(ctx: Ctx, edits: readonly SheetEdit[], options: EditOptions = {}): Promise<EditOutcome> {
  if (options.dryRun) return preview(ctx, true, async c => { const out = await editSheets(c, edits, { ...options, dryRun: false }); return { ...out, edits: out.edits.map(e => ({ ...e, version: out.was.get(e.revisionId)! })) }; });
  const { db } = ctx, where = options.path ?? (() => 'ops');
  const ids = [...new Set(edits.flatMap(e => [e.revisionId, ...e.ops.flatMap(o => o.op === 'move' ? [o.fromRevisionId ?? e.revisionId, o.toRevisionId].filter(id => id > 0) : [])]))];
  const sheets = await loadSheets(db, ids, { lock: true });
  demandEditable(ctx, sheets, ids);
  const wanted = edits.flatMap(e => e.ops.flatMap(o => o.op === 'add' ? [o.partId, ...o.substitutes ?? []] : o.op === 'update' ? [o.partId ?? 0] : o.op === 'substitutes' ? o.partIds : []));
  const parts = await loadParts(db, [...[...sheets.values()].flatMap(s => s.lines.flatMap(l => [l.partId, ...l.substitutes])), ...wanted]);
  const editor = new Editor(ctx, sheets, parts), was = new Map(ids.map(id => [id, sheets.get(id)!.version]));
  for (const [i, e] of edits.entries()) for (const [n, op] of e.ops.entries()) await editor.apply(editor.works.get(e.revisionId)!, e.version, op, `${where(i)}.${n}`);
  editor.check();
  const changes = editor.changes();
  if (changes.length) {
    await lockStructure(db, changes);
    await write(db, changes, ctx.actor.id);
    await checkCycles(db, changes, parts);
    await recordAll(db, entriesOf(editor, changes, options));
  }
  // Erst die genannten Baugruppen in ihrer Reihenfolge, dann weitere, die ein Verschieben berührt hat
  return { sheets, was, edits: ids.map(id => ({ revisionId: id, version: sheets.get(id)!.version, undo: editor.undo(id) })) };
}
