// Entscheidet je Bild, welches Teil in welcher Feinheit gezeichnet wird, und packt alle Teile gleicher Größenklasse in einen Zeichenbefehl.
// Reine Rechnung ohne Grafikkarte, deshalb lassen sich Zeichenbefehle und Dreiecke im Test nachzählen.
import { CLASS_SIZES } from '../mesh/encode.ts';
import type { PartTable } from './parts.ts';
import { LEVELS, type ShapeTable } from './shapes.ts';

export interface View {
  /** sechs Ebenen zu vier Zahlen, innen ist positiv: links, rechts, unten, oben, nah, fern */
  planes: Float32Array;
  eye: ArrayLike<number>;
  /** Bildpunkte je mm in 1 mm Entfernung */
  pixels: number;
}
export interface ListOptions {
  /** höchste Abweichung in Bildpunkten, 0 = immer die feinste Stufe */
  maxError: number;
  /** kleinere Teile entfallen, Durchmesser in Bildpunkten */
  minSize: number;
  explode: number;
  /** Teile, bei denen (flags & mask) nicht gleich want ist, entfallen */
  mask: number; want: number;
  /** weiß, was aus welcher Richtung verdeckt ist; fehlt die Angabe, gilt alles als sichtbar */
  occlusion?: { visible(part: number, dx: number, dy: number, dz: number): boolean } | null;
  /** Stufe fest vorgeben, 3 = Kanten */
  level?: number;
  /** Reihenfolge der Teile, vorn zuerst */
  order?: Uint32Array | null;
  cull?: boolean;
}
export interface Batch { cls: number; first: number; count: number }

export class DrawList {
  instances = new Uint32Array(4096);
  batches: Batch[] = [];
  length = 0; parts = 0; triangles = 0; vertices = 0;
  readonly #count = new Uint32Array(CLASS_SIZES.length); readonly #at = new Uint32Array(CLASS_SIZES.length);
  #pick = new Int32Array(1024);

  build(parts: PartTable, shapes: ShapeTable, view: View, o: ListOptions): this {
    const { center, radius, flags, matrix, shape } = parts, { first, pieces, cls, address, triangles, deviation, loaded } = shapes, { planes: p, eye } = view;
    const n = parts.count, count = this.#count.fill(0), ex = eye[0]!, ey = eye[1]!, ez = eye[2]!, occlusion = o.occlusion ?? null, order = o.order ?? null, cull = o.cull !== false;
    if (this.#pick.length < n) this.#pick = new Int32Array(n);
    const pick = this.#pick;
    let total = 0, drawn = 0;
    for (let i = 0; i < n; i++) {
      pick[i] = -1;
      if ((flags[i]! & o.mask) !== o.want) continue;
      const s = shape[i]!, have = loaded[s]!;
      if (have === 0) continue;
      const k = i * 3, m = i * 16 + 12, r = radius[i]!;
      const x = center[k]! + matrix[m]! * o.explode, y = center[k + 1]! + matrix[m + 1]! * o.explode, z = center[k + 2]! + matrix[m + 2]! * o.explode;
      if (cull && (p[0]! * x + p[1]! * y + p[2]! * z + p[3]! < -r || p[4]! * x + p[5]! * y + p[6]! * z + p[7]! < -r || p[8]! * x + p[9]! * y + p[10]! * z + p[11]! < -r || p[12]! * x + p[13]! * y + p[14]! * z + p[15]! < -r || p[16]! * x + p[17]! * y + p[18]! * z + p[19]! < -r)) continue;
      const d = Math.sqrt((x - ex) * (x - ex) + (y - ey) * (y - ey) + (z - ez) * (z - ez)), near = Math.max(d - r, 1e-3);
      if (o.minSize > 0 && 2 * r * view.pixels / near < o.minSize) continue;
      // Große Teile sieht man aus vielen Richtungen zugleich, bei ihnen lohnt die Prüfung nicht.
      if (occlusion !== null && d > r * 8 && !occlusion.visible(i, ex - x, ey - y, ez - z)) continue;
      let level = o.level ?? 0;
      if (o.level === undefined) {
        if (o.maxError > 0) { const limit = o.maxError * near / view.pixels; level = deviation[s * 3 + 2]! <= limit ? 2 : deviation[s * 3 + 1]! <= limit ? 1 : 0; }
        // Fehlt die Stufe noch, zuerst die nächstgröbere, dann die nächstfeinere nehmen.
        if (!(have & (1 << level))) { const wish = level; while (level < 3 && !(have & (1 << level))) level++; if (level === 3) { level = wish; while (level >= 0 && !(have & (1 << level))) level--; } if (level < 0) continue; }
      } else if (!(have & (1 << level))) continue;
      const e = s * LEVELS + level, f = first[e]!, c = pieces[e]!;
      if (c === 0) continue;
      pick[i] = e; drawn++;
      for (let j = f; j < f + c; j++) { count[cls[j]!]!++; total++; }
    }
    if (this.instances.length < total * 2) this.instances = new Uint32Array(Math.ceil(total * 2.5));
    // Große Netze zuerst: Sie verdecken am meisten.
    const at = this.#at; let sum = 0;
    this.batches.length = 0; this.vertices = 0;
    for (let c = CLASS_SIZES.length - 1; c >= 0; c--) { at[c] = sum; if (count[c]!) { this.batches.push({ cls: c, first: sum, count: count[c]! }); this.vertices += count[c]! * CLASS_SIZES[c]!; } sum += count[c]!; }
    const out = this.instances; let tri = 0;
    for (let j = 0; j < n; j++) {
      const i = order ? order[j]! : j, e = pick[i]!;
      if (e < 0) continue;
      const f = first[e]!, c = pieces[e]!;
      for (let q = f; q < f + c; q++) { const slot = at[cls[q]!]!++ * 2; out[slot] = i; out[slot + 1] = address[q]!; tri += triangles[q]!; }
    }
    this.length = total; this.parts = drawn; this.triangles = tri;
    return this;
  }
}

/** Ebenen des Sichtkegels aus der Gesamtmatrix. */
export function frustumPlanes(out: Float32Array, m: ArrayLike<number>): Float32Array {
  const row = (i: number): [number, number, number, number] => [m[i]!, m[4 + i]!, m[8 + i]!, m[12 + i]!], w = row(3);
  let k = 0;
  for (const i of [0, 1, 2]) for (const sign of [1, -1]) {
    const r = row(i), a = w[0] + sign * r[0], b = w[1] + sign * r[1], c = w[2] + sign * r[2], d = w[3] + sign * r[3], l = Math.hypot(a, b, c) || 1;
    out[k++] = a / l; out[k++] = b / l; out[k++] = c / l; out[k++] = d / l;
  }
  return out;
}
