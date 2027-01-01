// Aus gelesenen Formen wird, was der Viewer braucht: drei Detailstufen, Anzeigepakete, Kanten und Vorschaubilder.
import { buildPacks, type SourceShape } from '@plm/viewer/pack';
import { weld } from '@plm/viewer/weld';
import { shapeHash } from './hash.ts';
import { NEUTRAL, picture } from './picture.ts';
import { findTwins } from './twins.ts';
import type { Converted, ConvertOptions, Lod, RawFile, RawShape, ShapeResult } from './types.ts';

export interface PreparedPack { bytes: Uint8Array; level: 0 | 1 | 2; /** Nummern innerhalb der Gruppe */ shapes: number[] }
export interface Prepared { shapes: { triangles: number[]; deviation: number[]; bbox: number[]; thumbnail: Uint8Array }[]; packs: PreparedPack[] }
export type GroupShape = Pick<RawShape, 'positions' | 'normals' | 'indices' | 'lines' | 'exact'> & { open: boolean; color: string };
/** Läuft im Dienst auf mehreren Kernen, im Browser direkt. */
export type PrepareGroup = (shapes: GroupShape[]) => Promise<Prepared>;

/** Dreiecke je Paket der Stufe 0. Kleine Pakete laden schnell und lassen sich nebeneinander aufbereiten. */
const PACK_TRIANGLES = 150_000;

export const prepareGroup: PrepareGroup = async shapes => {
  const sources = shapes.map((s): SourceShape => {
    // Kanten bekommen eigene Punkte, die Reihenfolge der Strecken bleibt: darauf beziehen sich die exakten Merkmale
    const spots = new Map<number, number>(), points: number[] = [], pairs = new Uint32Array(s.lines.length);
    s.lines.forEach((v, i) => { let at = spots.get(v); if (at === undefined) { at = points.length / 3; spots.set(v, at); points.push(s.positions[v * 3]!, s.positions[v * 3 + 1]!, s.positions[v * 3 + 2]!); } pairs[i] = at; });
    return { mesh: weld(s.positions, s.normals, s.indices), edges: { positions: points, indices: pairs }, exact: s.exact };
  });
  const built = await buildPacks(sources, PACK_TRIANGLES);
  return {
    shapes: built.shapes.map((b, i) => ({ triangles: b.triangles, deviation: b.deviation, bbox: b.bbox, thumbnail: picture([{ positions: shapes[i]!.positions, normals: shapes[i]!.normals, indices: shapes[i]!.indices, lines: shapes[i]!.lines, color: shapes[i]!.color, open: shapes[i]!.open }]) })),
    packs: built.packs.map(p => ({ bytes: p.data, level: p.info.level as 0 | 1 | 2, shapes: p.info.shapes })),
  };
};

/** Fasst Formen zu Gruppen zusammen, große zuerst. Jede Gruppe wird für sich aufbereitet. */
function groups(shapes: { at: number; triangles: number }[]): number[][] {
  const out: number[][] = []; let sum = Infinity;
  for (const s of [...shapes].sort((a, b) => b.triangles - a.triangles)) {
    if (sum + s.triangles > PACK_TRIANGLES) { out.push([]); sum = 0; }
    out.at(-1)!.push(s.at); sum += s.triangles;
  }
  return out;
}

export async function finish(raw: RawFile, options: ConvertOptions, prepare: PrepareGroup = prepareGroup, parallel = 1): Promise<Converted> {
  const color = new Map<number, string>(), twins = findTwins(raw.shapes);
  for (const m of raw.models) if (m.shape >= 0 && m.color && !color.has(m.shape)) color.set(m.shape, m.color);
  for (const m of raw.models) for (const c of m.children) { const s = raw.models[c.model]!.shape; if (s >= 0 && c.color && !color.has(s)) color.set(s, c.color); }
  const hashes = await Promise.all(raw.shapes.map(s => s && shapeHash(s))), known = await options.known([...new Set(hashes.filter(h => h !== null))]);
  const results = raw.shapes.map((s, i): ShapeResult | null => s && { hash: hashes[i]!, volume: s.volume, area: s.area, centroid: s.centroid, bbox: s.bbox, exact: s.exact });
  // Dieselbe Form kann in einer Datei mehrmals als eigenes Produkt stehen
  const first = new Map<string, number>(), open: { at: number; triangles: number }[] = [];
  raw.shapes.forEach((s, i) => { const h = hashes[i]; if (s && h && !first.has(h)) { first.set(h, i); if (!known.has(h)) open.push({ at: i, triangles: s.indices.length / 3 }); } });

  const waiting = groups(open), total = open.length; let done = 0;
  const run = async () => {
    for (let group = waiting.shift(); group; group = waiting.shift()) {
      const prepared = await prepare(group.map(i => { const s = raw.shapes[i]!; return { positions: s.positions, normals: s.normals, indices: s.indices, lines: s.lines, exact: s.exact, open: s.volume === null, color: color.get(i) ?? NEUTRAL }; }));
      const lods: Lod[][] = group.map(() => []);
      for (const p of prepared.packs) { const sha256 = await options.save(p.bytes, 'model/gltf-binary'); p.shapes.forEach((s, at) => { if (s >= 0) lods[s]!.push({ level: p.level, sha256, at, triangles: prepared.shapes[s]!.triangles[p.level]!, bytes: p.bytes.byteLength, deviation: Math.round(prepared.shapes[s]!.deviation[p.level]! * 1e4) / 1e4 }); }); }
      for (const [n, i] of group.entries()) { const r = results[i]!; r.ready = { lods: lods[n]!.sort((a, b) => a.level - b.level), thumbnail: await options.save(prepared.shapes[n]!.thumbnail, 'image/png'), features: raw.shapes[i]!.features }; raw.shapes[i] = null; }
      done += group.length;
      await options.progress(done / total, 'prepare');
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, parallel) }, run));
  // Doppelte zeigen auf dasselbe Ergebnis
  results.forEach((r, i) => { if (r && !known.has(r.hash) && !r.ready) results[i] = results[first.get(r.hash)!]!; });
  return { root: raw.root, models: raw.models, shapes: results, ...(twins.some(Boolean) && { twins }), hasStructure: raw.hasStructure, notes: raw.notes };
}
