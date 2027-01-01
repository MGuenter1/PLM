// Fang: Welche Ecke, Kante oder Fläche meint der Zeiger? Ecken gehen vor Kanten, Kanten vor Flächen.
import { add, cross, dot, length, normalize, scale, sub, type Vec3 } from '../engine/math.ts';
import { inverseOf, type Hit } from '../pick/ray.ts';
import type { Stage } from '../scene/stage.ts';
import { suits, type Element, type Kind } from './elements.ts';
import type { Edge, ShapeGeometry } from './geometry.ts';

export interface Probe {
  /** nächster Treffer, um dx und dy Bildpunkte neben dem Zeiger */
  hit(dx: number, dy: number): Hit | null;
  ray: { origin: Vec3; direction: Vec3 };
  /** Bildpunkte je mm in 1 mm Entfernung */
  pixels: number;
  explode: number;
}
const VERTEX = 9, EDGE = 8, REACH = 7;

/** Was der Zeiger trifft. Zielt er knapp neben eine Kante ins Leere, zählt das nächste Teil daneben. */
export function hitNear(probe: Probe): Hit | null {
  let hit = probe.hit(0, 0);
  if (!hit) for (let k = 0; k < 8; k++) { const h = probe.hit(Math.cos(k * Math.PI / 4) * REACH, Math.sin(k * Math.PI / 4) * REACH); if (h && (!hit || h.distance < hit.distance)) hit = h; }
  return hit;
}

