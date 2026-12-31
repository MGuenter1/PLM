// Alles, was zu einem geladenen Modell gehört: Lagen, Zustände, Netze. Für den Vergleich kommen Teile und Formen eines zweiten Stands dazu.
import type { Scene } from '@plm/contracts';
import type { NodeKey } from '@plm/core/runtime';
import { GHOST, HIDDEN, OPEN, PartTable } from '../engine/parts.ts';
import { ShapeTable, VertexStore } from '../engine/shapes.ts';
import type { Vec3 } from '../engine/math.ts';
import type { Decoded, EdgeMesh, SolidMesh } from '../load/decode.ts';
import type { PickScene } from '../pick/ray.ts';
import { compareScenes, type SceneDifference } from './compare.ts';
import { SceneModel } from './model.ts';
import { ADDED, BEFORE, MOVED, PartState, REMOVED, SAME } from './state.ts';

export class Stage {
  readonly model: SceneModel; readonly state: PartState; store = new VertexStore(); shapes: ShapeTable;
  parts: PartTable;
  /** je Form Maßstab und Versatz der gerasterten Lage */
  frames: Float64Array;
  readonly solids: ({ solid: SolidMesh; level: number } | null)[]; readonly edges: (EdgeMesh | null)[];
  /** Kennung der Geometrie je Form, für die exakten Merkmale */
  readonly geometry: number[]; readonly exact: boolean[];
  /** Formen, deren Netz nicht geschlossen ist */
  readonly #open = new Set<number>();
  #other: { model: SceneModel; nodes: NodeKey[] } | null = null;

