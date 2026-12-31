// Findet das Teil unter dem Zeiger: erst Hüllkugeln, dann Hüllquader aus je 64 Dreiecken, zuletzt die Dreiecke selbst.
// Läuft auf dem Prozessor und liefert deshalb sofort den genauen Punkt, ohne auf die Grafikkarte zu warten.
import { GHOST, HIDDEN, OPEN, type PartTable } from '../engine/parts.ts';
import type { Vec3 } from '../engine/math.ts';
import type { SolidMesh } from '../load/decode.ts';
import { CLUSTER } from './clusters.ts';

export interface Hit {
  part: number;
  /** Dreieck im Netz der Form, in der Reihenfolge der Datei. -1 = Deckfläche eines Schnitts. */
  triangle: number;
  /** Stufe, auf die sich das Dreieck bezieht */
  level: number;
  point: Vec3; normal: Vec3; distance: number;
}
export interface PickScene {
  parts: PartTable;
  /** Netz einer Form: feinste geladene Stufe */
  mesh(shape: number): { solid: SolidMesh; level: number } | null;
  /** je Form Maßstab und Versatz der gerasterten Lage, um aus der Tabelle zurück in mm der Form zu rechnen */
  frames: ArrayLike<number>;
  explode: number;
  /** Schnittebenen wie beim Zeichnen. Geschlossene Körper haben dort eine Deckfläche. */
  cuts: Float32Array | null;
}

const local = new Float64Array(12);
/** Kehrt die Lage eines Teils um: aus der Szene in mm der Form. Schreibt zwölf Zahlen zeilenweise. */
export function inverseOf(parts: PartTable, part: number, frames: ArrayLike<number>, explode: number, out: Float64Array = local): Float64Array {
  const M = parts.matrix, m = part * 16, f = parts.shape[part]! * 4, s = frames[f]!;
  const a = M[m]! / s, b = M[m + 1]! / s, c = M[m + 2]! / s, d = M[m + 4]! / s, e = M[m + 5]! / s, g = M[m + 6]! / s, h = M[m + 8]! / s, i = M[m + 9]! / s, j = M[m + 10]! / s;
  const tx = M[m + 3]! + M[m + 12]! * explode, ty = M[m + 7]! + M[m + 13]! * explode, tz = M[m + 11]! + M[m + 14]! * explode, det = a * (e * j - g * i) - b * (d * j - g * h) + c * (d * i - e * h), k = 1 / (det || 1e-30);
  out[0] = (e * j - g * i) * k; out[1] = (c * i - b * j) * k; out[2] = (b * g - c * e) * k; out[4] = (g * h - d * j) * k; out[5] = (a * j - c * h) * k; out[6] = (c * d - a * g) * k; out[8] = (d * i - e * h) * k; out[9] = (b * h - a * i) * k; out[10] = (a * e - b * d) * k;
  // Verschiebung: Die Tabelle rechnet gerasterte Zahlen, deren Nullpunkt um den Versatz der Form neben ihrem eigenen liegt.
  for (let r = 0; r < 3; r++) out[r * 4 + 3] = frames[f + 1 + r]! - (out[r * 4]! * tx + out[r * 4 + 1]! * ty + out[r * 4 + 2]! * tz);
  return out;
}

/** Nächster Treffer entlang des Strahls. Durchscheinende Teile zählen nur, wenn "ghosts" gesetzt ist. */
export function pick(scene: PickScene, origin: Vec3, direction: Vec3, ghosts = false): Hit | null {
  const { parts, cuts, explode } = scene, { center, radius, flags, matrix } = parts, [ox, oy, oz] = origin, [dx, dy, dz] = direction, order: { part: number; near: number }[] = [];
  // Der sichtbare Abschnitt des Strahls: vor und hinter den Schnittebenen
  let from = 0, to = Infinity, entered = -1;
  if (cuts) for (let c = 0; c < cuts.length; c += 4) {
    const e = cuts[c]! * ox + cuts[c + 1]! * oy + cuts[c + 2]! * oz - cuts[c + 3]!, v = cuts[c]! * dx + cuts[c + 1]! * dy + cuts[c + 2]! * dz;
    if (Math.abs(v) < 1e-12) { if (e > 0) return null; } else if (v < 0) { const t = -e / v; if (t > from) { from = t; entered = c; } } else to = Math.min(to, -e / v);
  }
  if (from >= to) return null;
  for (let i = 0; i < parts.count; i++) {
    const f = flags[i]!;
    if (f & HIDDEN || ((f & GHOST) !== 0) !== ghosts) continue;
    const m = i * 16 + 12, x = center[i * 3]! + matrix[m]! * explode - ox, y = center[i * 3 + 1]! + matrix[m + 1]! * explode - oy, z = center[i * 3 + 2]! + matrix[m + 2]! * explode - oz, r = radius[i]! * 1.0001 + 1e-6, b = x * dx + y * dy + z * dz, h = r * r - (x * x + y * y + z * z - b * b);
    if (h < 0) continue;
    const s = Math.sqrt(h);
    if (b + s < from || b - s > to) continue;
    order.push({ part: i, near: b - s });
  }
  order.sort((a, b) => a.near - b.near);
  let best: Hit | null = null, limit = to;
  for (const { part, near } of order) {
    if (near > limit) break;
    const found = scene.mesh(parts.shape[part]!);
    if (!found) continue;
    const hit = trace(found.solid, inverseOf(parts, part, scene.frames, explode), origin, direction, from, limit);
    if (hit.inside && entered >= 0 && !ghosts && !(flags[part]! & OPEN)) {          // Der Strahl tritt an der Schnittebene in den Körper ein.
      limit = from; best = { part, triangle: -1, level: found.level, distance: from, point: [ox + dx * from, oy + dy * from, oz + dz * from], normal: [cuts![entered]!, cuts![entered + 1]!, cuts![entered + 2]!] };
    } else if (hit.triangle >= 0) {
      limit = hit.t; best = { part, triangle: hit.triangle, level: found.level, distance: hit.t, point: [ox + dx * hit.t, oy + dy * hit.t, oz + dz * hit.t], normal: worldNormal(parts, part, found.solid, hit.triangle, direction) };
    }
  }
  return best;
}

