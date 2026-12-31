// Kreise, Zylinder und Kugeln aus Netzpunkten schätzen, für Dateien ohne exakte Merkmale.
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from '../engine/math.ts';

/** Löst ein kleines Gleichungssystem nach Gauß. Liefert null, wenn es keine eindeutige Lösung gibt. */
function solve(m: number[][]): number[] | null {
  const n = m.length;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    if (Math.abs(m[p]![c]!) < 1e-12) return null;
    [m[c], m[p]] = [m[p]!, m[c]!];
    for (let r = 0; r < n; r++) if (r !== c) { const f = m[r]![c]! / m[c]![c]!; for (let k = c; k <= n; k++) m[r]![k]! -= f * m[c]![k]!; }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}
/** Kreis (zwei Zahlen je Punkt) oder Kugel (drei) nach kleinsten Quadraten. */
function round(points: readonly (readonly number[])[], size: 2 | 3): { center: number[]; radius: number } | null {
  if (points.length <= size) return null;
  const mean = Array.from({ length: size }, (_, a) => points.reduce((s, p) => s + p[a]!, 0) / points.length), m = Array.from({ length: size + 1 }, () => new Array<number>(size + 2).fill(0));
  let span = 0; for (const p of points) for (let a = 0; a < size; a++) span = Math.max(span, Math.abs(p[a]! - mean[a]!));
  if (span === 0) return null;
  for (const p of points) {
    const q = Array.from({ length: size }, (_, a) => (p[a]! - mean[a]!) / span), row = [...q, 1], rhs = q.reduce((s, v) => s + v * v, 0);
    for (let r = 0; r <= size; r++) { for (let c = 0; c <= size; c++) m[r]![c]! += row[r]! * row[c]!; m[r]![size + 1]! += row[r]! * rhs; }
  }
  const x = solve(m);
  if (!x) return null;
  const c = x.slice(0, size).map(v => v / 2), r2 = x[size]! + c.reduce((s, v) => s + v * v, 0);
  return r2 > 0 ? { center: c.map((v, a) => v * span + mean[a]!), radius: Math.sqrt(r2) * span } : null;
}
const across = (n: Vec3): [Vec3, Vec3] => { const u = normalize(cross(n, Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])); return [u, cross(n, u)]; };

export interface Circle { center: Vec3; normal: Vec3; radius: number; error: number }
/** Kreis durch einen Linienzug im Raum. "error" ist die größte Abweichung eines Punkts. */
export function fitCircle(points: readonly Vec3[]): Circle | null {
  if (points.length < 4) return null;
  // Normale aus der umschlossenen Fläche, bei offenen Bögen über die Sehne geschlossen
  const o = points[0]!; let n: Vec3 = [0, 0, 0];
  for (let i = 1; i + 1 < points.length; i++) n = add(n, cross(sub(points[i]!, o), sub(points[i + 1]!, o)));
  if (length(n) < 1e-12) return null;
  n = normalize(n);
  const [u, v] = across(n), c = round(points.map(p => [dot(sub(p, o), u), dot(sub(p, o), v)]), 2);
  if (!c) return null;
  const center = add(o, add(scale(u, c.center[0]!), scale(v, c.center[1]!))), height = points.reduce((s, p) => s + dot(sub(p, o), n), 0) / points.length;
  let error = 0; for (const p of points) { const d = sub(p, center), h = dot(d, n); error = Math.max(error, Math.abs(h - height), Math.abs(Math.sqrt(Math.max(0, dot(d, d) - h * h)) - c.radius)); }
  return { center: add(center, scale(n, height)), normal: n, radius: c.radius, error };
}
export function fitSphere(points: readonly Vec3[]): { center: Vec3; radius: number; error: number } | null {
  const c = round(points, 3); if (!c) return null;
  const center = c.center as Vec3; let error = 0; for (const p of points) error = Math.max(error, Math.abs(length(sub(p, center)) - c.radius));
  return { center, radius: c.radius, error };
}
/** Zylinder bei bekannter Achsrichtung */
export function fitCylinder(points: readonly Vec3[], axis: Vec3): { point: Vec3; radius: number; error: number } | null {
  const [u, v] = across(axis), o = points[0]!; const c = round(points.map(p => [dot(sub(p, o), u), dot(sub(p, o), v)]), 2);
  if (!c) return null;
  const point = add(o, add(scale(u, c.center[0]!), scale(v, c.center[1]!))); let error = 0;
  for (const p of points) { const d = sub(p, point), h = dot(d, axis); error = Math.max(error, Math.abs(Math.sqrt(Math.max(0, dot(d, d) - h * h)) - c.radius)); }
  return { point, radius: c.radius, error };
}
/** Richtung, zu der alle genannten Richtungen möglichst senkrecht stehen: die Achse eines Zylinders aus seinen Flächenrichtungen. */
export function commonAxis(normals: readonly Vec3[]): Vec3 {
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], e = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (const n of normals) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r]![c]! += n[r]! * n[c]!;
  // Jacobi-Drehungen, bis die Matrix diagonal ist
  for (let sweep = 0; sweep < 12; sweep++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]] as const) {
    const a = m[p]![q]!; if (Math.abs(a) < 1e-15) continue;
    const t = (m[q]![q]! - m[p]![p]!) / (2 * a), k = (t >= 0 ? 1 : -1) / (Math.abs(t) + Math.sqrt(t * t + 1)), c = 1 / Math.sqrt(k * k + 1), s = k * c;
    for (let r = 0; r < 3; r++) { const x = m[r]![p]!, y = m[r]![q]!; m[r]![p] = c * x - s * y; m[r]![q] = s * x + c * y; }
    for (let r = 0; r < 3; r++) { const x = m[p]![r]!, y = m[q]![r]!; m[p]![r] = c * x - s * y; m[q]![r] = s * x + c * y; const v = e[r]![p]!, w = e[r]![q]!; e[r]![p] = c * v - s * w; e[r]![q] = s * v + c * w; }
  }
  const k = [0, 1, 2].reduce((a, b) => (m[b]![b]! < m[a]![a]! ? b : a), 0);
  return normalize([e[0]![k]!, e[1]![k]!, e[2]![k]!]);
}
