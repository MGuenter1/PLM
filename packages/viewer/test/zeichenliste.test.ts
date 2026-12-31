// Zählt nach, was für den Test mit 10.000 Bauteilen wirklich gezeichnet wird. Dieselben Formen und dieselbe Kamerafahrt wie auf der Testseite.
import { beforeAll, describe, expect, it } from 'vitest';
import { cameraAt, placeOf, SHAPES, sideOf, testShape } from '../src/bench/shapes.ts';
import { DrawList, frustumPlanes, type View } from '../src/engine/draw-list.ts';
import { lookAt, multiply, perspective } from '../src/engine/math.ts';
import { GHOST, HIDDEN, MIRRORED, OPEN, PartTable, SELECTED } from '../src/engine/parts.ts';
import { BlockBuilder, EDGE_LEVEL, place, ShapeTable } from '../src/engine/shapes.ts';
import { encodeTriangles, frameOf } from '../src/mesh/encode.ts';
import { buildLevels, simplifierReady } from '../src/mesh/levels.ts';
import { weld } from '../src/mesh/weld.ts';

const PARTS = 10000, WIDTH = 1200, HEIGHT = 900;                                  // Bildbereich des Prototyps auf einem Laptop
const block = new BlockBuilder(6e6), shapes = new ShapeTable(SHAPES), parts = new PartTable(PARTS), list = new DrawList();
const plain = { maxError: 1, minSize: 0, explode: 0 };
function view(angle: number, far = 1): View {
  const eye = cameraAt(angle, sideOf(PARTS), WIDTH / HEIGHT), v = new Float32Array(16), p = new Float32Array(16), position = eye.position.map(x => x * far) as [number, number, number];
  lookAt(v, position, eye.target, eye.up); perspective(p, eye.fov, WIDTH / HEIGHT, 10, 50000); multiply(p, p, v);
  return { planes: frustumPlanes(new Float32Array(24), p), eye: position, pixels: HEIGHT / 2 / Math.tan(eye.fov * Math.PI / 360) };
}
beforeAll(async () => {
  await simplifierReady();
  const side = sideOf(PARTS), radii: number[] = [];
  for (let i = 0; i < SHAPES; i++) {
    const g = testShape(i), mesh = weld(g.attributes.position.array, g.attributes.normal.array, null), frame = frameOf(mesh.positions), levels = buildLevels(mesh);
    levels.meshes.forEach((m, k) => { shapes.set(i, k, place(block, encodeTriangles(m, frame)), 0, levels.deviation[k]); shapes.enable(i, k); });
    let r = 0; for (let k = 0; k < mesh.positions.length; k += 3) r = Math.max(r, Math.hypot(mesh.positions[k]!, mesh.positions[k + 1]!, mesh.positions[k + 2]!)); radii.push(r);
  }
  for (let i = 0; i < PARTS; i++) { parts.shape[i] = i % SHAPES; parts.center.set(placeOf(i, side), i * 3); parts.radius[i] = radii[i % SHAPES]!; parts.matrix[i * 16 + 12] = 1; }
}, 60000);

describe('10.000 Bauteile', () => {
  const drive = (o: Partial<typeof plain>): { calls: number; triangles: number; vertices: number; ms: number } => {
    const worst = { calls: 0, triangles: 0, vertices: 0, ms: 0 }, times: number[] = [];
    for (let k = 0; k < 16; k++) {
      const v = view(k / 16 * 1.6), t = performance.now(); list.build(parts, shapes, v, null, { ...plain, ...o }); times.push(performance.now() - t);
      worst.calls = Math.max(worst.calls, list.batches.length + 1); worst.triangles = Math.max(worst.triangles, list.triangles); worst.vertices = Math.max(worst.vertices, list.vertices);
    }
    worst.ms = times.sort((a, b) => a - b)[8]!; return worst;
  };
  it('brauchen ohne Maßnahmen 8,8 Millionen Dreiecke, wie im Prototyp gemessen', () => {
    list.build(parts, shapes, view(0, 3), null, { ...plain, maxError: 0 });
    expect(list.parts).toBe(PARTS); expect(list.triangles / 1e6).toBeCloseTo(8.75, 1);
  });
  it('kommen im Stand mit höchstens 200 Zeichenbefehlen und 3,3 Millionen Dreiecken aus', () => {
    const w = drive({}); console.log('Im Stand, 1 Bildpunkt Abweichung:', w);
    expect(w.calls).toBeLessThanOrEqual(200); expect(w.triangles).toBeLessThanOrEqual(3.3e6);
  });
  it('kommen in Bewegung mit höchstens 200 Zeichenbefehlen und 2,5 Millionen Dreiecken aus', () => {
    const w = drive({ maxError: 2, minSize: 2 }); console.log('In Bewegung, 2 Bildpunkte Abweichung:', w);
    expect(w.calls).toBeLessThanOrEqual(200); expect(w.triangles).toBeLessThanOrEqual(2.5e6);
    expect(w.ms).toBeLessThan(8);                                                  // die Auswahl selbst darf kein halbes Bild kosten
  });
});

