// Was von außen nie zu sehen ist, muss in Bewegung nicht gezeichnet werden. Dafür wird das Modell einmal aus vielen Richtungen klein
// gezeichnet, jedes Teil in seiner eigenen Farbe, und je Teil gemerkt, aus welchen Richtungen es zu sehen war.
// Solange die Kamera außerhalb des Modells steht, gilt die Antwort für jede Entfernung und ohne Verzögerung.
import { DrawList, type View } from './draw-list.ts';
import type { Engine } from './engine.ts';
import { createTexture, type GL } from './gl.ts';
import { lookAt, multiply, normalize, type Mat4, type Vec3 } from './math.ts';
import { ID_FRAGMENT } from './shaders.ts';

const SIZE = 512, CELLS = 32;

/** Gleichmäßig verteilte Richtungen: Ecken eines zweimal geteilten Ikosaeders. */
export function directions(): { points: Vec3[]; faces: [number, number, number][] } {
  const g = (1 + Math.sqrt(5)) / 2, points: Vec3[] = ([[-1, g, 0], [1, g, 0], [-1, -g, 0], [1, -g, 0], [0, -1, g], [0, 1, g], [0, -1, -g], [0, 1, -g], [g, 0, -1], [g, 0, 1], [-g, 0, -1], [-g, 0, 1]] as Vec3[]).map(normalize);
  let faces: [number, number, number][] = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let k = 0; k < 2; k++) {
    const middle = new Map<string, number>(), split: [number, number, number][] = [];
    const mid = (a: number, b: number): number => { const key = a < b ? `${a},${b}` : `${b},${a}`; let m = middle.get(key); if (m === undefined) { const p = points[a]!, q = points[b]!; m = points.push(normalize([p[0] + q[0], p[1] + q[1], p[2] + q[2]])) - 1; middle.set(key, m); } return m; };
    for (const [a, b, c] of faces) { const x = mid(a, b), y = mid(b, c), z = mid(c, a); split.push([a, x, z], [b, y, x], [c, z, y], [x, y, z]); }
    faces = split;
  }
  return { points, faces };
}
const oct = (x: number, y: number, z: number): number => {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z); let u = x / l, v = y / l;
  if (z < 0) { const s = u; u = (1 - Math.abs(v)) * (s >= 0 ? 1 : -1); v = (1 - Math.abs(s)) * (v >= 0 ? 1 : -1); }
  return Math.min(CELLS - 1, Math.floor((u * 0.5 + 0.5) * CELLS)) * CELLS + Math.min(CELLS - 1, Math.floor((v * 0.5 + 0.5) * CELLS));
};

export class OcclusionMap {
  readonly points: Vec3[];
  readonly words: number;
  /** je Zelle der Richtungskugel die Bits der umliegenden Richtungen */
  readonly cells: Uint32Array;
  bits = new Uint32Array(0);
  ready = false;
  readonly #engine: Engine; readonly #list = new DrawList(); readonly #arrays;
  #pending: { buffer: WebGLBuffer; sync: WebGLSync | null; direction: number }[] = [];
  #target: WebGLFramebuffer | null = null; #texture: WebGLTexture | null = null; #depth: WebGLRenderbuffer | null = null;
  #next = 0; #done = 0; #explode = 0; #count = 0; #listed = false;
  readonly #pixels = new Uint8Array(SIZE * SIZE * 4); readonly #ids = new Uint32Array(this.#pixels.buffer);

