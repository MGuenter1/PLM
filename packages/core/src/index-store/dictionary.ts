import type { AttrValue } from '@plm/contracts';

/** Was eine Spalte über ihre Werte wissen muss */
export interface Kind {
  /** Text zum Suchen, schon mit `fold` vereinheitlicht */
  text(value: AttrValue): string;
  /** Zahl für Bereiche und Verteilungen, Tage zählen ab dem 1. Januar 1970. NaN = keine Zahl */
  number(value: AttrValue): number;
  /** Zahlen stehen vor Texten */
  order(value: AttrValue): number | string;
  /** Trefferzahlen als Verteilung statt je Wert */
  spread: boolean;
  /** false: der Wert passt nicht zum Typ des Attributs und zählt als leer */
  fits?(value: AttrValue): boolean;
}

const keyOf = (value: AttrValue): unknown => typeof value === 'object' ? JSON.stringify(Array.isArray(value) ? value : [value.min ?? null, value.max ?? null, 'range']) : value;
const compare = (a: number | string, b: number | string) => typeof a === typeof b ? (a < b ? -1 : a > b ? 1 : 0) : typeof a === 'number' ? -1 : 1;

/** Alle verschiedenen Werte einer Spalte. Eine Zeile merkt sich nur die Nummer ihres Werts, 0 heißt leer. Nummern bleiben, solange es das Verzeichnis gibt. */
export class Dictionary {
  readonly values: AttrValue[] = [''];
  private readonly codes = new Map<unknown, number>();
  // Texte 1 bis `packed` stehen in einer einzigen Zeichenkette, darin sucht die Laufzeit am schnellsten. Neue warten einzeln in `tail`.
  private blob = ''; private starts = new Uint32Array(2); private packed = 0; private tail: string[] = [];
  private keys: (number | string)[] = [0]; private sorted = new Uint32Array(0); private ranked = new Uint32Array(1);
  readonly kind: Kind;
  constructor(kind: Kind) { this.kind = kind; }
  /** Höchste vergebene Nummer plus eins */
  get size(): number { return this.values.length; }
  find(value: AttrValue): number { return this.codes.get(keyOf(value)) ?? 0; }
  add(value: AttrValue): number {
    const key = keyOf(value);
    let code = this.codes.get(key);
    if (code === undefined) { code = this.values.push(value) - 1; this.codes.set(key, code); }
    return code;
  }
  /** 1 bei jedem Wert, für den die Bedingung gilt */
  where(test: (value: AttrValue) => boolean): Uint8Array<ArrayBuffer> { const out = new Uint8Array(this.size); for (let c = 1; c < out.length; c++) if (test(this.values[c]!)) out[c] = 1; return out; }

  /** Kennzeichnet in `out` jeden Wert, dessen Text `word` enthält. Liefert, ob es einen gibt. */
  search(word: string, out: Uint8Array): boolean {
    this.pack();
    const { blob, starts, packed, tail } = this;
    let any = false;
    for (let at = blob.indexOf(word), code = 1; at >= 0 && code <= packed;) {
      let step = 1;
      while (code + step <= packed && starts[code + step]! <= at) { code += step; step *= 2; }
      for (; step; step >>= 1) if (code + step <= packed && starts[code + step]! <= at) code += step;
      out[code] = 1; any = true;
      if (++code > packed) break;
      at = blob.indexOf(word, starts[code]);
    }
    tail.forEach((text, i) => { if (text.includes(word)) { out[packed + 1 + i] = 1; any = true; } });
    return any;
  }
  /** Wo steht `word` im Text? 4 = der Text ist genau `whole`, 3 = er beginnt damit, 2 = er beginnt mit `word`, 1 = ein Wort darin beginnt so, 0 = sonst. Ein Durchgang für alles, das läuft bei jedem Tastendruck. */
  grades(word: string, whole: string): Uint8Array {
    this.pack();
    const { blob, starts, packed, tail } = this, out = new Uint8Array(this.size);
    for (let at = blob.indexOf(word), code = 1; at >= 0;) {
      let step = 1;
      while (code + step <= packed && starts[code + step]! <= at) { code += step; step *= 2; }
      for (; step; step >>= 1) if (code + step <= packed && starts[code + step]! <= at) code += step;
      const grade = at === starts[code] ? blob.startsWith(whole, at) ? blob.charCodeAt(at + whole.length) === 10 ? 4 : 3 : 2 : blob.charCodeAt(at - 1) === 32 ? 1 : 0;
      if (grade) { out[code] = grade; if (++code > packed) break; at = blob.indexOf(word, starts[code]); } else at = blob.indexOf(word, at + 1);
    }
    tail.forEach((text, i) => { out[packed + 1 + i] = text === whole ? 4 : text.startsWith(whole) ? 3 : text.startsWith(word) ? 2 : text.includes(` ${word}`) ? 1 : 0; });
    return out;
  }
  private pack(): void {
    for (let c = this.packed + this.tail.length + 1; c < this.size; c++) this.tail.push(this.kind.text(this.values[c]!));
    if (this.tail.length <= 500 + this.packed / 20) return;
    const starts = new Uint32Array(this.size + 1);
    starts.set(this.starts.subarray(0, this.packed + 1));
    let at = this.blob.length;
    this.tail.forEach((text, i) => { starts[this.packed + 1 + i] = at; at += text.length + 1; });
    this.blob = [this.blob, ...this.tail.map(t => t + '\n')].join('');   // join liefert eine zusammenhängende Zeichenkette
    this.starts = starts; this.packed = this.size - 1; this.tail = [];
  }

