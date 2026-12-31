// Vom Netz über das Anzeigepaket bis zu den Tabellen des Viewers: Nichts darf verloren gehen, sich verschieben oder umdrehen.
import { beforeAll, describe, expect, it } from 'vitest';
import { drive, sample, type Sample } from '../demo/scene.ts';
import { ball, box, lathe, plate } from '../demo/solids.ts';
import { ShapeTable } from '../src/engine/shapes.ts';
import { decodePack } from '../src/load/decode.ts';
import { readGlb } from '../src/load/glb.ts';
import { loadPacks, planPacks } from '../src/load/loader.ts';
import { isClosed } from '../src/mesh/check.ts';
import { CLASS_SIZES } from '../src/mesh/encode.ts';
import { featureEdges } from '../src/mesh/edges.ts';
import { writeGlb } from '../src/pack/build.ts';
import { SceneModel } from '../src/scene/model.ts';

let s: Sample, model: SceneModel;
beforeAll(async () => { const d = drive(); s = await sample(d.root, d.solids); model = new SceneModel(s.scene); });
/** Alle Dreiecke als Koordinaten in 1/1000 mm, Umlaufsinn bleibt erhalten. */
const corners = (p: ArrayLike<number>, i: ArrayLike<number>, t: number): number[][] => [0, 1, 2].map(k => [0, 1, 2].map(a => p[i[t * 3 + k]! * 3 + a]!));

describe('Anzeigepaket', () => {
  it('gibt jedes Dreieck in derselben Reihenfolge und auf 1/65535 der Größe genau zurück', async () => {
    const d = drive(); let checked = 0;
    for (const p of s.scene.packs.filter(p => p.level === 0)) for (const m of (await readGlb(s.packs.get(p.sha256)!)).filter(m => !m.lines)) {
      const k = p.shapes[Number(m.name.split(':')[0])]!, source = d.solids[s.keys[k]!]!.mesh, x = s.scene.shapes[k]!.bbox, grid = Math.max(x[3]! - x[0]!, x[4]! - x[1]!, x[5]! - x[2]!) / 65535;
      expect(m.indices.length).toBe(source.indices.length);
      let far = 0;
      for (let t = 0; t < m.indices.length / 3; t++) {
        const a = corners(source.positions, source.indices, t), b = corners(m.positions, m.indices, t);
        // Die erste Ecke darf wechseln, die Reihenfolge nicht.
        far = Math.max(far, Math.min(...[0, 1, 2].map(r => Math.max(...[0, 1, 2].map(k => Math.hypot(...a[k]!.map((x, i) => x - b[(k + r) % 3]![i]!)))))));
      }
      expect(far).toBeLessThan(grid * 0.9); checked++;
    }
    expect(checked).toBe(s.keys.length);
  });
  it('enthält drei Stufen und Kanten je Form, jede genau einmal', async () => {
    const names: string[] = [];
    for (const p of s.scene.packs) { const meshes = await readGlb(s.packs.get(p.sha256)!); names.push(...meshes.map(m => m.name.replace(/^\d+/, n => String(p.shapes[Number(n)])))); expect(meshes.some(m => m.lines)).toBe(p.level === 0); expect(s.packs.get(p.sha256)!.byteLength).toBe(p.bytes); }
    expect(names.length).toBe(new Set(names).size);
    expect(names.filter(n => /:[012]$/.test(n)).length).toBe(s.keys.length * 3);
    expect(names.filter(n => n.endsWith(':edges')).length).toBe(s.keys.length - 1);                                                 // die Kugel hat keine Kante
  });
  it('erkennt geschlossene und offene Netze', () => {
    const b = plate([[0, 0], [30, 0], [30, 20], [0, 20]], [{ x: 10, y: 10, r: 4 }], 5).mesh, grid = 30 / 65535;
    expect(isClosed(b.positions, b.indices, grid)).toBe(true);
    expect(isClosed(b.positions, b.indices.subarray(3), grid)).toBe(false);
    for (const k of Object.keys(drive().solids)) { const m = drive().solids[k]!.mesh; expect([k, isClosed(m.positions, m.indices, 0.003)]).toEqual([k, true]); }
  });
  it('sucht Kanten selbst, wenn die Datei keine mitbringt', () => {
    const b = box(10, 20, 30).mesh, e = featureEdges(b.positions, b.indices);
    expect(e.indices.length / 2).toBe(12);
    expect(featureEdges(ball(5).mesh.positions, ball(5).mesh.indices).indices.length).toBe(0);
    const c = lathe([[0, 0], [0, 5], [10, 5], [10, 0]], 32).mesh;
    expect(featureEdges(c.positions, c.indices).indices.length / 2).toBe(64);                                                      // zwei Kreise
  });
  it('meldet eine beschädigte Datei, statt Unsinn zu zeichnen', async () => {
    const b = box(1, 1, 1).mesh, glb = writeGlb([{ name: '0:0', lines: false, positions: b.positions, normals: b.normals, indices: b.indices }]);
    await expect(readGlb(glb.buffer)).resolves.toHaveLength(1);
    await expect(readGlb(glb.slice(0, glb.length - 8).buffer)).rejects.toThrow('unvollständig');
    await expect(readGlb(new TextEncoder().encode('<html>Anmeldung abgelaufen</html>').buffer)).rejects.toThrow('keine GLB-Datei');
  });
  it('liefert der Grafikkarte dieselbe Lage wie das Netz', async () => {
    const p = s.scene.packs.find(p => p.level === 1)!, wanted = Int32Array.from(p.shapes, (k, i) => (i === 1 ? -1 : k)), frames = new Float64Array(wanted.length * 4);
    wanted.forEach((k, i) => { if (k >= 0) frames.set(model.frames.subarray(k * 4, k * 4 + 4), i * 4); });
    const d = await decodePack({ id: 7, buffer: s.packs.get(p.sha256)!, wanted, frames });
    expect(d.id).toBe(7); expect(d.shapes.map(x => x.shape)).toEqual(p.shapes.filter((_, i) => i !== 1));                         // nicht gebrauchte Netze bleiben weg
    for (const x of d.shapes) {
      const f = model.frames.subarray(x.shape * 4, x.shape * 4 + 4), box = s.scene.shapes[x.shape]!.bbox, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], at = d.address[x.from]!;
      for (let v = at; v < at + CLASS_SIZES[d.cls[x.from]!]!; v++) for (let a = 0; a < 3; a++) { const q = d.block[v * 4 + a]! * f[0]! + f[1 + a]!; lo[a] = Math.min(lo[a]!, q); hi[a] = Math.max(hi[a]!, q); }
      for (let a = 0; a < 3; a++) { expect(lo[a]!).toBeGreaterThan(box[a]! - 0.01); expect(hi[a]!).toBeLessThan(box[3 + a]! + 0.01); }
    }
  });
});

