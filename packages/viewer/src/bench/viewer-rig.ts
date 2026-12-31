// Der neue Zeichenweg auf der Testseite: derselbe Motor, den später der Viewer benutzt.
import { Engine, type FrameInfo, type Look, type Material } from '../engine/engine.ts';
import { gpuName, type GL } from '../engine/gl.ts';
import { OcclusionMap } from '../engine/occlusion.ts';
import { PartTable } from '../engine/parts.ts';
import { ShapeTable, VertexStore } from '../engine/shapes.ts';
import { GpuTimer } from '../engine/timer.ts';
import { cameraAt, PALETTE, placeOf, SHAPES, sideOf } from './shapes.ts';
import type { Prepared } from './worker.ts';

export class ViewerRig {
  readonly gl: GL; readonly engine: Engine; readonly timer: GpuTimer; full: Material | null = null;
  readonly #canvas: HTMLCanvasElement; #prepared: Prepared | null = null; #count = 0; #side = 1;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('Dieser Browser stellt kein WebGL 2 bereit.');
    this.#canvas = canvas; this.gl = gl; this.engine = new Engine(gl); this.timer = new GpuTimer(gl); this.engine.occlusion = new OcclusionMap(this.engine);
  }
  get gpu(): string { return gpuName(this.gl); }
  async prepare(onProgress: (share: number) => void): Promise<void> {
    if (this.#prepared) return;
    this.#prepared = await new Promise<Prepared>((resolve, reject) => {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ progress?: number; done?: Prepared; error?: string }>) => { if (e.data.progress !== undefined) onProgress(e.data.progress); else { w.terminate(); if (e.data.done) resolve(e.data.done); else reject(new Error(e.data.error)); } };
      w.onerror = e => { w.terminate(); reject(new Error(e.message || 'Die Aufbereitung konnte nicht starten.')); };
      w.postMessage(null);
    });
  }
  /** Stellt n Teile aus den 2.000 Formen auf, in derselben Anordnung wie der Prototyp. */
  arrange(n: number): void {
    if (n === this.#count || !this.#prepared) return;
    const { shapes: s, data, used, frames, radii } = this.#prepared, shapes = Object.assign(new ShapeTable(0), s), store = new VertexStore(), parts = new PartTable(n), side = sideOf(n), count = Math.min(SHAPES, n);
    store.data = data; store.used = used; store.forget();
    let radius = 0;
    for (let i = 0; i < n; i++) {
      const k = i % count, f = frames[k * 4]!, [x, y, z] = placeOf(i, side), c = PALETTE[i % 7]!;
      parts.matrix.set([f, 0, 0, x + frames[k * 4 + 1]!, 0, f, 0, y + frames[k * 4 + 2]!, 0, 0, f, z + frames[k * 4 + 3]!, 0, 0, 0, 0], i * 16);
      parts.center[i * 3] = x; parts.center[i * 3 + 1] = y; parts.center[i * 3 + 2] = z; parts.radius[i] = radii[k]!; parts.shape[i] = k;
      parts.setColor(i, c >> 16, (c >> 8) & 255, c & 255);
      radius = Math.max(radius, Math.hypot(x + 24, y + 24, z + 24) + radii[k]!);
    }
    this.engine.setScene(store, shapes, parts, { center: [-24, -24, -24], radius }); this.#count = n; this.#side = side;
  }
  /** Berechnet, was von außen verdeckt ist. Je Bild ein paar Richtungen, damit die Seite flüssig bleibt. */
  async occlude(onProgress: (share: number) => void): Promise<void> { const o = this.engine.occlusion!; while (o.step(3)) { onProgress(o.progress); await new Promise(r => requestAnimationFrame(r)); } }
  render(angle: number, look: Omit<Look, 'background' | 'material' | 'samples'> & { simple: boolean }, background: readonly [number, number, number]): FrameInfo {
    const ratio = Math.min(devicePixelRatio, 2), w = Math.max(1, Math.floor(this.#canvas.clientWidth * ratio)), h = Math.max(1, Math.floor(this.#canvas.clientHeight * ratio));
    if (this.#canvas.width !== w || this.#canvas.height !== h) { this.#canvas.width = w; this.#canvas.height = h; }
    const { simple, ...rest } = look;
    this.timer.begin();
    const info = this.engine.render(cameraAt(angle, this.#side, w / h), { ...rest, samples: 4, background, ...(simple || !this.full ? {} : { material: this.full }) });
    this.timer.end();
    return info;
  }
  finish(): void { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }
}
