// Der gesamte Bestand im Arbeitsspeicher: je Revision eine Zeile, je Merkmal eine Spalte, dazu alle EBOM-Zeilen.
// Teile, Revisionen und EBOM-Zeilen haben einen festen Platz („slot“), alle Verweise laufen darüber.
import type { Attrs, AttrValue, Config, PartRow } from '@plm/contracts';
import { goalOf, missingFor } from '../config/attributes.ts';
import { Column, grown, IdMap } from './dictionary.ts';
import { sortKey } from './fold.ts';
import { dayText, kindsOf, NAMES, OLD_NUMBERS, THUMBNAIL } from './kinds.ts';

/** Spaltenweise, eine Zeile je Revision, sortiert nach Teil und laufender Nummer. Tage zählen ab dem 1. Januar 1970. */
export interface Heads {
  part: number[]; number: string[]; cls: string[]; area: number[]; usage: string[]; unit: string[]; latest: (number | null)[]; released: (number | null)[]; merged: (number | null)[];
  id: number[]; code: string[]; state: PartRow['state'][]; name: string[]; names: (Record<string, string> | null)[]; attrs: Attrs[]; author: number[]; updated: number[];
  day: (number | null)[]; valid: (number | null)[]; withdrawn: (number | null)[]; change: boolean[]; thumbnail: (string | null)[]; geometry: boolean[];
}
/** Spaltenweise, sortiert nach Revision und Positionsnummer */
export interface Lines { rev: number[]; id: number[]; find: number[]; child: number[]; frozen: number[]; qty: (number | null)[]; unit: string[] }
export interface Loaded { heads: Heads; lines: Lines }

export const NONE = -1, NO_DAY = 0x7fffffff;
const OPEN = new Set(['in_work', 'in_review']);

export class Store {
  readonly config: Config;
  readonly columns: Map<string, Column>;
  // ---------- Teile ----------
  parts = 0; readonly partSlots = new IdMap();
  partId = new Uint32Array(0); latest = new Int32Array(0); released = new Int32Array(0); firstRevision = new Int32Array(0); merged = new Uint32Array(0);
  /** Erste EBOM-Zeile, die dieses Teil verwendet, weiter mit `nextUse` */
  firstUse = new Int32Array(0);
  /** Zeilen in jeweils neuesten Revisionen, die dieses Teil verwenden */
  uses = new Int32Array(0);
  /** 1, solange die Datenbank das Teil kennt */
  alive = new Uint8Array(0);
  baseUnit: string[] = [];
  private readonly orderKeys: string[] = []; private order = new Uint32Array(0); private readonly moved = new Set<number>();
  private readonly absorbed = new Map<number, Set<number>>();
  // ---------- Revisionen ----------
  revisions = 0; readonly revisionSlots = new IdMap(); private readonly free: number[] = [];
  revisionId = new Uint32Array(0); partOf = new Int32Array(0); nextRevision = new Int32Array(0); updated = new Float64Array(0);
  releasedDay = new Int32Array(0); validDay = new Int32Array(0); withdrawnDay = new Int32Array(0); lineStart = new Int32Array(0); lineCount = new Int32Array(0);
  /** Fehlende Pflichtangaben ohne Unterteile, NONE = Stand ist nicht mehr offen */
  private openAttributes = new Int32Array(0);
  // ---------- EBOM-Zeilen ----------
  lines = 0; private lostLines = 0;
  lineId = new Float64Array(0); lineFind = new Int32Array(0); lineChild = new Int32Array(0); lineFrozen = new Uint32Array(0); lineQuantity = new Float64Array(0); lineUnit = new Uint16Array(0); lineParent = new Int32Array(0); nextUse = new Int32Array(0); private previousUse = new Int32Array(0);
  readonly units: string[] = []; private readonly unitCodes = new Map<string, number>();
  private views: Record<'latest' | 'released', Uint32Array | null> = { latest: null, released: null };

  constructor(config: Config) { this.config = config; this.columns = new Map([...kindsOf(config)].map(([key, kind]) => [key, new Column(kind, 0)])); }

