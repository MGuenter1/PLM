// Zufallstest: Ableiten und danach Abgleich ergibt keine Abweichung. Jede eingestreute Abweichung wird mit der richtigen Art gefunden.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EbomOp } from '@plm/contracts';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import { workbench, type Bench, type PlaceSpec } from '@plm/testdata/workbench';
import { align, type AlignLine } from '../src/bom/align.ts';
import type { Place } from '../src/bom/model.ts';

const generator = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const PRODUCTS = 24, POOL = 40;
let s: TestSystem, b: Bench, me: { userId: number };
/** Was wirklich verbaut ist, unabhängig vom Abgleich beim Beschreiben mitgezählt: je Baugruppe Teil → Anzahl */
const truth = new Map<string, Map<string, number>>(), random = generator(20261231), upTo = (n: number) => Math.floor(random() * n), pick = <T>(list: readonly T[]) => list[upTo(list.length)]!;

beforeAll(async () => {
  s = await startSystem({ parallelJobs: 0 }); me = { userId: s.user['dev:stueckliste'] };
  b = await workbench(s.db, w => {
    const parts = Array.from({ length: POOL }, (_, i) => `t${i}`), add = (to: Map<string, number>, what: ReadonlyMap<string, number>) => { for (const [k, n] of what) to.set(k, (to.get(k) ?? 0) + n); };
    for (const p of parts) w.part(p);
    for (const k of ['fremd1', 'fremd2', 'fremd3', 'fremd4']) w.part(k); w.part('umgebung');
    // Mehrstufige Gliederungen, die von mehreren Baugruppen benutzt werden
    const groups = new Map<string, Map<string, number>>();
    for (let i = 0; i < 20; i++) {
      const inside = new Map<string, number>(), places: PlaceSpec[] = [];
      for (let n = 1 + upTo(5); n > 0; n--) { if (groups.size && random() < .3) { const g = pick([...groups.keys()]); places.push(g); add(inside, groups.get(g)!); } else { const p = pick(parts); places.push(p); add(inside, new Map([[p, 1]])); } }
      if (random() < .3) places.push({ of: 'umgebung', reference: true });
      groups.set(`g${i}`, inside); w.group(`g${i}`, places);
    }
    for (let i = 0; i < PRODUCTS; i++) {
      const own: string[] = [];
      for (let k = 0; k < 4; k++) {
        const key = `p${i}${'cba'[k] ?? ''}`, inside = new Map<string, number>(), places: PlaceSpec[] = [];
        for (let n = 6 + upTo(14); n > 0; n--) {
          const dice = random();
          if (dice < .2) { const g = pick([...groups.keys()]); places.push(random() < .15 ? { of: g, reference: true } : g); if (typeof places.at(-1) === 'string') add(inside, groups.get(g)!); }
          else { const p = pick(parts.slice(0, 12 + upTo(POOL - 12))); places.push(p); add(inside, new Map([[p, 1]])); }
        }
        for (const o of own) if (random() < .5 || k === 3) { places.push(o); add(inside, new Map([[o, 1]])); }
        truth.set(key, inside); own.push(key); w.assembly(key, { places });
      }
    }
  }, 'R');
  const c = s.app.context(me.userId); await c.parts.rebuild(); await c.structure.rebuild();
}, 60_000);
afterAll(() => s?.stop());

const tree = (key: string) => s.app.call('alignmentTree', { id: b.revision[key]!, body: {} }, me);
const lines = async (key: string) => (await s.app.call('ebomLines', { id: b.revision[key]!, body: {} }, me));
const applyAll = async (key: string) => { const t = await tree(key); await s.app.call('alignmentTreeApply', { id: b.revision[key]!, body: { items: t.items.map(a => ({ revisionId: a.revisionId, version: a.version, rowIds: a.rows.filter(r => r.deviation !== 'none').map(r => r.rowId) })).filter(i => i.rowIds.length) } }, me); };
const counts = async (key: string) => Object.fromEntries((await lines(key)).lines.map(l => [l.part.name, l.quantity]));
const used = (key: string): string[] => [key, ...[...truth.get(key)!.keys()].filter(k => truth.has(k)).flatMap(used)];

