import { describe, expect, it } from 'vitest';
import type { RawModel } from '../src/design/converted.ts';
import { match, numbersIn, SURE, type OldModel, type Shape } from '../src/design/match.ts';

const shape = (hash: string, size = 10): Shape => ({ hash, volume: size ** 3, area: 6 * size ** 2, centroid: [0, 0, 0], bbox: [-size / 2, -size / 2, -size / 2, size / 2, size / 2, size / 2] });
const at = (x: number, y = 0, z = 0) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const part = (name: string, s: number, more: Partial<RawModel> = {}): RawModel => ({ name, number: '', shape: s, children: [], ...more });
const old = (design: number, name: string, s: Shape | null, more: Partial<OldModel> = {}): OldModel => ({ design, name, kind: 'part', shape: s, source: null, color: null, numbers: [`M-${design}`], positions: [], ...more });
const spot = (uid: string, design: number, name: string, transform: number[], source: string | null = null) => ({ uid, design, name, source, transform, reference: false });
const child = (model: number, name: string, transform: number[], id = '') => ({ model, name, id, transform });
const sure = (c: number) => c >= SURE;

/** Zufall mit festem Startwert, damit jeder Lauf dasselbe prüft */
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };

interface Style { ids: 'fortlaufend' | 'fest' | 'keine'; names: 'einzeln' | 'gleich' }
/** Baugruppe mit 1.000 Einbauorten in zehn Unterbaugruppen und ihre zweite Fassung, in der jeder zwanzigste anders ist */
function twoVersions(seed: number, style: Style) {
  const rnd = random(seed), pick = (n: number) => Math.floor(rnd() * n), KINDS = 60, GROUPS = 10, shapes = Array.from({ length: KINDS + 6 }, (_, i) => shape(`form${i}`, 5 + i)), nameOf = (k: number) => k < 20 ? `Schraube M${k + 3}` : `Halter ${k}`;
  type Spot = { tag: string; kind: number; transform: number[] };
  const place = () => at(Math.round(rnd() * 4000) / 2, Math.round(rnd() * 4000) / 2, pick(40) * 5), groups: Spot[][] = Array.from({ length: GROUPS }, (_, g) => Array.from({ length: 100 }, (_, i) => ({ tag: `${g}-${i}`, kind: rnd() < .5 ? pick(20) : 20 + pick(40), transform: place() })));
  const build = (list: Spot[][]) => { let id = 100; return list.map((spots, g) => { const counts = new Map<number, number>(); return { g, spots: spots.map(s => { const n = (counts.get(s.kind) ?? 0) + 1; counts.set(s.kind, n); return { ...s, name: style.names === 'gleich' ? nameOf(s.kind) : `${nameOf(s.kind)}:${n}`, id: style.ids === 'keine' ? '' : style.ids === 'fest' ? s.tag : String(id++) }; }) }; }); };
  const before = build(groups), touched = new Set<string>(), gone = new Set<string>(), replaced = new Set<string>();
  const next = groups.map(spots => spots.map(s => ({ ...s })));
  for (let i = 0; i < 50; i++) {
    const g = pick(GROUPS), list = next[g]!, n = pick(list.length), s = list[n]!;
    if (touched.has(s.tag)) { i--; continue; }
    touched.add(s.tag);
    if (i < 20) list[n] = { ...s, transform: place() };
    else if (i < 32) { list.splice(n, 1); gone.add(s.tag); }
    else if (i < 44) { touched.delete(s.tag); const tag = `neu${i}`; touched.add(tag); list.splice(n, 0, { tag, kind: i % 2 ? KINDS + pick(6) : pick(KINDS), transform: place() }); }
    else { list[n] = { ...s, kind: KINDS + pick(6) }; replaced.add(s.tag); }
  }
  const after = build(next), olds: OldModel[] = [old(1, 'Anlage', null, { kind: 'assembly', positions: before.map(b => spot(`g${b.g}`, 10 + b.g, `Gruppe ${b.g}`, at(b.g * 3000), style.ids === 'keine' ? null : String(b.g))) }),
    ...before.map(b => old(10 + b.g, `Gruppe ${b.g}`, null, { kind: 'assembly', positions: b.spots.map(s => spot(s.tag, 100 + s.kind, s.name, s.transform, s.id || null)) })), ...Array.from({ length: KINDS }, (_, k) => old(100 + k, nameOf(k), shapes[k]!))];
  const kinds = [...new Set(next.flat().map(s => s.kind))], models: RawModel[] = [{ name: 'Anlage', number: '', shape: -1, children: after.map(a => child(1 + a.g, `Gruppe ${a.g}`, at(a.g * 3000), style.ids === 'keine' ? '' : String(a.g))) },
    ...after.map(a => ({ name: `Gruppe ${a.g}`, number: '', shape: -1, children: a.spots.map(s => child(1 + GROUPS + kinds.indexOf(s.kind), s.name, s.transform, s.id)) })), ...kinds.map(k => part(nameOf(k), k))];
  const single = (g: number, i: number) => { const kind = next[g]![i]!.kind; return [groups[g]!, next[g]!].every(list => list.filter(s => s.kind === kind).length === 1); };
  return { single, olds, models, shapes, tags: after.map(a => a.spots.map(s => s.tag)), touched, gone, total: next.flat().length };
}