  get revisionCount(): number { return this.revisions - this.free.length; }
  get liveLines(): number { return this.lines - this.lostLines; }
  /** Alle Teile, die der Speicher für vorhanden hält */
  partIds(): number[] { const out: number[] = []; for (let p = 0; p < this.parts; p++) if (this.alive[p]) out.push(this.partId[p]!); return out; }
  column(key: string): Column { return this.columns.get(key)!; }
  /** Wert für die Ausgabe: Tage als Text, sonst wie gespeichert */
  value(slot: number, key: string): AttrValue | undefined { return this.columns.get(key)?.get(slot); }

  // ---------- Platz schaffen ----------
  private reserveParts(n: number): void {
    if (n <= this.partId.length) return;
    const size = Math.max(n, Math.ceil(this.partId.length * 1.5), 256);
    this.partId = grown(this.partId, size); this.latest = grown(this.latest, size); this.released = grown(this.released, size); this.firstRevision = grown(this.firstRevision, size); this.merged = grown(this.merged, size); this.firstUse = grown(this.firstUse, size); this.uses = grown(this.uses, size); this.alive = grown(this.alive, size);
  }
  private reserveRevisions(n: number): void {
    if (n <= this.revisionId.length) return;
    const size = Math.max(n, Math.ceil(this.revisionId.length * 1.5), 256);
    this.revisionId = grown(this.revisionId, size); this.partOf = grown(this.partOf, size); this.nextRevision = grown(this.nextRevision, size); this.updated = grown(this.updated, size); this.releasedDay = grown(this.releasedDay, size); this.validDay = grown(this.validDay, size); this.withdrawnDay = grown(this.withdrawnDay, size); this.lineStart = grown(this.lineStart, size); this.lineCount = grown(this.lineCount, size); this.openAttributes = grown(this.openAttributes, size);
    for (const c of this.columns.values()) c.grow(size);
  }
  private reserveLines(n: number): void {
    if (n <= this.lineId.length) return;
    const size = Math.max(n, Math.ceil(this.lineId.length * 1.5), 1024);
    this.lineId = grown(this.lineId, size); this.lineFind = grown(this.lineFind, size); this.lineChild = grown(this.lineChild, size); this.lineFrozen = grown(this.lineFrozen, size); this.lineQuantity = grown(this.lineQuantity, size); this.lineUnit = grown(this.lineUnit, size); this.lineParent = grown(this.lineParent, size); this.nextUse = grown(this.nextUse, size); this.previousUse = grown(this.previousUse, size);
  }
  /** Vor dem ersten Einlesen, damit die Felder nicht mehrmals wachsen */
  reserve(parts: number, revisions: number, lines: number): void { this.reserveParts(parts); this.reserveRevisions(revisions); this.reserveLines(lines); }

  /** Platz eines Teils. Eine EBOM kann ein Teil nennen, das erst später eingelesen wird. */
  private partSlot(id: number): number {
    let slot = this.partSlots.get(id);
    if (slot < 0) { slot = this.parts++; this.reserveParts(this.parts); this.partSlots.set(id, slot); this.partId[slot] = id; this.latest[slot] = this.released[slot] = this.firstRevision[slot] = this.firstUse[slot] = NONE; this.baseUnit.push(''); this.orderKeys.push(''); }
    return slot;
  }
  private unit(text: string): number { let code = this.unitCodes.get(text); if (code === undefined) { code = this.units.push(text) - 1; this.unitCodes.set(text, code); } return code; }

  // ---------- Schreiben ----------
  /** Ersetzt genau diese Teile. Was die Datenbank nicht mehr kennt, verschwindet. */
  apply(ids: Iterable<number>, { heads, lines }: Loaded): void {
    const rest = new Set(ids), linesOf = new Map<number, [from: number, to: number]>(), recount = new Set<number>(), absorbers = new Set<number>();
    for (let from = 0; from < lines.rev.length;) { let to = from + 1; while (to < lines.rev.length && lines.rev[to] === lines.rev[from]) to++; linesOf.set(lines.rev[from]!, [from, to]); from = to; }
    for (let from = 0; from < heads.part.length;) {
      let to = from + 1;
      while (to < heads.part.length && heads.part[to] === heads.part[from]) to++;
      rest.delete(heads.part[from]!);
      this.putPart(heads, from, to, lines, linesOf, recount, absorbers);
      from = to;
    }
    for (const id of rest) if (this.partSlots.get(id) >= 0) this.putPart(null, 0, 0, lines, linesOf, recount, absorbers, this.partSlots.get(id));
    for (const slot of recount) this.countMissing(slot);
    for (const id of absorbers) this.showAbsorbed(id);
    if (this.lostLines > 10_000 && this.lostLines > this.lines / 3) this.compactLines();
    this.views = { latest: null, released: null };
  }

