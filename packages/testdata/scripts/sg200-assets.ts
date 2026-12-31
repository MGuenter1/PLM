// Erzeugt die 3D-Beispieldaten des Getriebes neu. Nur nötig, wenn sich Formen oder Einbauorte ändern, das Ergebnis liegt im Repository.
// Braucht Python mit OpenCASCADE: python -m venv .venv && .venv/bin/pip install cadquery-ocp==8.0.1.2.0
// Aufruf: node packages/testdata/scripts/sg200-assets.ts .venv/bin/python
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, NodeIO, type Primitive } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import { buildLevels, simplifierReady } from '../../viewer/src/mesh/levels.ts';
import { weld, type Mesh } from '../../viewer/src/mesh/weld.ts';
import type { AssetIndex, ShapeInfo } from '../src/assets.ts';
import { colorOf, ENVIRONMENT, GROUPS, matrix, PARTS, PLACES } from '../src/sg200.ts';
import { picture, type Solid } from './picture.ts';

type Raw = Solid & { volume: number; area: number; centroid: number[] };
const python = process.argv[2] ?? 'python3', target = new URL('../assets/', import.meta.url).pathname, work = mkdtempSync(join(tmpdir(), 'sg200-'));
rmSync(target, { recursive: true, force: true }); mkdirSync(target, { recursive: true });
await Promise.all([MeshoptEncoder.ready, simplifierReady()]);

