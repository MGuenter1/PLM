// Erzeugt die 3D-Beispieldaten des Getriebes neu. Nur nötig, wenn sich Formen oder Einbauorte ändern, das Ergebnis liegt im Repository.
// Braucht Python mit OpenCASCADE: python -m venv .venv && .venv/bin/pip install cadquery-ocp==8.0.1.2.0
// Aufruf: node packages/testdata/scripts/sg200-assets.ts .venv/bin/python
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { MeshoptEncoder } from 'meshoptimizer';
import { buildLevels, simplifierReady } from '../../viewer/src/mesh/levels.ts';
import { weld, type Mesh } from '../../viewer/src/mesh/weld.ts';
import type { AssetIndex, ShapeInfo } from '../src/assets.ts';
import { colorOf, ENVIRONMENT, GROUPS, matrix, PARTS, PLACES } from '../src/sg200.ts';
import { finish, fromExact, type ExactModel } from '../../convert/src/index.ts';

const python = process.argv[2] ?? 'python3', target = new URL('../assets/', import.meta.url).pathname, work = mkdtempSync(join(tmpdir(), 'sg200-'));
rmSync(target, { recursive: true, force: true }); mkdirSync(target, { recursive: true });
await Promise.all([MeshoptEncoder.ready, simplifierReady()]);

