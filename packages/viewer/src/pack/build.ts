// Baut Anzeigepakete im Browser oder in Node: drei Stufen, Kanten, GLB mit gerasterter Lage und meshopt-Kompression.
// Auf dem Server übernimmt das der Umwandler. Hier entsteht dasselbe für die Vorschau ohne Server, für Beispiele und Tests.
import type { Static } from '@sinclair/typebox';
import type { Pack, Shape } from '@plm/contracts';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { featureEdges } from '../mesh/edges.ts';
import { buildLevels, compact, simplifierReady } from '../mesh/levels.ts';
import { weld, type Mesh } from '../mesh/weld.ts';

export interface SourceShape { mesh: Mesh; /** eigene Kanten, sonst werden sie aus dem Netz gesucht */ edges?: { positions: ArrayLike<number>; indices: ArrayLike<number> }; exact?: boolean }
export interface BuiltPack { info: Static<typeof Pack>; data: Uint8Array<ArrayBuffer> }
export interface Built { shapes: Omit<Static<typeof Shape>, 'geometryId'>[]; packs: BuiltPack[] }
interface Item { name: string; lines: boolean; positions: ArrayLike<number>; normals: ArrayLike<number> | null; indices: ArrayLike<number> }

/** Große Formen zuerst, höchstens "limit" Dreiecke je Paket: So erscheint früh etwas, und ein Paket ist schnell geladen. */
export async function buildPacks(sources: readonly SourceShape[], limit = 150_000): Promise<Built> {
  await Promise.all([simplifierReady(), MeshoptEncoder.ready]);
  const levels = sources.map(s => buildLevels(s.mesh)), size: number[] = [];
  const shapes = sources.map((s, i): Built['shapes'][number] => {
    const p = s.mesh.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < p.length; k++) { const a = k % 3; lo[a] = Math.min(lo[a]!, p[k]!); hi[a] = Math.max(hi[a]!, p[k]!); }
    size.push(Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!));
    return { bbox: [...lo, ...hi], triangles: levels[i]!.meshes.map(m => m.indices.length / 3), deviation: [...levels[i]!.deviation], exact: s.exact ?? false };
  });
  const order = sources.map((_, i) => i).sort((a, b) => size[b]! - size[a]!), packs: BuiltPack[] = [];
  for (const level of [2, 1, 0] as const) for (let at = 0; at < order.length;) {
    const inside: number[] = [], items: Item[] = []; let sum = 0;
    while (at < order.length && (inside.length === 0 || sum + shapes[order[at]!]!.triangles[level]! <= limit)) {
      const i = order[at++]!, n = inside.push(i) - 1, m = level === 0 ? levels[i]!.meshes[0] : compact(levels[i]!.meshes[level]);
      sum += m.indices.length / 3; items.push({ name: `${n}:${level}`, lines: false, positions: m.positions, normals: m.normals, indices: m.indices });
      if (level === 0) { const e = sources[i]!.edges ?? featureEdges(sources[i]!.mesh.positions, sources[i]!.mesh.indices); if (e.indices.length) items.push({ name: `${n}:edges`, lines: true, positions: e.positions, normals: null, indices: e.indices }); }
    }
    const data = writeGlb(items), hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    packs.push({ info: { sha256: Array.from(hash, b => b.toString(16).padStart(2, '0')).join(''), level, bytes: data.length, shapes: inside }, data });
  }
  return { shapes, packs };
}

