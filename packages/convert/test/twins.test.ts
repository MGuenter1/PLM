import { describe, expect, it } from 'vitest';
import { findTwins, measureMesh, type RawShape } from '../src/index.ts';

type P = [number, number, number];
/** Ein Keil ohne jede Symmetrie, auf Wunsch gedreht, verschoben oder gespiegelt */
const corners: P[] = [[0, 0, 0], [30, 0, 0], [0, 20, 0], [0, 0, 10]], faces = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]];
function wedge(move: (p: P) => P, flip = false, order = [0, 1, 2, 3]): RawShape {
  const positions = new Float32Array(order.flatMap(i => move(corners[i]!))), indices = new Uint32Array(faces.flatMap(f => (flip ? [...f].reverse() : f).map(i => order.indexOf(i))));
  return { ...measureMesh(positions, indices, true), positions, normals: new Float32Array(12), indices, lines: new Uint32Array(), exact: false, features: null };
}
const turned = ([x, y, z]: P): P => [100 - y, x + 5, z - 40], apply = (m: number[], [x, y, z]: P) => [0, 4, 8].map(r => m[r]! * x + m[r + 1]! * y + m[r + 2]! * z + m[r + 3]!);

describe('Gleiche Formen in anderer Lage', () => {
  it('verschoben und gedreht, auch wenn die Ecken anders nummeriert sind', () => {
    const [first, moved, other] = findTwins([wedge(p => p), wedge(([x, y, z]) => [x + 50, y, z]), wedge(turned, false, [2, 0, 3, 1])]);
    expect(first).toBeNull();
    expect(moved!.shape).toBe(0);
    expect(other!.shape).toBe(0);
    for (const c of corners) { apply(moved!.at, c).forEach((v, i) => expect(v).toBeCloseTo([c[0] + 50, c[1], c[2]][i]!, 3)); apply(other!.at, c).forEach((v, i) => expect(v).toBeCloseTo(turned(c)[i]!, 3)); }
  });
  it('exakte Formen an ihren Flächen und Kanten, ohne auf die Vernetzung zu schauen', () => {
    const exact = (move: (p: P) => P): RawShape => {
      const w = wedge(move), at = corners.map(move), edges = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]].map(([a, b]) => ({ kind: 'line' as const, segments: [0, 1] as [number, number], start: at[a!]!, end: at[b!]!, length: 1 }));
      const flat = faces.map((f, i) => ({ kind: 'plane' as const, triangles: [i, 1] as [number, number], area: [300, 150, 350, 100][i]!, origin: [0, 1, 2].map(k => f.reduce((n, c) => n + at[c]![k]!, 0) / 3) }));
      return { ...w, exact: true, print: [4, 6], features: { faces: flat, edges } as unknown as RawShape['features'] };
    };
    const [, twin, mirrored] = findTwins([exact(p => p), exact(turned), exact(([x, y, z]) => [-x, y, z])]);
    for (const c of corners) apply(twin!.at, c).forEach((v, i) => expect(v).toBeCloseTo(turned(c)[i]!, 3));
    expect(mirrored).toBeNull();
  });
  it('gespiegelt oder etwas größer ist ein anderes Teil', () => {
    expect(findTwins([wedge(p => p), wedge(([x, y, z]) => [-x, y, z], true), wedge(([x, y, z]) => [x * 1.001, y, z]), null])).toEqual([null, null, null, null]);
  });
});
