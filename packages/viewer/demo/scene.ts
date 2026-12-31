// Beispielbaugruppe "Lagerung mit Antrieb" und ein Bausatz, um eigene Szenen für Tests aufzustellen.
import type { Features, Scene } from '@plm/contracts';
import { buildPacks, type Built } from '../src/pack/build.ts';
import { ball, bolt, box, gear, lathe, plate, ring, type Solid } from './solids.ts';

export interface Item { name: string; solid?: string; at?: readonly number[]; color?: string; reference?: boolean; children?: Item[]; /** fester Einbauort, damit sich zwei Stände vergleichen lassen */ uid?: string }
export interface Sample { scene: Scene; packs: Map<string, ArrayBuffer>; features: Map<number, Features>; built: Built; keys: string[] }

/** Verschiebung, davor eine Drehung um eine Hauptachse in Grad. */
export function at(x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'z', degrees = 0): number[] {
  const c = Math.cos(degrees * Math.PI / 180), s = Math.sin(degrees * Math.PI / 180);
  return axis === 'x' ? [1, 0, 0, x, 0, c, -s, y, 0, s, c, z] : axis === 'y' ? [c, 0, s, x, 0, 1, 0, y, -s, 0, c, z] : [c, -s, 0, x, s, c, 0, y, 0, 0, 1, z];
}
const uuid = (text: string): string => { let a = 2166136261, b = 5381; for (const c of text) { a = Math.imul(a ^ c.charCodeAt(0), 16777619); b = Math.imul(b, 33) ^ c.charCodeAt(0); } const h = (v: number): string => (v >>> 0).toString(16).padStart(8, '0'); const s = h(a) + h(b) + h(a ^ b) + h(Math.imul(a, b)); return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-8${s.slice(17, 20)}-${s.slice(20, 32)}`; };

export async function sample(root: Item, solids: Record<string, Solid>, { exact = true, limit = 60_000, revision = 1 } = {}): Promise<Sample> {
  const keys = Object.keys(solids), built = await buildPacks(keys.map(k => ({ mesh: solids[k]!.mesh, edges: solids[k]!.edges, exact })), limit);
  const nodes: Scene['nodes'] = { parent: [], uid: [], name: [], designId: [], partId: [], revisionId: [], shape: [], transform: [], color: [], reference: [] }, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const visit = (item: Item, parent: number, world: number[], path: string): void => {
    const i = nodes.parent.length, m = [...(item.at ?? at(0, 0, 0))], w = parent < 0 ? m : multiply(world, m), s = item.solid === undefined ? -1 : keys.indexOf(item.solid);
    if (item.solid !== undefined && s < 0) throw new Error(`Körper ${item.solid} fehlt.`);
    nodes.parent.push(parent); nodes.uid.push(uuid(path)); nodes.name.push(item.name); nodes.designId.push(100 + Math.max(0, s)); nodes.partId.push(s < 0 ? null : 1000 + s); nodes.revisionId.push(s < 0 ? null : 2000 + s); nodes.shape.push(s); nodes.transform.push(...m); nodes.color.push(item.color ?? null);
    if (item.reference) nodes.reference.push(i);
    if (s >= 0) { const b = built.shapes[s]!.bbox; for (let k = 0; k < 8; k++) { const p = [b[k & 1 ? 3 : 0]!, b[k & 2 ? 4 : 1]!, b[k & 4 ? 5 : 2]!]; for (let r = 0; r < 3; r++) { const v = w[r * 4]! * p[0]! + w[r * 4 + 1]! * p[1]! + w[r * 4 + 2]! * p[2]! + w[r * 4 + 3]!; lo[r] = Math.min(lo[r]!, v); hi[r] = Math.max(hi[r]!, v); } } }
    const seen = new Map<string, number>();
    item.children?.forEach(c => { const key = c.uid ?? c.name, n = seen.get(key) ?? 0; seen.set(key, n + 1); visit(c, i, w, `${path}/${key}${n ? `#${n}` : ''}`); });
  };
  visit(root, -1, [], root.name);
  return {
    scene: { designRevisionId: revision, unit: 'mm', bbox: [...lo, ...hi], shapes: built.shapes.map((s, i) => ({ ...s, geometryId: 500 + i })), packs: built.packs.map(p => p.info), nodes },
    packs: new Map(built.packs.map(p => [p.info.sha256, p.data.buffer])), features: new Map(keys.map((k, i) => [500 + i, solids[k]!.features])), built, keys,
  };
}
function multiply(a: number[], b: number[]): number[] {
  const o: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o.push(a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0));
  return o;
}

const STEEL = '#b9bec6', DARK = '#6b7280', BRASS = '#d9a441', BLUE = '#2f6fdd', RED = '#c8372d';
const rounded = (x: number, y: number, r: number): [number, number][] => [[x / 2 - r, y / 2 - r, 0], [-x / 2 + r, y / 2 - r, 1], [-x / 2 + r, -y / 2 + r, 2], [x / 2 - r, -y / 2 + r, 3]].flatMap(([cx, cy, q]) => Array.from({ length: 9 }, (_, k): [number, number] => { const a = (q! + k / 8) * Math.PI / 2; return [cx! + Math.cos(a) * r, cy! + Math.sin(a) * r]; }));
/** Grundplatte, zwei Lagerböcke mit Kugellagern, abgesetzte Welle, zwei Zahnräder, Schrauben. */
export function drive(): { root: Item; solids: Record<string, Solid> } {
  const block: [number, number][] = [[-42, 0], [42, 0], [42, 16], [30, 20], [30, 44], ...Array.from({ length: 21 }, (_, k): [number, number] => { const a = k / 20 * Math.PI; return [Math.cos(a) * 30, 46 + Math.sin(a) * 30]; }), [-30, 44], [-30, 20], [-42, 16]];
  const solids: Record<string, Solid> = {
    platte: plate(rounded(220, 130, 14), [[-60, -34], [60, -34], [-60, 34], [60, 34], [-96, 0], [96, 0]].map(([x, y]) => ({ x: x!, y: y!, r: Math.abs(x!) === 96 ? 6 : 4.2 })), 12, true),
    bock: plate(block, [{ x: 0, y: 46, r: 21 }], 24, true),
    aussenring: lathe([[0, 17.2], [0, 21], [12, 21], [12, 17.2], [9, 17.2], [7.5, 18.2], [4.5, 18.2], [3, 17.2]]),
    innenring: lathe([[0, 10], [0, 13.8], [3, 13.8], [4.5, 12.8], [7.5, 12.8], [9, 13.8], [12, 13.8], [12, 10]]),
    kugel: ball(2.9),
    welle: lathe([[-95, 0], [-95, 7], [-94, 8], [-60, 8], [-60, 10], [-18, 10], [-18, 13], [18, 13], [18, 10], [80, 10], [80, 9], [81, 9], [81, 10], [94, 10], [95, 9], [95, 0]]),
    rad: gear(34, 2.5, 20, 13),
    ritzel: gear(16, 2.5, 22, 8),
    welle2: lathe([[-40, 0], [-40, 8], [40, 8], [40, 0]]),
    schraube: bolt(8, 26),
    scheibe: ring(4.3, 8, 1.6),
    deckel: plate(rounded(60, 60, 8), [{ x: 0, y: 0, r: 10.5 }, { x: 22, y: 22, r: 2.2 }, { x: -22, y: 22, r: 2.2 }, { x: 22, y: -22, r: 2.2 }, { x: -22, y: -22, r: 2.2 }], 5, true),
    raum: box(260, 170, 150),
  };
  const bearing = (name: string): Item => ({ name, color: STEEL, children: [
    { name: 'Außenring', solid: 'aussenring' }, { name: 'Innenring', solid: 'innenring' },
    ...Array.from({ length: 9 }, (_, k): Item => ({ name: `Kugel ${k + 1}`, solid: 'kugel', color: '#e3e6ea', at: at(Math.cos(k / 9 * 2 * Math.PI) * 15.5, Math.sin(k / 9 * 2 * Math.PI) * 15.5, 6) })),
  ] });
  const stand = (name: string, x: number): Item => ({ name, at: [0, 0, 1, x, 1, 0, 0, 0, 0, 1, 0, 12], children: [
    { name: 'Lagerbock', solid: 'bock', color: BLUE, at: at(0, 0, -12) }, { ...bearing('Kugellager'), at: at(0, 46, -6) }, { name: 'Deckel', solid: 'deckel', color: DARK, at: at(0, 46, x < 0 ? -17 : 12) },
    ...[-34, 34].flatMap((y, k): Item[] => [{ name: `Schraube ${k + 1}`, solid: 'schraube', color: DARK, at: [1, 0, 0, y, 0, 0, 1, 18.6, 0, -1, 0, 0] }, { name: `Scheibe ${k + 1}`, solid: 'scheibe', color: BRASS, at: [1, 0, 0, y, 0, 0, 1, 17, 0, -1, 0, 0] }]),
  ] });
  const root: Item = { name: 'Lagerung mit Antrieb', children: [
    { name: 'Grundplatte', solid: 'platte', color: DARK },
    stand('Lagerung links', -60), stand('Lagerung rechts', 60),
    { name: 'Antriebswelle', at: [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 58], children: [{ name: 'Welle', solid: 'welle', color: STEEL }, { name: 'Zahnrad', solid: 'rad', color: BRASS, at: at(0, 0, -10) }] },
    { name: 'Vorgelege', at: [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 58 + 62.6], children: [{ name: 'Welle', solid: 'welle2', color: STEEL }, { name: 'Ritzel', solid: 'ritzel', color: RED, at: at(0, 0, -11, 'z', 360 / 32) }] },
    { name: 'Bauraum', solid: 'raum', reference: true, at: at(0, 0, -6) },
  ] };
  return { root, solids };
}
