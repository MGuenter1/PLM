// Netze: Beim Zusammenlegen, Umwandeln in Streifen und Verpacken darf kein Dreieck verloren gehen oder sich umdrehen.
import { beforeAll, describe, expect, it } from 'vitest';
import { testShape } from '../src/bench/shapes.ts';
import { classOf, CLASS_SIZES, encodeLines, encodeTriangles, frameOf, MAX_STRIP, packNormal, unpackNormal } from '../src/mesh/encode.ts';
import { buildLevels, LEVEL_ERROR, simplifierReady } from '../src/mesh/levels.ts';
import { stripify, unstrip } from '../src/mesh/strip.ts';
import { weld, type Mesh } from '../src/mesh/weld.ts';

const shape = (i: number): Mesh => { const g = testShape(i); return weld(g.attributes.position.array, g.attributes.normal.array, null); };
/** Ein Gitter aus n mal n Feldern. */
function grid(n: number): Mesh {
  const positions = new Float32Array((n + 1) ** 2 * 3), normals = new Float32Array(positions.length), indices: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const v = j * (n + 1) + i; positions.set([i, j, Math.sin(i / 9) * 2], v * 3); normals.set([0, 0, 1], v * 3); if (i < n && j < n) indices.push(v, v + 1, v + n + 2, v, v + n + 2, v + n + 1); }
  return { positions, normals, indices: Uint32Array.from(indices) };
}
/** Zählt jedes Dreieck samt Umlaufsinn, unabhängig von der Anfangsecke. Entartete zählen nicht. */
function count(triangles: Uint32Array): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
    if (a === b || b === c || a === c) continue;
    const key = a <= b && a <= c ? `${a},${b},${c}` : b <= c ? `${b},${c},${a}` : `${c},${a},${b}`;
    m.set(key, (m.get(key) ?? 0) + 1);
  }
  return m;
}
beforeAll(simplifierReady);

describe('Streifen', () => {
  it('enthalten jedes Dreieck der Testformen genau einmal und richtig herum', () => {
    let triangles = 0, corners = 0;
    for (let i = 0; i < 2000; i += 13) {
      const mesh = shape(i), strip = stripify(mesh.indices, mesh.positions.length / 3);
      expect(count(unstrip(strip))).toEqual(count(mesh.indices));
      triangles += mesh.indices.length / 3; corners += strip.length;
    }
    expect(corners / triangles).toBeLessThan(1.5);                                // als Dreiecksliste wären es 3
  });
  it('halten offene Ränder, Kanten mit drei Flächen und entartete Dreiecke aus', () => {
    const strange = Uint32Array.from([0, 1, 2, 1, 0, 3, 0, 1, 4, 5, 5, 6, 7, 8, 9]);
    expect(count(unstrip(stripify(strange, 10)))).toEqual(count(Uint32Array.from([0, 1, 2, 1, 0, 3, 0, 1, 4, 7, 8, 9])));
    expect(stripify(new Uint32Array(0), 0)).toHaveLength(0);
  });
});

