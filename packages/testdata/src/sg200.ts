import type { Attrs } from '@plm/contracts';
import { buildName, computeAttrs, readSnapshot } from '@plm/core';
import type { Db, FileStore } from '@plm/core/runtime';
import type { Assets } from './assets.ts';
import { createLoader, type Row } from './loader.ts';
import { addPeople, uid, type Base } from './people.ts';
import { colorOf, DEVIATIONS, ENVIRONMENT, GROUPS, PARTS, PLACES, WITHOUT_GEOMETRY, type GroupKey, type PartDef, type Place } from './sg200-data.ts';

export { colorOf, DEVIATIONS, ENVIRONMENT, GROUPS, PARTS, PLACES, WITHOUT_GEOMETRY } from './sg200-data.ts';

const RELEASED = ['2026-01-12', '2026-04-14', '2026-07-09', '2026-10-08'];
const REASONS = ['Erste Ausführung', 'Anderer Werkstoff', 'Montage vereinfacht', 'Dichtheit verbessert'];
const REASON: Record<string, string> = { '100411C': 'Breiter für höheres Drehmoment', '100400B': 'Breiteres Zahnrad und abgedichtete Lager', '100300C': 'Lagerdeckel mit vier statt zwei Schrauben', '100500D': 'Zweite Passfeder für das Zahnrad', '100100B': 'Höheres Abtriebsmoment' };
const day = (index: number, offset: number) => { const d = new Date(`${RELEASED[index]}T08:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString(); };
const rad = Math.PI / 180;
/** Lage als 3×4-Matrix, zeilenweise: erst um X, dann um Y, dann um Z drehen, dann verschieben */
export function matrix([x, y, z]: readonly [number, number, number], [ax, ay, az]: readonly [number, number, number] = [0, 0, 0]): number[] {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(ax * rad), Math.sin(ax * rad), Math.cos(ay * rad), Math.sin(ay * rad), Math.cos(az * rad), Math.sin(az * rad)];
  return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, x, sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, y, -sy, cy * sx, cy * cx, z].map(v => Math.round(v * 1e9) / 1e9 + 0);
}

export interface Sg200 extends Base {
  part: Record<string, number>;
  /** Schlüssel „100411C“ */
  revision: Record<string, number>;
  design: Record<string, number>;
  /** neuester Modellstand je Modellnummer */
  designRevision: Record<string, number>;
  baseline: number; change: number;
}

const placeKey = (p: Place) => `${p.group}|${p.nr}|${p.n}`;
/** Diese Einbauorte kamen erst mit der neuesten Revision ins 3D-Modell, sie sind noch keiner EBOM-Position zugeordnet. */
const NEW_PLACES = new Set(['100300|100215|7', '100300|100215|8', '100400|100315|1', '100500|100516|2']);
const LATEST_ONLY_GEOMETRY: Record<string, string> = { '100411': '100411-28' };   // frühere Revisionen mit 28 mm Breite

/** Legt das Getriebe mit Vorgeschichte an: Bauteile, Revisionen, Design-BOM, EBOM, Zuordnung, fünf Abweichungen, Baseline und Änderung. */
export async function installSg200(db: Db, { assets, files }: { assets?: Assets; files?: FileStore } = {}): Promise<Sg200> {
  return db.tx(async tx => {
    const config = await readSnapshot(tx), load = createLoader(tx);
    await load.prepare();
    const base = addPeople(load), author = base.user['dev:konstruktion'], approver = base.user['dev:freigabe'];
    const out: Sg200 = { ...base, part: {}, revision: {}, design: {}, designRevision: {}, baseline: 0, change: 0 };
    const event = (row: { at: string; actor_id: number; object_type: string; object_id: string; part_id: number | null; action: string; after?: Attrs | Row | null; note?: string | null }) => load.insert('event', { change_id: null, request_id: null, before: null, after: null, note: null, ...row });

    out.change = load.insert('change_order', { number: 'Ä-0001', title: 'Breiteres Zahnrad für höheres Drehmoment', description: 'Das Zahnrad z54 wird 30 statt 28 mm breit. Die Zwischenwelle bekommt abgedichtete Lager.', reason_key: 'verbesserung', state: 'draft', area_id: base.area.getriebe, owner_id: author, attrs: {}, due_on: '2027-02-26', effective_on: null, created_by: author, created_at: '2026-12-01T09:00:00Z', closed_at: null, version: 1 });

    // ---------- Formen ----------
    const geometry = new Map<string, number>(), step = assets?.index.files.find(f => f.media === 'model/step');
    const stepFile = step ? load.insert('file', { sha256: step.sha256, name: step.file, format: 'step', source_system: null, uploaded_by: author, uploaded_at: '2026-01-05T08:00:00Z' }) : null;
    if (assets) {
      for (const f of assets.index.files) {
        if (files) { const saved = await files.put(await assets.read(f.file)); if (saved.sha256 !== f.sha256) throw new Error(`Beispieldatei ${f.file} ist beschädigt`); }
        load.insert('blob', { sha256: f.sha256, size: f.bytes, media_type: f.media, created_at: '2026-01-05T08:00:00Z' });
      }
      const features = JSON.parse(new TextDecoder().decode(await assets.read('merkmale.json'))) as Record<string, unknown>;
      for (const [at, s] of assets.index.shapes.entries()) geometry.set(s.key, load.insert('geometry', {
        shape_hash: s.hash, thumbnail_sha256: s.thumbnail, bbox: `{${s.bbox.join(',')}}`, volume: s.volume, area: s.area, centroid: `{${s.centroid.join(',')}}`, exact: s.exact, features: features[s.key],
        lods: assets.index.packs.map(p => ({ level: p.level, sha256: p.sha256, at, triangles: s.triangles[p.level], bytes: p.bytes, deviation: s.deviation[p.level] })),
      }));
    }

    // ---------- Bauteile und Revisionen ----------
    const codes = (p: PartDef) => [...p.revs];
    const isAssembly = (p: PartDef) => p.cls === 'baugruppe', offset = (p: PartDef) => p.nr === '100100' ? 14 : isAssembly(p) ? 7 : 0;
    const stateOf = (p: PartDef, i: number) => { const last = p.revs.length - 1; if (i === last) return p.state; const open = p.state !== 'released'; return i === last - 1 && open ? 'released' : 'superseded'; };
    for (const p of PARTS) {
      const attrs = p.attrs, last = p.revs.length - 1, released = p.state === 'released' ? last : last - 1, area = base.area[p.area];
      const created = day(0, offset(p) - 10);
      const partId = out.part[p.nr] = load.insert('part', { number: p.nr, class_key: p.cls, base_unit: p.unit ?? 'Stk', area_id: area, usage_state: 'active', replaced_by: null, predecessor_id: null, merged_into: null, latest_revision_id: null, released_revision_id: null, attrs: p.part ?? {}, created_by: author, created_at: created, version: 1 });
      const ids = codes(p).map((code, i) => {
        const state = stateOf(p, i), was = state !== 'in_work' && state !== 'in_review', at = i ? day(i, offset(p) - 40) : created;
        const values = computeAttrs(config, p.cls, i < last && p.before ? { ...attrs, ...p.before } : attrs);
        const change = p.nr + code === '100411C' || p.nr + code === '100400B' ? out.change : null;
        const name = p.name ?? buildName(config, p.cls, values);
        const id = out.revision[p.nr + code] = load.insert('part_revision', {
          part_id: partId, code, seq: i + 1, state, name, names: p.name ? {} : { en: buildName(config, p.cls, values, 'en') }, attrs: values, reason: REASON[p.nr + code] ?? REASONS[i], change_id: change, valid_from: null,
          released_at: was ? day(i, offset(p)) : null, released_by: was ? approver : null, superseded_at: state === 'superseded' ? day(i + 1, offset(p)) : null, withdrawn_at: null, created_by: author, created_at: at, updated_at: was ? day(i, offset(p)) : at, version: 1,
        });
        event({ at, actor_id: author, object_type: 'revision', object_id: String(id), part_id: partId, action: 'created', after: { code, name } });
        if (was) event({ at: day(i, offset(p)), actor_id: approver, object_type: 'revision', object_id: String(id), part_id: partId, action: 'released', after: { state: 'released' } });
        return id;
      });
      const row = load.rows('part').at(-1)!;
      row.latest_revision_id = ids[last]; row.released_revision_id = released >= 0 ? ids[released] : null;
    }
    const partOf = (nr: string) => PARTS.find(p => p.nr === nr)!;
    /** Revision eines Unterteils, die bei der Freigabe von Revision `i` der Baugruppe galt */
    const frozen = (nr: string, i: number, by: number): number => { const p = partOf(nr); let at = -1; codes(p).forEach((_, k) => { if (k <= i && stateOf(p, k) !== 'in_work' && stateOf(p, k) !== 'in_review' && Date.parse(day(k, offset(p))) <= by) at = k; }); return out.revision[nr + p.revs[Math.max(0, at)]]!; };

    // ---------- 3D-Modelle ----------
    const modelStates = new Map<string, number[]>();   // Modellstände in derselben Reihenfolge wie die Revisionen
    const addDesign = (key: string, number: string, name: string, kind: 'part' | 'assembly', part?: PartDef) => {
      const id = out.design[key] = load.insert('design', { number, name, kind, area_id: base.area[part?.area ?? 'getriebe'], created_by: author, created_at: day(0, -10), latest_revision_id: null, reserved_by: null, reserved_at: null, version: 1 });
      const list = part ? codes(part) : ['A'], ids: number[] = [];
      list.forEach((code, i) => {
        const state = part ? stateOf(part, i) : 'in_work', open = state === 'in_work', shape = part && i < list.length - 1 ? LATEST_ONLY_GEOMETRY[key] ?? key : key;
        for (let iteration = 1; iteration <= (part && open ? 2 : 1); iteration++) ids[i] = load.insert('design_revision', { design_id: id, code, iteration, state, file_id: key === '100100' && i === list.length - 1 ? stepFile : null, geometry_id: geometry.get(shape) ?? null, attrs: kind === 'part' ? { color: colorOf(key) } : {}, import_report: null, created_by: author, created_at: day(i, -12 + iteration), version: 1 });
        if (part) load.insert('revision_design', { revision_id: out.revision[part.nr + code], design_revision_id: ids[i] });
      });
      if (part) load.insert('part_design', { part_id: out.part[part.nr], design_id: id, role: 'primary' });
      load.rows('design').at(-1)!.latest_revision_id = out.designRevision[key] = ids.at(-1)!;
      modelStates.set(key, ids);
    };
    for (const p of PARTS) if (p.kind !== 'none') addDesign(p.nr, `M-${p.nr}`, p.name ?? buildName(config, p.cls, p.attrs), p.kind, p);
    addDesign('umgebung', 'M-100900', 'Einbauumgebung', 'assembly'); addDesign(ENVIRONMENT.nr, `M-${ENVIRONMENT.nr}`, ENVIRONMENT.name, 'part'); addDesign('trennfuge', 'M-100902', 'Verschraubung Trennfuge', 'assembly');

    const position = (parent: number, key: string, name: string, child: string, transform: number[], reference: boolean, sort: number, fixed: number | null) =>
      load.insert('design_position', { parent_revision_id: parent, position_uid: uid('pos|' + key), source_ref: null, name, child_design_id: out.design[child], child_revision_id: fixed, transform: `{${transform.join(',')}}`, is_reference: reference, sort });
    const parentsOf = (key: GroupKey | '100100') => { const ids = modelStates.get(key)!, p = PARTS.find(x => x.nr === key); return ids.map((id, i) => ({ id, i, last: i === ids.length - 1, by: p && stateOf(p, i) !== 'in_work' && stateOf(p, i) !== 'in_review' ? Date.parse(day(i, offset(p))) : null })); };
    const fixedChild = (key: string, i: number, by: number | null) => { if (by === null) return null; const p = PARTS.find(x => x.nr === key); if (!p) return modelStates.get(key)![0]!; const at = codes(p).findIndex(c => out.revision[key + c] === frozen(key, i, by)); return modelStates.get(key)![at]!; };
    for (const parent of parentsOf('100100')) GROUPS.filter(g => !('parent' in g)).forEach((g, sort) => position(parent.id, g.key, `${'part' in g ? partOf(g.part).name : g.name}:1`, g.key, matrix(g.at), 'reference' in g, sort, fixedChild(g.key, parent.i, parent.by)));
    for (const g of GROUPS) if ('parent' in g) for (const parent of parentsOf(g.parent)) position(parent.id, g.key, `${g.name}:1`, g.key, matrix(g.at), false, 0, null);
    for (const g of GROUPS) for (const parent of parentsOf(g.key)) PLACES.filter(p => p.group === g.key).forEach((p, sort) => {
      if (!parent.last && NEW_PLACES.has(placeKey(p))) return;
      const def = PARTS.find(x => x.nr === p.nr), name = def ? def.name ?? buildName(config, def.cls, def.attrs) : ENVIRONMENT.name;
      position(parent.id, placeKey(p), `${name}:${p.n}`, p.nr, matrix(p.at, p.turn), p.nr === ENVIRONMENT.nr, sort + 1, fixedChild(p.nr, parent.i, parent.by));
    });

    // ---------- EBOM und Zuordnung ----------
    const line = (revision: number, asm: string, nr: string, findNo: number, quantity: number, more: Row = {}, identity = nr) => {
      const line_uid = uid(`line|${asm}|${identity}`);
      load.insert('ebom_line', { revision_id: revision, line_uid, find_no: findNo, child_part_id: out.part[nr], child_revision_id: null, quantity, as_required: false, unit: 'Stk', origin: 'design', geometry_expected: true, attrs: {}, variant_condition: null, effective_from: null, effective_to: null, version: 1, ...more });
      return line_uid;
    };
    const revisionsOf = (nr: string) => { const p = partOf(nr); return codes(p).map((code, i) => ({ id: out.revision[nr + code]!, i, last: i === p.revs.length - 1, by: ['in_work', 'in_review'].includes(stateOf(p, i)) ? null : Date.parse(day(i, offset(p))) })); };
    const align = (revision: number, path: string[], line_uid: string) => load.insert('alignment', { revision_id: revision, position_path: `{${path.map(k => uid('pos|' + k)).join(',')}}`, line_uid, created_by: base.user['dev:stueckliste'], created_at: day(0, 0) });
    for (const r of revisionsOf('100100')) GROUPS.filter(g => 'part' in g).forEach((g, k) => align(r.id, [g.key], line(r.id, '100100', g.key, (k + 1) * 10, 1, { child_revision_id: r.by && frozen(g.key, r.i, r.by) })));
    for (const asm of ['100200', '100300', '100400', '100500']) for (const r of revisionsOf(asm)) {
      const places = PLACES.filter(p => (p.group === asm || (asm === '100200' && p.group === 'trennfuge')) && !NEW_PLACES.has(placeKey(p)));
      const extra = WITHOUT_GEOMETRY.filter(w => w.asm === asm), swap = r.last ? DEVIATIONS.find(d => d.deviation === 'other_part' && d.asm === asm) : undefined;
      let findNo = 0;
      for (const nr of [...new Set(places.map(p => p.nr))].sort()) {
        const own = places.filter(p => p.nr === nr), target = swap?.nr === nr && 'ebomNr' in swap ? swap.ebomNr : nr;
        const line_uid = line(r.id, asm, target, findNo += 10, own.length, { child_revision_id: r.by && frozen(target, r.i, r.by) }, nr);
        for (const p of own) align(r.id, p.group === 'trennfuge' ? ['trennfuge', placeKey(p)] : [placeKey(p)], line_uid);
      }
      if (r.last) for (const d of DEVIATIONS) if (d.asm === asm && d.deviation === 'only_ebom') line(r.id, asm, d.nr, findNo += 10, d.ebom, { origin: 'manual' });
      for (const w of extra) line(r.id, asm, w.nr, findNo += 10, w.quantity, { unit: w.unit, origin: 'manual', geometry_expected: false, child_revision_id: r.by && frozen(w.nr, r.i, r.by) });
    }
    line(out.revision['100110A']!, '100110', '100100', 10, 1, { origin: 'manual' }); line(out.revision['100110A']!, '100110', '100700', 20, 1, { origin: 'manual' });

    // ---------- Änderung, Baseline, Kommentar ----------
    for (const [nr, from, to] of [['100411', 'B', 'C'], ['100400', 'A', 'B']] as const) load.insert('change_item', { change_id: out.change, part_id: out.part[nr], action: 'revise', from_revision_id: out.revision[nr + from], to_revision_id: out.revision[nr + to], note: null });
    out.baseline = load.insert('baseline', { name: 'Nullserie 2026', kind: 'milestone', root_revision_id: out.revision['100100A'], rule: 'released', note: 'Erste Auslieferung', created_by: base.user['dev:stueckliste'], created_at: day(0, 20) });
    for (const p of PARTS) if (p.nr !== '100110' && p.nr !== '100700' && p.nr !== '100416' && p.nr !== '100417') load.insert('baseline_item', { baseline_id: out.baseline, part_id: out.part[p.nr], revision_id: out.revision[p.nr + 'A'] });
    load.insert('comment', { part_id: out.part['100411'], revision_id: out.revision['100411C'], parent_id: null, body: 'Reicht die Breite von 30 mm auch für die Ausführung Nord?', anchor: null, author_id: base.user['dev:stueckliste'], created_at: '2026-12-15T13:20:00Z', resolved_at: null });
    const tell = (kind: string, partId: number, de: string, en: string, created_at: string, read_at: string | null) => load.insert('notification', { user_id: base.user['dev:alle'], kind, payload: { text: { de, en }, partId }, created_at, read_at });
    tell('released', out.part['100411']!, 'Zahnrad z54 Rev. B wurde freigegeben', 'Gear z54 rev. B was released', '2026-04-14T09:30:00Z', '2026-04-14T12:00:00Z');
    tell('comment', out.part['100411']!, 'Robin Maurer fragt zu Zahnrad z54: „Reicht die Breite von 30 mm auch für die Ausführung Nord?“', 'Robin Maurer asked about gear z54: “Reicht die Breite von 30 mm auch für die Ausführung Nord?”', '2026-12-15T10:12:00Z', null);

    await load.flush();
    await tx.query("update number_scheme set next_value = greatest(next_value, case key when 'change' then 2 else 101000 end)");
    return out;
  });
}
