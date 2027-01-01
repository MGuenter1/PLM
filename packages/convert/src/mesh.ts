// Rechnen an Dreiecksnetzen ohne exakte Flächen: Maße, Schattierung, sichtbare Kanten.
import type { RawShape } from './types.ts';

/** Volumen, Oberfläche, Schwerpunkt, Hüllquader und Kennzahlen eines Netzes. Volumen nur, wenn das Netz geschlossen ist. */
export function measureMesh(P: ArrayLike<number>, I: ArrayLike<number>, closed: boolean): Pick<RawShape, 'volume' | 'area' | 'centroid' | 'bbox' | 'print'> {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < I.length; k++) for (let a = 0; a < 3; a++) { const v = P[I[k]! * 3 + a]!; if (v < lo[a]!) lo[a] = v; if (v > hi[a]!) hi[a] = v; }
  // Um die Mitte des Hüllquaders rechnen, sonst frisst ein weit entfernter Ursprung die Genauigkeit
  const m = lo.map((l, a) => (l + hi[a]!) / 2), sum = new Float64Array(9);
  let volume = 0, area = 0; const cv = [0, 0, 0], ca = [0, 0, 0];
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t]! * 3, b = I[t + 1]! * 3, c = I[t + 2]! * 3;
    const ax = P[a]! - m[0]!, ay = P[a + 1]! - m[1]!, az = P[a + 2]! - m[2]!, bx = P[b]! - m[0]!, by = P[b + 1]! - m[1]!, bz = P[b + 2]! - m[2]!, cx = P[c]! - m[0]!, cy = P[c + 1]! - m[1]!, cz = P[c + 2]! - m[2]!;
    const ux = by * cz - bz * cy, uy = bz * cx - bx * cz, uz = bx * cy - by * cx, v = (ax * ux + ay * uy + az * uz) / 6, x = ax + bx + cx, y = ay + by + cy, z = az + bz + cz;
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), s = Math.hypot(nx, ny, nz) / 2;
    volume += v; cv[0]! += v * x / 4; cv[1]! += v * y / 4; cv[2]! += v * z / 4;
    area += s; ca[0]! += s * x / 3; ca[1]! += s * y / 3; ca[2]! += s * z / 3;
    // Flächenmomente zweiter und dritter Ordnung unterscheiden auch gespiegelte Teile
    const px = x / 3, py = y / 3, pz = z / 3;
    sum[0]! += s * px * px; sum[1]! += s * py * py; sum[2]! += s * pz * pz; sum[3]! += s * px * py; sum[4]! += s * px * pz; sum[5]! += s * py * pz; sum[6]! += s * px * py * pz; sum[7]! += s * px * px * py; sum[8]! += s * py * py * pz;
  }
  const size = Math.max(1e-6, ...hi.map((h, a) => h - lo[a]!));
  // Zeigen die Flächen nach innen, ist das Volumen negativ. Der Betrag stimmt trotzdem.
  const solid = closed && Math.abs(volume) > 1e-9 * area ** 1.5, from = solid ? cv.map(v => v / volume) : ca.map(v => v / (area || 1));
  return { volume: solid ? Math.abs(volume) : null, area, centroid: from.map((v, a) => v + m[a]!), bbox: [...lo, ...hi], print: [I.length / 3, ...sum.map((v, i) => v / ((area || 1) * size ** (i < 6 ? 2 : 3)))] };
}

/** Legt Ecken an derselben Stelle zusammen, ohne auf die Schattierung zu achten. Liefert je Ecke die Nummer ihrer Stelle. */
export function samePlaces(P: ArrayLike<number>, grid: number): { place: Uint32Array; count: number } {
  const n = P.length / 3, size = 1 << Math.ceil(Math.log2(Math.max(16, n * 2))), mask = size - 1, table = new Int32Array(size).fill(-1), keys = new Int32Array(n * 3), place = new Uint32Array(n);
  let count = 0;
  for (let v = 0; v < n; v++) {
    const k = count * 3; let h = 2166136261;
    for (let a = 0; a < 3; a++) { keys[k + a] = Math.round(P[v * 3 + a]! / grid); h = Math.imul(h ^ keys[k + a]!, 16777619) ^ (h >>> 13); }
    for (let slot = h & mask; ; slot = (slot + 1) & mask) {
      const found = table[slot]!;
      if (found < 0) { table[slot] = count; place[v] = count++; break; }
      const f = found * 3;
      if (keys[f] === keys[k] && keys[f + 1] === keys[k + 1] && keys[f + 2] === keys[k + 2]) { place[v] = found; break; }
    }
  }
  return { place, count };
}

const CREASE = Math.cos(30 * Math.PI / 180);
export interface Faceted { positions: Float32Array; normals: Float32Array; indices: Uint32Array; lines: Uint32Array; closed: boolean }
/**
 * Macht aus losen Dreiecken ein schattiertes Netz: Kanten mit mehr als 30 Grad Knick bleiben scharf und werden gezeichnet.
 * Bringt die Datei eigene Flächenrichtungen mit, gelten diese.
 */
