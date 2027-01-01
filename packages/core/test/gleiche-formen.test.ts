import { describe, expect, it } from 'vitest';
import { combine, commonName, stem } from '../src/design/combine.ts';
import type { RawModel, ShapeResult, Twin } from '../src/design/converted.ts';

const at = (x: number) => [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0];
const shape = (hash: string): ShapeResult => ({ hash, volume: 1, area: 6, centroid: [0, 0, 0], bbox: [0, 0, 0, 1, 1, 1], exact: true });
/** Eine Baugruppe, in der jedes Modell einmal an seinem Ort steht */
const file = (names: string[], twins: (Twin | null)[], more: Partial<RawModel>[] = []) => ({ root: 0, shapes: names.map((_, i) => shape(String(i))), twins, models: [{ name: 'Wagen', number: '', shape: -1, children: names.map((name, i) => ({ model: i + 1, name, id: '', transform: at(100 * i) })) }, ...names.map((name, i): RawModel => ({ name, number: name, shape: i, children: [], ...more[i] }))] });
const like = { shape: 0, at: at(5) };

describe('Gleiche Formen zusammenfassen', () => {
  it('der Name ohne Ort und laufende Nummer entscheidet', () => {
    expect(['Tire_Rear1_L', 'Tire_Front_R', 'TireLeft', 'Rad links', 'Rad 12', 'Scheibe001'].map(stem)).toEqual(['tire', 'tire', 'tire', 'rad', 'rad', 'scheibe']);
    // Festigkeit, Werkstoff, Druckstufe und Teilenummer sind keine laufenden Nummern
    for (const [a, b] of [['Schraube M8x20 8.8', 'Schraube M8x20 10.9'], ['Mutter A2', 'Mutter A4'], ['Flansch PN10', 'Flansch PN16'], ['100411 Zahnrad', '100412 Zahnrad'], ['DIN 912 M8', 'DIN 933 M8']]) expect(stem(a!)).not.toBe(stem(b!));
  });
  it('der gemeinsame Name behält, was alle teilen', () => {
    expect(commonName(['Tire_Rear1_L', 'Tire_Rear1_R'])).toBe('Tire_Rear1');
    expect(commonName(['Tire_Rear1_L', 'Tire_Front_R'])).toBe('Tire');
    expect(commonName(['Deckel (neu)', 'Deckel (neu)'])).toBe('Deckel (neu)');
  });
  it('ein Modell mit allen Einbauorten, jeder an seiner bisherigen Stelle', () => {
    const r = combine(file(['Rad_L', 'Rad_R', 'Kiste'], [null, like, null]), []);
    expect(r.models.map(m => m.name)).toEqual(['Wagen', 'Rad', 'Kiste']);
    expect(r.models[0]!.children.map(c => [c.model, c.name, c.transform[3]])).toEqual([[1, 'Rad_L', 0], [1, 'Rad_R', 105], [2, 'Kiste', 200]]);
    expect(r.members.get(1)).toEqual([{ name: 'Rad_L', places: [{ model: 0, child: 0 }] }, { name: 'Rad_R', places: [{ model: 0, child: 1 }] }]);
  });
  it('bleibt einzeln: anderer Name, andere Farbe, eigene Nummer, schon vorhanden', () => {
    const count = (names: string[], more: Partial<RawModel>[] = [], keep: string[] = []) => combine(file(names, [null, like], more), keep).models.length;
    expect(count(['Rad_L', 'Rad_R'])).toBe(2);
    expect(count(['Rad_L', 'Scheibe_R'])).toBe(3);
    expect(count(['Rad_L', 'Rad_R'], [{ color: '#ff0000' }, { color: '#00ff00' }])).toBe(3);
    expect(count(['Rad_L', 'Rad_R'], [{ number: 'T-1' }, { number: 'T-2' }])).toBe(3);
    expect(count(['Rad_L', 'Rad_R'], [], ['rad_l', 'rad_r'])).toBe(3);
  });
  it('zwei Gruppen mit demselben Namen bleiben unterscheidbar', () => {
    const r = combine(file(['Rad_L', 'Rad_rear_2', 'Rad_R', 'Rad_rear_top_2'], [null, like, null, { shape: 2, at: at(5) }]), []);
    expect(r.models.map(m => m.name)).toEqual(['Wagen', 'Rad_L', 'Rad_R']);
  });
});
