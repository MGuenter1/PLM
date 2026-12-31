// Gleiche Eckpunkte zusammenlegen, damit jede Ecke nur einmal gespeichert und berechnet wird.

export interface Mesh { positions: Float32Array; normals: Float32Array; indices: Uint32Array }

/** Fasst Ecken zusammen, deren Lage und Flächenrichtung übereinstimmen. "grid" ist die Rasterweite der Lage in mm. */
export function weld(positions: ArrayLike<number>, normals: ArrayLike<number> | null, indices: ArrayLike<number> | null, grid = 1e-4): Mesh {
  const corners = indices ? indices.length : positions.length / 3, size = 1 << Math.ceil(Math.log2(Math.max(16, corners * 2))), mask = size - 1;
  const table = new Int32Array(size).fill(-1), keys = new Int32Array(corners * 6), out = new Uint32Array(corners), source = new Uint32Array(corners);
  let count = 0;
  for (let i = 0; i < corners; i++) {
    const v = indices ? indices[i]! : i, k = count * 6;
    for (let a = 0; a < 3; a++) {
      keys[k + a] = Math.round(positions[v * 3 + a]! / grid);
      keys[k + 3 + a] = normals ? Math.round(normals[v * 3 + a]! * 2048) : 0;
    }
    let h = 2166136261;
    for (let a = 0; a < 6; a++) h = Math.imul(h ^ keys[k + a]!, 16777619) ^ (h >>> 13);
    let slot = h & mask;
    for (;;) {
      const found = table[slot]!;
      if (found < 0) { table[slot] = count; source[count] = v; out[i] = count++; break; }
      const f = found * 6;
      if (keys[f] === keys[k] && keys[f + 1] === keys[k + 1] && keys[f + 2] === keys[k + 2] && keys[f + 3] === keys[k + 3] && keys[f + 4] === keys[k + 4] && keys[f + 5] === keys[k + 5]) { out[i] = found; break; }
      slot = (slot + 1) & mask;
    }
  }
  const p = new Float32Array(count * 3), n = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) for (let a = 0; a < 3; a++) { p[i * 3 + a] = positions[source[i]! * 3 + a]!; if (normals) n[i * 3 + a] = normals[source[i]! * 3 + a]!; }
  return { positions: p, normals: n, indices: out };
}
