// Flächen und Kanten einer Form: aus den exakten Merkmalen der Datei, sonst aus dem Netz geschätzt. Alles in mm der Form.
import type { Features } from '@plm/contracts';
import { cross, dot, length, normalize, sub, type Vec3 } from '../engine/math.ts';
import type { EdgeMesh, SolidMesh } from '../load/decode.ts';
import { commonAxis, fitCircle, fitCylinder, fitSphere } from './fit.ts';

export interface Face { kind: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'surface'; point: Vec3; direction?: Vec3; radius?: number; exact: boolean }
export interface Edge { kind: 'line' | 'circle' | 'curve'; start: Vec3; end: Vec3; center?: Vec3; normal?: Vec3; radius?: number; length: number; /** erste Strecke und Anzahl im Kantennetz */ segments: readonly [number, number] | Uint32Array; exact: boolean; closed: boolean }
const vec = (v: readonly number[] | undefined): Vec3 | undefined => (v ? [v[0]!, v[1]!, v[2]!] : undefined);

export class ShapeGeometry {
  readonly solid: SolidMesh | null; readonly level: number; readonly mesh: EdgeMesh | null; readonly features: Features | null;
  /** Rasterweite der Lage in mm: So ungenau dürfen Netzpunkte sein. */
  readonly grid: number;
  #edges: Edge[] | null = null; #edgeOf: Int32Array | null = null; #faceOf: Int32Array | null = null; readonly #faces = new Map<number, Face>();
  #around: { start: Uint32Array; list: Uint32Array; same: Uint32Array } | null = null;

  constructor(solid: { solid: SolidMesh; level: number } | null, mesh: EdgeMesh | null, features: Features | null, grid: number) { this.solid = solid?.solid ?? null; this.level = solid?.level ?? 0; this.mesh = mesh; this.features = features; this.grid = grid; }

