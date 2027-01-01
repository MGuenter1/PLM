// Ergebnis von OpenCASCADE übernehmen: exakte Maße und Merkmale, vernetzt je Fläche.
import type { Features } from '@plm/contracts';
import { fileErrors, type RawFile, type RawModel, type RawShape } from './types.ts';

interface Entry { model: number; name: string; id: string; transform: number[]; color?: string }
interface Head { volume: number | null; area: number; centroid: number[]; bbox: number[]; features: Features; print: { faces: number; edges: number; inertia: number[]; sums: number[] }; at: [offset: number, count: number][] }
export interface ExactModel { root: number; models: { name: string; id: string; shape: number; color?: string; children: Entry[] }[]; shapes: (Head | null)[] }

export function fromExact(model: ExactModel, bin: Uint8Array): RawFile {
  if (!model.models.length) throw fileErrors.empty();
  const part = <T>(at: [number, number], Type: new (buffer: ArrayBuffer, offset: number, length: number) => T): T => bin.byteOffset % 4 ? new Type(bin.slice(at[0], at[0] + at[1] * 4).buffer as ArrayBuffer, 0, at[1]) : new Type(bin.buffer as ArrayBuffer, bin.byteOffset + at[0], at[1]);
  const shapes = model.shapes.map((h): RawShape | null => {
    if (!h) return null;
    const b = h.bbox, size = Math.max(1e-6, b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!), far = Math.max(size, ...h.centroid.map(Math.abs)), body = h.volume ?? h.area;
    return {
      volume: h.volume, area: h.area, centroid: h.centroid, bbox: h.bbox, exact: true, features: h.features,
      positions: part(h.at[0]!, Float32Array), normals: part(h.at[1]!, Float32Array), indices: part(h.at[2]!, Uint32Array), lines: part(h.at[3]!, Uint32Array),
      print: [h.print.faces, h.print.edges, ...h.print.inertia.map(v => v / (body * size * size)), ...h.print.sums.map((v, i) => v / (i ? h.area * far ** 3 : h.area * h.area))].map((v, i) => i < 2 ? v : v + 1e-13),
    };
  });
  const models = model.models.map((m): RawModel => ({ name: m.name || 'Ohne Namen', number: m.id, shape: m.shape, ...(m.color && { color: m.color }), children: m.children.map(c => ({ ...c, name: c.name || model.models[c.model]!.name })) }));
  return { root: model.root, models, shapes, hasStructure: models[model.root]!.children.length > 0, notes: [] };
}
