// Liest Anzeigepakete: GLB mit KHR_mesh_quantization und EXT_meshopt_compression. Nur, was solche Pakete enthalten: Netze, Linien und Knoten.
import { MeshoptDecoder } from 'meshoptimizer/decoder';

export interface GlbMesh { name: string; lines: boolean; positions: Float32Array; normals: Float32Array | null; indices: Uint32Array }
interface Compression { buffer: number; byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string }
interface Gltf {
  scene?: number; scenes?: { nodes?: number[] }[]; nodes?: { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; normalized?: boolean; count: number; type: string }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: Record<string, Compression> }[];
}
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array } as const;
const SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }, DIVISOR: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
type Matrix = number[];                                                          // 16 Zahlen, spaltenweise wie in glTF

/** "wanted" überspringt Netze, die niemand braucht: Ein Paket kann Formen vieler Modelle enthalten. */
export async function readGlb(source: ArrayBuffer, wanted: (name: string) => boolean = () => true): Promise<GlbMesh[]> {
  await MeshoptDecoder.ready;
  const head = new DataView(source);
  if (source.byteLength < 20 || head.getUint32(0, true) !== 0x46546c67) throw new Error('Das Anzeigepaket ist keine GLB-Datei.');
  let json: Gltf | null = null, binary: Uint8Array = new Uint8Array(0);
  for (let at = 12; at + 8 <= source.byteLength;) {
    const length = head.getUint32(at, true), type = head.getUint32(at + 4, true);
    if (at + 8 + length > source.byteLength) throw new Error('Das Anzeigepaket ist unvollständig.');
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(source, at + 8, length))) as Gltf;
    else if (type === 0x004e4942) binary = new Uint8Array(source, at + 8, length);
    at += 8 + length;
  }
  if (!json) throw new Error('Das Anzeigepaket ist unvollständig.');
  const { nodes = [], meshes = [], accessors = [], bufferViews = [], scenes = [] } = json, views = new Map<number, { data: Uint8Array; stride: number }>();

  const viewOf = (index: number): { data: Uint8Array; stride: number } => {
    let v = views.get(index);
    if (v) return v;
    const b = bufferViews[index]!, c = b.extensions?.['EXT_meshopt_compression'] ?? b.extensions?.['KHR_meshopt_compression'];
    if (c) { const data = new Uint8Array(c.count * c.byteStride), from = c.byteOffset ?? 0; MeshoptDecoder.decodeGltfBuffer(data, c.count, c.byteStride, binary.subarray(from, from + c.byteLength), c.mode, c.filter); v = { data, stride: c.byteStride }; }
    else { const from = b.byteOffset ?? 0; v = { data: binary.subarray(from, from + b.byteLength), stride: b.byteStride ?? 0 }; }
    views.set(index, v); return v;
  };
  const read = <T extends Float32Array | Uint32Array>(index: number, Out: new (n: number) => T): T => {
    const a = accessors[index]!, size = SIZE[a.type] ?? 1, out = new Out(a.count * size), Type = TYPES[a.componentType as keyof typeof TYPES];
    if (a.bufferView === undefined || !Type) return out;
    const { data, stride } = viewOf(a.bufferView), memory = data.buffer as ArrayBuffer, step = stride || size * Type.BYTES_PER_ELEMENT, from = data.byteOffset + (a.byteOffset ?? 0), divide = a.normalized ? DIVISOR[a.componentType] ?? 1 : 1;
    // Teile eines Puffers liegen nicht immer an passender Grenze, dann wird umkopiert.
    const width = Type.BYTES_PER_ELEMENT, aligned = from % width === 0 && step % width === 0, source = aligned ? new Type(memory, from, Math.floor(((a.count - 1) * step) / width) + size) : new Type(data.slice(a.byteOffset ?? 0).buffer as ArrayBuffer), jump = step / width;
    for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) { const x = source[i * jump + k]!; out[i * size + k] = divide === 1 ? x : Math.max(-1, x / divide); }
    return out;
  };

  // Quantisierte Netze tragen ihre Umrechnung in mm am Knoten.
  const placed = new Map<number, { matrix: Matrix; name: string | undefined }>();
  const visit = (index: number, parent: Matrix): void => { const n = nodes[index]!, m = multiply(parent, localOf(n)); if (n.mesh !== undefined && !placed.has(n.mesh)) placed.set(n.mesh, { matrix: m, name: n.name }); for (const c of n.children ?? []) visit(c, m); };
  const children = new Set(nodes.flatMap(n => n.children ?? [])), roots = scenes[json.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter(i => !children.has(i));
  for (const r of roots) visit(r, IDENTITY);

  const out: GlbMesh[] = [];
  for (const [index, mesh] of meshes.entries()) {
    const place = placed.get(index), m = place?.matrix ?? IDENTITY, name = mesh.name ?? place?.name ?? '';
    if (!wanted(name)) continue;
    for (const p of mesh.primitives) {
      const mode = p.mode ?? 4;
      if ((mode !== 4 && mode !== 1) || p.attributes['POSITION'] === undefined) continue;
      const positions = read(p.attributes['POSITION'], Float32Array), normals = p.attributes['NORMAL'] === undefined ? null : read(p.attributes['NORMAL'], Float32Array), count = positions.length / 3;
      const indices = p.indices === undefined ? Uint32Array.from({ length: count }, (_, i) => i) : read(p.indices, Uint32Array);
      for (const i of indices) if (i >= count) throw new Error('Das Anzeigepaket ist beschädigt.');
      if (m !== IDENTITY) transform(positions, normals, m);
      out.push({ name, lines: mode === 1, positions, normals, indices });
    }
  }
  return out;
}

const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function localOf(n: { matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }): Matrix {
  if (n.matrix) return n.matrix;
  if (!n.translation && !n.rotation && !n.scale) return IDENTITY;
  const [x, y, z, w] = (n.rotation ?? [0, 0, 0, 1]) as [number, number, number, number], [a, b, c] = (n.scale ?? [1, 1, 1]) as [number, number, number], t = n.translation ?? [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, t[0]!, t[1]!, t[2]!, 1];
}
function multiply(a: Matrix, b: Matrix): Matrix {
  if (a === IDENTITY) return b;
  if (b === IDENTITY) return a;
  const out: Matrix = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  return out;
}
function transform(positions: Float32Array, normals: Float32Array | null, m: Matrix): void {
  const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = m as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  for (let k = 0; k < positions.length; k += 3) { const px = positions[k]!, py = positions[k + 1]!, pz = positions[k + 2]!; positions[k] = a * px + d * py + g * pz + x; positions[k + 1] = b * px + e * py + h * pz + y; positions[k + 2] = c * px + f * py + i * pz + z; }
  if (!normals) return;
  // Kofaktoren statt der Kehrmatrix: gleiche Richtung, auch bei ungleicher Streckung.
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = c * h - b * i, E = a * i - c * g, F = b * g - a * h, G = b * f - c * e, H = c * d - a * f, I = a * e - b * d;
  for (let k = 0; k < normals.length; k += 3) { const nx = normals[k]!, ny = normals[k + 1]!, nz = normals[k + 2]!, X = A * nx + B * ny + C * nz, Y = D * nx + E * ny + F * nz, Z = G * nx + H * ny + I * nz, l = Math.hypot(X, Y, Z) || 1; normals[k] = X / l; normals[k + 1] = Y / l; normals[k + 2] = Z / l; }
}