  private putPart(h: Heads | null, from: number, to: number, lines: Lines, linesOf: Map<number, [number, number]>, recount: Set<number>, absorbers: Set<number>, slot = this.partSlot(h!.part[from]!)): void {
    const id = this.partId[slot]!, before = new Set<number>(), wasReleased = this.released[slot] !== NONE;
    this.countUses(slot, -1);
    for (let r = this.firstRevision[slot]!; r !== NONE; r = this.nextRevision[r]!) before.add(r);
    this.firstRevision[slot] = NONE;
    let last = NONE;
    for (let i = from; h && i < to; i++) {
      let r = this.revisionSlots.get(h.id[i]!);
      const known = r >= 0;
      if (!known) { r = this.free.pop() ?? this.revisions++; this.reserveRevisions(this.revisions); this.revisionSlots.set(h.id[i]!, r); this.revisionId[r] = h.id[i]!; this.lineCount[r] = 0; }
      else before.delete(r);
      if (last === NONE) this.firstRevision[slot] = r; else this.nextRevision[last] = r;
      this.nextRevision[r] = NONE; last = r;
      this.putRevision(r, slot, h, i, known);
      this.putLines(r, lines, linesOf.get(h.id[i]!));
      recount.add(r);
    }
    for (const r of before) { this.putLines(r, lines, undefined); this.revisionSlots.delete(this.revisionId[r]!); this.revisionId[r] = 0; this.free.push(r); for (const c of this.columns.values()) c.codes[r] = 0; }

    const at = (revision: number | null | undefined) => revision ? this.revisionSlots.get(revision) : NONE;
    this.latest[slot] = h ? at(h.latest[from]) : NONE; this.released[slot] = h ? at(h.released[from]) : NONE; this.alive[slot] = h ? 1 : 0;
    this.countUses(slot, 1);
    this.showUsed(slot);
    const key = h ? sortKey(h.number[from]!) : '';
    if (key !== this.orderKeys[slot]) { this.orderKeys[slot] = key; this.moved.add(slot); }
    this.baseUnit[slot] = h ? h.unit[from]! : '';
    const target = h?.merged[from] ?? 0, old = this.merged[slot]!;
    if (old !== target) { this.absorbed.get(old)?.delete(id); if (target) (this.absorbed.get(target) ?? this.absorbed.set(target, new Set()).get(target)!).add(id); this.merged[slot] = target; }
    for (const start of [id, old]) for (let part = start, n = 0; part && n < 20; part = this.merged[this.partSlots.get(part)] ?? 0, n++) if (this.absorbed.has(part)) absorbers.add(part);
    // Wird ein Unterteil zum ersten Mal freigegeben, fehlt jeder offenen Baugruppe darüber eine Angabe weniger
    if (wasReleased !== (this.released[slot] !== NONE)) for (let l = this.firstUse[slot]!; l !== NONE; l = this.nextUse[l]!) recount.add(this.lineParent[l]!);
  }

  private putRevision(r: number, part: number, h: Heads, i: number, known: boolean): void {
    const set = (key: string, value: AttrValue) => this.columns.get(key)!.set(r, value), attrs = h.attrs[i]!, state = h.state[i]!, goal = goalOf(state);
    if (known) for (const c of this.columns.values()) c.codes[r] = 0;
    this.partOf[r] = part; this.updated[r] = h.updated[i]!; this.releasedDay[r] = h.day[i] ?? NO_DAY; this.validDay[r] = h.valid[i] ?? NO_DAY; this.withdrawnDay[r] = h.withdrawn[i] ?? NO_DAY;
    this.openAttributes[r] = goal && OPEN.has(state) ? missingFor(this.config, { classKey: h.cls[i]!, attrs }, goal).length : NONE;
    set('$class', h.cls[i]!); set('$state', state); set('$area', h.area[i]!); set('$usage', h.usage[i]!); set('$revision', h.code[i]!); set('$number', h.number[i]!); set('$name', h.name[i]!);
    set('$updated_at', dayText(Math.floor(h.updated[i]! / 86_400_000))); set('$created_by', h.author[i]!); set('$has_geometry', h.geometry[i]!); set('$open_change', h.change[i]!); set('$missing', 0);
    if (h.names[i]) set(NAMES, Object.values(h.names[i]!).join(' '));
    if (h.thumbnail[i]) set(THUMBNAIL, h.thumbnail[i]!);
    for (const key in attrs) if (key[0] !== '$' && key[0] !== '~') { const c = this.columns.get(key), v = attrs[key]!; if (c && (c.dictionary.kind.fits?.(v) ?? true)) c.set(r, v); }
  }

