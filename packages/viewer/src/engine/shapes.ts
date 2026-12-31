// Formen im Grafikspeicher: jede genau einmal, egal wie oft sie verbaut ist.
import { CLASS_SIZES, type EncodedPiece } from '../mesh/encode.ts';
import { createTexture, type GL } from './gl.ts';

/** Ecken je Texturzeile und Zahlen je Ecke */
export const ROW = 4096, STRIDE = 4;
export const LEVELS = 4, EDGE_LEVEL = 3;             // drei Stufen, daneben die Kanten

/** Sammelt Streifen zu einem Block aus vollen Texturzeilen. So geht ein ganzes Paket mit einem Aufruf auf die Grafikkarte. */
export class BlockBuilder {
  #data: Uint16Array<ArrayBuffer>; #used = 0;
  constructor(vertices = 0) { this.#data = new Uint16Array(Math.max(1, Math.ceil(vertices / ROW)) * ROW * STRIDE); }
  /** Liefert die Adresse der ersten Ecke innerhalb des Blocks. */
  add(data: Uint16Array): number {
    const at = this.#used, end = at + data.length / STRIDE;
    if (end * STRIDE > this.#data.length) { const grown = new Uint16Array(Math.max(this.#data.length * 2, Math.ceil(end / ROW) * ROW * STRIDE)); grown.set(this.#data); this.#data = grown; }
    this.#data.set(data, at * STRIDE); this.#used = end;
    return at;
  }
  get used(): number { return this.#used; }
  finish(): Uint16Array<ArrayBuffer> { return this.#data.slice(0, Math.max(1, Math.ceil(this.#used / ROW)) * ROW * STRIDE); }
}

/** Ecken aller Formen in einer Textur. Im Arbeitsspeicher bleibt nichts zurück. */
export class VertexStore {
  /** belegte Zeilen */
  rows = 0;
  #reserved = 0; #capacity = 0; #texture: WebGLTexture | null = null;
  #queue: { row: number; rows: number; done: number; data: Uint16Array; ready: () => void }[] = [];

  /** Reiht einen Block aus vollen Zeilen ein. "ready" folgt, sobald er vollständig auf der Grafikkarte liegt. */
  add(data: Uint16Array, ready: () => void = () => {}): number {
    const rows = data.length / STRIDE / ROW, row = this.rows;
    if (!Number.isInteger(rows)) throw new RangeError('Ein Block besteht aus vollen Zeilen.');
    this.rows += rows; this.#queue.push({ row, rows, done: 0, data, ready });
    return row * ROW;
  }
  /** Platz für weitere Zeilen vormerken, damit beim Nachladen nicht umkopiert wird. */
  reserve(rows: number): void { this.#reserved = this.rows + Math.ceil(rows); }
  get pending(): boolean { return this.#queue.length > 0; }
  get bytes(): number { return this.#capacity * ROW * STRIDE * 2; }

  /** Bringt Neues auf die Grafikkarte, höchstens "budget" Zeilen je Aufruf, damit kein Bild ins Stocken gerät. */
  texture(gl: GL, budget = Infinity): WebGLTexture | null {
    if (!this.rows) return null;
    if (this.rows > this.#capacity) this.#grow(gl);
    if (this.#queue.length) gl.bindTexture(gl.TEXTURE_2D, this.#texture);
    while (this.#queue.length && budget > 0) {
      const q = this.#queue[0]!, n = Math.min(budget, q.rows - q.done, 1024);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, q.row + q.done, ROW, n, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, q.data, q.done * ROW * STRIDE);
      q.done += n; budget -= n;
      if (q.done === q.rows) { this.#queue.shift(); q.ready(); }
    }
    return this.#texture;
  }
  #grow(gl: GL): void {
    const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, rows = Math.min(limit, Math.max(this.rows, this.#reserved, Math.ceil(this.#capacity * 1.5)));
    if (rows < this.rows) throw new RangeError('Das Modell ist für diese Grafikkarte zu groß.');
    const texture = createTexture(gl, { width: ROW, height: rows, internal: gl.RGBA16UI, format: gl.RGBA_INTEGER, type: gl.UNSIGNED_SHORT });
    if (this.#texture) {
      // Vorhandenes bleibt auf der Grafikkarte und wird dort umkopiert.
      const source = gl.createFramebuffer(); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.#texture, 0);
      gl.bindTexture(gl.TEXTURE_2D, texture); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, ROW, this.#capacity);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.deleteFramebuffer(source); gl.deleteTexture(this.#texture);
    }
    this.#texture = texture; this.#capacity = rows;
  }
  dispose(gl: GL): void { gl.deleteTexture(this.#texture); this.#texture = null; this.#capacity = this.rows = this.#reserved = 0; this.#queue = []; }
}

export interface PieceRef { address: number; cls: number; triangles: number }
/** Verpackt Streifen in den Block und merkt sich, wo sie liegen. */
export const place = (block: BlockBuilder, pieces: readonly EncodedPiece[]): PieceRef[] => pieces.map(p => ({ address: block.add(p.data), cls: p.cls, triangles: p.triangles }));

/** Verzeichnis: wo liegt welche Stufe welcher Form. Große Netze bestehen aus mehreren Stücken hintereinander. */
export class ShapeTable {
  count: number;
  /** je Form und Stufe: erstes Stück und Anzahl Stücke */
  first: Int32Array; pieces: Uint16Array;
  /** je Stück */
  address: number[] = []; cls: number[] = []; triangles: number[] = [];
  /** je Form drei Abweichungen in mm */
  deviation: Float32Array;
  /** je Form ein Bit je Stufe, die gezeichnet werden kann */
  loaded: Uint8Array;
  constructor(count: number) {
    this.count = count; this.first = new Int32Array(count * LEVELS).fill(-1); this.pieces = new Uint16Array(count * LEVELS);
    this.deviation = new Float32Array(count * 3); this.loaded = new Uint8Array(count);
  }
  /** Trägt eine Stufe ein. "base" ist die Adresse ihres Blocks. Gezeichnet wird sie erst nach "enable". */
  set(shape: number, level: number, refs: readonly PieceRef[], base = 0, deviation = this.deviation[shape * 3 + Math.min(level, 2)]!): void {
    const k = shape * LEVELS + level;
    this.first[k] = this.address.length; this.pieces[k] = refs.length;
    for (const p of refs) { this.address.push(base + p.address); this.cls.push(p.cls); this.triangles.push(p.triangles); }
    if (level < 3) this.deviation[shape * 3 + level] = deviation;
  }
  enable(shape: number, level: number): void { this.loaded[shape]! |= 1 << level; }
  /** Platz für weitere Formen, zum Beispiel für den Vergleich mit einem anderen Stand. */
  grow(count: number): void {
    if (count <= this.count) return;
    const next = new ShapeTable(count);
    next.first.set(this.first); next.pieces.set(this.pieces); next.deviation.set(this.deviation); next.loaded.set(this.loaded);
    this.count = count; this.first = next.first; this.pieces = next.pieces; this.deviation = next.deviation; this.loaded = next.loaded;
  }
  vertices(shape: number, level: number): number { const k = shape * LEVELS + level; let n = 0; for (let i = 0; i < this.pieces[k]!; i++) n += CLASS_SIZES[this.cls[this.first[k]! + i]!]!; return n; }
}
