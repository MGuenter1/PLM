// Stirnradgetriebe SG-200: Teile, Baugruppen und Einbauorte. Frei erfunden.
// Lage und Maße in mm. Wellenachse = X, Z zeigt nach oben. `at` ist relativ zur Baugruppe.
import type { Attrs } from '@plm/contracts';

export type State = 'in_work' | 'in_review' | 'released';
export interface PartDef { nr: string; cls: string; name?: string; revs: string; state: State; area: 'getriebe' | 'normteile' | 'kundenprojekt'; attrs: Attrs; part?: Attrs; unit?: string; shape?: string; kind: 'part' | 'assembly' | 'none'; before?: Attrs }

const own: Attrs = { beschaffung: 'eigenfertigung' }, buy: Attrs = { beschaffung: 'kaufteil' };
const supplier = (n: number, order: string): Attrs => ({ lieferant: `musterlieferant_${String(n).padStart(2, '0')}`, bestellnummer: order, reach: 'konform' });
const make = (nr: string, cls: string, name: string, revs: string, state: State, attrs: Attrs, more: Partial<PartDef> = {}): PartDef => ({ nr, cls, name, revs, state, area: 'getriebe', attrs: { ...own, ...attrs }, part: { reach: 'konform' }, kind: 'part', shape: nr, ...more });
const purchase = (nr: string, cls: string, name: string | undefined, attrs: Attrs, part: Attrs, more: Partial<PartDef> = {}): PartDef => ({ nr, cls, ...(name && { name }), revs: 'A', state: 'released', area: 'normteile', attrs: { ...buy, ...attrs }, part, kind: 'part', shape: nr, ...more });
const assembly = (nr: string, name: string, revs: string, state: State, attrs: Attrs = {}): PartDef => ({ nr, cls: 'baugruppe', name, revs, state, area: 'getriebe', attrs: { ...own, ...attrs }, kind: 'assembly' });

