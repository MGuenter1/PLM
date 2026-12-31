// Je 64 aufeinanderfolgende Dreiecke ein Hüllquader. Ein Strahl prüft erst die Quader und nur wenige Dreiecke, auch bei sehr großen Netzen.
export const CLUSTER = 64;
export function clusterBoxes(positions: ArrayLike<number>, indices: ArrayLike<number>): Float32Array {
  const corners = CLUSTER * 3, n = Math.ceil(indices.length / corners), out = new Float32Array(n * 6);
  for (let c = 0; c < n; c++) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = c * corners; i < Math.min(indices.length, (c + 1) * corners); i++) { const v = indices[i]! * 3, x = positions[v]!, y = positions[v + 1]!, z = positions[v + 2]!; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    out.set([x0, y0, z0, x1, y1, z1], c * 6);
  }
  return out;
}