  /** Rang je Nummer in Sortierreihenfolge. Neue Werte werden einsortiert, statt alles neu zu ordnen. */
  ranks(): Uint32Array {
    const { keys, sorted, values, kind, size } = this;
    if (this.ranked.length === size) return this.ranked;
    for (let c = keys.length; c < size; c++) keys.push(kind.order(values[c]!));
    const fresh = Uint32Array.from({ length: size - 1 - sorted.length }, (_, i) => sorted.length + 1 + i).sort((a, b) => compare(keys[a]!, keys[b]!) || a - b), next = new Uint32Array(size - 1);
    let from = 0, to = 0;
    for (const code of fresh) {
      let low = from, high = sorted.length;
      while (low < high) { const mid = (low + high) >> 1; if (compare(keys[sorted[mid]!]!, keys[code]!) <= 0) low = mid + 1; else high = mid; }
      next.set(sorted.subarray(from, low), to); to += low - from; from = low;
      next[to++] = code;
    }
    next.set(sorted.subarray(from), to);
    const ranked = new Uint32Array(size);
    for (let i = 0; i < next.length; i++) ranked[next[i]!] = i + 1;
    this.sorted = next;
    return this.ranked = ranked;
  }
  /** Baut die Hilfen zum Suchen und Sortieren vorab, damit nicht die erste Suche darauf wartet */
  warm(): void { this.pack(); this.ranks(); }
}

/** Eine Spalte: je Zeile die Nummer eines Werts */
export class Column {
  readonly dictionary: Dictionary;
  codes: Uint16Array | Uint32Array;
  constructor(kind: Kind, capacity: number) { this.dictionary = new Dictionary(kind); this.codes = new Uint16Array(capacity); }
  set(slot: number, value: AttrValue): void {
    const code = this.dictionary.add(value);
    if (code > 65535 && this.codes instanceof Uint16Array) this.codes = Uint32Array.from(this.codes);
    this.codes[slot] = code;
  }
  get(slot: number): AttrValue | undefined { const code = this.codes[slot]!; return code ? this.dictionary.values[code] : undefined; }
  grow(capacity: number): void { this.codes = grown(this.codes, capacity); }
}

type Numbers = Uint8Array | Uint16Array | Uint32Array | Int32Array | Float64Array;
export function grown<T extends Numbers>(old: T, length: number): T { const next = new (old.constructor as new (n: number) => T)(length); next.set(old); return next; }

/** Findet zu einer Nummer aus der Datenbank den Platz im Speicher. Nummern entstehen fortlaufend, deshalb genügen Seiten aus Feldern. */
export class IdMap {
  private readonly pages: (Int32Array | undefined)[] = [];
  get(id: number): number { const page = this.pages[Math.floor(id / 4096)]; return page ? page[id % 4096]! - 1 : -1; }
  set(id: number, slot: number): void { const at = Math.floor(id / 4096); (this.pages[at] ??= new Int32Array(4096))[id % 4096] = slot + 1; }
  delete(id: number): void { this.set(id, -1); }
}
