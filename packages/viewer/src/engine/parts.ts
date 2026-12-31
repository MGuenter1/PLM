// Tabelle aller verbauten Teile: Lage, Farbe und Zustand. Eine Änderung schreibt nur wenige Bytes und ist im nächsten Bild sichtbar.
import { createTexture, type GL } from './gl.ts';

export const HIDDEN = 1, SELECTED = 2, HOVERED = 4, GHOST = 8, MIRRORED = 16, OPEN = 32;
const PER_ROW = 1024;

export class PartTable {
  readonly count: number;
  /** je Teil vier Zeilen zu vier Zahlen: Matrix 3×4 (gerasterte Lage nach mm), dann Richtung der Explosion */
  readonly matrix: Float32Array;
  readonly color: Uint8Array;
  readonly shape: Uint32Array;
  readonly center: Float32Array;
  readonly radius: Float32Array;
  readonly flags: Uint8Array;
  #matrixTexture: WebGLTexture | null = null; #stateTexture: WebGLTexture | null = null;
  #matrixDirty = true; #from = Infinity; #to = -1;

  constructor(count: number) {
    const rows = Math.max(1, Math.ceil(count / PER_ROW));
    this.count = count;
    this.matrix = new Float32Array(rows * PER_ROW * 16); this.color = new Uint8Array(rows * PER_ROW * 4).fill(255);
    this.shape = new Uint32Array(count); this.center = new Float32Array(count * 3); this.radius = new Float32Array(count); this.flags = new Uint8Array(count);
  }
  setColor(part: number, r: number, g: number, b: number, a = 255): void {
    const o = part * 4;
    this.color[o] = r; this.color[o + 1] = g; this.color[o + 2] = b; this.color[o + 3] = a;
    if (part < this.#from) this.#from = part;
    if (part > this.#to) this.#to = part;
  }
  touchMatrices(): void { this.#matrixDirty = true; }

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
  forget(): void { this.#matrixTexture = this.#stateTexture = null; }
  dispose(gl: GL): void { gl.deleteTexture(this.#matrixTexture); gl.deleteTexture(this.#stateTexture); this.forget(); }
}