export const PARTS: PartDef[] = [
  assembly('100100', 'Stirnradgetriebe SG-200', 'AB', 'in_work', { uebersetzung: 8.55, nenndrehmoment: 200, drehzahl: 1450, schutzart: 'ip65', einsatztemperatur: { min: -20, max: 80 }, bemerkung: 'Zweistufig, Achsabstand 80 und 100 mm' }),
  { ...assembly('100110', 'Stirnradgetriebe SG-200, Ausführung Nord', 'A', 'in_work'), kind: 'none' },
  assembly('100200', 'Gehäuse, montiert', 'ABCD', 'in_review'), assembly('100300', 'Antriebswelle, montiert', 'ABC', 'in_work'), assembly('100400', 'Zwischenwelle, montiert', 'AB', 'in_work'), assembly('100500', 'Abtriebswelle, montiert', 'ABCD', 'in_work'),
  make('100210', 'gussteil', 'Gehäuseunterteil', 'ABC', 'released', { werkstoff: 'en_gjl_250', masse: 12.5, oberflaeche: 'lackiert', schichtdicke: 80, laenge: 375, breite: 186, hoehe: 114 }),
  make('100211', 'gussteil', 'Gehäuseoberteil', 'ABCD', 'in_review', { werkstoff: 'en_gjl_250', masse: 7.8, oberflaeche: 'lackiert', schichtdicke: 80, laenge: 375, breite: 150, hoehe: 95 }),
  purchase('100212', 'zylinderschraube', undefined, { norm: 'iso_4762', gewinde: 'm10', laenge: 40, festigkeitsklasse: '8_8', oberflaeche: 'zinklamelle', werkstoff: 'stahl', masse: .034 }, supplier(1, 'ZS-1040')),
  purchase('100213', 'stift', 'Zylinderstift ISO 8734 8×30', { norm: 'iso_8734', durchmesser: 8, laenge: 30, werkstoff: '100cr6', masse: .012 }, supplier(1, 'ST-0830')),
  make('100214', 'blechteil', 'Schaudeckel', 'AB', 'released', { werkstoff: 's235jr', masse: .35, blechdicke: 6, laenge: 90, breite: 84, oberflaeche: 'pulverbeschichtet', schichtdicke: 60 }),
  purchase('100215', 'zylinderschraube', undefined, { norm: 'iso_4762', gewinde: 'm5', laenge: 16, festigkeitsklasse: '8_8', oberflaeche: 'zinklamelle', werkstoff: 'stahl', masse: .004 }, supplier(1, 'ZS-0516')),
  purchase('100216', 'normteil', 'Ölablassschraube G3/8', { norm: 'din_908', gewinde: 'g3_8', werkstoff: 'stahl', masse: .04 }, supplier(2, 'OA-38')),
  purchase('100217', 'normteil', 'Ringschraube DIN 580 M10', { norm: 'din_580', werkstoff: 'c15e', masse: .11 }, supplier(2, 'RS-10')),
  make('100310', 'drehteil', 'Ritzelwelle', 'AB', 'released', { werkstoff: '42crmo4', masse: 1.08, durchmesser: 44, laenge: 226, waermebehandlung: 'verguetet', haerte: { min: 28, max: 32 } }),
  purchase('100311', 'lager', 'Rillenkugellager 6205', { norm: 'din_625', innendurchmesser: 25, aussendurchmesser: 52, breite: 15, tragzahl: 14, abdichtung: 'offen', werkstoff: '100cr6', masse: .13, einsatztemperatur: { min: -30, max: 120 } }, supplier(3, '6205')),
  purchase('100312', 'dichtung', undefined, { norm: 'iso_6194', dichtungsbauform: 'radialwellendichtring', innendurchmesser: 25, aussendurchmesser: 40, breite: 7, werkstoff: 'nbr', masse: .015, einsatztemperatur: { min: -30, max: 100 } }, supplier(4, 'WD-25-40')),
  make('100313', 'drehteil', 'Lagerdeckel offen, Ø 52', 'A', 'released', { werkstoff: 's235jr', masse: .15, durchmesser: 68, laenge: 8, innendurchmesser: 28 }),
  make('100314', 'drehteil', 'Lagerdeckel geschlossen, Ø 52', 'A', 'released', { werkstoff: 's235jr', masse: .17, durchmesser: 68, laenge: 8 }),
  purchase('100315', 'stift', 'Passfeder DIN 6885 6×6×32', { norm: 'din_6885', breite: 6, hoehe: 6, laenge: 32, werkstoff: 'c45_c', masse: .009 }, supplier(1, 'PF-6632')),
  make('100410', 'drehteil', 'Zwischenwelle', 'AB', 'in_work', { werkstoff: '42crmo4', durchmesser: 36, laenge: 152, waermebehandlung: 'verguetet', haerte: { min: 28, max: 32 } }, { before: { masse: 1.1 } }),
  make('100411', 'zahnrad', 'Zahnrad z54', 'ABC', 'in_work', { werkstoff: '16mncr5', zaehnezahl: 54, modul: 2.25, schraegungswinkel: 0, verzahnungsqualitaet: 'din_7', breite: 30, innendurchmesser: 36, masse: 1.75, waermebehandlung: 'einsatzgehaertet' }, { before: { breite: 28, masse: 1.62, haerte: { min: 58, max: 62 }, haertetiefe: .6 } }),
  make('100412', 'zahnrad', 'Ritzel z20', 'AB', 'in_review', { werkstoff: '16mncr5', zaehnezahl: 20, modul: 2.6, schraegungswinkel: 0, verzahnungsqualitaet: 'din_6', breite: 42, innendurchmesser: 36, masse: .32, waermebehandlung: 'einsatzgehaertet', haerte: { min: 58, max: 62 }, haertetiefe: .6 }),
  purchase('100413', 'lager', 'Rillenkugellager 6306', { norm: 'din_625', innendurchmesser: 30, aussendurchmesser: 72, breite: 19, tragzahl: 28.1, abdichtung: 'offen', werkstoff: '100cr6', masse: .35, einsatztemperatur: { min: -30, max: 120 } }, supplier(3, '6306')),
  make('100414', 'drehteil', 'Lagerdeckel geschlossen, Ø 72', 'A', 'released', { werkstoff: 's235jr', masse: .28, durchmesser: 88, laenge: 8 }),
  purchase('100416', 'lager', 'Rillenkugellager 6306-2RS', { norm: 'din_625', innendurchmesser: 30, aussendurchmesser: 72, breite: 19, tragzahl: 28.1, abdichtung: '2rs', werkstoff: '100cr6', masse: .36, einsatztemperatur: { min: -20, max: 110 } }, supplier(3, '6306-2RS'), { kind: 'none' }),
  purchase('100417', 'normteil', 'Sicherungsring DIN 471 – 30', { norm: 'din_471', werkstoff: 'stahl', masse: .004 }, supplier(1, 'SR-30'), { kind: 'none' }),
  make('100510', 'drehteil', 'Abtriebswelle', 'ABC', 'released', { werkstoff: '42crmo4', masse: 2.64, durchmesser: 48, laenge: 244, waermebehandlung: 'verguetet', haerte: { min: 28, max: 32 } }),
  make('100511', 'zahnrad', 'Zahnrad z57', 'AB', 'released', { werkstoff: '16mncr5', zaehnezahl: 57, modul: 2.6, schraegungswinkel: 0, verzahnungsqualitaet: 'din_7', breite: 38, innendurchmesser: 48, masse: 3.4, waermebehandlung: 'einsatzgehaertet', haerte: { min: 58, max: 62 }, haertetiefe: .7 }),
  purchase('100512', 'lager', 'Rillenkugellager 6308', { norm: 'din_625', innendurchmesser: 40, aussendurchmesser: 90, breite: 23, tragzahl: 42.3, abdichtung: 'offen', werkstoff: '100cr6', masse: .63, einsatztemperatur: { min: -30, max: 120 } }, supplier(3, '6308')),
  purchase('100513', 'dichtung', undefined, { norm: 'iso_6194', dichtungsbauform: 'radialwellendichtring', innendurchmesser: 40, aussendurchmesser: 62, breite: 7, werkstoff: 'nbr', masse: .03, einsatztemperatur: { min: -30, max: 100 } }, supplier(4, 'WD-40-62')),
  make('100514', 'drehteil', 'Lagerdeckel offen, Ø 90', 'A', 'released', { werkstoff: 's235jr', masse: .37, durchmesser: 106, laenge: 8, innendurchmesser: 44 }),
  make('100515', 'drehteil', 'Lagerdeckel geschlossen, Ø 90', 'AB', 'in_work', { werkstoff: 's235jr', masse: .39, durchmesser: 106, laenge: 8 }),
  purchase('100516', 'stift', 'Passfeder DIN 6885 10×8×50', { norm: 'din_6885', breite: 10, hoehe: 8, laenge: 50, werkstoff: 'c45_c', masse: .03 }, supplier(1, 'PF-10850')),
  purchase('100601', 'betriebsstoff', 'Getriebeöl CLP 220', { werkstoff: 'mineraloel', viskositaet: 'iso_vg_220', dichte: .89, einsatztemperatur: { min: -10, max: 100 } }, supplier(5, 'CLP-220'), { kind: 'none', unit: 'l' }),
  purchase('100602', 'betriebsstoff', 'Flächendichtmittel', { werkstoff: 'anaerober_klebstoff', dichte: 1.1, einsatztemperatur: { min: -50, max: 150 } }, supplier(5, 'FD-50'), { kind: 'none', unit: 'l' }),
  purchase('100603', 'kaufteil', 'Typenschild', { werkstoff: 'aluminium', masse: .01, laenge: 80, breite: 40 }, supplier(6, 'TS-SG200'), { kind: 'none', revs: 'AB' }),
  make('100700', 'fraesteil', 'Anschlussflansch Nord', 'A', 'in_work', { werkstoff: 'en_aw_7075', laenge: 160, breite: 160, hoehe: 25 }, { area: 'kundenprojekt', kind: 'none' }),
];