  private putLines(r: number, lines: Lines, range: [number, number] | undefined): void {
    const had = this.lineCount[r]!, count = range ? range[1] - range[0] : 0;
    for (let l = this.lineStart[r]!, end = l + had; l < end; l++) {
      const next = this.nextUse[l]!, previous = this.previousUse[l]!;
      if (previous === NONE) this.firstUse[this.lineChild[l]!] = next; else this.nextUse[previous] = next;
      if (next !== NONE) this.previousUse[next] = previous;
    }
    if (count > had) { this.lostLines += had; this.reserveLines(this.lines + count); this.lineStart[r] = this.lines; this.lines += count; } else this.lostLines += had - count;
    this.lineCount[r] = count;
    for (let l = this.lineStart[r]!, i = range?.[0] ?? 0, end = l + count; l < end; l++, i++) {
      this.lineId[l] = lines.id[i]!; this.lineFind[l] = lines.find[i]!; this.lineFrozen[l] = lines.frozen[i]!; this.lineQuantity[l] = lines.qty[i] ?? NaN; this.lineUnit[l] = this.unit(lines.unit[i]!); this.lineParent[l] = r;
      this.link(l, this.partSlot(lines.child[i]!));
    }
  }
  private link(l: number, child: number): void { const first = this.firstUse[child]!; this.lineChild[l] = child; this.nextUse[l] = first; this.previousUse[l] = NONE; if (first !== NONE) this.previousUse[first] = l; this.firstUse[child] = l; }
  private compactLines(): void {
    const next = { id: this.lineId, find: this.lineFind, child: this.lineChild, frozen: this.lineFrozen, quantity: this.lineQuantity, unit: this.lineUnit }, live = this.lines - this.lostLines;
    this.lineId = new Float64Array(0); this.lineFind = new Int32Array(0); this.lineChild = new Int32Array(0); this.lineFrozen = new Uint32Array(0); this.lineQuantity = new Float64Array(0); this.lineUnit = new Uint16Array(0); this.lineParent = new Int32Array(0); this.nextUse = new Int32Array(0); this.previousUse = new Int32Array(0);
    this.reserveLines(Math.ceil(live * 1.1)); this.firstUse.fill(NONE); this.lines = this.lostLines = 0;
    for (let r = 0; r < this.revisions; r++) {
      const start = this.lineStart[r]!, count = this.lineCount[r]!;
      this.lineStart[r] = this.lines;
      for (let l = start; l < start + count; l++) { const to = this.lines++; this.lineId[to] = next.id[l]!; this.lineFind[to] = next.find[l]!; this.lineFrozen[to] = next.frozen[l]!; this.lineQuantity[to] = next.quantity[l]!; this.lineUnit[to] = next.unit[l]!; this.lineParent[to] = r; this.link(to, next.child[l]!); }
    }
  }

