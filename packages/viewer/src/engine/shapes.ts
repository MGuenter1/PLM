// Formen im Grafikspeicher: jede genau einmal, egal wie oft sie verbaut ist.
import { CLASS_SIZES, type EncodedPiece } from '../mesh/encode.ts';
import { createTexture, type GL } from './gl.ts';

const WIDTH = 4096, STRIDE = 4;                      // Ecken je Texturzeile, Zahlen je Ecke
export const EDGE_LEVEL = 3;                         // Platz der Kanten neben den drei Stufen
export const LEVELS = 4;

/** Ecken aller Formen, fortlaufend in einer Textur. Die Kopie im Arbeitsspeicher dient der Auswahl per Strahl und der Wiederherstellung. */
export class VertexStore {
  data = new Uint16Array(WIDTH * STRIDE * 64);
  used = 0;
  #rows = 0; #dirtyFrom = Infinity; #dirtyTo = -1; #texture: WebGLTexture | null = null;

  add(piece: EncodedPiece): number {
    const count = piece.data.length / STRIDE, at = this.used;
    if ((at + count) * STRIDE > this.data.length) { const grown = new Uint16Array(Math.max(this.data.length * 2, (at + count) * STRIDE + WIDTH * STRIDE)); grown.set(this.data); this.data = grown; }
    this.data.set(piece.data, at * STRIDE);
    this.used += count;
    this.#dirtyFrom = Math.min(this.#dirtyFrom, Math.floor(at / WIDTH)); this.#dirtyTo = Math.max(this.#dirtyTo, Math.floor((this.used - 1) / WIDTH));
    return at;
  }
  /** Reserviert vorab, damit beim Nachladen nicht umkopiert wird. */
  reserve(vertices: number): void { if (vertices * STRIDE > this.data.length) { const grown = new Uint16Array(Math.ceil(vertices / WIDTH) * WIDTH * STRIDE); grown.set(this.data.subarray(0, this.used * STRIDE)); this.data = grown; } }

  /** Bringt neue Zeilen auf die Grafikkarte, höchstens "budget" Zeilen je Aufruf, damit kein Bild ins Stocken gerät. */
  texture(gl: GL, budget = Infinity): WebGLTexture | null {
    if (!this.used) return null;
    const capacity = Math.floor(this.data.length / STRIDE / WIDTH);
    if (!this.#texture || this.#rows < Math.ceil(this.used / WIDTH)) {
      const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, rows = Math.min(limit, capacity);
      if (rows * WIDTH < this.used) throw new RangeError('Das Modell ist für diese Grafikkarte zu groß.');
      if (this.#texture) gl.deleteTexture(this.#texture);
      this.#texture = createTexture(gl, { width: WIDTH, height: rows, internal: gl.RGBA16UI, format: gl.RGBA_INTEGER, type: gl.UNSIGNED_SHORT });
      this.#rows = rows; this.#dirtyFrom = 0; this.#dirtyTo = Math.floor((this.used - 1) / WIDTH);
    } else gl.bindTexture(gl.TEXTURE_2D, this.#texture);
    if (this.#dirtyTo >= this.#dirtyFrom) {
      const rows = Math.min(budget, this.#dirtyTo - this.#dirtyFrom + 1), from = this.#dirtyFrom;
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, from, WIDTH, rows, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, this.data, from * WIDTH * STRIDE);
      this.#dirtyFrom += rows;
      if (this.#dirtyFrom > this.#dirtyTo) { this.#dirtyFrom = Infinity; this.#dirtyTo = -1; }
    }
    return this.#texture;
  }
  get pending(): boolean { return this.#dirtyTo >= this.#dirtyFrom; }
  forget(): void { this.#texture = null; this.#rows = 0; }
  dispose(gl: GL): void { if (this.#texture) gl.deleteTexture(this.#texture); this.forget(); this.data = new Uint16Array(0); this.used = 0; }
}

/** Verzeichnis: wo liegt welche Stufe welcher Form. Große Netze bestehen aus mehreren Stücken hintereinander in "pieces". */
export class ShapeTable {
  count: number;
  /** je Form und Stufe: erstes Stück und Anzahl Stücke */
  first: Int32Array; pieces: Uint16Array;
  /** je Stück */
  address: number[] = []; cls: number[] = []; triangles: number[] = [];
  deviation: Float32Array;
  loaded: Uint8Array;
  constructor(count: number) {
    this.count = count; this.first = new Int32Array(count * LEVELS).fill(-1); this.pieces = new Uint16Array(count * LEVELS);
    this.deviation = new Float32Array(count * 3); this.loaded = new Uint8Array(count);
  }
  set(shape: number, level: number, store: VertexStore, encoded: EncodedPiece[], deviation = 0): void {
    const k = shape * LEVELS + level;
    this.first[k] = this.address.length; this.pieces[k] = encoded.length;
    for (const p of encoded) { this.address.push(store.add(p)); this.cls.push(p.cls); this.triangles.push(p.triangles); }
    if (level < 3) this.deviation[shape * 3 + level] = deviation;
    this.loaded[shape]! |= 1 << level;
  }
  vertices(shape: number, level: number): number { const k = shape * LEVELS + level; let n = 0; for (let i = 0; i < this.pieces[k]!; i++) n += CLASS_SIZES[this.cls[this.first[k]! + i]!]!; return n; }
}
