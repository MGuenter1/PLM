// GLB und glTF, vor allem aus Blender: Meter und Y nach oben werden zu Millimetern und Z nach oben. Eigene Felder tragen die Teilenummer.
import { WebIO, type Document, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import { baseName, settle, type Loose, type LooseMesh } from '../settle.ts';
import { FileError, fileErrors, LIMITS, UNIT_MM, type RawFile, type Unit } from '../types.ts';

const PART_FIELDS = ['teilenummer', 'part_number', 'partnumber', 'plm_part'];
/** Das Feld heißt in Blender „Teilenummer“, `part_number` oder `plm_part`. Groß und klein zählt nicht, eine Zahl geht auch. */
const partNumber = (extras: Record<string, unknown> | null): string | undefined => {
  for (const want of PART_FIELDS) for (const [key, value] of Object.entries(extras ?? {})) if (key.toLowerCase().replace(/[\s-]/g, '_') === want && (typeof value === 'string' || typeof value === 'number') && String(value).trim()) return String(value).trim();
  return undefined;
};
const srgb = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055))).toString(16).padStart(2, '0');

export async function readGltf(bytes: Uint8Array, format: 'glb' | 'gltf', title: string, unit?: Unit): Promise<RawFile> {
  let doc: Document;
  await MeshoptDecoder.ready;
  const io = new WebIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  try {
    let used: string[] = [];
    if (format === 'glb') { const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw fileErrors.unreadable('GLB'); used = (JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true)))) as { extensionsRequired?: string[] }).extensionsRequired ?? []; }
    const json = format === 'gltf' ? JSON.parse(new TextDecoder().decode(bytes)) as { extensionsRequired?: string[]; buffers?: { uri?: string }[]; images?: { uri?: string }[] } : null;
    if (json) used = json.extensionsRequired ?? [];
    if (used.includes('KHR_draco_mesh_compression')) throw new FileError('Die Datei ist mit Draco verkleinert. Bitte in Blender beim Export „Komprimierung“ ausschalten.', 'The file uses Draco compression. Please switch off “Compression” when exporting from Blender.');
    if (json?.buffers?.some(b => b.uri && !b.uri.startsWith('data:'))) throw new FileError('Diese glTF-Datei verweist auf weitere Dateien. Bitte als GLB speichern, dann steckt alles in einer Datei.', 'This glTF file refers to other files. Please save it as GLB so that everything is in one file.');
    if (json) { for (const image of json.images ?? []) if (image.uri && !image.uri.startsWith('data:')) image.uri = 'data:image/png;base64,'; }
    doc = json ? await io.readJSON({ json: json as never, resources: {} }) : await io.readBinary(bytes);
  } catch (error) { throw error instanceof FileError ? error : fileErrors.unreadable(format === 'glb' ? 'GLB' : 'glTF'); }

  const factor = unit ? UNIT_MM[unit] : 1000, meshes: LooseMesh[] = [], numberOf = new Map<unknown, { at: number; color?: string }>();
  let triangles = 0;
  const meshAt = (mesh: NonNullable<ReturnType<Node['getMesh']>>) => {
    const known = numberOf.get(mesh);
    if (known) return known;
    const P: Float32Array[] = [], N: Float32Array[] = [], I: Uint32Array[] = [], weight = new Map<string, number>(); let base = 0, normals = true;
    for (const p of mesh.listPrimitives()) {
      const position = p.getAttribute('POSITION'), mode = p.getMode(), count = position?.getCount() ?? 0;
      if (!position || mode < 4) continue;   // Punkte und Linien
      const own = new Float32Array(count * 3), n = p.getAttribute('NORMAL'), dir = new Float32Array(count * 3), v = [0, 0, 0];
      for (let i = 0; i < count; i++) { position.getElement(i, v); own[i * 3] = v[0]! * factor; own[i * 3 + 1] = -v[2]! * factor; own[i * 3 + 2] = v[1]! * factor; }
      if (!own.every(Number.isFinite)) throw fileErrors.unreadable('GLB');
      if (n && n.getCount() === count) for (let i = 0; i < count; i++) { n.getElement(i, v); dir[i * 3] = v[0]!; dir[i * 3 + 1] = -v[2]!; dir[i * 3 + 2] = v[1]!; } else normals = false;
      const raw = p.getIndices()?.getArray(), list = raw ? Uint32Array.from(raw) : Uint32Array.from({ length: count }, (_, i) => i), out: number[] = [];
      if (list.some(i => i >= count)) throw fileErrors.unreadable('GLB');
      if (mode === 4) for (let i = 0; i + 2 < list.length; i += 3) out.push(list[i]!, list[i + 1]!, list[i + 2]!);
      else for (let i = 2; i < list.length; i++) out.push(...(mode === 6 ? [list[0]!, list[i - 1]!, list[i]!] : i % 2 ? [list[i - 1]!, list[i - 2]!, list[i]!] : [list[i - 2]!, list[i - 1]!, list[i]!]));
      triangles += out.length / 3;
      if (triangles > LIMITS.triangles) throw fileErrors.tooLarge();
      const factorOf = p.getMaterial()?.getBaseColorFactor();
      if (factorOf) { const hex = `#${srgb(factorOf[0])}${srgb(factorOf[1])}${srgb(factorOf[2])}`; weight.set(hex, (weight.get(hex) ?? 0) + out.length); }
      P.push(own); N.push(dir); I.push(Uint32Array.from(out, i => i + base)); base += count;
    }
    const join = <T extends Float32Array | Uint32Array>(list: T[], out: T) => { let at = 0; for (const a of list) { out.set(a, at); at += a.length; } return out; }, color = [...weight].sort((a, b) => b[1] - a[1])[0]?.[0];
    meshes.push({ positions: join(P, new Float32Array(base * 3)), normals: normals && base ? join(N, new Float32Array(base * 3)) : null, indices: join(I, new Uint32Array(I.reduce((n, a) => n + a.length, 0))) });
    const made = { at: meshes.length - 1, ...(color && { color }) };
    numberOf.set(mesh, made);
    return made;
  };
  const build = (node: Node, depth: number): Loose => {
    if (depth > LIMITS.depth) throw fileErrors.tooLarge();
    // Achsentausch auf beiden Seiten: (x, y, z) wird zu (x, -z, y)
    const m = node.getMatrix(), at = (r: number, c: number) => m[c * 4 + r]!, order = [[0, 1], [2, -1], [1, 1]] as const, rows = order.flatMap(([r, s]) => [...order.map(([c, t]) => at(r, c) * s * t), at(r, 3) * s * factor]);
    const mesh = node.getMesh(), extras = node.getExtras(), found = mesh ? meshAt(mesh) : null, number = partNumber(extras) ?? partNumber(mesh?.getExtras() ?? null), id = extras.plm_id;
    const label = node.getName() || mesh?.getName() || '';
    return { name: label, matrix: rows, children: node.listChildren().map(c => build(c, depth + 1)), ...(mesh && node.listChildren().length === 0 && { model: baseName(mesh.getName() || label) }), ...(found && { mesh: found.at }), ...(found?.color && { color: found.color }), ...(number && { partNumber: number }), ...(typeof id === 'string' && { id }) };
  };
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  return settle((scene?.listChildren() ?? doc.getRoot().listNodes().filter(n => !n.getParentNode())).map(n => build(n, 0)), meshes, title);
}