  /** Zählt die Verwendungen, die aus der neuesten Revision dieses Teils kommen, dazu oder weg */
  private countUses(slot: number, by: 1 | -1): void {
    const r = this.latest[slot]!;
    if (r === NONE) return;
    for (let l = this.lineStart[r]!, end = l + this.lineCount[r]!; l < end; l++) { const child = this.lineChild[l]!, now = this.uses[child]! += by; if (now === (by === 1 ? 1 : 0)) this.showUsed(child); }
  }
  private showUsed(slot: number): void { const c = this.columns.get('$used')!, used = this.uses[slot]! > 0; for (let r = this.firstRevision[slot]!; r !== NONE; r = this.nextRevision[r]!) c.set(r, used); }
  private countMissing(r: number): void {
    let n = this.openAttributes[r]!;
    if (!this.revisionId[r] || n === NONE) return;
    const seen = new Set<number>();
    for (let l = this.lineStart[r]!, end = l + this.lineCount[r]!; l < end; l++) { const child = this.lineChild[l]!; if (this.released[child] === NONE && !seen.has(child)) { seen.add(child); n++; } }
    this.columns.get('$missing')!.set(r, n);
  }
  /** Die Nummern zusammengeführter Teile führen zum Teil, das sie ersetzt */
  private showAbsorbed(id: number): void {
    const numbers = new Set<string>(), open = [...this.absorbed.get(id) ?? []], c = this.columns.get(OLD_NUMBERS)!;
    for (let part = open.pop(), n = 0; part !== undefined && n < 10_000; part = open.pop(), n++) { const slot = this.partSlots.get(part), r = slot < 0 ? NONE : this.latest[slot]!, number = r === NONE ? undefined : this.value(r, '$number'); if (typeof number === 'string' && !numbers.has(number)) { numbers.add(number); open.push(...this.absorbed.get(part) ?? []); } }
    const slot = this.partSlots.get(id);
    for (let r = slot < 0 ? NONE : this.firstRevision[slot]!; r !== NONE; r = this.nextRevision[r]!) if (numbers.size) c.set(r, [...numbers].sort().join(' ')); else c.codes[r] = 0;
  }

  // ---------- Lesen ----------
  /** Eine Revision je Teil in der Reihenfolge der Nummern, ohne zusammengeführte Teile */
  view(rule: 'latest' | 'released'): Uint32Array {
    if (this.moved.size) this.sortParts();
    return this.views[rule] ??= (() => {
      const out = new Uint32Array(this.order.length);
      let n = 0;
      for (const p of this.order) { const r = rule === 'released' && this.released[p] !== NONE ? this.released[p]! : this.latest[p]!; if (r !== NONE && !this.merged[p]) out[n++] = r; }
      return out.subarray(0, n);
    })();
  }
  /** Gekennzeichnete Revisionen in der Reihenfolge der Nummern */
  ordered(marks: Uint8Array): Uint32Array {
    if (this.moved.size) this.sortParts();
    const out: number[] = [];
    for (const p of this.order) for (let r = this.firstRevision[p]!; r !== NONE; r = this.nextRevision[r]!) if (marks[r]) out.push(r);
    return Uint32Array.from(out);
  }
  private sortParts(): void {
    const { orderKeys: key, moved, alive } = this, fresh = [...moved].filter(p => alive[p]).sort((a, b) => key[a]! < key[b]! ? -1 : key[a]! > key[b]! ? 1 : a - b), old = this.order.filter(p => !moved.has(p)), next = new Uint32Array(old.length + fresh.length);
    for (let i = 0, a = 0, b = 0; i < next.length; i++) next[i] = b >= fresh.length || (a < old.length && key[old[a]!]! <= key[fresh[b]!]!) ? old[a++]! : fresh[b++]!;
    this.order = next; moved.clear();
  }
  /** Bereitet Suche und Sortierung vor. Beim Einlesen nach jedem Stück aufgerufen, damit am Ende nichts Langes übrig bleibt. */
  warm(): void { for (const c of this.columns.values()) c.dictionary.warm(); }
  row(r: number, columns: readonly string[]): PartRow {
    const text = (key: string) => String(this.value(r, key) ?? ''), attrs: Attrs = {}, thumbnail = this.value(r, THUMBNAIL);
    for (const key of columns) { const v = key[0] === '$' ? undefined : this.value(r, key); if (v !== undefined) attrs[key] = v; }
    return {
      id: this.partId[this.partOf[r]!]!, number: text('$number'), revisionId: this.revisionId[r]!, revision: text('$revision'), state: text('$state') as PartRow['state'], name: text('$name'), classKey: text('$class'), areaId: Number(this.value(r, '$area')), usage: text('$usage') as PartRow['usage'],
      missing: Number(this.value(r, '$missing') ?? 0), updatedAt: new Date(this.updated[r]!).toISOString(), attrs, ...(typeof thumbnail === 'string' && { thumbnail }),
    };
  }
}
