// Netze für die Grafikkarte verpacken: 8 Byte je Streifenecke, drei Zahlen Lage und die Flächenrichtung in 16 Bit.
import { stripify } from './strip.ts';
import type { Mesh } from './weld.ts';

/** Umrechnung der gerasterten Lage: mm = Zahl * scale + offset. Alle Stufen einer Form teilen sich einen Rahmen. */
export interface Frame { offset: [number, number, number]; scale: number }

/** Streifenlängen, die gezeichnet werden. Formen gleicher Klasse gehen in einen Zeichenbefehl, vier Klassen je Verdopplung kosten im Mittel 8 % leere Ecken. */
export const CLASS_SIZES: readonly number[] = (() => {
  const sizes: number[] = [];
  for (let k = 12; k <= 64; k++) { const s = Math.round(2 ** (k / 4) / 2) * 2; if (s !== sizes[sizes.length - 1]) sizes.push(s); }
  return sizes;
})();
export const MAX_STRIP = CLASS_SIZES[CLASS_SIZES.length - 1]!;
export function classOf(length: number): number {
  let lo = 0, hi = CLASS_SIZES.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (CLASS_SIZES[mid]! >= length) hi = mid; else lo = mid + 1; }
  return lo;
}

export function frameOf(positions: ArrayLike<number>): Frame {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) { const a = i % 3, v = positions[i]!; if (v < lo[a]!) lo[a] = v; if (v > hi[a]!) hi[a] = v; }
  const extent = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!, 1e-6);
  return { offset: [lo[0]!, lo[1]!, lo[2]!], scale: extent / 65535 };
}

/** Flächenrichtung auf ein Oktaeder abgebildet, je 8 Bit. Die beste der vier Rundungen halbiert den Fehler. */
export function packNormal(x: number, y: number, z: number): number {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z);
  if (!(l > 0)) return 0x8080;
  let u = x / l, v = y / l;
  if (z < 0) { const s = u; u = (1 - Math.abs(v)) * (s >= 0 ? 1 : -1); v = (1 - Math.abs(s)) * (v >= 0 ? 1 : -1); }
  const fu = Math.floor((u * 0.5 + 0.5) * 255), fv = Math.floor((v * 0.5 + 0.5) * 255), r = Math.hypot(x, y, z);
  let best = 0, score = -2;
  for (let k = 0; k < 4; k++) {
    const iu = Math.min(255, fu + (k & 1)), iv = Math.min(255, fv + (k >> 1)), n = unpackNormal(iu | (iv << 8));
    const d = (n[0] * x + n[1] * y + n[2] * z) / r;
    if (d > score) { score = d; best = iu | (iv << 8); }
  }
  return best;
}
export function unpackNormal(w: number): [number, number, number] {
  let x = (w & 255) / 127.5 - 1, y = (w >> 8) / 127.5 - 1;
  const z = 1 - Math.abs(x) - Math.abs(y), t = Math.max(-z, 0);
  x += x >= 0 ? -t : t; y += y >= 0 ? -t : t;
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/** Eine Stufe einer Form: aufgefüllt auf die Streifenlänge ihrer Klasse. Sehr große Netze zerfallen in mehrere Stücke. */
export interface EncodedPiece { data: Uint16Array; cls: number; triangles: number }

export function encodeTriangles(mesh: Mesh, frame: Frame): EncodedPiece[] {
  const vertexCount = mesh.positions.length / 3, packed = new Uint16Array(vertexCount * 4);
  for (let i = 0; i < vertexCount; i++) {
    for (let a = 0; a < 3; a++) packed[i * 4 + a] = Math.max(0, Math.min(65535, Math.round((mesh.positions[i * 3 + a]! - frame.offset[a]!) / frame.scale)));
    packed[i * 4 + 3] = packNormal(mesh.normals[i * 3]!, mesh.normals[i * 3 + 1]!, mesh.normals[i * 3 + 2]!);
  }
  const strip = stripify(mesh.indices, vertexCount), pieces: EncodedPiece[] = [];
  for (let from = 0; from < strip.length; from += MAX_STRIP - 2) {
    // Stücke überlappen um zwei Ecken und beginnen an gerader Stelle, damit der Umlaufsinn stimmt.
    const part = strip.subarray(from, Math.min(strip.length, from + MAX_STRIP));
    if (part.length < 3) break;
    pieces.push(pad(packed, part, trianglesIn(part)));
    if (from + MAX_STRIP >= strip.length) break;
  }
  return pieces;
}
/** Kanten als Folge von Streckenenden. */
export function encodeLines(positions: ArrayLike<number>, indices: ArrayLike<number>, frame: Frame): EncodedPiece[] {
  const vertexCount = positions.length / 3, packed = new Uint16Array(vertexCount * 4), pieces: EncodedPiece[] = [];
  for (let i = 0; i < vertexCount; i++) for (let a = 0; a < 3; a++) packed[i * 4 + a] = Math.max(0, Math.min(65535, Math.round((positions[i * 3 + a]! - frame.offset[a]!) / frame.scale)));
  const order = Uint32Array.from(indices);
  for (let from = 0; from < order.length; from += MAX_STRIP) { const part = order.subarray(from, Math.min(order.length, from + MAX_STRIP)); pieces.push(pad(packed, part, part.length / 2)); }
  return pieces;
}
function trianglesIn(strip: Uint32Array): number {
  let n = 0;
  for (let i = 0; i + 2 < strip.length; i++) if (strip[i] !== strip[i + 1] && strip[i + 1] !== strip[i + 2] && strip[i] !== strip[i + 2]) n++;
  return n;
}
function pad(packed: Uint16Array, order: Uint32Array, triangles: number): EncodedPiece {
  const cls = classOf(order.length), size = CLASS_SIZES[cls]!, data = new Uint16Array(size * 4), last = order.length - 1;
  for (let i = 0; i < size; i++) { const v = order[Math.min(i, last)]! * 4, o = i * 4; data[o] = packed[v]!; data[o + 1] = packed[v + 1]!; data[o + 2] = packed[v + 2]!; data[o + 3] = packed[v + 3]!; }
  return { data, cls, triangles };
}