  constructor(scene: Scene) {
    const n = scene.shapes.length;
    this.model = new SceneModel(scene); this.state = new PartState(this.model); this.shapes = new ShapeTable(n); this.frames = this.model.frames;
    this.solids = new Array<null>(n).fill(null); this.edges = new Array<null>(n).fill(null); this.geometry = scene.shapes.map(s => s.geometryId); this.exact = scene.shapes.map(s => s.exact);
    scene.shapes.forEach((s, i) => this.shapes.deviation.set(s.deviation, i * 3));
    this.parts = new PartTable(this.model.nodeOf.length); this.#place(this.parts, this.model, this.model.nodeOf, 0, k => k);
  }
  #place(parts: PartTable, model: SceneModel, nodes: ArrayLike<number>, first: number, shapeOf: (shape: number) => number): void {
    const N = model.scene.nodes;
    for (let i = 0; i < nodes.length; i++) { const node = nodes[i]!, shape = shapeOf(N.shape[node]!); model.fill(parts, first + i, node, shape, this.frames, shape * 4); if (this.#open.has(shape)) parts.flags[first + i]! |= OPEN; }
    parts.touchMatrices(); parts.touchFlags();
  }
  /** Der Browser hat den Grafikspeicher verworfen: Alles muss neu dorthin, Zustände und Netze bleiben. */
  forget(): void { const shapes = new ShapeTable(this.shapes.count); shapes.deviation.set(this.shapes.deviation); this.shapes = shapes; this.store = new VertexStore(); }
  /** Quader um die genannten Knoten. Ohne Angabe um alles, was fest zu sehen ist. */
  boxOf(nodes: readonly NodeKey[] | null, explode: number): { lo: Vec3; hi: Vec3 } | null {
    if (nodes) return this.model.boxOf(nodes, explode);
    const all = Array.from(this.model.nodeOf), seen = all.filter((_, p) => !(this.parts.flags[p]! & (HIDDEN | GHOST)));
    return this.model.boxOf(seen.length ? seen : all, explode);
  }
  /** Knoten zu einem Teil, null bei Teilen des Vergleichsstands */
  nodeOf(part: number): NodeKey | null { return part < this.model.nodeOf.length ? this.model.nodeOf[part]! : null; }
  /** Lage eines Teils in mm der Form nach Szene, in voller Genauigkeit */
  worldOf(part: number): { model: SceneModel; node: NodeKey } { const n = this.model.nodeOf.length; return part < n ? { model: this.model, node: this.model.nodeOf[part]! } : { model: this.#other!.model, node: this.#other!.nodes[part - n]! }; }

  /** Übernimmt ein umgewandeltes Paket. "shapeOf" übersetzt die Nummern des Pakets in die eigenen. Sichtbar wird es, sobald es auf der Grafikkarte liegt. */
  receive(d: Decoded, ready: () => void, shapeOf: (shape: number) => number = k => k): void {
    const base = this.store.add(d.block, () => { for (const s of d.shapes) this.shapes.enable(shapeOf(s.shape), s.level); ready(); });
    let opened = false;
    for (const s of d.shapes) {
      const k = shapeOf(s.shape), refs = Array.from({ length: s.count }, (_, i) => ({ address: d.address[s.from + i]!, cls: d.cls[s.from + i]!, triangles: d.triangles[s.from + i]! }));
      this.shapes.set(k, s.level, refs, base);
      if (s.solid && (this.solids[k]?.level ?? 9) > s.level) this.solids[k] = { solid: s.solid, level: s.level };
      if (s.edges) this.edges[k] = s.edges;
      if (s.open && !this.#open.has(k)) { this.#open.add(k); opened = true; }
    }
    if (opened) { for (let i = 0; i < this.parts.count; i++) if (this.#open.has(this.parts.shape[i]!)) this.parts.flags[i]! |= OPEN; this.parts.touchFlags(); }
  }

  /** Legt einen anderen Stand darüber. Gleiche Formen werden nicht doppelt geladen: "missing" nennt die Formen des anderen Stands, die noch fehlen. */
  compare(scene: Scene | null): { difference: SceneDifference; missing: number[]; shapeOf: (shape: number) => number } | null {
    const n = this.model.nodeOf.length;
    if (!scene) {
      if (!this.#other) return null;
      const parts = new PartTable(n); this.#other = null; this.state.compare(null); this.#place(parts, this.model, this.model.nodeOf, 0, k => k); this.parts = parts;
      return null;
    }
    const other = new SceneModel(scene, this.model.origin), difference = compareScenes(this.model.scene, scene, 0.005, this.model, other), known = new Map(this.geometry.map((g, i) => [g, i])), map = new Int32Array(scene.shapes.length).fill(-1), missing: number[] = [];
    const extra = [...difference.removed, ...difference.moved.map(m => m.other), ...difference.changed.map(m => m.other)];
    for (const node of extra) {
      const s = scene.nodes.shape[node]!; if (map[s]! >= 0) continue;
      const g = scene.shapes[s]!.geometryId; let k = known.get(g);
      if (k === undefined) {
        k = this.geometry.length; known.set(g, k); this.geometry.push(g); this.exact.push(scene.shapes[s]!.exact); this.solids.push(null); this.edges.push(null);
        const frames = new Float64Array((k + 1) * 4); frames.set(this.frames); frames.set(other.frames.subarray(s * 4, s * 4 + 4), k * 4); this.frames = frames; this.shapes.grow(k + 1);
        this.shapes.deviation.set(scene.shapes[s]!.deviation, k * 3);
      }
      map[s] = k; if (!this.solids[k]) missing.push(s);
    }
    const parts = new PartTable(n + extra.length), status = new Uint8Array(n + extra.length).fill(SAME);
    this.#place(parts, this.model, this.model.nodeOf, 0, k => k); this.#place(parts, other, extra, n, s => map[s]!);
    for (const node of difference.added) status[this.model.from[node]!] = ADDED;
    for (const { node } of difference.moved) status[this.model.from[node]!] = MOVED;
    for (const { node } of difference.changed) status[this.model.from[node]!] = MOVED;
    status.fill(REMOVED, n, n + difference.removed.length); status.fill(BEFORE, n + difference.removed.length);
    this.parts = parts; this.#other = { model: other, nodes: extra }; this.state.compare(status);
    return { difference, missing, shapeOf: s => map[s]! };
  }

  /** Kugel um alle Teile, bei Explosion größer */
  sphere(explode = 0): { center: Vec3; radius: number } {
    const { center: C, radius: R, matrix: M, count } = this.parts, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) { const v = C[i * 3 + a]! + M[i * 16 + 12 + a]! * explode; if (v < lo[a]!) lo[a] = v; if (v > hi[a]!) hi[a] = v; }
    if (!(lo[0]! <= hi[0]!)) return { center: [0, 0, 0], radius: 1 };
    const center: Vec3 = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2]; let radius = 1e-3;
    for (let i = 0; i < count; i++) { const o = i * 16 + 12; radius = Math.max(radius, Math.hypot(C[i * 3]! + M[o]! * explode - center[0], C[i * 3 + 1]! + M[o + 1]! * explode - center[1], C[i * 3 + 2]! + M[o + 2]! * explode - center[2]) + R[i]!); }
    return { center, radius };
  }
  pickScene(explode: number, cuts: Float32Array | null): PickScene { return { parts: this.parts, frames: this.frames, mesh: k => this.solids[k] ?? null, explode, cuts }; }
  /** Durchmesser des größten verbauten Teils je Form, 0 = nicht verbaut. Danach richtet sich, was zuerst lädt. */
  sizes(): Float64Array { const out = new Float64Array(this.geometry.length), { shape, radius, count } = this.parts; for (let i = 0; i < count; i++) out[shape[i]!] = Math.max(out[shape[i]!]!, radius[i]! * 2); return out; }
}
