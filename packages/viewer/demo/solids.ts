// Beispielkörper mit bekannten Maßen: Drehteile und Platten. Jede Fläche und jede Kante trägt ihre exakten Merkmale, wie sie der Umwandler aus STEP liest.
// Damit lässt sich prüfen, ob Messungen im Viewer stimmen.
import type { Features } from '@plm/contracts';
import { ShapeUtils, Vector2 } from 'three-prototyp';
import { weld, type Mesh } from '../src/mesh/weld.ts';

export interface Solid { mesh: Mesh; edges: { positions: Float32Array; indices: Uint32Array }; features: Features }
type P2 = readonly [number, number];
type P3 = [number, number, number];

class Builder {
  readonly points: number[] = []; readonly normals: number[] = []; readonly lines: number[] = []; readonly features: Features = { faces: [], edges: [] };
  /** Eine Fläche aus Dreiecken. "normal" liefert die Richtung an einer Ecke. */
  face(info: Omit<Features['faces'][number], 'triangles' | 'area'>, triangles: P3[], normal: (p: P3) => P3): void {
    const from = this.points.length / 9; let area = 0;
    for (let i = 0; i < triangles.length; i += 3) {
      let [a, b, c] = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
      const n = cross(sub(b, a), sub(c, a)), l = Math.hypot(...n), m = normal(a), k = normal(b), q = normal(c);
      if (l < 1e-12) continue;
      if (n[0] * (m[0] + k[0] + q[0]) + n[1] * (m[1] + k[1] + q[1]) + n[2] * (m[2] + k[2] + q[2]) < 0) [b, c] = [c, b];     // Umlaufsinn nach außen
      for (const p of [a, b, c]) { this.points.push(...p); this.normals.push(...normal(p)); }
      area += l / 2;
    }
    this.features.faces.push({ ...info, triangles: [from, this.points.length / 9 - from], area });
  }
  edge(info: Omit<Features['edges'][number], 'segments'>, points: P3[]): void {
    const from = this.lines.length / 6;
    for (let i = 0; i + 1 < points.length; i++) this.lines.push(...points[i]!, ...points[i + 1]!);
    this.features.edges.push({ ...info, segments: [from, this.lines.length / 6 - from] });
  }
  finish(): Solid {
    const mesh = weld(this.points, this.normals, null), lines = weld(this.lines, null, null);
    return { mesh, edges: { positions: lines.positions, indices: lines.indices }, features: this.features };
  }
}
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Teilung eines Kreises, damit die Sehne höchstens 0,02 mm oder 0,2 % vom Radius abweicht. */
export const segmentsFor = (radius: number): number => Math.max(16, Math.ceil(Math.PI / Math.acos(1 - Math.min(0.05, Math.max(0.02 / radius, 0.002))) / 4) * 4);

