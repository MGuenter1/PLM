// Übersetzt die Szene des Vertrags in Tabellen: Reihenfolge, Lagen, Hüllen und Explosion. Reine Rechnung, ohne Grafikkarte.
import type { Scene } from '@plm/contracts';
import type { NodeKey } from '@plm/core/runtime';
import type { Vec3 } from '../engine/math.ts';
import { MIRRORED, PartTable } from '../engine/parts.ts';

export const GREY: readonly [number, number, number] = [0xb7, 0xbc, 0xc4];
export function parseColor(text: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(text.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.replace(/./g, '$&$&') : m[1]!, v = parseInt(h, 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
}

export class SceneModel {
  readonly scene: Scene; readonly count: number;
  /** Mitte der Szene. Alles rechnet relativ dazu, damit auch weit entfernte Koordinaten genau bleiben. */
  readonly origin: Vec3;
  /** Knoten in der Reihenfolge Eltern vor Kindern */
  readonly order: Uint32Array;
  /** Teile liegen in dieser Reihenfolge. Ein Knoten umfasst die Teile from bis to (ohne to). */
  readonly nodeOf: Uint32Array; readonly from: Uint32Array; readonly to: Uint32Array;
  /** je Knoten 12 Zahlen: Lage in der Szene, zeilenweise, relativ zu "origin" */
  readonly world: Float64Array;
  /** je Knoten sechs Zahlen: Hülle aller Teile darunter, leer = Infinity */
  readonly box: Float64Array;
  /** je Knoten: wohin es bei der Explosion fährt */
  readonly burst: Float64Array;
  /** je Form Maßstab und Versatz der gerasterten Lage */
  readonly frames: Float64Array;
  readonly sphere: { center: Vec3; radius: number };

  constructor(scene: Scene, origin?: Vec3) {
    const { nodes: N, shapes } = scene, n = N.parent.length, b = scene.bbox;
    this.scene = scene; this.count = n;
    this.origin = origin ?? (b.every(Number.isFinite) && b[0]! <= b[3]! ? [(b[0]! + b[3]!) / 2, (b[1]! + b[4]!) / 2, (b[2]! + b[5]!) / 2] : [0, 0, 0]);

    // Kinder je Knoten sammeln, dann von oben nach unten durchlaufen
    const start = new Uint32Array(n + 2), children = new Uint32Array(n), roots: number[] = [];
    for (let i = 0; i < n; i++) { const p = N.parent[i]!; if (p >= 0 && p < n && p !== i) start[p + 2]!++; else roots.push(i); }
    for (let i = 0; i < n; i++) start[i + 2]! += start[i + 1]!;
    for (let i = 0; i < n; i++) { const p = N.parent[i]!; if (p >= 0 && p < n && p !== i) children[start[p + 1]!++] = i; }
    this.order = new Uint32Array(n); this.from = new Uint32Array(n); this.to = new Uint32Array(n); this.world = new Float64Array(n * 12); this.box = new Float64Array(n * 6); this.burst = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) this.box.set([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], i * 6);
    const stack = [...roots].reverse(), nodeOf: number[] = []; let at = 0;
    while (stack.length) {
      const i = stack.pop()!;
      if (i < 0) { this.to[~i] = nodeOf.length; continue; }
      this.order[at++] = i; this.from[i] = nodeOf.length;
      const p = N.parent[i]!, W = this.world, o = i * 12, T = N.transform, m = (k: number): number => T[o + k] ?? (k % 5 === 0 ? 1 : 0);
      if (p >= 0 && p < n && p !== i) {
        const q = p * 12;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) W[o + r * 4 + c] = W[q + r * 4]! * m(c) + W[q + r * 4 + 1]! * m(4 + c) + W[q + r * 4 + 2]! * m(8 + c) + (c === 3 ? W[q + r * 4 + 3]! : 0);
      } else for (let k = 0; k < 12; k++) W[o + k] = m(k) - (k % 4 === 3 ? this.origin[k >> 2]! : 0);
      if (N.shape[i]! >= 0 && N.shape[i]! < shapes.length) nodeOf.push(i);
      stack.push(~i);
      for (let k = start[i + 1]! - 1; k >= start[i]!; k--) stack.push(children[k]!);
    }
    if (at < n) throw new Error('Die Struktur des 3D-Modells ist beschädigt.');   // Kreis in der Baugruppenstruktur
    this.nodeOf = Uint32Array.from(nodeOf);

    this.frames = new Float64Array(shapes.length * 4);
    shapes.forEach((s, i) => {
      // Etwas Luft um den Hüllquader: Vereinfachte Stufen dürfen eine Spur überstehen.
      const x = s.bbox, extent = Math.max(x[3]! - x[0]!, x[4]! - x[1]!, x[5]! - x[2]!, 1e-6), air = extent * 0.002 + Math.min(extent * 0.05, Math.max(...s.deviation, 0));
      this.frames.set([(extent + 2 * air) / 65535, x[0]! - air, x[1]! - air, x[2]! - air], i * 4);
    });

    // Hüllen von unten nach oben
    const B = this.box, W = this.world;
    for (let k = n - 1; k >= 0; k--) {
      const i = this.order[k]!, s = N.shape[i]!, o = i * 6, w = i * 12;
      if (s >= 0 && s < shapes.length) {
        const x = shapes[s]!.bbox, cx = (x[0]! + x[3]!) / 2, cy = (x[1]! + x[4]!) / 2, cz = (x[2]! + x[5]!) / 2, hx = (x[3]! - x[0]!) / 2, hy = (x[4]! - x[1]!) / 2, hz = (x[5]! - x[2]!) / 2;
        for (let r = 0; r < 3; r++) { const a = w + r * 4, c = W[a]! * cx + W[a + 1]! * cy + W[a + 2]! * cz + W[a + 3]!, h = Math.abs(W[a]!) * hx + Math.abs(W[a + 1]!) * hy + Math.abs(W[a + 2]!) * hz; B[o + r] = Math.min(B[o + r]!, c - h); B[o + 3 + r] = Math.max(B[o + 3 + r]!, c + h); }
      }
      const p = N.parent[i]!;
      if (p >= 0 && p < n && p !== i) for (let r = 0; r < 3; r++) { B[p * 6 + r] = Math.min(B[p * 6 + r]!, B[o + r]!); B[p * 6 + 3 + r] = Math.max(B[p * 6 + 3 + r]!, B[o + 3 + r]!); }
    }
    this.sphere = this.#hull(roots);
    this.#explosion(start, children, roots);
  }

  #hull(nodes: ArrayLike<number>): { center: Vec3; radius: number } {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < nodes.length; i++) { const o = nodes[i]! * 6; for (let r = 0; r < 3; r++) { lo[r] = Math.min(lo[r]!, this.box[o + r]!); hi[r] = Math.max(hi[r]!, this.box[o + 3 + r]!); } }
    if (!(lo[0]! <= hi[0]!)) return { center: [0, 0, 0], radius: 1 };
    const center: Vec3 = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, (lo[2]! + hi[2]!) / 2];
    return { center, radius: Math.max(1e-3, Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2) };
  }
  /** Quader um die genannten Knoten, bei Explosion an ihrer verschobenen Stelle */
  boxOf(nodes: readonly NodeKey[], explode = 0): { lo: Vec3; hi: Vec3 } | null {
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const k of nodes) for (let p = this.from[k] ?? 0; p < (this.to[k] ?? 0); p++) { const i = this.nodeOf[p]!; for (let r = 0; r < 3; r++) { const d = this.burst[i * 3 + r]! * explode; lo[r] = Math.min(lo[r]!, this.box[i * 6 + r]! + d); hi[r] = Math.max(hi[r]!, this.box[i * 6 + 3 + r]! + d); } }
    return lo[0] <= hi[0] ? { lo, hi } : null;
  }

  /** Jede Baugruppe fährt von der Mitte ihrer Obergruppe weg, ihre Teile zusätzlich voneinander. */
  #explosion(start: Uint32Array, children: Uint32Array, roots: number[]): void {
    const B = this.box, X = this.burst, center = (i: number, r: number): number => (B[i * 6 + r]! + B[i * 6 + 3 + r]!) / 2;
    const spread = (parent: number, list: ArrayLike<number>): void => {
      const own = parent >= 0, size = own ? Math.hypot(B[parent * 6 + 3]! - B[parent * 6]!, B[parent * 6 + 4]! - B[parent * 6 + 1]!, B[parent * 6 + 5]! - B[parent * 6 + 2]!) : this.sphere.radius * 2, middle: number[] = [];
      for (let k = 0; k < list.length; k++) {
        const i = list[k]!;
        if (!(B[i * 6]! <= B[i * 6 + 3]!)) continue;
        let far = 0; for (let r = 0; r < 3; r++) { const d = center(i, r) - (own ? center(parent, r) : this.sphere.center[r]!); X[i * 3 + r] = (own ? X[parent * 3 + r]! : 0) + (list.length > 1 ? d : 0); far = Math.max(far, Math.abs(d)); }
        if (far < size * 0.02) middle.push(i);
      }
      if (middle.length < 2) return;
      // Ineinander steckende Teile, zum Beispiel die Ringe eines Lagers, haben dieselbe Mitte. Sie fahren entlang ihrer dünnsten Richtung auseinander.
      const extent = (i: number, r: number): number => B[i * 6 + 3 + r]! - B[i * 6 + r]!, volume = (i: number): number => extent(i, 0) * extent(i, 1) * extent(i, 2);
      middle.sort((a, b) => volume(b) - volume(a));
      const axis = [0, 1, 2].reduce((a, r) => (extent(middle[0]!, r) < extent(middle[0]!, a) ? r : a), 0);
      let up = extent(middle[0]!, axis) / 2, down = up;
      middle.slice(1).forEach((i, k) => { const w = extent(i, axis) * 1.25; if (k % 2 === 0) { X[i * 3 + axis]! += up + w / 2; up += w; } else { X[i * 3 + axis]! -= down + w / 2; down += w; } });
    };
    // Eine einzelne Wurzel bleibt stehen.
    spread(-1, roots.length > 1 ? roots : []);
    for (const i of this.order) spread(i, children.subarray(start[i]!, start[i + 1]!));
  }

  /** Lage eines Teils von gerasterten Zahlen in die Szene, dazu Kugel, Farbe und Spiegelung */
  fill(parts: PartTable, part: number, node: NodeKey, shape: number, frame: ArrayLike<number>, at: number): void {
    const W = this.world, w = node * 12, M = parts.matrix, m = part * 16, s = frame[at]!, box = this.scene.shapes[this.scene.nodes.shape[node]!]!.bbox;
    for (let r = 0; r < 3; r++) {
      const a = W[w + r * 4]!, b = W[w + r * 4 + 1]!, c = W[w + r * 4 + 2]!;
      M[m + r * 4] = a * s; M[m + r * 4 + 1] = b * s; M[m + r * 4 + 2] = c * s; M[m + r * 4 + 3] = a * frame[at + 1]! + b * frame[at + 2]! + c * frame[at + 3]! + W[w + r * 4 + 3]!;
      M[m + 12 + r] = this.burst[node * 3 + r]!;
      parts.center[part * 3 + r] = (a * (box[0]! + box[3]!) + b * (box[1]! + box[4]!) + c * (box[2]! + box[5]!)) / 2 + W[w + r * 4 + 3]!;
    }
    const size = [0, 1, 2].map(c => Math.hypot(W[w + c]!, W[w + 4 + c]!, W[w + 8 + c]!)), scale = Math.max(...size) || 1;
    M[m + 15] = scale;
    parts.radius[part] = Math.hypot((box[3]! - box[0]!) * size[0]!, (box[4]! - box[1]!) * size[1]!, (box[5]! - box[2]!) * size[2]!) / 2;
    parts.shape[part] = shape;
    const det = W[w]! * (W[w + 5]! * W[w + 10]! - W[w + 6]! * W[w + 9]!) - W[w + 1]! * (W[w + 4]! * W[w + 10]! - W[w + 6]! * W[w + 8]!) + W[w + 2]! * (W[w + 4]! * W[w + 9]! - W[w + 5]! * W[w + 8]!);
    if (det < 0) parts.flags[part]! |= MIRRORED;
  }
  /** Farbe je Knoten, von oben vererbt */
  colors(): Uint8Array {
    const N = this.scene.nodes, out = new Uint8Array(this.count * 3);
    for (const i of this.order) { const own = N.color[i] ? parseColor(N.color[i]!) : null, p = N.parent[i]!; out.set(own ?? (p >= 0 && p < this.count && p !== i ? out.subarray(p * 3, p * 3 + 3) : GREY), i * 3); }
    return out;
  }
}
