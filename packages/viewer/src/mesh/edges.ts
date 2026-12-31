// Sichtkanten eines Netzes: offene Ränder und Kanten, an denen die Fläche deutlich knickt. Für Dateien, die keine eigenen Kanten mitbringen.
export function featureEdges(positions: ArrayLike<number>, indices: ArrayLike<number>, degrees = 28): { positions: Float32Array; indices: Uint32Array } {
  const n = positions.length / 3, ids = new Map<string, number>(), same = new Uint32Array(n), points: number[] = [];
  for (let v = 0; v < n; v++) {
    const key = `${Math.round(positions[v * 3]! * 1e4)},${Math.round(positions[v * 3 + 1]! * 1e4)},${Math.round(positions[v * 3 + 2]! * 1e4)}`; let id = ids.get(key);
    if (id === undefined) { id = ids.size; ids.set(key, id); points.push(positions[v * 3]!, positions[v * 3 + 1]!, positions[v * 3 + 2]!); }
    same[v] = id;
  }
  const count = ids.size, limit = Math.cos(degrees * Math.PI / 180), edges = new Map<number, { a: number; b: number; x: number; y: number; z: number; faces: number; sharp: boolean }>();
  for (let i = 0; i < indices.length; i += 3) {
    const t = [same[indices[i]!]!, same[indices[i + 1]!]!, same[indices[i + 2]!]!] as const, [a, b, c] = t.map(v => v * 3) as [number, number, number];
    const ux = points[b]! - points[a]!, uy = points[b + 1]! - points[a + 1]!, uz = points[b + 2]! - points[a + 2]!, vx = points[c]! - points[a]!, vy = points[c + 1]! - points[a + 1]!, vz = points[c + 2]! - points[a + 2]!;
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.hypot(x, y, z);
    if (l === 0) continue;
    x /= l; y /= l; z /= l;
    for (let k = 0; k < 3; k++) {
      const p = t[k]!, q = t[(k + 1) % 3]!, key = Math.min(p, q) * count + Math.max(p, q), e = edges.get(key);
      if (!e) edges.set(key, { a: p, b: q, x, y, z, faces: 1, sharp: false }); else { e.faces++; if (e.x * x + e.y * y + e.z * z < limit) e.sharp = true; }
    }
  }
  const out: number[] = [], map = new Map<number, number>(), kept: number[] = [];
  const vertex = (v: number): number => { let k = map.get(v); if (k === undefined) { k = map.size; map.set(v, k); kept.push(points[v * 3]!, points[v * 3 + 1]!, points[v * 3 + 2]!); } return k; };
  for (const e of edges.values()) if (e.sharp || e.faces !== 2) out.push(vertex(e.a), vertex(e.b));
  return { positions: Float32Array.from(kept), indices: Uint32Array.from(out) };
}
