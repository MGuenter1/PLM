import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import type { Input, Scene } from '@plm/contracts';
import { compose } from '@plm/core/scene';
import { diskAssets } from '../src/disk-assets.ts';
import { ENVIRONMENT, GROUPS, PARTS, PLACES } from '../src/sg200.ts';
import { startSystem, type TestSystem } from '../src/testing.ts';

const assets = await diskAssets(), io = new NodeIO().registerExtensions([KHRMeshQuantization, EXTMeshoptCompression]).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

describe('3D-Dateien des Getriebes', () => {
  it('stimmen mit ihrem Verzeichnis überein', async () => {
    for (const f of assets.index.files) {
      const data = await assets.read(f.file);
      expect([f.file, data.byteLength, createHash('sha256').update(data).digest('hex')]).toEqual([f.file, f.bytes, f.sha256]);
    }
    expect(new Set(assets.index.shapes.map(s => s.hash)).size).toBe(assets.index.shapes.length);
    expect(new Set(PLACES.map(p => p.nr)).size + 1).toBe(assets.index.shapes.length);   // dazu das Zahnrad mit 28 mm
  });
  it('halten je Stufe Dreiecke, Hüllquader und Abweichung ein', async () => {
    await MeshoptDecoder.ready;
    for (const pack of assets.index.packs) {
      const nodes = (await io.readBinary(await assets.read(pack.file))).getRoot().listNodes(), name = (n: number) => nodes.find(x => x.getMesh()?.getName() === `${n}:${pack.level}`)!;
      for (const [i, s] of assets.index.shapes.entries()) {
        const mesh = name(i).getMesh()!.listPrimitives()[0]!, spots = mesh.getAttribute('POSITION')!, m = name(i).getWorldMatrix(), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], at = [0, 0, 0];
        expect(mesh.getIndices()!.getCount() / 3).toBe(s.triangles[pack.level]);
        for (let v = 0; v < spots.getCount(); v++) { spots.getElement(v, at); for (let a = 0; a < 3; a++) { const mm = at[a]! * m[a * 5]! + m[12 + a]!; lo[a] = Math.min(lo[a]!, mm); hi[a] = Math.max(hi[a]!, mm); } }
        const slack = s.deviation[pack.level]! + .01;
        for (let a = 0; a < 3; a++) { expect(Math.abs(lo[a]! - s.bbox[a]!), `${s.key} Stufe ${pack.level}`).toBeLessThanOrEqual(slack); expect(Math.abs(hi[a]! - s.bbox[a + 3]!), `${s.key} Stufe ${pack.level}`).toBeLessThanOrEqual(slack); }
      }
      expect(nodes.filter(n => n.getMesh()?.getName().endsWith(':edges')).length > 0).toBe(pack.level === 0);
    }
    for (const s of assets.index.shapes) { expect(s.triangles[0]).toBeGreaterThanOrEqual(s.triangles[1]!); expect(s.triangles[1]).toBeGreaterThanOrEqual(s.triangles[2]!); expect(s.deviation[0]).toBe(0); }
  });
  it('passen zu den Massen im Datenblatt', () => {
    const density: Record<string, number> = { en_gjl_250: 7.2, nbr: 1.3 };
    for (const p of PARTS.filter(p => p.kind === 'part' && p.attrs.beschaffung === 'eigenfertigung' && typeof p.attrs.masse === 'number')) {
      const mass = assets.index.shapes.find(s => s.key === p.nr)!.volume * (density[String(p.attrs.werkstoff)] ?? 7.85) / 1e6;
      expect(Math.abs(mass / (p.attrs.masse as number) - 1), `${p.nr}: ${mass.toFixed(3)} kg`).toBeLessThan(.05);
    }
  });
  it('enthalten eine STEP-Baugruppe und eine Datei wie aus Blender', async () => {
    const step = Buffer.from(await assets.read('sg200.step')).toString('latin1'), blender = (await io.readBinary(await assets.read('zwischenwelle-blender.glb'))).getRoot();
    expect(step).toContain('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING');
    expect(step.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE\(/g)).toHaveLength(PLACES.length + GROUPS.length);
    const objects = blender.listNodes().filter(n => n.getMesh());
    expect(objects.map(n => n.getExtras()['part_number'])).toEqual(PLACES.filter(p => p.group === '100400').map(p => p.nr));
  });
});

