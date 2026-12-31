// Werkbank für Tests: kleine Produkte in wenigen Zeilen beschreiben, mit Design-BOM, EBOM und Zuordnung.
import type { Attrs } from '@plm/contracts';
import type { Db } from '@plm/core/runtime';
import { createLoader } from './loader.ts';
import { uid } from './people.ts';

export interface ItemOptions { cls?: string; unit?: string; area?: 'getriebe' | 'normteile' | 'kundenprojekt'; state?: 'in_work' | 'in_review' | 'released'; attrs?: Attrs; /** false = kein 3D-Modell */ model?: boolean; usage?: 'active' | 'phase_out' | 'blocked' }
/** Ein Einbauort heißt nach dem, was dort sitzt, und einer laufenden Nummer: „schraube#2“ */
export type PlaceSpec = string | { of: string; reference?: boolean; at?: [number, number, number]; /** eigene Kennung statt der laufenden Nummer */ as?: string };
export interface LineSpec { part: string; quantity?: number; unit?: string; findNo?: number; asRequired?: boolean; origin?: 'design' | 'manual'; geometry?: boolean; substitutes?: string[]; /** Einbauorte ab der Baugruppe, zum Beispiel „gruppe#1/schraube#2“ */ paths?: string[]; attrs?: Attrs; uid?: string }
export interface AssemblyOptions extends ItemOptions { places?: PlaceSpec[]; lines?: LineSpec[] }

export interface Bench { part: Record<string, number>; revision: Record<string, number>; design: Record<string, number>; model: Record<string, number>; /** Pfad der Kennungen zu „gruppe#1/schraube#2“ ab einer Baugruppe */ path(from: string, places: string): string[]; line(assembly: string, part: string, n?: number): string }
export interface Builder { part(key: string, o?: ItemOptions): void; assembly(key: string, o?: AssemblyOptions): void; /** reine Gliederung ohne Bauteil */ group(key: string, places: PlaceSpec[]): void; /** einzelnes Modell ohne Bauteil */ loose(key: string): void }