export function facet(P: Float32Array, given: Float32Array | null, source: Uint32Array): Faceted {
  let size = 0;
  for (let a = 0; a < 3; a++) { let lo = Infinity, hi = -Infinity; for (let i = a; i < P.length; i += 3) { const v = P[i]!; if (v < lo) lo = v; if (v > hi) hi = v; } size = Math.max(size, hi - lo); }
  const { place, count } = samePlaces(P, Math.max(1e-5, size * 1e-6)), I = new Uint32Array(source.length);
  let used = 0;
  for (let t = 0; t < source.length; t += 3) { const [a, b, c] = [source[t]!, source[t + 1]!, source[t + 2]!]; if (place[a] === place[b] || place[b] === place[c] || place[a] === place[c]) continue; I[used] = a; I[used + 1] = b; I[used + 2] = c; used += 3; }
  const indices = I.subarray(0, used), total = used / 3, F = new Float32Array(total * 3), weight = new Float32Array(used);
  for (let t = 0; t < total; t++) {
    const [a, b, c] = [indices[t * 3]! * 3, indices[t * 3 + 1]! * 3, indices[t * 3 + 2]! * 3], p = [a, b, c];
    const ux = P[b]! - P[a]!, uy = P[b + 1]! - P[a + 1]!, uz = P[b + 2]! - P[a + 2]!, vx = P[c]! - P[a]!, vy = P[c + 1]! - P[a + 1]!, vz = P[c + 2]! - P[a + 2]!;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    F[t * 3] = x / l; F[t * 3 + 1] = y / l; F[t * 3 + 2] = z / l;
    for (let k = 0; k < 3; k++) { const o = p[k]!, q = p[(k + 1) % 3]!, r = p[(k + 2) % 3]!; let d = 0, e = 0, f = 0; for (let i = 0; i < 3; i++) { const g = P[q + i]! - P[o + i]!, h = P[r + i]! - P[o + i]!; d += g * h; e += g * g; f += h * h; } weight[t * 3 + k] = Math.acos(Math.max(-1, Math.min(1, d / (Math.sqrt(e * f) || 1)))); }
  }
  // Dreiecke je Stelle
  const start = new Uint32Array(count + 1), list = new Uint32Array(used);
  for (let k = 0; k < used; k++) start[place[indices[k]!]! + 1]!++;
  for (let i = 0; i < count; i++) start[i + 1]! += start[i]!;
  const fill = start.slice(0, count);
  for (let k = 0; k < used; k++) list[fill[place[indices[k]!]!]!++] = k;

  let positions: Float32Array, normals: Float32Array, out: Uint32Array;
  if (given) { positions = P; normals = given; out = indices.slice(); }
  else {
    positions = new Float32Array(used * 3); normals = new Float32Array(used * 3); out = new Uint32Array(used);
    for (let k = 0; k < used; k++) {
      const v = indices[k]!, t = (k / 3 | 0) * 3, at = place[v]!; let x = 0, y = 0, z = 0;
      for (let i = start[at]!; i < start[at + 1]!; i++) { const o = list[i]!, f = (o / 3 | 0) * 3; if (F[f]! * F[t]! + F[f + 1]! * F[t + 1]! + F[f + 2]! * F[t + 2]! < CREASE) continue; const w = weight[o]!; x += F[f]! * w; y += F[f + 1]! * w; z += F[f + 2]! * w; }
      const l = Math.hypot(x, y, z) || 1;
      positions.set([P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!], k * 3); normals.set([x / l, y / l, z / l], k * 3); out[k] = k;
    }
  }
  // Kanten: Stellenpaare zählen, zu jeder das Gegenstück suchen
  const lines: number[] = []; let closed = used > 0;
  for (let k = 0; k < used; k++) {
    const next = k % 3 === 2 ? k - 2 : k + 1, a = place[indices[k]!]!, b = place[indices[next]!]!; let other = -1, same = 0;
    for (let i = start[b]!; i < start[b + 1]!; i++) { const o = list[i]!, n = o % 3 === 2 ? o - 2 : o + 1; if (place[indices[n]!] === a) { if (other < 0) other = o; else same++; } }
    if (other < 0) { closed = false; lines.push(out[k]!, out[next]!); continue; }
    if (same > 0) continue;
    if (k < other) { const f = (k / 3 | 0) * 3, g = (other / 3 | 0) * 3; if (F[f]! * F[g]! + F[f + 1]! * F[g + 1]! + F[f + 2]! * F[g + 2]! < CREASE) lines.push(out[k]!, out[next]!); }
  }
  return { positions, normals, indices: out, lines: Uint32Array.from(lines), closed };
}
