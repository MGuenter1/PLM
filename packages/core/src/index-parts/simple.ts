// Einfache Fassung des Teileindex: richtig, aber ohne Spalten und damit nur für einige Tausend Teile gedacht.
// AP5 ersetzt sie durch den Spaltenindex und kann sie als zweite Meinung in Tests behalten.
import type { Attrs, AttrValue, Config, PartRow, PartsQuery, PartsResult } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { goalOf, lookup, missingFor } from '../config/attributes.ts';
import { displayValue } from '../config/naming.ts';
import type { Actor, Db, PartIndex, StructureIndex } from '../runtime.ts';

interface Rev { id: number; partId: number; row: PartRow; attrs: Attrs; createdBy: number; hasGeometry: boolean; openChange: boolean; text: string }
interface PartEntry { id: number; latest: number; released: number | null; merged: boolean; revisions: number[] }
type Filter = PartsQuery['filters'][number];
type Selection = Pick<PartsQuery, 'text' | 'filters' | 'within' | 'rule'>;

/** „M8x30“ findet „M8×30“, „gehause“ findet „Gehäuse“, Groß- und Kleinschreibung ist egal */
export const fold = (text: string): string => text.toLowerCase().replace(/[×✕]/g, 'x').replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '');
const DAY = 86_400_000;
/** Zahl zum Vergleichen: Tage zählen als Tage seit dem 1. Januar 1970 */
const asNumber = (v: AttrValue | undefined): number | null => typeof v === 'number' ? v : typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v) ? Math.floor(Date.parse(v.slice(0, 10)) / DAY) : null;

