// Tabelle aller verbauten Teile: Lage, Farbe und Zustand. Eine Änderung schreibt nur wenige Bytes und ist im nächsten Bild sichtbar.
import { createTexture, type GL } from './gl.ts';

/** Zustand je Teil. OPEN = Netz nicht geschlossen, beide Seiten zeichnen. MIRRORED = gespiegelt verbaut. */
export const HIDDEN = 1, SELECTED = 2, HOVERED = 4, GHOST = 8, MIRRORED = 16, OPEN = 32;
const PER_ROW = 1024;

/** Teile nach Zeichendurchgang sortiert, damit jeder Durchgang nur seine eigenen ansieht. */
export interface Groups { solid: Uint32Array; mirrored: Uint32Array; open: Uint32Array; ghost: Uint32Array; selected: Uint32Array; shown: Uint32Array }

export class PartTable {
  readonly count: number;
  /** je Teil vier Zeilen zu vier Zahlen: Matrix 3×4 (gerasterte Lage nach mm), dann Richtung der Explosion und Maßstab */
  readonly matrix: Float32Array;
  readonly color: Uint8Array;
  readonly shape: Uint32Array;
  readonly center: Float32Array;
  readonly radius: Float32Array;
  readonly flags: Uint8Array;
  #matrixTexture: WebGLTexture | null = null; #stateTexture: WebGLTexture | null = null;
  #matrixDirty = true; #from = Infinity; #to = -1; #groups: Groups | null = null;

  constructor(count: number) {
    const rows = Math.max(1, Math.ceil(count / PER_ROW));
    this.count = count;
    this.matrix = new Float32Array(rows * PER_ROW * 16); this.color = new Uint8Array(rows * PER_ROW * 4).fill(255);
    this.shape = new Uint32Array(count); this.center = new Float32Array(count * 3); this.radius = new Float32Array(count); this.flags = new Uint8Array(count);
    for (let i = 0; i < count; i++) this.matrix[i * 16 + 15] = 1;
  }
  /** Farbe je Teil. "a" unter 255 lässt das Teil leuchten, 0 am stärksten: so sehen gewählte Teile aus. */
  setColor(part: number, r: number, g: number, b: number, a = 255): void {
    const o = part * 4;
    this.color[o] = r; this.color[o + 1] = g; this.color[o + 2] = b; this.color[o + 3] = a;
    if (part < this.#from) this.#from = part;
    if (part > this.#to) this.#to = part;
  }
  touchMatrices(): void { this.#matrixDirty = true; }
  /** Nach jeder Änderung an "flags" aufrufen. */
  touchFlags(): void { this.#groups = null; }
  get groups(): Groups {
    if (this.#groups) return this.#groups;
    const { flags, count } = this, solid: number[] = [], mirrored: number[] = [], open: number[] = [], ghost: number[] = [], selected: number[] = [], shown: number[] = [];
    for (let i = 0; i < count; i++) {
      const f = flags[i]!;
      if (f & HIDDEN) continue;
      if (f & SELECTED) selected.push(i);
      if (f & GHOST) { ghost.push(i); continue; }
      shown.push(i);
      (f & OPEN ? open : f & MIRRORED ? mirrored : solid).push(i);
    }
    return this.#groups = { solid: Uint32Array.from(solid), mirrored: Uint32Array.from(mirrored), open: Uint32Array.from(open), ghost: Uint32Array.from(ghost), selected: Uint32Array.from(selected), shown: Uint32Array.from(shown) };
  }

  textures(gl: GL): { matrix: WebGLTexture; state: WebGLTexture } {
    const rows = this.color.length / 4 / PER_ROW;
    if (!this.#matrixTexture) this.#matrixTexture = createTexture(gl, { width: PER_ROW * 4, height: rows, internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT, data: this.matrix });
    else if (this.#matrixDirty) { gl.bindTexture(gl.TEXTURE_2D, this.#matrixTexture); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PER_ROW * 4, rows, gl.RGBA, gl.FLOAT, this.matrix); }
    this.#matrixDirty = false;
    if (!this.#stateTexture) this.#stateTexture = createTexture(gl, { width: PER_ROW, height: rows, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, data: this.color });
    else if (this.#to >= this.#from) {
      const from = Math.floor(this.#from / PER_ROW), to = Math.floor(this.#to / PER_ROW);
      gl.bindTexture(gl.TEXTURE_2D, this.#stateTexture); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, from, PER_ROW, to - from + 1, gl.RGBA, gl.UNSIGNED_BYTE, this.color, from * PER_ROW * 4);
    }
    this.#from = Infinity; this.#to = -1;
    return { matrix: this.#matrixTexture, state: this.#stateTexture };
  }
  dispose(gl: GL): void { gl.deleteTexture(this.#matrixTexture); gl.deleteTexture(this.#stateTexture); this.#matrixTexture = this.#stateTexture = null; this.#matrixDirty = true; }
}