/** Schneidet den Strahl mit einem Netz. "inside" heißt: Am Anfang des Abschnitts liegt der Strahl im Inneren. */
export function trace(mesh: SolidMesh, inverse: ArrayLike<number>, origin: Vec3, direction: Vec3, from: number, to: number): { triangle: number; t: number; inside: boolean } {
  const q = inverse, { positions: P, indices: I, boxes: B } = mesh, [ax, ay, az] = origin, [bx, by, bz] = direction;
  const ox = q[0]! * ax + q[1]! * ay + q[2]! * az + q[3]!, oy = q[4]! * ax + q[5]! * ay + q[6]! * az + q[7]!, oz = q[8]! * ax + q[9]! * ay + q[10]! * az + q[11]!;
  const dx = q[0]! * bx + q[1]! * by + q[2]! * bz, dy = q[4]! * bx + q[5]! * by + q[6]! * bz, dz = q[8]! * bx + q[9]! * by + q[10]! * bz, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz, whole = from > 0;
  let best = -1, limit = to, facing = false;
  for (let c = 0; c < B.length; c += 6) {
    const x0 = (B[c]! - ox) * ix, x1 = (B[c + 3]! - ox) * ix, y0 = (B[c + 1]! - oy) * iy, y1 = (B[c + 4]! - oy) * iy, z0 = (B[c + 2]! - oz) * iz, z1 = (B[c + 5]! - oz) * iz;
    const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)), far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1));
    if (!(far >= near - 1e-7) || far < from || near > limit) continue;
    for (let i = c / 6 * CLUSTER * 3, end = Math.min(I.length, i + CLUSTER * 3); i < end; i += 3) {
      const a = I[i]! * 3, b = I[i + 1]! * 3, d = I[i + 2]! * 3, px = P[a]!, py = P[a + 1]!, pz = P[a + 2]!;
      const ux = P[b]! - px, uy = P[b + 1]! - py, uz = P[b + 2]! - pz, vx = P[d]! - px, vy = P[d + 1]! - py, vz = P[d + 2]! - pz;
      const hx = dy * vz - dz * vy, hy = dz * vx - dx * vz, hz = dx * vy - dy * vx, det = ux * hx + uy * hy + uz * hz;
      if (det === 0) continue;
      const k = 1 / det, sx = ox - px, sy = oy - py, sz = oz - pz, u = (sx * hx + sy * hy + sz * hz) * k;
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      const wx = sy * uz - sz * uy, wy = sz * ux - sx * uz, wz = sx * uy - sy * ux, v = (dx * wx + dy * wy + dz * wz) * k;
      if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      const t = (vx * wx + vy * wy + vz * wz) * k;
      if (t >= from && t < limit) { limit = t; best = i / 3; facing = det > 0; }
    }
  }
  // Sieht man zuerst eine Rückseite, liegt der Anfang des Abschnitts im Körper.
  return { triangle: best, t: limit, inside: whole && best >= 0 && !facing };
}

function worldNormal(parts: PartTable, part: number, mesh: SolidMesh, triangle: number, direction: Vec3): Vec3 {
  const { positions: P, indices: I } = mesh, M = parts.matrix, m = part * 16, point = (k: number): Vec3 => { const v = I[triangle * 3 + k]! * 3, x = P[v]!, y = P[v + 1]!, z = P[v + 2]!; return [M[m]! * x + M[m + 1]! * y + M[m + 2]! * z, M[m + 4]! * x + M[m + 5]! * y + M[m + 6]! * z, M[m + 8]! * x + M[m + 9]! * y + M[m + 10]! * z]; };
  const a = point(0), b = point(1), c = point(2), ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let n: Vec3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; const l = Math.hypot(...n) || 1, away = n[0] * direction[0] + n[1] * direction[1] + n[2] * direction[2] > 0 ? -1 : 1;
  n = [n[0] / l * away, n[1] / l * away, n[2] / l * away];
  return n;
}