export function snap(stage: Stage, geometry: ShapeGeometry, hit: Hit, probe: Probe, mode: Kind): Element | null {
  const { model, node } = stage.worldOf(hit.part), W = model.world, w = node * 12, shift: Vec3 = [0, 1, 2].map(r => model.burst[node * 3 + r]! * probe.explode) as Vec3;
  const place = (p: Vec3): Vec3 => [0, 1, 2].map(r => W[w + r * 4]! * p[0] + W[w + r * 4 + 1]! * p[1] + W[w + r * 4 + 2]! * p[2] + W[w + r * 4 + 3]!) as Vec3, turn = (d: Vec3): Vec3 => normalize([0, 1, 2].map(r => W[w + r * 4]! * d[0] + W[w + r * 4 + 1]! * d[1] + W[w + r * 4 + 2]! * d[2]) as Vec3);
  // Verzerrt eingebaute Teile haben keine exakten Merkmale mehr, gleichmäßig vergrößerte schon.
  const size = [0, 1, 2].map(c => Math.hypot(W[w + c]!, W[w + 4 + c]!, W[w + 8 + c]!)), grow = size[0]!, rigid = size.every(s => Math.abs(s - grow) < grow * 1e-9), common = { part: hit.part, shift };
  if (hit.triangle < 0) return { ...common, kind: 'plane', point: sub(hit.point, shift), direction: hit.normal, at: sub(hit.point, shift), exact: false, path: [] };     // Deckfläche eines Schnitts

  const q = inverseOf(stage.parts, hit.part, stage.frames, probe.explode), { origin: O, direction: D } = probe.ray, o = [0, 1, 2].map(r => q[r * 4]! * O[0] + q[r * 4 + 1]! * O[1] + q[r * 4 + 2]! * O[2] + q[r * 4 + 3]!) as Vec3, d = [0, 1, 2].map(r => q[r * 4]! * D[0] + q[r * 4 + 1]! * D[1] + q[r * 4 + 2]! * D[2]) as Vec3;
  // Was deutlich hinter der getroffenen Stelle liegt, ist verdeckt. Bei schräg gesehenen Flächen darf es etwas tiefer liegen.
  const deepest = hit.distance + 36 * hit.distance / probe.pixels;
  const pixelsOf = (p: Vec3): number => { const e = sub(p, o), t = dot(e, d) / dot(d, d); return t <= 0 || t > deepest ? Infinity : length(sub(e, scale(d, t))) * grow * probe.pixels / t; };

  // Auch in Blickrichtung nahe Kanten sind verdeckt, wenn sie spürbar unter der getroffenen Fläche liegen, etwa die Laufbahn im Kugellager.
  const facing = Math.sign(dot(hit.normal, D)) || 1, buried = 12 * hit.distance / probe.pixels, covered = (p: Vec3): boolean => dot(sub(add(place(p), shift), hit.point), hit.normal) * facing > buried;

  const edgeElement = (e: Edge, near: Vec3): Element => {
    const exact = e.exact && rigid, path = geometry.path(e).map(place), at = place(near), radius = e.radius === undefined ? undefined : e.radius * grow, base = { ...common, exact, path, length: e.length * grow };
    if (e.kind === 'line') { const a = place(e.start), u = normalize(sub(place(e.end), a)); return { ...base, kind: 'line', point: a, direction: u, at: add(a, scale(u, dot(sub(at, a), u))) }; }
    if (e.kind === 'circle') { const c = place(e.center!), n = e.normal ? turn(e.normal) : undefined, r = sub(at, c), flat = n ? sub(r, scale(n, dot(r, n))) : r; return { ...base, kind: 'circle', point: c, ...(n && { direction: n }), radius: radius!, at: add(c, scale(normalize(flat), radius!)) }; }
    return { ...base, kind: 'curve', point: place(e.start), at };
  };
  if (geometry.mesh) {
    if (mode === 'distance') {
      let best = VERTEX, corner: { p: Vec3; exact: boolean } | null = null;
      for (const e of geometry.edges) if (!e.closed) for (const p of [e.start, e.end]) { const x = pixelsOf(p) + (e.kind === 'line' && e.exact ? 0 : 0.5); if (x < best && !covered(p)) { best = x; corner = { p, exact: e.exact && e.kind === 'line' }; } }
      if (corner) { const p = place(corner.p); return { ...common, kind: 'point', point: p, at: p, exact: corner.exact && rigid, path: [] }; }
    }
    const { positions: P, indices: I } = geometry.mesh, A = dot(d, d), reach = mode === 'length' ? EDGE * 2 : EDGE, found: { s: number; px: number; near: Vec3 }[] = [];
    for (let s = 0; s * 2 < I.length; s++) {
      const a = I[s * 2]! * 3, b = I[s * 2 + 1]! * 3, ax = P[a]!, ay = P[a + 1]!, az = P[a + 2]!, vx = P[b]! - ax, vy = P[b + 1]! - ay, vz = P[b + 2]! - az, wx = o[0] - ax, wy = o[1] - ay, wz = o[2] - az;
      const B = d[0] * vx + d[1] * vy + d[2] * vz, C = vx * vx + vy * vy + vz * vz, E = d[0] * wx + d[1] * wy + d[2] * wz, F = vx * wx + vy * wy + vz * wz, den = A * C - B * B, k = Math.max(0, Math.min(1, den > 1e-18 ? (A * F - B * E) / den : 0)), t = (k * B - E) / A;
      if (t <= 0 || t > deepest) continue;
      const x = wx + t * d[0] - k * vx, y = wy + t * d[1] - k * vy, z = wz + t * d[2] - k * vz, px = Math.sqrt(x * x + y * y + z * z) * grow * probe.pixels / t;
      if (px < reach) found.push({ s, px, near: [ax + vx * k, ay + vy * k, az + vz * k] });
    }
    found.sort((a, b) => a.px - b.px);
    for (const f of found) { const e = geometry.edgeOf(f.s); if (!e || covered(f.near)) continue; const x = edgeElement(e, f.near); if (suits(mode, x) && !(mode === 'angle' && x.kind === 'circle')) return x; }
  }
  if (mode === 'length') return null;

  const f = geometry.faceOf(hit.triangle), real = sub(hit.point, shift);
  if (!f) return null;
  const exact = f.exact && rigid, point = place(f.point), direction = f.direction ? normalOf(W, w, f.direction, f.kind === 'plane') : undefined, base = { ...common, exact, point, path: [] as Vec3[], ...(direction && { direction }) };
  let e: Element;
  if (f.kind === 'plane') e = { ...base, kind: 'plane', at: sub(real, scale(direction!, dot(sub(real, point), direction!))) };
  else if (f.kind === 'sphere') { const r = f.radius! * grow; e = { ...base, kind: 'sphere', radius: r, at: add(point, scale(normalize(sub(real, point)), r)) }; }
  else if (f.kind === 'cylinder') { const r = f.radius! * grow, h = add(point, scale(direction!, dot(sub(real, point), direction!))); e = { ...base, kind: 'cylinder', radius: r, at: add(h, scale(normalize(sub(real, h)), r)) }; }
  else e = { ...base, kind: f.kind, at: real };
  return suits(mode, e) ? e : null;
}
/** Achsen drehen mit, Normalen brauchen bei verzerrten Teilen die Kofaktoren. */
function normalOf(W: Float64Array, w: number, d: Vec3, plane: boolean): Vec3 {
  const c = [0, 1, 2].map((k): Vec3 => [W[w + k]!, W[w + 4 + k]!, W[w + 8 + k]!]) as [Vec3, Vec3, Vec3];
  const [x, y, z] = plane ? [cross(c[1], c[2]), cross(c[2], c[0]), cross(c[0], c[1])] : c;
  return normalize([x[0] * d[0] + y[0] * d[1] + z[0] * d[2], x[1] * d[0] + y[1] * d[1] + z[1] * d[2], x[2] * d[0] + y[2] * d[1] + z[2] * d[2]]);
}
