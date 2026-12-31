// Der Zeichenweg des Prototyps, Zeile für Zeile nachgestellt: jedes Teil ein eigener Zeichenbefehl, volle Feinheit, volles Licht.
import * as T from 'three-prototyp';
import { RoomEnvironment } from 'three-prototyp/addons/environments/RoomEnvironment.js';
import { weld } from '../mesh/weld.ts';
import type { FrameInfo } from '../engine/engine.ts';
import { cameraAt, PALETTE, placeOf, SHAPES, sideOf, testShape } from './shapes.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface PrototypeOptions { indexed: boolean; simple: boolean; scale: number }
const pause = (): Promise<void> => new Promise(r => setTimeout(r));

export class PrototypeRig {
  readonly renderer: any;
  readonly #scene = new T.Scene(); readonly #camera = new T.PerspectiveCamera(32, 1, 1, 50000); readonly #environment: any; readonly #canvas: HTMLCanvasElement;
  #mesh: any = null; #key = ''; #side = 1; #triangles: number[] = [];
  readonly #full = new T.MeshStandardMaterial({ metalness: .5, roughness: .4 }); readonly #simple = new T.MeshLambertMaterial();

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    const r = this.renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.toneMapping = T.ACESFilmicToneMapping; r.localClippingEnabled = true;
    this.#environment = new T.PMREMGenerator(r).fromScene(new RoomEnvironment(), .04);
    this.#scene.environment = this.#environment.texture; this.#scene.environmentIntensity = .75;
    const sun = new T.DirectionalLight(0xffffff, 1.6); sun.position.set(-3, 6, 4); this.#scene.add(sun);
  }
  /** Das vorberechnete Licht des Prototyps, damit der neue Zeichenweg im Vergleich dasselbe benutzt. */
  environment(): { width: number; height: number; data: Uint16Array } {
    const { width, height } = this.#environment, data = new Uint16Array(width * height * 4);
    this.renderer.readRenderTargetPixels(this.#environment, 0, 0, width, height, data);
    return { width, height, data };
  }
  async build(n: number, indexed: boolean, onProgress: (share: number) => void): Promise<void> {
    const key = `${n}/${indexed}`;
    if (key === this.#key) return;
    this.clear();
    const count = Math.min(SHAPES, n), geometries: any[] = []; let vertices = 0, indices = 0;
    this.#triangles = [];
    for (let i = 0; i < count; i++) {
      let g = testShape(i);
      this.#triangles.push(g.attributes.position.count / 3);
      if (indexed) { const m = weld(g.attributes.position.array, g.attributes.normal.array, null), x = new T.BufferGeometry(); x.setAttribute('position', new T.BufferAttribute(m.positions, 3)); x.setAttribute('normal', new T.BufferAttribute(m.normals, 3)); x.setIndex(new T.BufferAttribute(m.indices, 1)); g = x; indices += m.indices.length; }
      vertices += g.attributes.position.count; geometries.push(g);
      if (i % 100 === 99) { onProgress((i + 1) / count * .8); await pause(); }
    }
    const mesh = new T.BatchedMesh(n, vertices, indices, this.#full), side = sideOf(n), M = new T.Matrix4(), c = new T.Color();
    mesh.sortObjects = false;
    const ids: number[] = [];
    for (let i = 0; i < count; i++) { ids.push(mesh.addGeometry(geometries[i])); geometries[i] = null; if (i % 100 === 99) { onProgress(.8 + (i + 1) / count * .2); await pause(); } }
    for (let i = 0; i < n; i++) { const id = mesh.addInstance(ids[i % count]); M.makeTranslation(...placeOf(i, side)); mesh.setMatrixAt(id, M); mesh.setColorAt(id, c.set(PALETTE[i % 7])); }
    this.#mesh = mesh; this.#scene.add(mesh); this.#key = key; this.#side = side;
  }
  render(angle: number, o: PrototypeOptions): FrameInfo {
    const r = this.renderer, w = this.#canvas.clientWidth, h = this.#canvas.clientHeight, ratio = Math.min(devicePixelRatio, 2) * o.scale;
    if (r.getPixelRatio() !== ratio) r.setPixelRatio(ratio);
    const size = r.getSize(new T.Vector2()); if (size.x !== w || size.y !== h) r.setSize(w, h, false);
    this.#mesh.material = o.simple ? this.#simple : this.#full; this.#scene.environment = o.simple ? null : this.#environment.texture;
    const eye = cameraAt(angle, this.#side, w / h), cam = this.#camera;
    cam.aspect = w / h; cam.far = this.#side * 400; cam.updateProjectionMatrix(); cam.position.set(...eye.position); cam.lookAt(0, 0, 0);
    r.render(this.#scene, cam);
    const info = r.info.render, n = this.#mesh._multiDrawCount;
    return { drawCalls: n, triangles: info.triangles, vertices: o.indexed ? this.#mesh.geometry.attributes.position.count : info.triangles * 3, parts: n, width: r.domElement.width, height: r.domElement.height, listMs: 0, level: 0 };
  }
  /** Wartet, bis die Grafikkarte fertig ist. */
  finish(): void { const gl = this.renderer.getContext(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }
  clear(): void { if (this.#mesh) { this.#scene.remove(this.#mesh); this.#mesh.dispose(); this.#mesh = null; } this.#key = ''; }
}