/** Drehteil um die Z-Achse. "profile" ist ein geschlossener Zug aus [Höhe z, Radius r], innen liegt links. "arc" je Strecke macht daraus eine Kugelfläche um einen Punkt der Achse. */
export function lathe(profile: P2[], n = segmentsFor(Math.max(...profile.map(p => p[1])))): Solid {
  const b = new Builder(), at = (z: number, r: number, k: number): P3 => { const a = (k % n) / n * 2 * Math.PI; return [Math.cos(a) * r, Math.sin(a) * r, z]; };
  profile.forEach(([z0, r0], i) => {
    const [z1, r1] = profile[(i + 1) % profile.length]!, l = Math.hypot(z1 - z0, r1 - r0), nz = -(r1 - r0) / l, nr = (z1 - z0) / l, triangles: P3[] = [];
    if (r0 < 1e-9 && r1 < 1e-9) return;
    for (let k = 0; k < n; k++) { const p = at(z0, r0, k), q = at(z0, r0, k + 1), s = at(z1, r1, k), t = at(z1, r1, k + 1); if (r0 > 1e-9) triangles.push(p, q, t); if (r1 > 1e-9) triangles.push(p, t, s); }
    const kind = Math.abs(z1 - z0) < 1e-9 ? 'plane' as const : Math.abs(r1 - r0) < 1e-9 ? 'cylinder' as const : 'cone' as const;
    b.face({ kind, origin: [0, 0, z0], axis: kind === 'plane' ? [0, 0, Math.sign(nz)] : [0, 0, 1], ...(kind === 'cylinder' && { radius: r0 }) }, triangles,
      p => { const r = Math.hypot(p[0], p[1]); return r < 1e-9 ? [0, 0, kind === 'plane' ? Math.sign(nz) : nz] : [p[0] / r * nr, p[1] / r * nr, nz]; });
    if (r0 > 1e-9) b.edge({ kind: 'circle', center: [0, 0, z0], radius: r0, length: 2 * Math.PI * r0 }, Array.from({ length: n + 1 }, (_, k) => at(z0, r0, k)));
  });
  return b.finish();
}
export const cylinder = (radius: number, height: number): Solid => lathe([[0, 0], [0, radius], [height, radius], [height, 0]].map(([z, r]) => [z!, r!] as const));
export const ring = (inner: number, outer: number, height: number): Solid => lathe([[0, inner], [0, outer], [height, outer], [height, inner]]);
export function ball(radius: number): Solid {
  const b = new Builder(), n = 24, m = 12, at = (i: number, k: number): P3 => { const u = i / m * Math.PI, a = (k % n) / n * 2 * Math.PI; return i === 0 ? [0, 0, radius] : i === m ? [0, 0, -radius] : [Math.sin(u) * Math.cos(a) * radius, Math.sin(u) * Math.sin(a) * radius, Math.cos(u) * radius]; }, triangles: P3[] = [];
  for (let i = 0; i < m; i++) for (let k = 0; k < n; k++) { if (i > 0) triangles.push(at(i, k), at(i, k + 1), at(i + 1, k + 1)); if (i < m - 1) triangles.push(at(i, k), at(i + 1, k + 1), at(i + 1, k)); }
  b.face({ kind: 'sphere', origin: [0, 0, 0], radius }, triangles, p => [p[0] / radius, p[1] / radius, p[2] / radius]);
  return b.finish();
}

/** Platte in der XY-Ebene: Umriss, darin runde Bohrungen, von z = 0 bis "height". */
export function plate(outline: P2[], holes: { x: number; y: number; r: number }[], height: number, smooth = false): Solid {
  const b = new Builder(), area = outline.reduce((s, [x, y], i) => { const [u, v] = outline[(i + 1) % outline.length]!; return s + x * v - u * y; }, 0), out = area < 0 ? [...outline].reverse() : outline;
  const rings = holes.map(h => { const n = segmentsFor(h.r); return Array.from({ length: n }, (_, k): P2 => [h.x + Math.cos(k / n * 2 * Math.PI) * h.r, h.y + Math.sin(k / n * 2 * Math.PI) * h.r]); });
  const contour = out.map(p => new Vector2(p[0], p[1])), inner = rings.map(r => r.map(p => new Vector2(p[0], p[1]))), all: P2[] = [...out, ...rings.flat()], faces = ShapeUtils.triangulateShape(contour, inner) as number[][];
  for (const [z, up] of [[0, -1], [height, 1]] as const) b.face({ kind: 'plane', origin: [out[0]![0], out[0]![1], z], axis: [0, 0, up] }, faces.flatMap(f => f.map((i): P3 => [all[i]![0], all[i]![1], z])), () => [0, 0, up]);
  const m = out.length, normals = out.map(([x, y], i): P2 => { const [u, v] = out[(i + 1) % m]!, l = Math.hypot(u - x, v - y); return [(v - y) / l, -(u - x) / l]; });
  const soft = (i: number, j: number): boolean => smooth && normals[i]![0] * normals[j]![0] + normals[i]![1] * normals[j]![1] > 0.9, mean = (i: number, j: number): P3 => { const x = normals[i]![0] + normals[j]![0], y = normals[i]![1] + normals[j]![1], l = Math.hypot(x, y); return [x / l, y / l, 0]; };
  for (let i = 0; i < m; i++) {
    const [x, y] = out[i]!, [u, v] = out[(i + 1) % m]!, n = normals[i]!, before = (i + m - 1) % m, after = (i + 1) % m, own: P3 = [n[0], n[1], 0], start = soft(before, i) ? mean(before, i) : own, end = soft(i, after) ? mean(i, after) : own;
    b.face({ kind: smooth ? 'other' : 'plane', origin: [x, y, 0], axis: own }, [[x, y, 0], [u, v, 0], [u, v, height], [x, y, 0], [u, v, height], [x, y, height]], p => (p[0] === x && p[1] === y ? start : end));
    for (const z of [0, height]) b.edge({ kind: 'line', start: [x, y, z], end: [u, v, z], length: Math.hypot(u - x, v - y) }, [[x, y, z], [u, v, z]]);
    if (!soft(before, i)) b.edge({ kind: 'line', start: [x, y, 0], end: [x, y, height], length: height }, [[x, y, 0], [x, y, height]]);
  }
  holes.forEach((h, i) => {
    const r = rings[i]!, n = r.length, triangles: P3[] = [];
    for (let k = 0; k < n; k++) { const [x, y] = r[k]!, [u, v] = r[(k + 1) % n]!; triangles.push([x, y, 0], [u, v, 0], [u, v, height], [x, y, 0], [u, v, height], [x, y, height]); }
    b.face({ kind: 'cylinder', origin: [h.x, h.y, 0], axis: [0, 0, 1], radius: h.r }, triangles, p => [(h.x - p[0]) / h.r, (h.y - p[1]) / h.r, 0]);
    for (const z of [0, height]) b.edge({ kind: 'circle', center: [h.x, h.y, z], radius: h.r, length: 2 * Math.PI * h.r }, Array.from({ length: n + 1 }, (_, k): P3 => [r[k % n]![0], r[k % n]![1], z]));
  });
  return b.finish();
}
export const box = (x: number, y: number, z: number): Solid => plate([[-x / 2, -y / 2], [x / 2, -y / 2], [x / 2, y / 2], [-x / 2, y / 2]], [], z);