describe('Zufällige Produkte', () => {
  it(`leitet ${PRODUCTS} Produkte ab: danach keine Abweichung und jede Menge stimmt mit dem Modell überein`, async () => {
    for (let i = 0; i < PRODUCTS; i++) {
      expect((await tree(`p${i}`)).clean).toBe(false);
      await applyAll(`p${i}`);
      expect(await tree(`p${i}`)).toMatchObject({ clean: true, items: [] });
      for (const key of new Set(used(`p${i}`))) expect(await counts(key)).toEqual(Object.fromEntries(truth.get(key)!));
    }
  }, 60_000);

  it('findet jede eingestreute Abweichung mit der richtigen Art und keine weitere', async () => {
    const kinds = new Map<string, number>();
    for (let i = 0; i < PRODUCTS; i++) {
      const expected: string[] = [], edits: { revisionId: number; version: number; ops: EbomOp[] }[] = [];
      for (const key of new Set(used(`p${i}`))) {
        const { version, lines: list } = await lines(key), ops: EbomOp[] = [], model = b.model[key]!;
        const note = (kind: string, part: string) => { expected.push(`${key} ${kind} ${part}`); kinds.set(kind, (kinds.get(kind) ?? 0) + 1); };
        // Höchstens eine Abweichung je Position und je Art ein eigenes fremdes Teil, damit das Erwartete eindeutig ist
        const free = list.filter(l => l.part.name.startsWith('t')).sort(() => random() - .5), take = () => free.pop();
        for (const kind of ['menge', 'tausch', 'weg', 'dazu', 'modell-dazu', 'modell-mehr', 'modell-weg', 'modell-tausch']) {
          if (random() < .5) continue;
          const l = kind === 'dazu' || kind === 'modell-dazu' ? undefined : take(), name = l?.part.name ?? '';
          if (kind === 'dazu') { ops.push({ op: 'add', partId: b.part['fremd1']!, quantity: 1 + upTo(3) }); note('only_ebom', 'fremd1'); continue; }
          if (kind === 'modell-dazu') { await s.db.query("insert into design_position (parent_revision_id, name, child_design_id, transform, sort) values ($1, 'neu', $2, '{1,0,0,0,0,1,0,0,0,0,1,0}', 99)", [model, b.design['fremd2']]); note('only_design', 'fremd2'); continue; }
          if (!l) continue;
          if (kind === 'menge') { ops.push({ op: 'update', lineUid: l.lineUid, quantity: l.quantity! > 1 && random() < .5 ? l.quantity! - 1 : l.quantity! + 2 }); note('quantity', name); }
          else if (kind === 'tausch') { ops.push({ op: 'update', lineUid: l.lineUid, partId: b.part['fremd3']! }); note('other_part', name); }
          else if (kind === 'weg') { ops.push({ op: 'remove', lineUid: l.lineUid }); note('only_design', name); }
          else if (kind === 'modell-mehr') { await s.db.query("insert into design_position (parent_revision_id, name, child_design_id, transform, sort) values ($1, 'noch eins', $2, '{1,0,0,0,0,1,0,0,0,0,1,0}', 98)", [model, b.design[name]]); note('quantity', name); }
          else {
            // Nur Teile, die unmittelbar in dieser Baugruppe sitzen: eine Gliederung gehört auch anderen
            const direct = (await s.db.query<{ n: number }>('select count(*)::int as n from design_position where parent_revision_id = $1 and child_design_id = $2 and not is_reference', [model, b.design[name]]))[0]!.n;
            if (direct !== l.quantity) continue;
            if (kind === 'modell-weg') { await s.db.query('delete from design_position where parent_revision_id = $1 and child_design_id = $2', [model, b.design[name]]); note('only_ebom', name); }
            else { await s.db.query('update design_position set child_design_id = $3 where parent_revision_id = $1 and child_design_id = $2', [model, b.design[name], b.design['fremd4']]); note('other_part', 'fremd4'); }
          }
        }
        if (ops.length) edits.push({ revisionId: b.revision[key]!, version, ops });
      }
      if (edits.length) await s.app.call('ebomEditMany', { body: { edits } }, me);
      const found = (await tree(`p${i}`)).items.flatMap(a => a.rows.filter(r => r.deviation !== 'none').map(r => `${a.part.name} ${r.deviation} ${(r.designPart ?? r.ebomPart)!.name}`));
      expect(found.sort()).toEqual(expected.sort());
      if (expected.length) await applyAll(`p${i}`);
      expect(await tree(`p${i}`)).toMatchObject({ clean: true });
    }
    // Jede Art kam oft genug vor, damit der Test etwas aussagt
    for (const kind of ['quantity', 'other_part', 'only_design', 'only_ebom']) expect(kinds.get(kind)).toBeGreaterThan(30);
  }, 60_000);
});

describe('Kern mit 3000 zufälligen Paaren', () => {
  it('verliert keinen Einbauort und keine Position und zählt nichts doppelt', () => {
    const next = generator(4711), n = (max: number) => Math.floor(next() * max);
    for (let round = 0; round < 3000; round++) {
      const places: Place[] = Array.from({ length: n(14) }, (_, i) => ({ path: `${['', 'g/', 'g/h/', 'k/'][n(4)]}${i}`, name: '', designId: n(5), parts: next() < .1 ? [] : next() < .1 ? [1 + n(5), 6] : [1 + n(5)] }));
      const paths = [...places.map(p => p.path), 'weg/1', '2', 'x/99'].filter((p, i, all) => all.indexOf(p) === i && next() < .6);
      const lines: AlignLine[] = Array.from({ length: n(7) }, (_, i) => ({ uid: `z${i}`, findNo: (i + 1) * 10, partId: 1 + n(6), pieces: next() < .15 ? null : 1 + n(5), substitutes: next() < .2 ? [1 + n(6)] : [], geometryExpected: next() < .8, paths: paths.splice(0, n(4)) }));
      const rows = align(lines, places), where = rows.flatMap(r => r.places.map(p => p.path));
      expect([...where].sort()).toEqual(places.map(p => p.path).sort());
      expect(rows.flatMap(r => r.line?.uid ?? []).sort()).toEqual(lines.map(l => l.uid).sort());
      for (const r of rows) {
        if (r.deviation === 'none' && r.line?.pieces != null && r.places.length) expect(r.places.length).toBe(r.line.pieces);
        if (r.deviation === 'quantity') expect(r.places.length).not.toBe(r.line!.pieces);
        if (r.deviation === 'only_design') expect(r.line).toBeUndefined();
        if (r.deviation === 'other_part') expect(r.partId).not.toBe(r.line!.partId);
      }
    }
  });
});
