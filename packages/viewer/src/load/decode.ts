// Macht aus einem Anzeigepaket, was die Grafikkarte und die Auswahl per Klick brauchen. Läuft im Hintergrund, siehe worker.ts.
import { BlockBuilder, EDGE_LEVEL, place } from '../engine/shapes.ts';
import { encodeLines, encodeTriangles, type Frame } from '../mesh/encode.ts';
import { isClosed, smoothNormals } from '../mesh/check.ts';
import { clusterBoxes } from '../pick/clusters.ts';
import { readGlb } from './glb.ts';

/** "wanted" sagt je Stelle im Paket, für welche Form der Szene ihr Netz gebraucht wird, -1 = gar nicht. "frames" nennt je Stelle Maßstab und Versatz der gerasterten Lage. */
export interface DecodeJob { id: number; buffer: ArrayBuffer; wanted: Int32Array; frames: Float64Array }
/** Netz im Arbeitsspeicher: für die Auswahl per Klick und zum Messen, in der Reihenfolge des Pakets. */
export interface SolidMesh { positions: Float32Array; normals: Float32Array; indices: Uint32Array; boxes: Float32Array }
export interface EdgeMesh { positions: Float32Array; indices: Uint32Array }
export interface DecodedShape { shape: number; level: number; from: number; count: number; open: boolean; solid?: SolidMesh; edges?: EdgeMesh }
export interface Decoded { id: number; block: Uint16Array<ArrayBuffer>; address: Uint32Array; cls: Uint8Array; triangles: Uint32Array; shapes: DecodedShape[] }

export async function decodePack({ id, buffer, wanted, frames }: DecodeJob): Promise<Decoded> {
  const meshes = await readGlb(buffer, name => { const n = Number(/^\d+(?=:)/.exec(name)?.[0] ?? -1); return n >= 0 && n < wanted.length && wanted[n]! >= 0; }), block = new BlockBuilder(65536), address: number[] = [], cls: number[] = [], triangles: number[] = [], shapes: DecodedShape[] = [];
  for (const m of meshes) {
    const name = /^(\d+):(0|1|2|edges)$/.exec(m.name), k = Number(name?.[1]), shape = wanted[k] ?? -1;
    if (!name || shape < 0 || !m.indices.length || (name[2] === 'edges') !== m.lines) continue;
    const frame: Frame = { scale: frames[k * 4]!, offset: [frames[k * 4 + 1]!, frames[k * 4 + 2]!, frames[k * 4 + 3]!] }, from = address.length;
    let refs, open = false, solid: SolidMesh | undefined, edges: EdgeMesh | undefined;
    if (m.lines) { refs = place(block, encodeLines(m.positions, m.indices, frame)); edges = { positions: m.positions, indices: m.indices }; }
    else {
      const normals = m.normals ?? smoothNormals(m.positions, m.indices);
      refs = place(block, encodeTriangles({ positions: m.positions, normals, indices: m.indices }, frame)); open = !isClosed(m.positions, m.indices, frame.scale);
      solid = { positions: m.positions, normals, indices: m.indices, boxes: clusterBoxes(m.positions, m.indices) };
    }
    for (const r of refs) { address.push(r.address); cls.push(r.cls); triangles.push(r.triangles); }
    shapes.push({ shape, level: m.lines ? EDGE_LEVEL : Number(name[2]), from, count: refs.length, open, ...(solid && { solid }), ...(edges && { edges }) });
  }
  return { id, block: block.finish(), address: Uint32Array.from(address), cls: Uint8Array.from(cls), triangles: Uint32Array.from(triangles), shapes };
}
/** Was beim Zurückschicken aus dem Hintergrund nicht kopiert, sondern übergeben wird. */
export const transfers = (d: Decoded): Transferable[] => [...new Set([d.block.buffer, d.address.buffer, d.cls.buffer, d.triangles.buffer, ...d.shapes.flatMap(s => [s.solid?.positions, s.solid?.normals, s.solid?.indices, s.solid?.boxes, s.edges?.positions, s.edges?.indices].filter(x => !!x).map(x => x.buffer))])] as Transferable[];