/** Schreibt Netze und Linien in eine GLB-Datei. Alle Netze teilen sich je einen Puffer für Lage, Richtung und Reihenfolge. */
export function writeGlb(items: readonly Item[]): Uint8Array<ArrayBuffer> {
  const vertices = items.reduce((n, m) => n + m.positions.length / 3, 0), counts = [false, true].map(lines => items.filter(m => m.lines === lines).reduce((n, m) => n + m.indices.length, 0)) as [number, number];
  const position = new Uint16Array(vertices * 4), normal = new Int8Array(vertices * 4), triangles = new Uint32Array(counts[0]), lines = new Uint32Array(counts[1]);
  const accessors: unknown[] = [], meshes: unknown[] = [], nodes: unknown[] = [];
  let v = 0, t = 0, l = 0;
  for (const m of items) {
    const p = m.positions, n = p.length / 3, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], attributes: Record<string, number> = {};
    for (let k = 0; k < p.length; k++) { const a = k % 3; lo[a] = Math.min(lo[a]!, p[k]!); hi[a] = Math.max(hi[a]!, p[k]!); }
    const scale = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!, 1e-6) / 65535, q = (k: number): number => Math.round((p[k]! - lo[k % 3]!) / scale);
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) { position[(v + i) * 4 + a] = q(i * 3 + a); if (m.normals) normal[(v + i) * 4 + a] = Math.round(Math.max(-1, Math.min(1, m.normals[i * 3 + a]!)) * 127); }
    attributes['POSITION'] = accessors.push({ bufferView: 0, byteOffset: v * 8, componentType: 5123, count: n, type: 'VEC3', min: [0, 0, 0], max: lo.map((_, a) => Math.round((hi[a]! - lo[a]!) / scale)) }) - 1;
    if (m.normals) attributes['NORMAL'] = accessors.push({ bufferView: 1, byteOffset: v * 4, componentType: 5120, normalized: true, count: n, type: 'VEC3' }) - 1;
    const into = m.lines ? lines : triangles, from = m.lines ? l : t; into.set(m.indices, from);
    const indices = accessors.push({ bufferView: m.lines ? 3 : 2, byteOffset: from * 4, componentType: 5125, count: m.indices.length, type: 'SCALAR' }) - 1;
    nodes.push({ mesh: meshes.push({ name: m.name, primitives: [{ attributes, indices, mode: m.lines ? 1 : 4 }] }) - 1, translation: lo, scale: [scale, scale, scale] });
    v += n; if (m.lines) l += m.indices.length; else t += m.indices.length;
  }
  const buffers: Uint8Array[] = [], views: unknown[] = []; let compressed = 0, plain = 0;
  const add = (data: Uint16Array | Int8Array | Uint32Array, count: number, stride: number, mode: 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES'): void => {
    const bytes = count ? MeshoptEncoder.encodeGltfBuffer(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), count, stride, mode) : new Uint8Array(0);
    views.push({ buffer: 1, byteOffset: plain, byteLength: Math.max(1, count * stride), ...(mode === 'ATTRIBUTES' && { byteStride: stride }), extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: compressed, byteLength: bytes.length, byteStride: stride, count, mode } } });
    buffers.push(bytes); plain += count * stride; compressed += (bytes.length + 3) & ~3;
  };
  add(position, vertices, 8, 'ATTRIBUTES'); add(normal, vertices, 4, 'ATTRIBUTES'); add(triangles, triangles.length, 4, 'TRIANGLES'); if (lines.length) add(lines, lines.length, 4, 'INDICES');   // einen leeren Puffer lehnen andere Programme ab
  const used = ['KHR_mesh_quantization', 'EXT_meshopt_compression'];
  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0', generator: 'PLM' }, extensionsUsed: used, extensionsRequired: used, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }], nodes, meshes, accessors, bufferViews: views, buffers: [{ byteLength: compressed }, { byteLength: plain, extensions: { EXT_meshopt_compression: { fallback: true } } }] }));
  const jsonSize = (json.length + 3) & ~3, out = new Uint8Array(28 + jsonSize + compressed), head = new DataView(out.buffer);
  head.setUint32(0, 0x46546c67, true); head.setUint32(4, 2, true); head.setUint32(8, out.length, true); head.setUint32(12, jsonSize, true); head.setUint32(16, 0x4e4f534a, true);
  out.fill(32, 20, 20 + jsonSize); out.set(json, 20); head.setUint32(20 + jsonSize, compressed, true); head.setUint32(24 + jsonSize, 0x004e4942, true);
  let at = 28 + jsonSize; for (const b of buffers) { out.set(b, at); at += (b.length + 3) & ~3; }
  return out;
}

/** Aus einer rohen Dreiecksliste, zum Beispiel von STL, ein Netz mit gemeinsamen Ecken. */
export const meshOf = (positions: ArrayLike<number>, normals: ArrayLike<number> | null, indices: ArrayLike<number> | null = null): Mesh => weld(positions, normals, indices);