describe('Ladeplan', () => {
  it('beginnt grob und mit den größten Teilen', () => {
    const size = new Float64Array(s.scene.shapes.length); model.nodeOf.forEach(n => { const k = s.scene.nodes.shape[n]!, b = s.scene.shapes[k]!.bbox; size[k] = Math.hypot(b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!); });
    const plan = planPacks(s.scene, size);
    expect(plan.packs.map(p => p.level)).toEqual([...plan.packs.map(p => p.level)].sort((a, b) => b - a));
    const first = plan.packs.filter(p => p.level === 2).map(p => Math.max(...p.shapes.filter(k => k >= 0).map(k => size[k]!)));
    expect(first).toEqual([...first].sort((a, b) => b - a));
    expect(plan.bytes).toBe(s.scene.packs.reduce((n, p) => n + p.bytes, 0));
    // Nicht verbaute Formen werden nicht geladen, und bei knappem Speicher fehlt zuerst die feine Stufe.
    expect(planPacks(s.scene, size.map(() => 0)).packs).toEqual([]);
    const small = planPacks(s.scene, size, 1000); expect(small.packs.every(p => p.level === 2)).toBe(true); expect(small.skipped).toBeGreaterThan(0);
  });
  const run = (over: Partial<Parameters<typeof loadPacks>[0]>, signal = new AbortController().signal): { done: Promise<void>; order: string[]; progress: number[] } => {
    const order: string[] = [], progress: number[] = [], plan = { packs: [1, 2, 3, 4].map(k => ({ sha256: `p${k}`, level: 2, bytes: 10, shapes: [k] })), bytes: 40, skipped: 0 };
    const done = loadPacks({ plan, frames: new Float64Array(40), decoder: { decode: async ({ wanted }) => ({ id: 0, block: new Uint16Array(4), address: Uint32Array.from(wanted), cls: new Uint8Array(1), triangles: new Uint32Array(1), shapes: [] }) }, fetchPack: async () => new ArrayBuffer(8), onPack: d => order.push(`p${d.address[0]}`), onProgress: l => progress.push(l), signal, ...over }, 2, 1);
    return { done, order, progress };
  };
  it('lädt alles und meldet den Fortschritt', async () => { const r = run({}); await r.done; expect(r.order.sort()).toEqual(['p1', 'p2', 'p3', 'p4']); expect(r.progress).toEqual([0, 10, 20, 30, 40]); });
  it('versucht es zweimal erneut und lädt den Rest trotzdem', async () => {
    let tries = 0;
    const flaky = run({ fetchPack: async k => { if (k === 'p2' && tries++ < 2) throw new Error('Netz weg'); return new ArrayBuffer(8); } }); await flaky.done; expect(flaky.order.length).toBe(4); expect(tries).toBe(3);
    const broken = run({ fetchPack: async k => { if (k === 'p2') throw new Error('Netz weg'); return new ArrayBuffer(8); } });
    await expect(broken.done).rejects.toThrow('1 von 4 Teilen'); expect(broken.order.sort()).toEqual(['p1', 'p3', 'p4']);
  });
  it('bricht beim Wechsel ab: Danach kommt nichts mehr an', async () => {
    const stop = new AbortController(), r = run({ fetchPack: async () => { await new Promise(x => setTimeout(x, 5)); return new ArrayBuffer(8); } }, stop.signal);
    setTimeout(() => stop.abort(), 1); await r.done; expect(r.order).toEqual([]);
  });
});

