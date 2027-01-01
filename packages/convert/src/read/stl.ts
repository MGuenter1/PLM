// STL: nur Dreiecke, ohne Einheit und Aufbau. ASCII-Dateien dürfen mehrere benannte Körper enthalten.
import { settle, type Loose, type LooseMesh } from '../settle.ts';
import { fileErrors, LIMITS, UNIT_MM, type RawFile, type Unit } from '../types.ts';

const flat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export function readStl(bytes: Uint8Array, title: string, unit?: Unit): RawFile {
  const factor = UNIT_MM[unit ?? 'mm'], view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), count = bytes.byteLength >= 84 ? view.getUint32(80, true) : -1;
  const bodies: { name: string; positions: Float32Array }[] = [];
  // Die Länge verrät eine binäre Datei sicherer als das Wort „solid“ am Anfang
  if (count >= 0 && bytes.byteLength >= 84 + count * 50 && bytes.byteLength < 84 + count * 50 + 512) {
    if (count > LIMITS.triangles) throw fileErrors.tooLarge();
    const positions = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) for (let k = 0; k < 9; k++) positions[t * 9 + k] = view.getFloat32(84 + t * 50 + 12 + k * 4, true) * factor;
    bodies.push({ name: title, positions });
  } else {
    const text = new TextDecoder().decode(bytes);
    if (!/^\s*solid\b/i.test(text.slice(0, 1024))) throw fileErrors.unreadable('STL');
    for (const part of text.split(/^\s*solid\b/im).slice(1)) {
      const end = part.search(/\r?\n/), name = part.slice(0, Math.max(0, end)).trim(), values: number[] = [];
      for (const m of part.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) values.push(Number(m[1]) * factor, Number(m[2]) * factor, Number(m[3]) * factor);
      if (values.length % 9) throw fileErrors.unreadable('STL');
      if (values.length) bodies.push({ name: name || title, positions: Float32Array.from(values) });
    }
  }
  if (bodies.some(b => !b.positions.every(Number.isFinite))) throw fileErrors.unreadable('STL');
  const meshes: LooseMesh[] = bodies.map(b => ({ positions: b.positions, normals: null, indices: Uint32Array.from({ length: b.positions.length / 3 }, (_, i) => i) }));
  const tops: Loose[] = bodies.map((b, i) => ({ name: b.name, matrix: flat, mesh: i, children: [] }));
  return settle(tops, meshes, title, unit ? [] : [{ de: 'STL kennt keine Einheit, die Maße gelten als Millimeter.', en: 'STL has no unit, dimensions are taken as millimetres.' }]);
}