  // ---------- Kanten ----------
  point(corner: number): Vec3 { const { positions: P, indices: I } = this.mesh!, v = I[corner]! * 3; return [P[v]!, P[v + 1]!, P[v + 2]!]; }
  get edges(): readonly Edge[] { this.#edges ??= this.mesh ? (this.features?.edges.length ? this.#fromFeatures() : this.#fromMesh()) : []; return this.#edges; }
  /** Kante, zu der eine Strecke des Kantennetzes gehört */
  edgeOf(segment: number): Edge | null {
    if (!this.mesh) return null;
    if (!this.#edgeOf) { const map = this.#edgeOf = new Int32Array(this.mesh.indices.length / 2).fill(-1); this.edges.forEach((e, i) => { if (e.segments instanceof Uint32Array) for (const s of e.segments) map[s] = i; else map.fill(i, e.segments[0], e.segments[0]! + e.segments[1]!); }); }
    return this.edges[this.#edgeOf[segment]!] ?? null;
  }
  /** Linienzug einer Kante */
  path(e: Edge): Vec3[] {
    const list = e.segments instanceof Uint32Array ? e.segments : Uint32Array.from({ length: e.segments[1]! }, (_, i) => e.segments[0]! + i), out: Vec3[] = []; let last: Vec3 | null = null;
    for (const s of list) { let a = this.point(s * 2), b = this.point(s * 2 + 1); if (last && length(sub(b, last)) < length(sub(a, last))) [a, b] = [b, a]; if (!last || length(sub(a, last)) > this.grid * 2) out.push(a); out.push(b); last = b; }
    return out;
  }
  #fromFeatures(): Edge[] {
    return this.features!.edges.map((f): Edge => {
      const [from, count] = f.segments, path = this.path({ segments: [from, count] } as unknown as Edge), first = path[0] ?? [0, 0, 0], last = path[path.length - 1] ?? first, closed = path.length > 2 && length(sub(first, last)) < this.grid * 4;
      const kind = f.kind === 'line' && f.start && f.end ? 'line' : f.kind === 'circle' && f.center && f.radius !== undefined ? 'circle' : 'curve';
      const round = kind === 'circle' ? fitCircle(closed ? path.slice(0, -1) : path) : null;
      return { kind, start: vec(f.start) ?? first, end: vec(f.end) ?? last, ...(kind === 'circle' && { center: vec(f.center)!, radius: f.radius!, ...(round && { normal: round.normal }) }), length: f.length, segments: [from, count], exact: true, closed };
    });
  }
  /** Ohne Merkmale: Strecken zu Zügen verbinden und jeden Zug in Geraden und Bögen zerlegen. */
  #fromMesh(): Edge[] {
    const n = this.mesh!.indices.length / 2, ids = new Map<string, number>(), at: number[][] = [], ends = new Uint32Array(n * 2), step = Math.max(this.grid * 3, 1e-5), used = new Uint8Array(n), out: Edge[] = [];
    for (let c = 0; c < n * 2; c++) { const p = this.point(c), key = `${Math.round(p[0] / step)},${Math.round(p[1] / step)},${Math.round(p[2] / step)}`; let id = ids.get(key); if (id === undefined) { id = at.length; ids.set(key, id); at.push([]); } ends[c] = id; at[id]!.push(c >> 1); }
    const direction = (s: number, from: number): Vec3 => normalize(ends[s * 2] === from ? sub(this.point(s * 2 + 1), this.point(s * 2)) : sub(this.point(s * 2), this.point(s * 2 + 1))), other = (s: number, v: number): number => (ends[s * 2] === v ? ends[s * 2 + 1]! : ends[s * 2]!);
    /** nächste Strecke an einer Ecke, falls der Zug dort glatt weiterläuft */
    const next = (s: number, v: number): number => { const l = at[v]!; if (l.length !== 2) return -1; const t = l[0] === s ? l[1]! : l[0]!; return t !== s && !used[t] && dot(direction(s, other(s, v)), direction(t, v)) > 0.8 ? t : -1; };
    for (let s = 0; s < n; s++) {
      if (used[s] || ends[s * 2] === ends[s * 2 + 1]) continue;
      used[s] = 1; const chain = [s];
      for (let v = ends[s * 2 + 1]!, t = next(s, v); t >= 0; v = other(t, v), t = next(chain[chain.length - 1]!, v)) { used[t] = 1; chain.push(t); }
      for (let v = ends[s * 2]!, t = next(s, v); t >= 0; v = other(t, v), t = next(chain[0]!, v)) { used[t] = 1; chain.unshift(t); }
      for (let i = 0; i < chain.length;) {
        // Das längste Stück, das eine Gerade oder ein Bogen ist
        let best = this.#classify(chain.slice(i)), j = chain.length;
        if (best.kind === 'curve' && chain.length - i > 1) {
          let lo = i + 1, hi = chain.length; best = this.#classify(chain.slice(i, lo));
          while (hi - lo > 1) { const mid = (lo + hi) >> 1, e = this.#classify(chain.slice(i, mid)); if (e.kind === 'curve') hi = mid; else { lo = mid; best = e; } }
          j = lo;
          // Nur eine einzelne Strecke gefunden, obwohl es in Kurven weitergeht: Der Rest ist eine freie Kurve.
          if (j === i + 1 && chain.length - i > 6 && this.#classify(chain.slice(i, i + 4)).kind === 'curve') { best = this.#classify(chain.slice(i)); j = chain.length; }
        }
        out.push(best); i = j;
      }
    }
    return out;
  }
  #classify(chain: number[]): Edge {
    const segments = Uint32Array.from(chain), path = this.path({ segments } as unknown as Edge), start = path[0]!, end = path[path.length - 1]!, closed = path.length > 3 && length(sub(start, end)) < this.grid * 4, base = { start, end, segments, exact: false, closed };
    let sum = 0; for (let i = 0; i + 1 < path.length; i++) sum += length(sub(path[i + 1]!, path[i]!));
    if (!closed) { const u = normalize(sub(end, start)); let off = 0; for (const p of path) off = Math.max(off, length(cross(sub(p, start), u))); if (off < Math.max(this.grid * 1.5, sum * 1e-5)) return { ...base, kind: 'line', length: length(sub(end, start)) }; }
    const c = fitCircle(closed ? path.slice(0, -1) : path);
    if (c && c.error < Math.max(this.grid * 2.5, c.radius * 0.004)) { let a = 0; for (let i = 0; i + 1 < path.length; i++) a += 2 * Math.asin(Math.min(1, length(sub(path[i + 1]!, path[i]!)) / (2 * c.radius))); return { ...base, kind: 'circle', center: c.center, normal: c.normal, radius: c.radius, length: closed ? 2 * Math.PI * c.radius : a * c.radius }; }
    return { ...base, kind: 'curve', length: sum };
  }

  // ---------- Flächen ----------
  faceOf(triangle: number): Face | null {
    if (!this.solid || triangle < 0) return null;
    const f = this.features;
    if (f?.faces.length && this.level === 0) {
      if (!this.#faceOf) { const map = this.#faceOf = new Int32Array(this.solid.indices.length / 3).fill(-1); f.faces.forEach((x, i) => map.fill(i, x.triangles[0], x.triangles[0]! + x.triangles[1]!)); }
      const x = f.faces[this.#faceOf[triangle]!];
      if (x) { const point = vec(x.origin), direction = vec(x.axis), known = point && (x.kind === 'sphere' || direction) && (x.kind === 'plane' || x.kind === 'cylinder' || x.kind === 'cone' || x.kind === 'sphere'); return { kind: known ? x.kind as Face['kind'] : 'surface', point: point ?? this.#corner(triangle, 0), ...(direction && known && { direction: normalize(direction) }), ...(x.radius !== undefined && (x.kind === 'cylinder' || x.kind === 'sphere') && { radius: x.radius }), exact: !!known }; }
    }
    let known = this.#faces.get(triangle);
    if (!known) { known = this.#estimate(triangle); this.#faces.set(triangle, known); }
    return known;
  }
  #corner(t: number, k: number): Vec3 { const { positions: P, indices: I } = this.solid!, v = I[t * 3 + k]! * 3; return [P[v]!, P[v + 1]!, P[v + 2]!]; }
  #normal(t: number): Vec3 { const a = this.#corner(t, 0); return normalize(cross(sub(this.#corner(t, 1), a), sub(this.#corner(t, 2), a))); }
  /** Dreiecke rund um eine Ecke, über alle Ecken am selben Ort */
  #neighbours(t: number, visit: (t: number) => void): void {
    const { positions: P, indices: I } = this.solid!, step = Math.max(this.grid * 2, 1e-5);
    if (!this.#around) {
      const n = P.length / 3, ids = new Map<string, number>(), same = new Uint32Array(n);
      for (let v = 0; v < n; v++) { const key = `${Math.round(P[v * 3]! / step)},${Math.round(P[v * 3 + 1]! / step)},${Math.round(P[v * 3 + 2]! / step)}`; let id = ids.get(key); if (id === undefined) { id = ids.size; ids.set(key, id); } same[v] = id; }
      const start = new Uint32Array(ids.size + 1), list = new Uint32Array(I.length);
      for (const v of I) start[same[v]! + 1]!++;
      for (let i = 0; i < ids.size; i++) start[i + 1]! += start[i]!;
      const at = start.slice(); I.forEach((v, i) => { list[at[same[v]!]!++] = Math.floor(i / 3); });
      this.#around = { start, list, same };
    }
    const { start, list, same } = this.#around;
    for (let k = 0; k < 3; k++) { const id = same[I[t * 3 + k]!]!; for (let i = start[id]!; i < start[id + 1]!; i++) visit(list[i]!); }
  }
  #flood(first: number, accept: (t: number) => boolean, limit = 20_000): number[] { const seen = new Set([first]), out = [first]; for (let i = 0; i < out.length && out.length < limit; i++) this.#neighbours(out[i]!, t => { if (!seen.has(t)) { seen.add(t); if (accept(t)) out.push(t); } }); return out; }
  #points(list: number[]): Vec3[] { const seen = new Set<number>(), out: Vec3[] = [], { indices: I } = this.solid!, { same } = this.#around!; for (const t of list) for (let k = 0; k < 3; k++) { const id = same[I[t * 3 + k]!]!; if (!seen.has(id)) { seen.add(id); out.push(this.#corner(t, k)); } } return out; }

  #estimate(t: number): Face {
    const n = this.#normal(t), o = this.#corner(t, 0), { normals: N, indices: I } = this.solid!, shading = [0, 1, 2].map((k): Vec3 => { const v = I[t * 3 + k]! * 3; return [N[v]!, N[v + 1]!, N[v + 2]!]; }), tolerance = Math.max(this.grid * 3, 1e-4);
    // Weicht die Schattierung an keiner Ecke von der Fläche ab, ist sie eben.
    if (shading.every(s => dot(s, n) > 0.9994)) {
      const flat = this.#flood(t, k => dot(this.#normal(k), n) > 0.9998 && [0, 1, 2].every(c => Math.abs(dot(sub(this.#corner(k, c), o), n)) < tolerance));
      let sum: Vec3 = [0, 0, 0], middle: Vec3 = [0, 0, 0], weight = 0;
      for (const k of flat) { const a = this.#corner(k, 0), b = this.#corner(k, 1), c = this.#corner(k, 2), x = cross(sub(b, a), sub(c, a)), w = length(x); sum = [sum[0] + x[0], sum[1] + x[1], sum[2] + x[2]]; middle = [middle[0] + (a[0] + b[0] + c[0]) / 3 * w, middle[1] + (a[1] + b[1] + c[1]) / 3 * w, middle[2] + (a[2] + b[2] + c[2]) / 3 * w]; weight += w; }
      return { kind: 'plane', point: weight ? [middle[0] / weight, middle[1] / weight, middle[2] / weight] : o, direction: normalize(sum), exact: false };
    }
    // Gekrümmt: Aus den Richtungen an den drei Ecken folgt eine erste Vermutung, die sich über die Nachbarn bestätigen muss.
    const near = this.#flood(t, () => true, 24).filter(k => dot(this.#normal(k), n) > 0.8), normals = near.map(k => this.#normal(k));
    const axis = commonAxis(normals), cylinder = this.#grow(t, near, normals.every(m => Math.abs(dot(m, axis)) < 0.03) ? axis : null);
    if (cylinder) return cylinder;
    const ball = this.#grow(t, near, null);
    return ball ?? { kind: 'surface', point: o, exact: false };
  }
  /** Weitet eine Vermutung auf die Nachbarn aus und rechnet sie dabei genauer. */
  #grow(t: number, near: number[], axis: Vec3 | null): Face | null {
    let region = near, face: Face | null = null;
    for (let round = 0; round < 3; round++) {
      const points = this.#points(region), fit = axis ? fitCylinder(points, axis) : fitSphere(points), rough = round === 0 ? 0.08 : 0.006;
      if (!fit || !(fit.radius > 0)) return null;
      const tolerance = Math.max(this.grid * 3, fit.radius * rough), center: Vec3 = 'point' in fit ? fit.point : fit.center;
      if (round > 0 && fit.error > tolerance) return null;
      const off = (p: Vec3): number => { const d = sub(p, center), h = axis ? dot(d, axis) : 0; return Math.abs(Math.sqrt(Math.max(0, dot(d, d) - h * h)) - fit.radius); };
      region = this.#flood(t, k => [0, 1, 2].every(c => off(this.#corner(k, c)) < tolerance) && (!axis || Math.abs(dot(this.#normal(k), axis)) < 0.05));
      if (axis && round < 2) axis = commonAxis(region.map(k => this.#normal(k)));
      face = axis ? { kind: 'cylinder', point: center, direction: axis, radius: fit.radius, exact: false } : { kind: 'sphere', point: center, radius: fit.radius, exact: false };
    }
    return region.length >= 4 ? face : null;
  }
}