describe('Verpacken', () => {
  it('füllt jeden Streifen auf eine feste Länge auf', () => {
    expect(new Set(CLASS_SIZES).size).toBe(CLASS_SIZES.length);
    for (const n of [3, 8, 9, 100, 1000, MAX_STRIP]) { const c = classOf(n); expect(CLASS_SIZES[c]).toBeGreaterThanOrEqual(n); if (c) expect(CLASS_SIZES[c - 1]).toBeLessThan(n); }
  });
  it('trifft Lage und Flächenrichtung genau genug', () => {
    let worst = 1;
    for (let i = 0; i < 20000; i++) { const z = 1 - 2 * (i + .5) / 20000, a = i * 2.399963, r = Math.sqrt(1 - z * z), n = [Math.cos(a) * r, Math.sin(a) * r, z] as const, m = unpackNormal(packNormal(...n)); worst = Math.min(worst, n[0] * m[0] + n[1] * m[1] + n[2] * m[2]); }
    expect(Math.acos(worst) * 180 / Math.PI).toBeLessThan(0.65);
    const mesh = shape(3), frame = frameOf(mesh.positions), [piece] = encodeTriangles(mesh, frame), strip = stripify(mesh.indices, mesh.positions.length / 3);
    for (let i = 0; i < strip.length; i++) for (let a = 0; a < 3; a++) expect(Math.abs(piece!.data[i * 4 + a]! * frame.scale + frame.offset[a]! - mesh.positions[strip[i]! * 3 + a]!)).toBeLessThanOrEqual(frame.scale * 0.51);
  });
  it('teilt sehr große Netze in Stücke, ohne Dreiecke zu verlieren oder zu wenden', () => {
    const mesh = grid(300), frame = frameOf(mesh.positions), pieces = encodeTriangles(mesh, frame);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.reduce((n, p) => n + p.triangles, 0)).toBe(mesh.indices.length / 3);
    let up = 0;
    for (const p of pieces) for (let i = 0; i + 2 < p.data.length / 4; i++) {
      const at = (k: number): [number, number] => [p.data[(i + k) * 4]!, p.data[(i + k) * 4 + 1]!], [a, b, c] = [at(0), at(1), at(2)], area = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * (i & 1 ? -1 : 1);
      expect(area).toBeGreaterThanOrEqual(0); if (area > 0) up++;
    }
    expect(up).toBe(mesh.indices.length / 3);
  });
  it('verpackt Kanten als Streckenenden', () => {
    const [piece] = encodeLines([0, 0, 0, 10, 0, 0, 10, 5, 0], [0, 1, 1, 2], { offset: [0, 0, 0], scale: 10 / 65535 });
    expect(piece!.triangles).toBe(2); expect(piece!.data[4]).toBe(65535); expect(CLASS_SIZES[piece!.cls]! % 2).toBe(0);
  });
});

describe('Detailstufen', () => {
  it('werden gröber, bleiben in der erlaubten Abweichung und drehen keine Fläche um', () => {
    const sum = [0, 0, 0];
    for (let i = 0; i < 2000; i += 41) {
      const mesh = shape(i), { meshes, deviation } = buildLevels(mesh);
      let size = 0; for (let a = 0; a < 3; a++) { let lo = Infinity, hi = -Infinity; for (let k = a; k < mesh.positions.length; k += 3) { lo = Math.min(lo, mesh.positions[k]!); hi = Math.max(hi, mesh.positions[k]!); } size = Math.max(size, hi - lo); }
      meshes.forEach((m, l) => {
        sum[l]! += m.indices.length / 3;
        expect(deviation[l]).toBeLessThanOrEqual(LEVEL_ERROR[l as 0 | 1 | 2] * size * 1.001 + 1e-6);
        for (let t = 0; t < m.indices.length; t += 3) {
          const p = [0, 1, 2].map(k => { const v = m.indices[t + k]! * 3; return [m.positions[v]!, m.positions[v + 1]!, m.positions[v + 2]!]; }), n = m.indices[t]! * 3;
          const u = [0, 1, 2].map(a => p[1]![a]! - p[0]![a]!), w = [0, 1, 2].map(a => p[2]![a]! - p[0]![a]!), f = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!], l2 = Math.hypot(...f);
          if (l2 > 1e-6) expect((f[0]! * m.normals[n]! + f[1]! * m.normals[n + 1]! + f[2]! * m.normals[n + 2]!) / l2).toBeGreaterThan(0.2);
        }
      });
    }
    expect(sum[1]! / sum[0]!).toBeLessThan(0.45); expect(sum[2]! / sum[0]!).toBeLessThan(0.25);
  });
  it('lassen auch die einfachste Form nie verschwinden', () => {
    const box = shape(5), { meshes } = buildLevels(box);
    for (const m of meshes) expect(m.indices.length).toBeGreaterThanOrEqual(12);
  });
});
