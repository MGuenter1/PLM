// Elemente, zwischen denen gemessen wird, und die Rechnung dazu. Alles in mm und in voller Genauigkeit, ohne Netz und ohne Browser.
import type { Measurement } from '@plm/core/runtime';
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from '../engine/math.ts';

export interface Element {
  kind: 'point' | 'line' | 'circle' | 'curve' | 'plane' | 'cylinder' | 'cone' | 'sphere' | 'surface';
  /** Punkt selbst, Anfang der Linie, Mitte des Kreises, Punkt auf der Achse oder in der Ebene */
  point: Vec3;
  /** Richtung der Linie oder Achse, Normale der Ebene oder des Kreises */
  direction?: Vec3;
  radius?: number;
  length?: number;
  /** Stelle auf dem Element, die am nächsten am Zeiger liegt */
  at: Vec3;
  /** aus exakten Merkmalen, nicht aus dem Netz geschätzt */
  exact: boolean;
  /** Linienzug zum Hervorheben */
  path: Vec3[];
  /** Teil und seine Verschiebung in der Explosionsansicht. Gemessen wird immer die wahre Lage. */
  part: number; shift: Vec3;
}
export type Kind = Measurement['kind'];
export interface Result { value: number; unit: 'mm' | 'deg'; exact: boolean; points: Vec3[]; /** Teil, mit dem der Punkt wandert */ owner: (0 | 1)[] }

/** Lassen sich mit diesem Element in dieser Betriebsart Maße nehmen? */
export function suits(mode: Kind, e: Element): boolean {
  if (mode === 'radius') return e.radius !== undefined;
  if (mode === 'length') return e.length !== undefined;
  if (mode === 'angle') return e.direction !== undefined;
  return true;
}
export const needsTwo = (mode: Kind): boolean => mode === 'distance' || mode === 'angle';

const PARALLEL = 1e-6;                                                           // Sinus, etwa 0,00006 Grad
/** Worauf sich der Abstand bezieht: Bei Kreis und Kugel zählt die Mitte, bei Zylindern die Achse. */
const carrier = (e: Element): 'point' | 'line' | 'plane' => (e.kind === 'plane' ? 'plane' : (e.kind === 'line' || e.kind === 'cylinder' || e.kind === 'cone') && e.direction ? 'line' : 'point');
const spot = (e: Element): Vec3 => (e.kind === 'curve' || e.kind === 'surface' ? e.at : e.point);
const foot = (p: Vec3, on: Vec3, direction: Vec3): Vec3 => add(on, scale(direction, dot(sub(p, on), direction)));
const drop = (p: Vec3, on: Vec3, normal: Vec3): Vec3 => sub(p, scale(normal, dot(sub(p, on), normal)));
/** Punkt der Achse oder Linie in Höhe des Zeigers */
const along = (e: Element): Vec3 => foot(e.at, e.point, e.direction!);

export function distance(a: Element, b: Element): Result {
  const A = carrier(a), B = carrier(b), loose = (e: Element): boolean => e.kind === 'curve' || e.kind === 'surface', exact = a.exact && b.exact && !(A === 'point' && loose(a)) && !(B === 'point' && loose(b));
  const result = (p: Vec3, q: Vec3, sure = exact): Result => ({ value: length(sub(p, q)), unit: 'mm', exact: sure, points: [p, q], owner: [0, 1] });
  const rank = { point: 0, line: 1, plane: 2 } as const;
  if (rank[A] > rank[B]) { const r = distance(b, a); return { ...r, points: [r.points[1]!, r.points[0]!] }; }
  if (B === 'point') return result(spot(a), spot(b));
  if (A === 'point') { const p = spot(a); return result(p, B === 'line' ? foot(p, b.point, b.direction!) : drop(p, b.point, b.direction!)); }
  const u = a.direction!, v = b.direction!;
  if (B === 'line') {
    const n = cross(u, v), s = dot(n, n);
    if (s < PARALLEL ** 2) { const p = along(a); return result(p, foot(p, b.point, v)); }
    // Windschiefe oder sich kreuzende Geraden: die kürzeste Verbindung
    const w = sub(b.point, a.point), t = dot(cross(w, v), n) / s, k = dot(cross(w, u), n) / s;
    return result(add(a.point, scale(u, t)), add(b.point, scale(v, k)));
  }
  const n = v;
  if (A === 'line') {
    if (Math.abs(dot(u, n)) < PARALLEL) { const p = along(a); return result(p, drop(p, b.point, n)); }
    // Nicht parallel: Bei einer Kante zählt das nähere Ende, sonst die Stelle unter dem Zeiger.
    if (a.kind === 'line' && a.length !== undefined) { const e = add(a.point, scale(u, a.length)), near = Math.abs(dot(sub(a.point, b.point), n)) <= Math.abs(dot(sub(e, b.point), n)) ? a.point : e; return result(near, drop(near, b.point, n)); }
    return result(along(a), drop(along(a), b.point, n), false);
  }
  if (length(cross(u, n)) < PARALLEL) { const p = drop(a.at, a.point, u); return result(p, drop(p, b.point, n)); }
  return result(a.at, drop(a.at, b.point, n), false);
}

/** Der kleinere der beiden Winkel, 0 bis 90 Grad. Bei Flächen zählt die Fläche selbst, nicht ihre Normale. */
export function angle(a: Element, b: Element): Result {
  const u = normalize(a.direction!), v = normalize(b.direction!), between = Math.atan2(length(cross(u, v)), Math.abs(dot(u, v))) * 180 / Math.PI, mixed = (a.kind === 'plane') !== (b.kind === 'plane');
  // Die Normale eines Kreises steht nicht in den Merkmalen, sie stammt aus dem Netz.
  return { value: mixed ? 90 - between : between, unit: 'deg', exact: a.exact && b.exact && a.kind !== 'circle' && b.kind !== 'circle', points: [a.at, b.at], owner: [0, 1] };
}
export function evaluate(mode: Kind, a: Element, b: Element | null): Result | null {
  if (!suits(mode, a) || (b && !suits(mode, b))) return null;
  if (mode === 'radius') return { value: a.radius!, unit: 'mm', exact: a.exact, points: [a.kind === 'cylinder' || a.kind === 'cone' ? along(a) : a.point, a.at], owner: [0, 0] };
  if (mode === 'length') return { value: a.length!, unit: 'mm', exact: a.exact, points: a.path.length ? [a.path[0]!, a.path[a.path.length - 1]!] : [a.at], owner: a.path.length ? [0, 0] : [0] };
  if (!b) return null;
  return mode === 'distance' ? distance(a, b) : angle(a, b);
}