/** Baugruppen im 3D-Modell. Ohne `part` ist es reine Gliederung, mit `reference` nur Umgebung. */
export const GROUPS = [
  { key: '100200', part: '100200', at: [0, 0, 0] }, { key: '100300', part: '100300', at: [0, 90, 0] }, { key: '100400', part: '100400', at: [0, 10, 0] }, { key: '100500', part: '100500', at: [0, -90, 0] },
  { key: 'trennfuge', name: 'Verschraubung Trennfuge', parent: '100200', at: [0, 0, 12] }, { key: 'umgebung', name: 'Einbauumgebung', reference: true, at: [0, 0, 0] },
] as const satisfies readonly { key: string; part?: string; name?: string; parent?: string; reference?: boolean; at: readonly [number, number, number] }[];
export type GroupKey = (typeof GROUPS)[number]['key'];

/** Ein verbautes Exemplar. `turn` dreht um die Achsen X, dann Y, dann Z, in Grad. */
export interface Place { group: GroupKey; nr: string; n: number; at: [number, number, number]; turn: [number, number, number] }
export const ENVIRONMENT = { nr: '100901', name: 'Motor-Bauraum' };
export const PLACES: Place[] = [];
const put = (group: GroupKey, nr: string, at: [number, number, number], turn: [number, number, number] = [0, 0, 0]) => PLACES.push({ group, nr, n: PLACES.filter(p => p.group === group && p.nr === nr).length + 1, at, turn });
{
  put('100200', '100210', [0, 0, 0]); put('100200', '100211', [0, 0, 0]);
  for (const y of [153, -198]) for (const x of [-57, -19, 19, 57]) put('trennfuge', '100212', [x, y, 0]);
  put('100200', '100213', [38, 153, 0]); put('100200', '100213', [-38, -198, 0]); put('100200', '100214', [0, -102, 95]);
  for (const x of [-38, 0, 38]) for (const y of [-66, -138]) put('100200', '100215', [x, y, 101]);
  put('100200', '100216', [30, -187, -80]); put('100200', '100217', [0, -38, 91]);
  const covers = (group: GroupKey, r: number, left: string, right: string) => ([[-1, left], [1, right]] as const).forEach(([side, nr]) => {
    put(group, nr, [side * 79, 0, 0]);
    // Deckelschrauben liegen waagrecht, der Kopf zeigt nach außen
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * Math.PI / 2; put(group, '100215', [side * 83, -Math.sin(a) * (r + 3), Math.cos(a) * (r + 3)], [0, side * 90, 0]); }
  });
  const pair = (group: GroupKey, nr: string) => [-1, 1].forEach(side => put(group, nr, [side * 65, 0, 0]));
  put('100300', '100310', [0, 0, 0]); pair('100300', '100311'); put('100300', '100312', [-78, 0, 0]); covers('100300', 26, '100313', '100314'); put('100300', '100315', [-124, 0, 9]);
  put('100400', '100410', [0, 0, 0]); put('100400', '100411', [-30, 0, 0], [180 / 54, 0, 0]); put('100400', '100412', [24, 0, 0]); pair('100400', '100413'); covers('100400', 36, '100414', '100414'); put('100400', '100315', [-30, 0, 17]);
  put('100500', '100510', [0, 0, 0]); put('100500', '100511', [24, 0, 0], [180 / 57, 0, 0]); pair('100500', '100512'); put('100500', '100513', [78, 0, 0]); covers('100500', 45, '100515', '100514'); put('100500', '100516', [132, 0, 15]); put('100500', '100516', [24, 0, 23]);
  put('umgebung', ENVIRONMENT.nr, [-222, 90, 0]);
}

