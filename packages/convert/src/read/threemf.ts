// 3MF: ZIP mit XML. Bauteile und Baugruppen, Namen, Teilenummern, Farben und Einheit.
import { unzipSync } from 'fflate';
import { settle, type Loose, type LooseMesh } from '../settle.ts';
import { FileError, fileErrors, LIMITS, UNIT_MM, type RawFile, type Unit } from '../types.ts';

const UNITS: Record<string, number> = { micron: .001, millimeter: 1, centimeter: 10, meter: 1000, inch: 25.4, foot: 304.8 };
const MAX_XML = 1024 ** 3;
interface Component { id: string; path: string; matrix: number[]; name?: string }
interface Thing { name: string; partNumber?: string; mesh?: number; components: Component[]; color?: string }

const unescape = (s: string) => s.replace(/&(lt|gt|quot|apos|amp|#x?[0-9a-f]+);/gi, (_, e: string) => e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, /x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))) : { lt: '<', gt: '>', quot: '"', apos: '\'', amp: '&' }[e.toLowerCase()]!);
const attributes = (text: string): Record<string, string> => { const out: Record<string, string> = {}; for (const m of text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) { const key = m[1]!; out[key.slice(key.indexOf(':') + 1)] = unescape(m[2] ?? m[3] ?? ''); } return out; };
/** 3MF rechnet mit Zeilenvektoren: x' = x·m00 + y·m10 + z·m20 + m30 */
function matrix(text: string | undefined, factor: number): number[] {
  if (!text) return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  const m = text.trim().split(/\s+/).map(Number);
  if (m.length !== 12 || !m.every(Number.isFinite)) throw fileErrors.unreadable('3MF');
  return [m[0]!, m[3]!, m[6]!, m[9]! * factor, m[1]!, m[4]!, m[7]!, m[10]! * factor, m[2]!, m[5]!, m[8]!, m[11]! * factor];
}
const clean = (path: string) => path.replace(/^\/+/, '');

export function readThreeMf(bytes: Uint8Array, title: string, unit?: Unit): RawFile {
  let size = 0, files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: f => { if (!/\.(model|rels)$/i.test(f.name)) return false; size += f.originalSize; if (size > MAX_XML) throw fileErrors.tooLarge(); return true; } }); }
  catch (error) { throw error instanceof FileError ? error : fileErrors.unreadable('3MF'); }
  const text = (path: string) => { const hit = files[clean(path)] ?? files[Object.keys(files).find(k => k.toLowerCase() === clean(path).toLowerCase()) ?? '']; return hit && new TextDecoder().decode(hit); };
  const rels = text('_rels/.rels') ?? '', start = [...rels.matchAll(/<Relationship\b([^>]*)>/g)].map(m => attributes(m[1]!)).find(r => r.Type?.endsWith('/3dmodel'))?.Target ?? '3D/3dmodel.model';

  const meshes: LooseMesh[] = [], things = new Map<string, Thing>(), items: (Component & { partNumber?: string })[] = [], seen = new Set<string>(), queue = [clean(start)];
  let triangles = 0;
  const parse = (path: string) => {
    const xml = text(path);
    if (xml === undefined) throw fileErrors.unreadable('3MF');
    let factor = 1, thing: Thing | null = null, points: number[] = [], indices: number[] = [], palette: string[] = [], group = '', faces: string | undefined;
    const colors = new Map<string, string[]>();
    for (const m of xml.matchAll(/<(\/?)([\w:]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
      const name = m[2]!.slice(m[2]!.indexOf(':') + 1), end = m[1] === '/';
      if (name === 'vertex' && !end) { const a = attributes(m[3]!); points.push(Number(a.x) * factor, Number(a.y) * factor, Number(a.z) * factor); }
      else if (name === 'triangle' && !end) {
        const a = attributes(m[3]!), at = [Number(a.v1), Number(a.v2), Number(a.v3)];
        if (!at.every(v => Number.isInteger(v) && v >= 0 && v * 3 < points.length)) throw fileErrors.unreadable('3MF');
        if (++triangles > LIMITS.triangles) throw fileErrors.tooLarge();
        indices.push(at[0]!, at[1]!, at[2]!); faces ??= a.pid !== undefined ? colors.get(a.pid)?.[Number(a.p1 ?? 0)] : undefined;
      } else if (end) {
        if (name === 'mesh' && thing) { if (!points.every(Number.isFinite)) throw fileErrors.unreadable('3MF'); thing.mesh = meshes.length; if (faces) thing.color = faces; meshes.push({ positions: Float32Array.from(points), normals: null, indices: Uint32Array.from(indices) }); }
        else if (name === 'object') thing = null;
        else if (name === 'basematerials' || name === 'colorgroup') colors.set(group, palette);
      } else {
        const a = attributes(m[3]!);
        switch (name) {
          case 'model': factor = unit ? UNIT_MM[unit] : UNITS[a.unit ?? 'millimeter'] ?? 1; break;
          case 'basematerials': case 'colorgroup': group = a.id ?? ''; palette = []; break;
          case 'base': palette.push((a.displaycolor ?? '#a0a4aa').slice(0, 7).toLowerCase()); break;
          case 'color': palette.push((a.color ?? '#a0a4aa').slice(0, 7).toLowerCase()); break;
          case 'object': { const color = a.pid !== undefined ? colors.get(a.pid)?.[Number(a.pindex ?? 0)] : undefined; thing = { name: a.name ?? '', components: [], ...(a.partnumber && { partNumber: a.partnumber }), ...(color && { color }) }; things.set(`${path}#${a.id}`, thing); points = []; indices = []; faces = undefined; break; }
          case 'component': case 'item': { const target = a.path ? clean(a.path) : path, c = { id: a.objectid ?? '', path: target, matrix: matrix(a.transform, factor) }; queue.push(target); if (name === 'component') thing?.components.push(c); else if (path === clean(start)) items.push({ ...c, ...(a.partnumber && { partNumber: a.partnumber }) }); break; }
        }
      }
    }
  };
  while (queue.length) { const path = queue.pop()!; if (seen.has(path)) continue; seen.add(path); parse(path); }

  let nodes = 0;
  const build = (c: Component & { partNumber?: string }, depth: number): Loose => {
    const t = things.get(`${c.path}#${c.id}`);
    if (!t) throw fileErrors.unreadable('3MF');
    if (depth > LIMITS.depth || ++nodes > LIMITS.nodes) throw fileErrors.tooLarge();
    const partNumber = c.partNumber ?? t.partNumber;
    return { name: t.name || partNumber || title, matrix: c.matrix, children: t.components.map(k => build(k, depth + 1)), ...(partNumber && { partNumber }), ...(t.mesh !== undefined && { mesh: t.mesh }), ...(t.color && { color: t.color }) };
  };
  return settle(items.map(i => build(i, 0)), meshes, title);
}