export function gear(teeth: number, module: number, width: number, bore: number): Solid {
  const r = teeth * module / 2, outline: P2[] = [];
  for (let i = 0; i < teeth; i++) for (const [f, q] of [[-0.32, r - 1.2 * module], [-0.24, r - 0.7 * module], [-0.18, r], [-0.09, r + module], [0.09, r + module], [0.18, r], [0.24, r - 0.7 * module], [0.32, r - 1.2 * module]] as const) { const a = (i + f) / teeth * 2 * Math.PI; outline.push([Math.cos(a) * q, Math.sin(a) * q]); }
  return plate(outline, [{ x: 0, y: 0, r: bore }], width, true);
}
/** Schraube mit Sechskantkopf, Auflage bei z = 0, Schaft nach unten. */
export function bolt(d: number, length: number): Solid {
  const shank = lathe([[-length, 0], [-length, d / 2 - 0.6], [-length + 0.6, d / 2], [0, d / 2], [0, 0]]), head = plate(Array.from({ length: 6 }, (_, k): P2 => [Math.cos(k * Math.PI / 3) * d * 0.92, Math.sin(k * Math.PI / 3) * d * 0.92]), [], d * 0.65);
  return join(shank, head);
}
/** Zwei Körper in einem Bauteil. */
export function join(a: Solid, b: Solid): Solid {
  const v = a.mesh.positions.length / 3, e = a.edges.positions.length / 3, t = a.mesh.indices.length / 3, s = a.edges.indices.length / 2, cat = (x: Float32Array, y: Float32Array): Float32Array => { const o = new Float32Array(x.length + y.length); o.set(x); o.set(y, x.length); return o; };
  return {
    mesh: { positions: cat(a.mesh.positions, b.mesh.positions), normals: cat(a.mesh.normals, b.mesh.normals), indices: Uint32Array.from([...a.mesh.indices, ...Array.from(b.mesh.indices, i => i + v)]) },
    edges: { positions: cat(a.edges.positions, b.edges.positions), indices: Uint32Array.from([...a.edges.indices, ...Array.from(b.edges.indices, i => i + e)]) },
    features: { faces: [...a.features.faces, ...b.features.faces.map(f => ({ ...f, triangles: [f.triangles[0] + t, f.triangles[1]] as [number, number] }))], edges: [...a.features.edges, ...b.features.edges.map(f => ({ ...f, segments: [f.segments[0] + s, f.segments[1]] as [number, number] }))] },
  };
}