describe('Szene', () => {
  let s: TestSystem, root: number;
  const at = async (code: string) => (await s.db.query<{ id: number }>("select dr.id from design_revision dr join design d on d.id = dr.design_id where d.number || '/' || dr.code || '.' || dr.iteration = $1", [code]))[0]!.id;
  const read = async (id: number, rule?: string, who: keyof TestSystem['user'] = 'dev:alle') => await s.app.call('scene', { id, ...(rule && { rule }), body: {} } as Input<'scene'>, { userId: s.user[who] });
  const count = (scene: Scene) => scene.nodes.shape.filter(x => x >= 0).length;
  beforeAll(async () => { s = await startSystem(); root = await at('M-100100/B.2'); });
  afterAll(() => s.stop());

  it('enthält jedes verbaute Teil mit Lage, Farbe und Form', async () => {
    const scene = await read(root), { nodes } = scene;
    expect(nodes.parent).toHaveLength(1 + GROUPS.length + PLACES.length);
    expect(count(scene)).toBe(PLACES.length);
    expect(scene.shapes).toHaveLength(new Set(PLACES.map(p => p.nr)).size);
    expect(nodes.parent.every((p, i) => p < i)).toBe(true);
    expect(nodes.reference.map(i => nodes.name[i])).toEqual(['Einbauumgebung:1', `${ENVIRONMENT.name}:1`]);
    // Ohne den Motor: von den Füßen bis zur Ringschraube, vom Wellenende bis zum Wellenende
    expect(scene.bbox.map(Math.round)).toEqual([-150, -210, -114, 168, 165, 129]);
  });
  it('setzt die Zahnräder an die richtige Stelle', async () => {
    const { nodes } = await read(root), i = nodes.partId.indexOf(s.part['100411']!), chain: number[] = [];
    for (let k = i; k >= 0; k = nodes.parent[k]!) chain.unshift(k);
    const world = chain.map(k => nodes.transform.slice(k * 12, k * 12 + 12)).reduce(compose);
    expect([world[3], world[7], world[11]]).toEqual([-30, 10, 0]);
  });
  it('nennt je Paket, welche Netze gebraucht werden', async () => {
    const one = await read(await at('M-100411/C.2')), whole = await read(root);
    expect(whole.packs.map(p => p.level)).toEqual([2, 1, 0]);   // grob zuerst
    expect(one.shapes).toHaveLength(1);
    for (const p of one.packs) { expect(p.shapes.filter(x => x >= 0)).toEqual([0]); expect(assets.index.shapes[p.shapes.indexOf(0)]!.key).toBe('100411'); }
  });
  it('folgt der Ansichtsregel', async () => {
    const width = (scene: Scene) => { const g = scene.shapes[scene.nodes.shape[scene.nodes.partId.indexOf(s.part['100411']!)]!]!; return Math.round(g.bbox[3]! - g.bbox[0]!); };
    const latest = await read(root), released = await read(root, 'released');
    expect([width(latest), width(released)]).toEqual([30, 28]);
    expect(count(latest) - count(released)).toBe(4);   // vier Einbauorte kamen erst mit der neuesten Revision
    expect(width(await read(root, 'date:2026-05-01'))).toBe(28);
    expect(await read(await at('M-100100/A.1'), 'as_released')).toMatchObject({ designRevisionId: await at('M-100100/A.1') });
  });
  it('verrät nichts über gesperrte Teile', async () => {
    await s.db.query("update design set area_id = (select id from area where key = 'kundenprojekt') where number = 'M-100411'");
    const scene = await read(root, undefined, 'dev:getriebe'), hidden = scene.nodes.name.flatMap((n, i) => n === '' ? [i] : []);
    expect(hidden).toHaveLength(1);
    expect([scene.nodes.partId[hidden[0]!], scene.nodes.revisionId[hidden[0]!], scene.nodes.shape[hidden[0]!], scene.nodes.color[hidden[0]!]]).toEqual([null, null, -1, null]);
    await expect(read(await at('M-100411/C.2'), undefined, 'dev:getriebe')).rejects.toMatchObject({ code: 'not_found' });
  });
});