/** Legt alles in der Reihenfolge an, in der es beschrieben ist. Unterteile zuerst nennen. */
export async function workbench(db: Db, describe: (b: Builder) => void, prefix = 'T'): Promise<Bench> {
  return db.tx(async tx => {
    const load = createLoader(tx);
    await load.prepare();
    const areas = Object.fromEntries((await tx.query<{ key: string; id: number }>('select key, id from area')).map(a => [a.key, a.id])), author = (await tx.query<{ id: number }>("select id from app_user where subject = 'dev:konstruktion'"))[0]!.id;
    const at = '2027-01-04T08:00:00Z', bench: Pick<Bench, 'part' | 'revision' | 'design' | 'model'> = { part: {}, revision: {}, design: {}, model: {} };
    const placeUid = (inside: string, name: string) => uid(`${prefix}|${inside}|${name}`), lineUid = (inside: string, part: string, n: number) => uid(`${prefix}|zeile|${inside}|${part}|${n}`);
    const path = (from: string, places: string) => places.split('/').map((name, i, all) => placeUid(i ? all[i - 1]!.split('#')[0]! : from, name));

    const addPart = (key: string, cls: string, o: ItemOptions) => {
      const state = o.state ?? 'in_work', released = state === 'released';
      const id = bench.part[key] = load.insert('part', { number: `${prefix}-${key}`, class_key: o.cls ?? cls, base_unit: o.unit ?? 'Stk', area_id: areas[o.area ?? 'getriebe'], usage_state: o.usage ?? 'active', replaced_by: null, predecessor_id: null, merged_into: null, latest_revision_id: null, released_revision_id: null, attrs: {}, created_by: author, created_at: at, version: 1 });
      const revision = bench.revision[key] = load.insert('part_revision', { part_id: id, code: 'A', seq: 1, state, name: key, names: {}, attrs: o.attrs ?? {}, reason: null, change_id: null, valid_from: null, released_at: released ? at : null, released_by: released ? author : null, superseded_at: null, withdrawn_at: null, created_by: author, created_at: at, updated_at: at, version: 1 });
      const row = load.rows('part').at(-1)!;
      row.latest_revision_id = revision; row.released_revision_id = released ? revision : null;
    };
    const addModel = (key: string, kind: 'part' | 'assembly', places: PlaceSpec[], o: ItemOptions | null) => {
      const id = bench.design[key] = load.insert('design', { number: `${prefix}M-${key}`, name: key, kind, area_id: areas[o?.area ?? 'getriebe'], created_by: author, created_at: at, latest_revision_id: null, reserved_by: null, reserved_at: null, version: 1 });
      const model = bench.model[key] = load.insert('design_revision', { design_id: id, code: 'A', iteration: 1, state: o?.state ?? 'in_work', file_id: null, geometry_id: null, attrs: {}, import_report: null, created_by: author, created_at: at, version: 1 });
      load.rows('design').at(-1)!.latest_revision_id = model;
      if (o) { load.insert('part_design', { part_id: bench.part[key], design_id: id, role: 'primary' }); load.insert('revision_design', { revision_id: bench.revision[key], design_revision_id: model }); }
      const count = new Map<string, number>();
      places.forEach((spec, sort) => {
        const p = typeof spec === 'string' ? { of: spec } : spec, n = (count.get(p.of) ?? 0) + 1, name = p.as ?? `${p.of}#${n}`, [x, y, z] = p.at ?? [0, 0, 0];
        count.set(p.of, n);
        if (!bench.design[p.of]) throw new Error(`Modell ${p.of} ist noch nicht beschrieben`);
        load.insert('design_position', { parent_revision_id: model, position_uid: placeUid(key, name), source_ref: null, name: `${p.of}:${n}`, child_design_id: bench.design[p.of], child_revision_id: o?.state === 'released' ? bench.model[p.of] : null, transform: `{1,0,0,${x},0,1,0,${y},0,0,1,${z}}`, is_reference: p.reference ?? false, sort });
      });
    };
    const units = new Map<string, string>();
    describe({
      part(key, o = {}) { units.set(key, o.unit ?? 'Stk'); addPart(key, 'normteil', o); if (o.model !== false) addModel(key, 'part', [], o); },
      assembly(key, { places, lines = [], ...o } = {}) {
        units.set(key, 'Stk'); addPart(key, 'baugruppe', o);
        if (o.model !== false && places) addModel(key, 'assembly', places, o);
        const count = new Map<string, number>();
        lines.forEach((l, i) => {
          const n = (count.get(l.part) ?? 0) + 1, line_uid = l.uid ?? lineUid(key, l.part, n);
          count.set(l.part, n);
          const id = load.insert('ebom_line', { revision_id: bench.revision[key], line_uid, find_no: l.findNo ?? (i + 1) * 10, child_part_id: bench.part[l.part], child_revision_id: o.state === 'released' ? bench.revision[l.part] : null, quantity: l.asRequired ? null : l.quantity ?? 1, as_required: l.asRequired ?? false, unit: l.unit ?? units.get(l.part) ?? 'Stk', origin: l.origin ?? 'manual', geometry_expected: l.geometry ?? true, attrs: l.attrs ?? {}, variant_condition: null, effective_from: null, effective_to: null, version: 1 });
          l.substitutes?.forEach((s, k) => load.insert('ebom_substitute', { line_id: id, part_id: bench.part[s], rank: k + 1 }));
          for (const p of l.paths ?? []) load.insert('alignment', { revision_id: bench.revision[key], position_path: `{${path(key, p).join(',')}}`, line_uid, created_by: author, created_at: at });
        });
      },
      group(key, places) { addModel(key, 'assembly', places, null); },
      loose(key) { addModel(key, 'part', [], null); },
    });
    await load.flush();
    return { ...bench, path, line: (assembly, part, n = 1) => lineUid(assembly, part, n) };
  });
}