describe('Zeichenliste', () => {
  const all = { ...plain, cull: false };
  it('teilt die Teile nach Zustand auf: ausgeblendet, durchscheinend, gewählt, gespiegelt, offen', () => {
    parts.flags.set([HIDDEN, GHOST, GHOST | SELECTED, SELECTED, MIRRORED, OPEN | MIRRORED, HIDDEN | SELECTED]); parts.touchFlags();
    const g = parts.groups;
    expect([...g.ghost]).toEqual([1, 2]); expect([...g.selected]).toEqual([2, 3]); expect([...g.mirrored]).toEqual([4]); expect([...g.open]).toEqual([5]);
    expect(g.solid).toHaveLength(PARTS - 6); expect(g.shown).toHaveLength(PARTS - 4);
    list.build(parts, shapes, view(0), g.ghost, all); expect(list.parts).toBe(2);
    parts.flags.fill(0); parts.touchFlags(); expect(parts.groups.solid).toHaveLength(PARTS);
  });
  it('verweist je Teil auf die richtige Stelle im Speicher', () => {
    list.build(parts, shapes, view(0), null, { ...all, maxError: 0 });
    const seen = new Set<number>();
    for (const b of list.batches) for (let i = b.first; i < b.first + b.count; i++) { const part = list.instances[i * 2]!, e = shapes.first[parts.shape[part]! * 4]!; expect(list.instances[i * 2 + 1]).toBe(shapes.address[e]); expect(shapes.cls[e]).toBe(b.cls); seen.add(part); }
    expect(seen.size).toBe(PARTS);
  });
  it('zeichnet auch ein einzelnes Teil aus jeder Entfernung', () => {
    for (let k = 0; k < 500; k++) { const from = Uint32Array.of(k * 17 % PARTS); list.build(parts, shapes, view(k * 0.37), from, all); expect(list.parts).toBe(1); expect(list.instances[0]).toBe(from[0]); }
  });
  it('nimmt die nächste vorhandene Stufe, solange eine noch lädt', () => {
    const before = shapes.loaded[0]!; shapes.loaded[0] = 1 << 2;                   // nur die gröbste ist da
    list.build(parts, shapes, view(0), null, { ...all, maxError: 0 }); expect(list.parts).toBe(PARTS);
    shapes.loaded[0] = 0; list.build(parts, shapes, view(0), null, { ...all, maxError: 0 }); expect(list.parts).toBe(PARTS - PARTS / SHAPES);
    shapes.loaded[0] = before;
    list.build(parts, shapes, view(0), null, { ...all, level: EDGE_LEVEL }); expect(list.parts).toBe(0);
  });
  it('zeichnet Teile gleicher Größenklasse von vorn nach hinten', () => {
    const v = view(0.7), reach = 2 * sideOf(PARTS) * 48; list.build(parts, shapes, v, null, all);
    const far = (i: number): number => { const p = list.instances[i * 2]! * 3; return Math.hypot(parts.center[p]! - v.eye[0]!, parts.center[p + 1]! - v.eye[1]!, parts.center[p + 2]! - v.eye[2]!); };
    for (const b of list.batches) for (let i = b.first + 1; i < b.first + b.count; i++) expect(far(i)).toBeGreaterThan(far(i - 1) - reach / 60);
  });
  it('lässt weg, was ganz hinter einer Schnittebene liegt', () => {
    list.build(parts, shapes, view(0), null, { ...all, cuts: Float32Array.of(1, 0, 0, 0) });
    let want = 0; for (let i = 0; i < PARTS; i++) if (parts.center[i * 3]! <= parts.radius[i]!) want++;
    expect(list.parts).toBe(want); expect(want).toBeLessThan(PARTS * 0.6);
  });
  it('verfeinert vergrößert verbaute Teile früher', () => {
    const v = view(0, 6); list.build(parts, shapes, v, null, { ...all, maxError: 1 }); const before = list.triangles;
    for (let i = 0; i < PARTS; i++) parts.matrix[i * 16 + 15] = 20;
    list.build(parts, shapes, v, null, { ...all, maxError: 1 }); expect(list.triangles).toBeGreaterThan(before * 1.5);
    for (let i = 0; i < PARTS; i++) parts.matrix[i * 16 + 15] = 1;
  });
});