export function createSimplePartIndex(db: Db, getConfig: () => Config, structure: () => StructureIndex): PartIndex {
  let parts = new Map<number, PartEntry>(), revs = new Map<number, Rev>(), order: number[] | null = null;

  const load = async (ids: number[] | null) => {
    const config = getConfig(), { defs } = lookup(config);
    const partRows = await db.query<{ id: number; number: string; class_key: string; area_id: number; usage_state: PartRow['usage']; latest: number; released: number | null; merged_into: number | null; attrs: Attrs }>(
      `select id, number, class_key, area_id, usage_state, latest_revision_id as latest, released_revision_id as released, merged_into, attrs from part where ${ids ? 'id = any($1::bigint[])' : '$1::text is null'}`, [ids]);
    const revRows = await db.query<{ id: number; part_id: number; code: string; state: PartRow['state']; name: string; attrs: Attrs; created_by: number; updated_at: string; change_state: string | null; thumbnail: string | null; geometry: boolean }>(
      `select r.id, r.part_id, r.code, r.state, r.name, r.attrs, r.created_by, r.updated_at, c.state as change_state, x.thumbnail, coalesce(x.geometry, false) as geometry
       from part_revision r left join change_order c on c.id = r.change_id
       left join (select rd.revision_id, min(coalesce(dr.thumbnail_sha256, g.thumbnail_sha256)) as thumbnail, true as geometry from revision_design rd join design_revision dr on dr.id = rd.design_revision_id left join geometry g on g.id = dr.geometry_id where g.id is not null or dr.file_id is not null group by 1) x on x.revision_id = r.id
       where ${ids ? 'r.part_id = any($1::bigint[])' : '$1::text is null'} order by r.part_id, r.seq`, [ids]);
    const nextParts = new Map(partRows.map(p => [p.id, { id: p.id, latest: p.latest, released: p.released, merged: p.merged_into !== null, revisions: [] as number[] }]));
    const byId = new Map(partRows.map(p => [p.id, p])), nextRevs: Rev[] = [];
    for (const r of revRows) {
      const p = byId.get(r.part_id);
      if (!p) continue;
      nextParts.get(p.id)!.revisions.push(r.id);
      const attrs = { ...p.attrs, ...r.attrs }, goal = goalOf(r.state);
      const words = Object.entries(attrs).flatMap(([k, v]) => { const def = defs.get(k); return def && ['text', 'list', 'multilist'].includes(def.dataType) ? [displayValue(config, def, v, 'de')] : []; });
      nextRevs.push({
        id: r.id, partId: p.id, attrs, createdBy: r.created_by, hasGeometry: r.geometry, openChange: r.change_state !== null && ['draft', 'in_review', 'approved'].includes(r.change_state), text: fold([p.number, r.name, ...words].join(' ')),
        row: { id: p.id, number: p.number, revisionId: r.id, revision: r.code, state: r.state, name: r.name, classKey: p.class_key, areaId: p.area_id, usage: p.usage_state, missing: goal ? missingFor(config, { classKey: p.class_key, attrs }, goal).length : 0, updatedAt: r.updated_at, attrs: {}, ...(r.thumbnail && { thumbnail: r.thumbnail }) },
      });
    }
    return { nextParts, nextRevs };
  };

  const pick = (attrs: Attrs, columns: readonly string[]) => Object.fromEntries(columns.flatMap(c => attrs[c] === undefined ? [] : [[c, attrs[c]]])) as Attrs;
  const hidden = (r: Rev): PartRow => ({ ...r.row, number: '', name: '', revision: '', attrs: {}, missing: 0, hidden: true });

  /** Wert eines Attributs oder Systemfelds */
  const valueOf = (r: Rev, key: string): AttrValue | undefined => {
    switch (key) {
      case '$class': return r.row.classKey; case '$state': return r.row.state; case '$area': return r.row.areaId; case '$usage': return r.row.usage; case '$revision': return r.row.revision; case '$number': return r.row.number; case '$name': return r.row.name;
      case '$updated_at': return r.row.updatedAt.slice(0, 10); case '$created_by': return r.createdBy; case '$has_geometry': return r.hasGeometry; case '$missing': return r.row.missing; case '$open_change': return r.openChange;
      case '$used': return structure().parents(r.partId, false).length > 0;
      default: return r.attrs[key];
    }
  };
  const isInClass = (classKey: string, wanted: Set<unknown>) => { const { classes } = lookup(getConfig()); for (let at: string | undefined = classKey, n = 0; at && n < 50; at = classes.get(at)?.parentKey, n++) if (wanted.has(at)) return true; return false; };
  const matches = (r: Rev, f: Filter): boolean => {
    const v = valueOf(r, f.key);
    switch (f.op) {
      case 'empty': return v === undefined; case 'not_empty': return v !== undefined;
      case 'contains': return v !== undefined && fold(displayValue(getConfig(), lookup(getConfig()).defs.get(f.key), v, 'de')).includes(fold(f.text ?? ''));
      case 'in': case 'not_in': { const wanted = new Set<unknown>(f.values ?? []); const hit = f.key === '$class' ? isInClass(r.row.classKey, wanted) : Array.isArray(v) ? v.some(x => wanted.has(x)) : wanted.has(v); return f.op === 'in' ? hit : !hit; }
      case 'range': {
        const min = f.min ?? -Infinity, max = f.max ?? Infinity;
        // Ein Bereich passt, wenn er alles Verlangte abdeckt: „geeignet für 60 °C“
        if (typeof v === 'object' && !Array.isArray(v)) return (v.min ?? -Infinity) <= (f.min ?? max) && (v.max ?? Infinity) >= (f.max ?? min);
        const n = asNumber(v); return n !== null && n >= min && n <= max;
      }
    }
  };

  /** Kandidaten nach Ansichtsregel, Sichtbarkeit, Text und Struktur, noch ohne Filter */
  const base = (q: Selection, actor: Actor): Rev[] => {
    order ??= [...parts.values()].sort((a, b) => { const x = revs.get(a.latest)?.row.number ?? '', y = revs.get(b.latest)?.row.number ?? ''; return x < y ? -1 : x > y ? 1 : 0; }).map(p => p.id);
    const words = fold(q.text ?? '').split(/\s+/).filter(Boolean);
    const within = q.within ? new Set(structure().explode(parts.get(q.within.partId)?.latest ?? 0, q.within.rule, actor).parts.id) : null;
    const out: Rev[] = [];
    for (const id of order) {
      const p = parts.get(id)!, r = revs.get(q.rule === 'released' ? p.released ?? p.latest : p.latest);
      if (!r || p.merged || !canSee(actor, r.row.areaId) || (within && !within.has(id)) || !words.every(w => r.text.includes(w))) continue;
      out.push(r);
    }
    return out;
  };

  const facet = (list: Rev[], key: string): PartsResult['facets'][string] => {
    const type = lookup(getConfig()).defs.get(key)?.dataType, values = list.map(r => valueOf(r, key)), empty = values.filter(v => v === undefined).length;
    if (type === 'number' || type === 'integer' || type === 'date' || type === 'computed' || key === '$updated_at' || key === '$missing') {
      const numbers = values.map(asNumber).filter(v => v !== null);
      if (!numbers.length) return { kind: 'range', min: null, max: null, histogram: [], empty };
      let min = Infinity, max = -Infinity;
      for (const n of numbers) { if (n < min) min = n; if (n > max) max = n; }
      const histogram = new Array<number>(20).fill(0);
      for (const n of numbers) histogram[max === min ? 0 : Math.min(19, Math.floor((n - min) / (max - min) * 20))]!++;
      return { kind: 'range', min, max, histogram, empty };
    }
    const counts = new Map<string | number | boolean, number>();
    for (const v of values) for (const x of Array.isArray(v) ? v : [v]) if (x !== undefined && typeof x !== 'object') counts.set(x, (counts.get(x) ?? 0) + 1);
    const items = [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || (String(a.value) < String(b.value) ? -1 : 1));
    return { kind: 'values', items: items.slice(0, 200), more: Math.max(0, items.length - 200), empty };
  };

  const index: PartIndex = {
    version: 0,
    ready: Promise.resolve(),
    query(q, actor) {
      const started = performance.now(), all = base(q, actor);
      const misses = all.map(r => { let n = 0, which = ''; for (const f of q.filters) if (!matches(r, f) && which !== f.key) { n++; which = f.key; if (n > 1) break; } return { n, which }; });
      const hits = all.filter((_, i) => misses[i]!.n === 0);
      if (q.sort.length) {
        const label = (r: Rev, key: string) => { const v = valueOf(r, key); return v === undefined ? null : typeof v === 'number' ? v : displayValue(getConfig(), lookup(getConfig()).defs.get(key), v, 'de'); };
        const collator = new Intl.Collator('de', { numeric: true });
        const keyed = hits.map(r => ({ r, k: q.sort.map(s => label(r, s.key)) }));
        keyed.sort((a, b) => { for (const [i, s] of q.sort.entries()) { const x = a.k[i]!, y = b.k[i]!; if (x === y) continue; if (x === null) return 1; if (y === null) return -1; const d = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y)); if (d) return s.dir === 'desc' ? -d : d; } return 0; });
        hits.splice(0, hits.length, ...keyed.map(x => x.r));
      }
      return {
        total: hits.length, rows: hits.slice(q.offset, q.offset + q.limit).map(r => ({ ...r.row, attrs: pick(r.attrs, q.columns) })),
        // Trefferzahl eines Attributs ohne dessen eigene Einschränkung, sonst verschwänden die anderen Werte
        facets: Object.fromEntries(q.facets.map(key => [key, facet(all.filter((_, i) => misses[i]!.n === 0 || (misses[i]!.n === 1 && misses[i]!.which === key)), key)])),
        tookMs: Math.round((performance.now() - started) * 10) / 10, indexVersion: index.version,
      };
    },
    rows: (ids, columns, actor) => ids.flatMap(id => { const r = revs.get(id); return !r ? [] : canSee(actor, r.row.areaId) ? [{ ...r.row, attrs: pick(r.attrs, columns) }] : [hidden(r)]; }),
    match: (q, actor) => Uint32Array.from(base(q, actor).filter(r => q.filters.every(f => matches(r, f))).map(r => r.id)),
    values: (ids, key, actor) => ids.map(id => { const r = revs.get(id); return r && canSee(actor, r.row.areaId) ? valueOf(r, key) ?? null : null; }),
    async refresh(ids) {
      if (!ids.length) return;
      const { nextParts, nextRevs } = await load(ids);
      for (const id of ids) { parts.get(id)?.revisions.forEach(r => revs.delete(r)); parts.delete(id); }
      nextParts.forEach((p, id) => parts.set(id, p));
      nextRevs.forEach(r => revs.set(r.id, r));
      order = null; index.version++;
    },
    rebuild() {
      // Der alte Stand antwortet weiter, bis der neue fertig ist
      index.ready = load(null).then(({ nextParts, nextRevs }) => { parts = nextParts; revs = new Map(nextRevs.map(r => [r.id, r])); order = null; index.version++; });
      return index.ready;
    },
  };
  return index;
}