/** Positionen, die es nur in der EBOM gibt */
export const WITHOUT_GEOMETRY = [{ asm: '100200', nr: '100601', quantity: 2.4, unit: 'l' }, { asm: '100200', nr: '100602', quantity: .05, unit: 'l' }, { asm: '100200', nr: '100603', quantity: 1, unit: 'Stk' }];

/** Fünf absichtliche Abweichungen zwischen Design-BOM und EBOM, jede Art mindestens einmal. Sie betreffen nur Revisionen in Arbeit. */
export const DEVIATIONS = [
  { asm: '100300', deviation: 'quantity', nr: '100215', design: 8, ebom: 6, why: 'Zwei Deckelschrauben kamen im 3D-Modell hinzu' },
  { asm: '100400', deviation: 'only_design', nr: '100315', design: 1, ebom: 0, why: 'Die Passfeder fehlt in der EBOM' },
  { asm: '100400', deviation: 'other_part', nr: '100413', ebomNr: '100416', design: 2, ebom: 2, why: 'Im 3D-Modell sitzt das offene Lager, in der EBOM das abgedichtete' },
  { asm: '100400', deviation: 'only_ebom', nr: '100417', design: 0, ebom: 1, why: 'Der Sicherungsring steht in der EBOM, fehlt aber im 3D-Modell' },
  { asm: '100500', deviation: 'quantity', nr: '100516', design: 2, ebom: 1, why: 'Eine zweite Passfeder kam im 3D-Modell hinzu' },
] as const;

const PAINT = ['100210', '100211'], BLACK = ['100212', '100215', '100216'], RUBBER = ['100312', '100513'], BRASS = ['100315', '100516'];
/** Farbe im 3D-Modell, abgeleitet vom Werkstoff und der Oberfläche */
export const colorOf = (nr: string): string => PAINT.includes(nr) ? '#7f9bb8' : BLACK.includes(nr) ? '#565b63' : RUBBER.includes(nr) ? '#3a3d42' : BRASS.includes(nr) ? '#c79a4b' : nr === ENVIRONMENT.nr ? '#a9afb8' : '#c6ccd4';