describe('Szene', () => {
  it('legt die Teile jedes Knotens lückenlos hintereinander', () => {
    const N = s.scene.nodes;
    expect(model.nodeOf.length).toBe(N.shape.filter(k => k >= 0).length); expect(model.from[0]).toBe(0); expect(model.to[0]).toBe(model.nodeOf.length);
    for (let i = 0; i < model.count; i++) {
      const under = Array.from(model.nodeOf).map((n, p) => ({ n, p })).filter(({ n }) => { for (let k = n; k >= 0; k = N.parent[k]!) if (k === i) return true; return false; }).map(x => x.p);
      expect(under).toEqual(Array.from({ length: model.to[i]! - model.from[i]! }, (_, k) => model.from[i]! + k));
    }
  });
  it('rechnet Lagen durch alle Ebenen, auch weit weg vom Ursprung', () => {
    const d = drive(), far = 5e6; d.root.at = [1, 0, 0, far, 0, 1, 0, -far, 0, 0, 1, 0];
    const i = s.scene.nodes.name.indexOf('Ritzel'), w = model.world.subarray(i * 12, i * 12 + 12);
    expect(w[3]! + model.origin[0]).toBeCloseTo(-11, 9); expect(w[7]! + model.origin[1]).toBeCloseTo(0, 9); expect(w[11]! + model.origin[2]).toBeCloseTo(120.6, 9);
    const moved = { ...s.scene, bbox: s.scene.bbox.map((v, k) => v + (k % 3 === 0 ? far : k % 3 === 1 ? -far : 0)), nodes: { ...s.scene.nodes, transform: s.scene.nodes.transform.map((v, k) => k === 3 ? v + far : k === 7 ? v - far : v) } };
    const other = new SceneModel(moved);
    for (let k = 0; k < 12; k++) expect(other.world[i * 12 + k]!).toBeCloseTo(w[k]!, 6);
  });
  it('kennt die Hülle jeder Baugruppe', () => {
    const p = s.scene.nodes.name.indexOf('Grundplatte'), box = Array.from(model.box.subarray(p * 6, p * 6 + 6), (v, k) => v + model.origin[k % 3]!);
    [-110, -65, 0, 110, 65, 12].forEach((v, k) => expect(box[k]!).toBeCloseTo(v, 3));
    const all = model.sphere.radius / (Math.hypot(260, 170, 150) / 2); expect(all).toBeGreaterThanOrEqual(1); expect(all).toBeLessThan(1.01);
  });
  it('schiebt ineinander steckende Ringe auseinander', () => {
    const N = s.scene.nodes, a = N.name.indexOf('Außenring'), i = N.name.indexOf('Innenring'), parent = N.parent[a]!, move = (k: number): number[] => [0, 1, 2].map(r => model.burst[k * 3 + r]! - model.burst[parent * 3 + r]!);
    expect(Math.hypot(...move(a).map((v, r) => v - move(i)[r]!))).toBeGreaterThan(10);
    expect(Math.hypot(...model.burst.subarray(0, 3))).toBe(0);                                                                      // die oberste Baugruppe bleibt stehen
  });
  it('lehnt einen Kreis in der Struktur ab', () => {
    const nodes = { ...s.scene.nodes, parent: s.scene.nodes.parent.map((p, i) => (i === 1 ? 2 : i === 2 ? 1 : p)) };
    expect(() => new SceneModel({ ...s.scene, nodes })).toThrow('beschädigt');
  });
  it('kommt mit einer leeren Szene zurecht', () => {
    const empty = new SceneModel({ designRevisionId: 1, unit: 'mm', bbox: [0, 0, 0, 0, 0, 0], shapes: [], packs: [], nodes: { parent: [], uid: [], name: [], designId: [], partId: [], revisionId: [], shape: [], transform: [], color: [], reference: [] } });
    expect(empty.nodeOf.length).toBe(0); expect(empty.sphere.radius).toBe(1); expect(new ShapeTable(0).count).toBe(0);
  });
});
