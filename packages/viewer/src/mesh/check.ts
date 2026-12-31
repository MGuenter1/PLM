// Eigenschaften eines Netzes, die im Paket nicht stehen.

const mix = (a: number, b: number, salt: number): number => { let h = Math.imul(a ^ salt, 0x9e3779b1); h ^= h >>> 15; h = Math.imul(h ^ b, 0x85ebca6b); h ^= h >>> 13; return Math.imul(h, 0xc2b2ae35) ^ (h >>> 16); };

/**
 * Geschlossen ist ein Netz, wenn jede Kante gleich oft in beiden Richtungen vorkommt. Statt alle Kanten zu sortieren, bekommt jede Kante eine
 * Zufallszahl, die je nach Richtung dazu- oder abgezählt wird: Nur beim geschlossenen Netz bleibt null übrig.
 */
export function isClosed(positions: ArrayLike<number>, indices: ArrayLike<number>, grid: number): boolean {
  const n = positions.length / 3, key = new Int32Array(n), step = Math.max(grid * 4, 1e-6);
  for (let v = 0; v < n; v++) key[v] = mix(mix(Math.round(positions[v * 3]! / step), Math.round(positions[v * 3 + 1]! / step), 1), Math.round(positions[v * 3 + 2]! / step), 2);
  let s = 0, t = 0;
  for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = key[indices[i + k]!]!, b = key[indices[i + (k + 1) % 3]!]!;
    if (a === b) continue;
    const up = a < b, lo = up ? a : b, hi = up ? b : a, h = mix(lo, hi, 3), g = mix(hi, lo, 5);
    s = up ? s + h | 0 : s - h | 0; t = up ? t + g | 0 : t - g | 0;
  }
  return s === 0 && t === 0;
}

/** Flächenrichtungen, falls das Paket keine enthält: nach Fläche gewichtetes Mittel an jeder Ecke. */
export function smoothNormals(positions: ArrayLike<number>, indices: ArrayLike<number>): Float32Array {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3, b = indices[i + 1]! * 3, c = indices[i + 2]! * 3, ux = positions[b]! - positions[a]!, uy = positions[b + 1]! - positions[a + 1]!, uz = positions[b + 2]! - positions[a + 2]!, vx = positions[c]! - positions[a]!, vy = positions[c + 1]! - positions[a + 1]!, vz = positions[c + 2]! - positions[a + 2]!;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const v of [a, b, c]) { out[v]! += x; out[v + 1]! += y; out[v + 2]! += z; }
  }
  for (let v = 0; v < out.length; v += 3) { const l = Math.hypot(out[v]!, out[v + 1]!, out[v + 2]!) || 1; out[v]! /= l; out[v + 1]! /= l; out[v + 2]! /= l; }
  return out;
}