// ---------- Exakte Körper und STEP ----------
const nameOf = (nr: string) => { const p = PARTS.find(d => d.nr === nr); return nr === ENVIRONMENT.nr ? ENVIRONMENT.name : p?.name ?? { '100212': 'Zylinderschraube ISO 4762 M10×40 – 8.8', '100215': 'Zylinderschraube ISO 4762 M5×16 – 8.8', '100312': 'Radialwellendichtring 25×40×7 – NBR', '100513': 'Radialwellendichtring 40×62×7 – NBR' }[nr]!; };
const used = [...new Set(PLACES.map(p => p.nr))], groupName = (g: (typeof GROUPS)[number]) => 'part' in g ? nameOf(g.part) : g.name;
writeFileSync(join(work, 'plan.json'), JSON.stringify({
  parts: used.map(nr => ({ nr, name: `${nr}|${nameOf(nr)}`, color: colorOf(nr) })),
  groups: [{ key: '100100', name: `100100|${nameOf('100100')}` }, ...GROUPS.map(g => ({ key: g.key, name: `${'part' in g ? g.part : ''}|${groupName(g)}` }))],
  components: [
    ...GROUPS.map(g => ({ parent: 'parent' in g ? g.parent : '100100', child: g.key, name: `${groupName(g)}:1`, matrix: matrix(g.at) })),
    ...PLACES.map(p => ({ parent: p.group, child: p.nr, name: `${nameOf(p.nr)}:${p.n}`, matrix: matrix(p.at, p.turn) })),
  ],
}));
execFileSync(python, [new URL('sg200.py', import.meta.url).pathname, join(work, 'plan.json'), join(target, 'sg200.step'), join(work, 'formen.step')], { stdio: 'inherit' });
// Nummer und Name stehen wie bei einem CAD-System getrennt. Fester Zeitpunkt im Kopf. Nur die Reihenfolge der Farben schwankt von Lauf zu Lauf.
writeFileSync(join(target, 'sg200.step'), readFileSync(join(target, 'sg200.step'), 'utf8')
  .replace(/PRODUCT\('([^']*)',\s*'([^']*)'/g, (_, full: string) => { const [nr, name] = full.replace(/\r?\n/g, '').split('|'); return `PRODUCT('${nr || name}','${name}'`; })
  .replace(/(FILE_NAME\('[^']*',')[^']*/, '$12026-01-05T08:00:00').replace(/FILE_NAME\('[^']*'/, "FILE_NAME('sg200.step'"));

// ---------- Aufbereiten wie beim Einlesen: dieselben Kennungen, Stufen, Bilder und exakten Merkmale ----------
execFileSync(python, ['-I', new URL('../../../apps/converter/python/occt.py', import.meta.url).pathname, join(work, 'formen.step'), work, 'step', '4'], { stdio: 'inherit' });
const raw = fromExact(JSON.parse(readFileSync(join(work, 'modell.json'), 'utf8')) as ExactModel, readFileSync(join(work, 'netze.bin')));
const meshes3d = raw.shapes.slice();   // nach dem Aufbereiten sind die Netze dort weg
for (const m of raw.models) if (m.shape >= 0) m.color = colorOf(m.name.slice(0, 6));
const sha = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex'), round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d + 0;
const blobs = new Map<string, Uint8Array>(), packs: AssetIndex['packs'] = [], files: AssetIndex['files'] = [];
const save = (file: string, data: Uint8Array, media: string) => { writeFileSync(join(target, file), data); const entry = { file, sha256: sha(data), bytes: data.byteLength, media }; files.push(entry); return entry; };
const result = await finish(raw, { known: async () => new Set(), save: async bytes => { const id = sha(bytes); blobs.set(id, bytes); return id; }, progress: () => {} });
const forms = raw.models.filter(m => m.shape >= 0).map(m => ({ key: m.name, shape: m.shape, ...result.shapes[m.shape]! })).sort((a, b) => a.ready!.lods[0]!.at - b.ready!.lods[0]!.at), keys = forms.map(f => f.key);
for (const level of [0, 1, 2] as const) {
  const used = new Set(forms.map(f => f.ready!.lods[level]!.sha256));
  if (used.size !== 1 || forms.some((f, i) => f.ready!.lods[level]!.at !== i)) throw new Error('Das Getriebe passt nicht mehr in ein Paket je Stufe');
  const { file, sha256, bytes } = save(`sg200-${level}.glb`, blobs.get([...used][0]!)!, 'model/gltf-binary');
  packs.push({ level, file, sha256, bytes });
}
const shapes: ShapeInfo[] = forms.map(f => ({
  key: f.key, hash: f.hash, volume: round(f.volume!, 3), area: round(f.area, 3), centroid: f.centroid.map(v => round(v)), exact: true, bbox: f.bbox.map(v => round(v, 5)),
  triangles: f.ready!.lods.map(l => l.triangles), deviation: f.ready!.lods.map(l => round(l.deviation)), thumbnail: save(`${f.key}.png`, blobs.get(f.ready!.thumbnail)!, 'image/png').sha256,
}));
writeFileSync(join(target, 'merkmale.json'), JSON.stringify(Object.fromEntries(forms.map(f => [f.key, f.ready!.features]))));
await simplifierReady();
const levels = forms.map(f => { const r = meshes3d[f.shape]!; return buildLevels(weld(r.positions, r.normals, r.indices)); });
/** Reihenfolge der Dreiecke und Ecken so, dass Grafikkarte und Kompression gut damit zurechtkommen */
function ordered(mesh: Mesh): Mesh {
  const indices = Uint32Array.from(mesh.indices), [map, count] = MeshoptEncoder.reorderMesh(indices, true, true), positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  map.forEach((to, from) => { if (to !== 0xffffffff) for (let a = 0; a < 3; a++) { positions[to * 3 + a] = mesh.positions[from * 3 + a]!; normals[to * 3 + a] = mesh.normals[from * 3 + a]!; } });
  return { positions, normals, indices };
}

// ---------- Eine Datei, wie Blender sie ausgibt: Meter, Y nach oben, eigene Felder an den Objekten ----------
{
  const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene('Scene'), root = doc.createNode('Zwischenwelle').setExtras({ part_number: '100400' }), meshes = new Map<string, ReturnType<Document['createMesh']>>();
  doc.getRoot().setDefaultScene(scene.addChild(root)); doc.getRoot().getAsset().generator = 'PLM-Beispieldaten, aufgebaut wie ein Export aus Blender';
  const meters = ([x, y, z]: readonly number[]): [number, number, number] => [round(x! / 1000, 7), round(z! / 1000, 7), round(-y! / 1000, 7)];
  for (const p of PLACES.filter(p => p.group === '100400')) {
    let mesh = meshes.get(p.nr);
    if (!mesh) {
      const m = ordered(levels[keys.indexOf(p.nr)]!.meshes[1]), turned = (from: Float32Array, scale: number) => Float32Array.from(from, (_, i) => { const k = i - i % 3; return [from[k]!, from[k + 2]!, -from[k + 1]!][i % 3]! * scale; });
      const hex = colorOf(p.nr), channel = (at: number) => (parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2;
      const material = doc.createMaterial(`Material ${p.nr}`).setBaseColorFactor([channel(1), channel(3), channel(5), 1]).setMetallicFactor(.6).setRoughnessFactor(.4);
      const accessor = (array: Float32Array | Uint32Array, type: 'VEC3' | 'SCALAR') => doc.createAccessor().setArray(array as Float32Array<ArrayBuffer>).setType(type).setBuffer(buffer);
      mesh = doc.createMesh(nameOf(p.nr)).addPrimitive(doc.createPrimitive().setMaterial(material).setIndices(accessor(m.indices, 'SCALAR')).setAttribute('POSITION', accessor(turned(m.positions, .001), 'VEC3')).setAttribute('NORMAL', accessor(turned(m.normals, 1), 'VEC3')));
      meshes.set(p.nr, mesh);
    }
    // Drehung um X bleibt X, um Y wird zu -Z
    const [ax, ay] = p.turn.map(d => d * Math.PI / 360) as [number, number, number], qx = [Math.sin(ax), 0, 0, Math.cos(ax)], qz = [0, 0, -Math.sin(ay), Math.cos(ay)];
    const turn = [qz[3]! * qx[0]!, qz[2]! * qx[0]!, qz[2]! * qx[3]!, qz[3]! * qx[3]!].map(v => round(v, 7)) as [number, number, number, number];
    root.addChild(doc.createNode(`${nameOf(p.nr)}${p.n > 1 ? `.${String(p.n - 1).padStart(3, '0')}` : ''}`).setMesh(mesh).setTranslation(meters(p.at)).setRotation(turn).setExtras({ part_number: p.nr }));
  }
  save('zwischenwelle-blender.glb', await new NodeIO().writeBinary(doc), 'model/gltf-binary');
}
const step = readFileSync(join(target, 'sg200.step')); files.push({ file: 'sg200.step', sha256: sha(step), bytes: step.byteLength, media: 'model/step' });
writeFileSync(join(target, 'index.json'), `{"shapes":[\n${shapes.map(s => JSON.stringify(s)).join(',\n')}\n],"packs":${JSON.stringify(packs)},"files":[\n${files.map(f => JSON.stringify(f)).join(',\n')}\n]}\n`);
rmSync(work, { recursive: true, force: true });
for (const p of packs) console.log(`Stufe ${p.level}: ${(p.bytes / 1000).toFixed(0)} kB, ${shapes.reduce((n, s) => n + s.triangles[p.level]!, 0)} Dreiecke`);
console.log(`Verbaut: ${[0, 1, 2].map(l => PLACES.reduce((n, p) => n + shapes[keys.indexOf(p.nr)]!.triangles[l]!, 0)).join(' / ')} Dreiecke. STEP ${(statSync(join(target, 'sg200.step')).size / 1000).toFixed(0)} kB, zusammen ${(files.reduce((n, f) => n + f.bytes, 0) / 1e6).toFixed(1)} MB`);