// ---------- Exakte Körper, STEP und Vernetzung ----------
const nameOf = (nr: string) => { const p = PARTS.find(d => d.nr === nr); return nr === ENVIRONMENT.nr ? ENVIRONMENT.name : p?.name ?? { '100212': 'Zylinderschraube ISO 4762 M10×40 – 8.8', '100215': 'Zylinderschraube ISO 4762 M5×16 – 8.8', '100312': 'Radialwellendichtring 25×40×7 – NBR', '100513': 'Radialwellendichtring 40×62×7 – NBR' }[nr]!; };
const label = (nr: string) => `${nr} ${nameOf(nr)}`, used = [...new Set(PLACES.map(p => p.nr))];
const groupLabel = (g: (typeof GROUPS)[number]) => 'part' in g ? label(g.part) : g.name;
writeFileSync(join(work, 'plan.json'), JSON.stringify({
  parts: used.map(nr => ({ nr, name: label(nr), color: colorOf(nr) })),
  groups: [{ key: '100100', name: label('100100') }, ...GROUPS.map(g => ({ key: g.key, name: groupLabel(g) }))],
  components: [
    ...GROUPS.map(g => ({ parent: 'parent' in g ? g.parent : '100100', child: g.key, name: `${groupLabel(g)}:1`, matrix: matrix(g.at) })),
    ...PLACES.map(p => ({ parent: p.group, child: p.nr, name: `${label(p.nr)}:${p.n}`, matrix: matrix(p.at, p.turn) })),
  ],
}));
execFileSync(python, [new URL('sg200.py', import.meta.url).pathname, join(work, 'plan.json'), join(target, 'sg200.step'), join(work, 'netze.json')], { stdio: 'inherit' });
// Fester Zeitpunkt im Kopf. Nur die Reihenfolge der Farben in der STEP-Datei schwankt von Lauf zu Lauf, alle anderen Dateien bleiben gleich.
writeFileSync(join(target, 'sg200.step'), readFileSync(join(target, 'sg200.step'), 'utf8').replace(/(FILE_NAME\('[^']*',')[^']*/, '$12026-01-05T08:00:00').replace(/FILE_NAME\('[^']*'/, "FILE_NAME('sg200.step'"));
const raw = JSON.parse(readFileSync(join(work, 'netze.json'), 'utf8')) as Record<string, Raw>, keys = Object.keys(raw);

// ---------- Drei Stufen je Form und ein Paket je Stufe ----------
const sha = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex'), round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d + 0;
const io = new NodeIO().registerExtensions([KHRMeshQuantization, EXTMeshoptCompression]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const levels = keys.map(k => buildLevels(weld(raw[k]!.positions, raw[k]!.normals, raw[k]!.indices)));
/** Rahmen einer Form. Alle Stufen und die Kanten benutzen denselben, damit sie genau aufeinander liegen. */
const frames = levels.map(l => { const p = l.meshes[0].positions, lo = [0, 1, 2].map(a => p.reduce((m, v, i) => i % 3 === a ? Math.min(m, v) : m, Infinity)), hi = [0, 1, 2].map(a => p.reduce((m, v, i) => i % 3 === a ? Math.max(m, v) : m, -Infinity)); return { lo, hi, size: Math.max(...hi.map((h, a) => h - lo[a]!)) }; });

function addMesh(doc: Document, name: string, frame: (typeof frames)[number], positions: ArrayLike<number>, normals: ArrayLike<number> | null, indices: ArrayLike<number>, lines = false): void {
  const buffer = doc.getRoot().listBuffers()[0]!, count = positions.length / 3, grid = new Uint16Array(count * 3);
  for (let i = 0; i < grid.length; i++) grid[i] = Math.round((positions[i]! - frame.lo[i % 3]!) / frame.size * 65535);
  const small = count < 65536 ? Uint16Array.from(indices) : Uint32Array.from(indices);
  const primitive: Primitive = doc.createPrimitive().setMode(lines ? 1 : 4).setIndices(doc.createAccessor().setType('SCALAR').setArray(small).setBuffer(buffer)).setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(grid).setNormalized(true).setBuffer(buffer));
  if (normals) primitive.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(Int8Array.from(normals, v => Math.round(v * 127))).setNormalized(true).setBuffer(buffer));
  // Der Knoten rechnet das Raster zurück in Millimeter
  doc.getRoot().getDefaultScene()!.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)).setTranslation(frame.lo as [number, number, number]).setScale([frame.size, frame.size, frame.size]));
}
/** Reihenfolge der Dreiecke und Ecken so, dass Grafikkarte und Kompression gut damit zurechtkommen */
function ordered(mesh: Mesh): Mesh {
  const indices = Uint32Array.from(mesh.indices), [map, count] = MeshoptEncoder.reorderMesh(indices, true, true), positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  map.forEach((to, from) => { if (to !== 0xffffffff) for (let a = 0; a < 3; a++) { positions[to * 3 + a] = mesh.positions[from * 3 + a]!; normals[to * 3 + a] = mesh.normals[from * 3 + a]!; } });
  return { positions, normals, indices };
}
const packs: AssetIndex['packs'] = [], files: AssetIndex['files'] = [];
const save = (file: string, data: Uint8Array, media: string) => { writeFileSync(join(target, file), data); const entry = { file, sha256: sha(data), bytes: data.byteLength, media }; files.push(entry); return entry; };
for (const level of [0, 1, 2] as const) {
  const doc = new Document(); doc.createBuffer(); doc.getRoot().setDefaultScene(doc.createScene('Formen'));
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  keys.forEach((key, i) => {
    const mesh = ordered(levels[i]!.meshes[level]);
    addMesh(doc, `${i}:${level}`, frames[i]!, mesh.positions, mesh.normals, mesh.indices);
    if (level > 0) return;
    const spots = new Map<number, number>(), points: number[] = [], pairs: number[] = [], at = (v: number) => { if (!spots.has(v)) { spots.set(v, points.length / 3); points.push(...[0, 1, 2].map(a => raw[key]!.positions[v * 3 + a]!)); } return spots.get(v)!; };
    for (const line of raw[key]!.lines) for (let k = 1; k < line.length; k++) pairs.push(at(line[k - 1]!), at(line[k]!));
    if (pairs.length) addMesh(doc, `${i}:edges`, frames[i]!, points, null, pairs, true);
  });
  const { file, sha256, bytes } = save(`sg200-${level}.glb`, await io.writeBinary(doc), 'model/gltf-binary');
  packs.push({ level, file, sha256, bytes });
}

const shapes: ShapeInfo[] = keys.map((key, i) => {
  const r = raw[key]!, l = levels[i]!, f = frames[i]!, nr = key.slice(0, 6);
  return {
    key, hash: sha(JSON.stringify([r.positions, r.indices])), volume: r.volume, area: r.area, centroid: r.centroid, exact: true,
    bbox: [...f.lo, ...f.hi].map(v => round(v)), triangles: l.meshes.map(m => m.indices.length / 3), deviation: l.deviation.map(v => round(v)),
    thumbnail: save(`${key}.png`, picture(r, colorOf(nr)), 'image/png').sha256,
  };
});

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
