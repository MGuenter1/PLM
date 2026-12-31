// Dieselben Formen wie im Leistungstest des Prototyps, unverändert übernommen, damit die Messungen vergleichbar sind.
import * as T from 'three-prototyp';
import { mergeGeometries } from 'three-prototyp/addons/utils/BufferGeometryUtils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const PI = Math.PI;
const merge = (...g: any[]): any => mergeGeometries(g.map(x => { const n = x.index ? x.toNonIndexed() : x; n.clearGroups(); return n; }));
const extrude = (shape: any, d: number): any => new T.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -d / 2).rotateY(-PI / 2).translate(0, 0, 0);
const turn = (pts: number[][], seg = 48): any => new T.LatheGeometry(pts.map(([x, r]) => new T.Vector2(r, x)), seg).rotateZ(-PI / 2);
const ring = (w: number, ri: number, ro: number): any => turn([[-w / 2, ri], [-w / 2, ro], [-w / 2, ro], [w / 2, ro], [w / 2, ro], [w / 2, ri], [w / 2, ri], [-w / 2, ri]]);
function gear(z: number, r: number, w: number, bore: number): any {
  const s = new T.Shape(), m = 2 * r / z, rt = r + m * .9, rf = r - m * 1.1, st = 2 * PI / z;
  for (let i = 0; i < z; i++) for (const [f, q] of [[-.3, rf], [-.13, rt], [.13, rt], [.3, rf]] as [number, number][]) { const a = (i + f) * st, x = Math.cos(a) * q, y = Math.sin(a) * q; if (i || f > -.3) s.lineTo(x, y); else s.moveTo(x, y); }
  s.holes.push(new T.Path().absarc(0, 0, bore, 0, 2 * PI, true));
  return extrude(s, w);
}
function bearing(ri: number, ro: number, w: number): any {
  const t = (ro - ri) * .28, rm = (ri + ro) / 2, n = 9, b = [];
  for (let i = 0; i < n; i++) b.push(new T.SphereGeometry((ro - ri) * .24, 14, 10).translate(0, Math.cos(i * 2 * PI / n) * rm, Math.sin(i * 2 * PI / n) * rm));
  return merge(ring(w, ri, ri + t), ring(w, ro - t, ro), ...b);
}
function screw(d: number, l: number): any {
  const hex = new T.Path(), s = new T.Shape().absarc(0, 0, d * .8, 0, 2 * PI);
  for (let i = 0; i < 6; i++) hex[i ? 'lineTo' : 'moveTo'](Math.cos(-i * PI / 3) * d * .45, Math.sin(-i * PI / 3) * d * .45);
  s.holes.push(hex);
  const head = new T.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 10 }).rotateX(-PI / 2);
  return merge(head, new T.CylinderGeometry(d / 2, d / 2, l, 16).translate(0, -l / 2, 0), new T.CylinderGeometry(d * .5, d * .5, .5, 12).translate(0, d * .3, 0));
}
export const SHAPES = 2000;
/** Form i des Tests, wie im Prototyp ohne gemeinsame Eckpunkte. */
export function testShape(i: number): any {
  const k = i % 5, s = 1 + (i % 37) / 37;
  let x = k === 0 ? gear(12 + i % 9, 14 * s, 8, 4) : k === 1 ? bearing(6 * s, 13 * s, 7) : k === 2 ? screw(6 * s, 24) : k === 3 ? new T.BoxGeometry(26 * s, 8, 18) : new T.CylinderGeometry(6 * s, 6 * s, 26, 28);
  if (x.index) x = x.toNonIndexed();
  x.clearGroups();
  return x;
}
export const PALETTE = [0x0a5cff, 0xb9bec6, 0xffb400, 0xb9bec6, 0xe6261f, 0xb9bec6, 0x00a05a];
export const sideOf = (n: number): number => Math.ceil(Math.cbrt(n));
export function placeOf(i: number, side: number): [number, number, number] { return [(i % side - side / 2) * 48, (Math.floor(i / side) % side - side / 2) * 48, (Math.floor(i / side / side) - side / 2) * 48]; }
/** Kamerafahrt des Prototyps: eine Umrundung, "a" im Bogenmaß. */
export function cameraAt(a: number, side: number, aspect: number): { position: [number, number, number]; target: [number, number, number]; up: [number, number, number]; fov: number } {
  const d = side * 48 * 1.9 / Math.min(1, aspect);
  return { position: [Math.cos(a) * d, d * .45, Math.sin(a) * d], target: [0, 0, 0], up: [0, 1, 0], fov: 32 };
}