describe('Wiedererkennen beim zweiten Import', () => {
  for (const style of [{ ids: 'fortlaufend', names: 'einzeln' }, { ids: 'fortlaufend', names: 'gleich' }, { ids: 'fest', names: 'gleich' }, { ids: 'keine', names: 'gleich' }] satisfies Style[])
    it(`5 % geänderte Einbauorte: Unverändertes bleibt, nichts Falsches gilt als sicher (Kennung ${style.ids}, Namen ${style.names})`, () => {
      for (let seed = 1; seed <= 12; seed++) {
        const v = twoVersions(seed, style), result = match(v.models, v.shapes, 0, 1, v.olds);
        let lost = 0, wrong = 0, open = 0;
        v.tags.forEach((tags, g) => tags.forEach((tag, i) => {
          const p = result.positions[1 + g]![i]!;
          if (!v.touched.has(tag) && (p.uid !== tag || !sure(p.confidence))) lost++;
          // Ein Modell, das vorher und nachher genau einmal vorkommt, ist derselbe Einbauort, egal wie er entstanden ist
          if (p.uid !== null && p.uid !== tag && sure(p.confidence) && !v.single(g, i)) wrong++;
          if (!sure(p.confidence)) open++;
        }));
        expect({ seed, lost, wrong }).toEqual({ seed, lost: 0, wrong: 0 });
        expect(open).toBeLessThan(40);
        // Jeder bisherige Einbauort taucht genau einmal auf: wiedererkannt oder als entfallen
        const uids = [...result.positions.flat().flatMap(p => p.uid ?? []), ...result.removed.map(r => r.position.uid)];
        expect(new Set(uids).size).toBe(uids.length);
        expect(uids).toHaveLength(1010);
      }
    });

  it('dieselbe Datei noch einmal ändert nichts', () => {
    const v = twoVersions(3, { ids: 'fortlaufend', names: 'einzeln' }), again = match(v.olds.map(o => ({ name: o.name, number: '', shape: o.shape ? v.shapes.indexOf(o.shape) : -1, children: o.positions.map(p => child(v.olds.findIndex(x => x.design === p.design), p.name, p.transform, p.source ?? '')) })), v.shapes, 0, 1, v.olds);
    expect(again.models.filter(m => m.changed || m.design === null)).toEqual([]);
    expect(again.positions.flat().filter(p => p.change !== 'same')).toEqual([]);
    expect(again.removed).toEqual([]);
  });

  it('erkennt ein überarbeitetes Teil am Namen, ein umbenanntes nur mit Rückfrage', () => {
    const shapes = [shape('a', 10), shape('a neu', 11), shape('b', 20), shape('c', 300)], top = old(1, 'Anlage', null, { kind: 'assembly', positions: [spot('u1', 2, 'Hebel:1', at(1)), spot('u2', 3, 'Bolzen:1', at(2)), spot('u3', 4, 'Rad:1', at(3))] });
    const olds = [top, old(2, 'Hebel', shapes[0]!), old(3, 'Bolzen', shapes[2]!), old(4, 'Rad', shapes[0]!)];
    const { models, positions } = match([{ name: 'Anlage', number: '', shape: -1, children: [child(1, 'Hebel:1', at(1)), child(2, 'Achse:1', at(2)), child(3, 'Rad:1', at(3))] }, part('Hebel', 1), part('Achse', 2), part('Rad', 3)], shapes, 0, 1, olds);
    expect(models.map(m => [m.design, sure(m.confidence), m.changed])).toEqual([[1, true, true], [2, true, true], [3, false, true], [4, false, true]]);
    expect(positions[0]!.map(p => p.uid)).toEqual(['u1', 'u2', 'u3']);
  });

  it('hält automatisch vergebene Namen nicht für Beweise', () => {
    const shapes = [shape('a', 10), shape('b', 11)], olds = [old(1, 'Anlage', null, { kind: 'assembly', positions: [spot('u1', 2, 'Solid1', at(1))] }), old(2, 'Solid1', shapes[0]!)];
    expect(sure(match([{ name: 'Anlage', number: '', shape: -1, children: [child(1, 'Solid1', at(1))] }, part('Solid1', 1)], shapes, 0, 1, olds).models[1]!.confidence)).toBe(false);
  });

  it('findet Teile über ihre Nummer: eigenes Feld, Produktnummer oder Name', () => {
    expect(numbersIn({ name: '100410 Zwischenwelle', number: '' })).toContain('100410');
    const shapes = [shape('a'), shape('b', 12)], olds = [old(1, 'Anlage', null, { kind: 'assembly', positions: [spot('u1', 2, 'Welle:1', at(0)), spot('u2', 3, 'Deckel:1', at(0))] }), old(2, 'Welle', null, { numbers: ['M-2', '100410'] }), old(3, 'Deckel', null, { numbers: ['M-3', '100214'] })];
    const { models, positions } = match([{ name: 'Export', number: '', shape: -1, children: [child(1, 'Shaft:1', at(5)), child(2, 'Cover:1', at(7))] }, part('Shaft', 0, { partNumber: '100410' }), part('100214 Cover', 1)], shapes, 0, 1, olds);
    expect(models.map(m => [m.design, sure(m.confidence)])).toEqual([[1, true], [2, true], [3, true]]);
    expect(positions[0]!.map(p => [p.uid, sure(p.confidence)])).toEqual([['u1', true], ['u2', true]]);
  });

  it('ordnet eine von Hand angelegte Baugruppe ohne Lagen zu, auch bei mehreren gleichen Teilen', () => {
    const shapes = [shape('a'), shape('b', 12)], positions = [1, 2, 3, 4].map(n => spot(`s${n}`, 2, `Schraube:${n}`, at(0))), olds = [old(1, 'Vorrichtung', null, { kind: 'assembly', positions: [...positions, spot('p1', 3, 'Platte:1', at(0))] }), old(2, 'Schraube', null), old(3, 'Platte', null)];
    const file = (n: number): RawModel[] => [{ name: 'Vorrichtung', number: '', shape: -1, children: [...Array.from({ length: n }, (_, i) => child(1, `Schraube.00${i}`, at(10 * i + 5, 3))), child(2, 'Platte', at(0))] }, part('Schraube', 0), part('Platte', 1)];
    const four = match(file(4), shapes, 0, 1, olds), six = match(file(6), shapes, 0, 1, olds), two = match(file(2), shapes, 0, 1, olds);
    expect(four.positions[0]!.map(p => [p.uid, sure(p.confidence)])).toEqual([['s1', true], ['s2', true], ['s3', true], ['s4', true], ['p1', true]]);
    expect(six.positions[0]!.map(p => p.uid)).toEqual(['s1', 's2', 's3', 's4', null, null, 'p1']);
    expect(two.positions[0]!.map(p => sure(p.confidence))).toEqual([false, false, true]);
    expect(two.removed).toHaveLength(2);
  });

  it('behält die Kennung, wenn ein Teil in eine andere Unterbaugruppe wandert', () => {
    const shapes = [shape('a'), shape('b', 12)], olds = [old(1, 'Anlage', null, { kind: 'assembly', positions: [spot('g1', 2, 'Links', at(0)), spot('g2', 3, 'Rechts', at(100))] }), old(2, 'Links', null, { kind: 'assembly', positions: [spot('x', 4, 'Stift', at(5)), spot('y', 5, 'Klotz', at(9))] }), old(3, 'Rechts', null, { kind: 'assembly', positions: [spot('z', 5, 'Klotz', at(1))] }), old(4, 'Stift', shapes[0]!), old(5, 'Klotz', shapes[1]!)];
    const { positions, removed } = match([{ name: 'Anlage', number: '', shape: -1, children: [child(1, 'Links', at(0)), child(2, 'Rechts', at(100))] }, { name: 'Links', number: '', shape: -1, children: [child(4, 'Klotz', at(9))] }, { name: 'Rechts', number: '', shape: -1, children: [child(4, 'Klotz', at(1)), child(3, 'Stift', at(-95))] }, part('Stift', 0), part('Klotz', 1)], shapes, 0, 1, olds);
    expect(positions[2]![1]).toMatchObject({ uid: 'x', change: 'moved', method: 'location', confidence: .93 });
    expect(removed).toEqual([]);
  });

  it('meldet ein ausgetauschtes Teil an derselben Stelle als unsicher', () => {
    const shapes = [shape('a'), shape('b', 40)], olds = [old(1, 'Anlage', null, { kind: 'assembly', positions: [spot('u1', 2, 'Stift', at(5))] }), old(2, 'Stift', shapes[0]!)];
    const { positions, models } = match([{ name: 'Anlage', number: '', shape: -1, children: [child(1, 'Bolzen', at(5))] }, part('Bolzen', 1)], shapes, 0, 1, olds);
    expect([models[1]!.design, positions[0]![0]]).toEqual([null, { uid: 'u1', change: 'replaced', method: 'location', confidence: .7, previous: 'Stift', reference: false }]);
  });
});
