// Nur für Tests: liefert statt einer gelesenen 3D-Datei fertige Modelle, damit der Ablauf beim Einlesen ohne OpenCASCADE prüfbar ist.
import type { Converter, RawModel } from '@plm/core/converted';

/** Einbauort: Stelle des Modells in der Liste, Name, Lage, Kennung */
export type FakeChild = [model: number, name: string, transform: number[], id?: string];
/** `sizes`: Kantenlänge je Form, alle Formen sind Würfel. Das erste Modell ist das oberste. */
export interface FakeFile { models: RawModel[]; sizes: number[] }
export const model = (name: string, shape: number, children: FakeChild[] = [], more: Partial<RawModel> = {}): RawModel => ({ name, number: '', shape, children: children.map(([m, n, transform, id = '']) => ({ model: m, name: n, transform, id })), ...more });

export function fakeConverter(files: Map<string, () => FakeFile>): Converter {
  const hash = (size: number) => size.toString(16).padStart(64, 'a');
  return {
    async convert(file, o) {
      await o.progress(.1, 'read');
      const { models, sizes } = files.get(file.name)!(), known = await o.known(sizes.map(hash)), picture = await o.save(new TextEncoder().encode('Bild'), 'image/png');
      return {
        root: 0, models, hasStructure: true, notes: [],
        shapes: sizes.map(v => ({ hash: hash(v), volume: v ** 3, area: 6 * v * v, centroid: [0, 0, 0], bbox: [0, 0, 0, v, v, v], exact: true, ...(!known.has(hash(v)) && { ready: { lods: [{ level: 0 as const, sha256: picture, at: 0, triangles: 12, bytes: 4, deviation: 0 }], thumbnail: picture, features: { faces: [], edges: [] } } }) })),
      };
    },
    picture: async () => new TextEncoder().encode('Baugruppe'),
  };
}