  constructor(engine: Engine) {
    this.#engine = engine; this.#arrays = engine.instanceArrays();
    const { points, faces } = directions();
    this.points = points; this.words = Math.ceil(points.length / 32); this.cells = new Uint32Array(CELLS * CELLS * this.words);
    // Jede Zelle vereinigt alle Richtungen der Dreiecke, die sie berühren. So bleibt die Antwort beim Drehen auf der sicheren Seite.
    for (const [a, b, c] of faces) {
      const A = points[a]!, B = points[b]!, C = points[c]!;
      for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12 - i; j++) {
        const u = i / 12, v = j / 12, w = 1 - u - v, cell = oct(A[0] * u + B[0] * v + C[0] * w, A[1] * u + B[1] * v + C[1] * w, A[2] * u + B[2] * v + C[2] * w) * this.words;
        for (const k of [a, b, c]) this.cells[cell + (k >> 5)]! |= 1 << (k & 31);
      }
    }
  }
  reset(count = this.#count): void { this.#count = count; if (this.bits.length !== count * this.words) this.bits = new Uint32Array(count * this.words); else this.bits.fill(0); this.#next = this.#done = 0; this.ready = this.#listed = false; this.#drop(); }
  #drop(): void { for (const b of this.#pending) { this.#engine.gl.deleteSync(b.sync); this.#engine.gl.deleteBuffer(b.buffer); } this.#pending = []; }
  /** Das Ergebnis gilt nur von außen und nicht viel näher, als es gezeichnet wurde. */
  usable(view: View): boolean {
    if (!this.ready) return false;
    const { center, radius } = this.#engine.sphere, d = Math.hypot(view.eye[0]! - center[0], view.eye[1]! - center[1], view.eye[2]! - center[2]);
    return d > radius * 1.02 && view.pixels / (d - radius * 0.5) < 4 * SIZE / (2 * radius);
  }
  visible(part: number, dx: number, dy: number, dz: number): boolean {
    const cell = oct(dx, dy, dz) * this.words, at = part * this.words;
    for (let w = 0; w < this.words; w++) if (this.cells[cell + w]! & this.bits[at + w]!) return true;
    return false;
  }
  /** Zeichnet die nächsten Richtungen und holt fertige Ergebnisse ab, ohne auf die Grafikkarte zu warten. Liefert true, solange noch etwas fehlt. */
  step(perCall = 2, explode = 0): boolean {
    if (explode !== this.#explode) { this.#explode = explode; this.reset(); }
    if (this.ready || !this.#count) return false;
    // Erst zählen, wenn alle Netze auf der Grafikkarte liegen: Was fehlt, gälte sonst als verdeckt.
    if (this.#engine.store.pending) { this.#engine.upload(); return true; }
    const gl = this.#engine.gl;
    for (const b of this.#pending) {
      if (!b.sync) continue;
      const state = gl.clientWaitSync(b.sync, 0, 0);
      if (state === gl.TIMEOUT_EXPIRED) continue;
      gl.deleteSync(b.sync); b.sync = null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b.buffer); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.#pixels); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.deleteBuffer(b.buffer);
      this.#collect(b.direction);
    }
    this.#pending = this.#pending.filter(b => b.sync);
    for (let k = 0; k < perCall && this.#next < this.points.length && this.#pending.length < 6; k++) {
      if (!this.#render(gl, this.#next)) return true;
      const buffer = gl.createBuffer()!;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer); gl.bufferData(gl.PIXEL_PACK_BUFFER, SIZE * SIZE * 4, gl.STREAM_READ); gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      this.#pending.push({ buffer, sync: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), direction: this.#next++ });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl.flush();
    return !this.ready;
  }
  get progress(): number { return this.#done / this.points.length; }

  #collect(direction: number): void {
    const { words, bits, ids, count } = { words: this.words, bits: this.bits, ids: this.#ids, count: this.#count }, w = direction >> 5, bit = 1 << (direction & 31);
    let last = 0xffffff;
    for (let i = 0; i < ids.length; i++) { const id = ids[i]! & 0xffffff; if (id !== last) { last = id; if (id < count) bits[id * words + w]! |= bit; } }
    if (++this.#done === this.points.length) this.ready = true;
  }
  #render(gl: GL, k: number): boolean {
    const engine = this.#engine, { center: c, radius: r } = engine.sphere, d = this.points[k]!;
    if (!this.#target) {
      this.#texture = createTexture(gl, { width: SIZE, height: SIZE, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
      this.#depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, this.#depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, SIZE, SIZE);
      this.#target = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.#target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.#texture, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.#depth);
    }
    const view: Mat4 = new Float32Array(16), projection: Mat4 = new Float32Array(16), eye: Vec3 = [c[0] + d[0] * 2 * r, c[1] + d[1] * 2 * r, c[2] + d[2] * 2 * r];
    lookAt(view, eye, c, Math.abs(d[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1]);
    projection[0] = projection[5] = 1 / r; projection[10] = -1 / (1.05 * r); projection[14] = -2 / 1.05; projection[15] = 1;
    multiply(projection, projection, view);
    if (!this.#listed) { this.#list.build(engine.parts, engine.shapes, engine.view, engine.parts.groups.shown, { maxError: 0, minSize: 0, explode: this.#explode, level: 2, cull: false }); this.#listed = true; }
    const p = engine.program('id', ID_FRAGMENT, { PART_ID: true });
    if (!engine.bind(p, projection, eye, this.#explode)) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#target); gl.viewport(0, 0, SIZE, SIZE); gl.clearColor(1, 1, 1, 1); gl.clearDepth(1); gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    engine.draw(this.#list, this.#arrays, gl.TRIANGLE_STRIP);
    return true;
  }
  dispose(): void { const gl = this.#engine.gl; this.#drop(); gl.deleteFramebuffer(this.#target); gl.deleteTexture(this.#texture); gl.deleteRenderbuffer(this.#depth); gl.deleteBuffer(this.#arrays.buffer); gl.deleteVertexArray(this.#arrays.vao); }
}
