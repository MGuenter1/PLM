// Von Hand geprüfte Beispiele für den Kern des Abgleichs, ohne Datenbank
import { describe, expect, it } from 'vitest';
import { align, type AlignLine } from '../src/bom/align.ts';
import type { Place } from '../src/bom/model.ts';

const NAMES = 'ABCDEFGH';
/** „A A g/B“ = zwei Orte mit A und einer mit B in der Gliederung g. Pfade: 1, 2, g/3. „?“ = Modell ohne Bauteil, „A+B“ = Modell für beide Bauteile */
const model = (text: string): Place[] => text.split(' ').filter(Boolean).map((t, i) => { const [group, part] = t.includes('/') ? t.split('/') as [string, string] : ['', t]; return { path: `${group && `${group}/`}${i + 1}`, name: t, designId: 100 + part.charCodeAt(0), parts: part === '?' ? [] : part.split('+').map(p => NAMES.indexOf(p) + 1) }; });
const line = (findNo: number, part: string, pieces: number | null, o: { at?: string; sub?: string; geometry?: boolean } = {}): AlignLine => ({ uid: `z${findNo}`, findNo, partId: NAMES.indexOf(part) + 1, pieces, substitutes: [...o.sub ?? ''].map(p => NAMES.indexOf(p) + 1), geometryExpected: o.geometry ?? true, paths: o.at?.split(' ') ?? [] });
/** Je Zeile: Abweichung, Position, Teil im Modell, Orte. „*“ = Ort neu zugeordnet */
const run = (lines: AlignLine[], places: string | Place[]) => align(lines, typeof places === 'string' ? model(places) : places).map(r => [r.deviation, r.line?.findNo ?? '-', r.partId === undefined ? '?' : NAMES[r.partId - 1], r.places.map(p => p.path + (r.unassigned.has(p.path) ? '*' : '')).join(' ')].join(' ').trim());

describe('Ableiten', () => {
  it('fasst gleiche Bauteile zusammen, in der Reihenfolge des Modells', () => { expect(run([], 'B A A B C')).toEqual(['only_design - B 1* 4*', 'only_design - A 2* 3*', 'only_design - C 5*']); });
  it('zählt Teile in einer Gliederung zur Baugruppe darüber', () => { expect(run([], 'A g/A g/B')).toEqual(['only_design - A 1* g/2*', 'only_design - B g/3*']); });
  it('nennt Modelle ohne Bauteil je Modell einmal', () => { expect(run([], '? A ?')).toEqual(['only_design - ? 1* 3*', 'only_design - A 2*']); });
  it('hat bei leerem Modell und leerer EBOM nichts zu tun', () => { expect(run([], '')).toEqual([]); });
});

describe('Vergleichen', () => {
  it('findet keine Abweichung, wenn Teile und Mengen stimmen', () => { expect(run([line(10, 'A', 2), line(20, 'B', 1)], 'A B A')).toEqual(['none 10 A 1* 3*', 'none 20 B 2*']); });
  it('neu im Design', () => { expect(run([line(10, 'A', 1, { at: '1' })], 'A B')).toEqual(['none 10 A 1', 'only_design - B 2*']); });
  it('im Design entfallen', () => { expect(run([line(10, 'A', 1), line(20, 'B', 1, { at: '7' })], 'A')).toEqual(['none 10 A 1*', 'only_ebom 20 ?']); });
  it('Position ohne Geometrie fehlt nicht', () => { expect(run([line(10, 'A', 1), line(20, 'C', 2, { geometry: false })], 'A')).toEqual(['none 10 A 1*', 'none 20 ?']); });
  it('Menge weicht ab, in beide Richtungen', () => { expect(run([line(10, 'A', 3), line(20, 'B', 1)], 'A A B B')).toEqual(['quantity 10 A 1* 2*', 'quantity 20 B 3* 4*']); });
});

describe('Anderes Bauteil', () => {
  it('erkennt den Tausch an der Zuordnung', () => { expect(run([line(10, 'B', 2, { at: '1 2' })], 'A A')).toEqual(['other_part 10 A 1 2']); });
  it('ohne Zuordnung sind es zwei Abweichungen', () => { expect(run([line(10, 'B', 2)], 'A A')).toEqual(['only_ebom 10 ?', 'only_design - A 1* 2*']); });
  it('nimmt weitere neue Orte desselben Teils in den Tausch auf', () => { expect(run([line(10, 'B', 2, { at: '1 2' })], 'A A A')).toEqual(['other_part 10 A 1 2 3*']); });
  it('nur einer von drei Orten getauscht: weniger vom alten, eines vom neuen', () => { expect(run([line(10, 'A', 3, { at: '1 2 3' })], 'A A B')).toEqual(['quantity 10 A 1 2', 'only_design - B 3*']); });
  it('zwei verschiedene neue Teile: das häufigere ist der Tausch', () => { expect(run([line(10, 'A', 3, { at: '1 2 3' })], 'B C C')).toEqual(['other_part 10 C 2 3', 'only_design - B 1*']); });
  it('gibt es das neue Teil schon mit freier Menge, gehört der Ort dorthin', () => { expect(run([line(10, 'A', 2, { at: '1 2' }), line(20, 'B', 2, { at: '3' })], 'A B B')).toEqual(['quantity 10 A 1', 'none 20 B 2* 3']); });
});

describe('Gleiche Teile in zwei Positionen', () => {
  it('füllt zuerst die kleinere Nummer, dann die nächste', () => { expect(run([line(20, 'A', 1), line(10, 'A', 2)], 'A A A')).toEqual(['none 20 A 3*', 'none 10 A 1* 2*']); });
  it('hält sich an die gespeicherte Zuordnung', () => { expect(run([line(10, 'A', 2, { at: '1 2' }), line(20, 'A', 1, { at: '3' })], 'A A')).toEqual(['none 10 A 1 2', 'only_ebom 20 ?']); });
  it('verteilt nach einer von Hand geteilten Position neu', () => { expect(run([line(10, 'A', 2, { at: '1 2 3 4 5' }), line(20, 'A', 3)], 'A A A A A')).toEqual(['none 10 A 1 2', 'none 20 A 3* 4* 5*']); });
  it('meldet ein überzähliges Teil nur an einer Stelle', () => { expect(run([line(10, 'A', 2, { at: '1 2' }), line(20, 'A', 1, { at: '3' })], 'A A A A')).toEqual(['quantity 10 A 1 2 4*', 'none 20 A 3']); });
  it('ordnet neue Orte der Position in derselben Gliederung zu', () => { expect(run([line(10, 'A', 1, { at: '1' }), line(20, 'A', 1, { at: 'g/2' })], 'A g/A g/A')).toEqual(['none 10 A 1', 'quantity 20 A g/2 g/3*']); });
});

describe('Alternativteile', () => {
  it('ein Alternativteil im Modell ist keine Abweichung', () => { expect(run([line(10, 'A', 2, { sub: 'B' })], 'A B')).toEqual(['none 10 A 1* 2*']); });
  it('auch wenn dort nur das Alternativteil sitzt', () => { expect(run([line(10, 'A', 1, { sub: 'BC', at: '1' })], 'C')).toEqual(['none 10 C 1']); });
  it('eine eigene Position des Teils geht vor', () => { expect(run([line(10, 'A', 1, { sub: 'B' }), line(20, 'B', 1)], 'A B')).toEqual(['none 10 A 1*', 'none 20 B 2*']); });
  it('ist die eigene Position voll, zählt die freie Menge beim Hauptteil', () => { expect(run([line(10, 'A', 2, { sub: 'B' }), line(20, 'B', 1)], 'A B B')).toEqual(['none 10 A 1* 3*', 'none 20 B 2*']); });
});

describe('Meterware und nach Bedarf', () => {
  it('zählt nur, ob das Teil vorkommt', () => { expect(run([line(10, 'A', null)], 'A A A')).toEqual(['none 10 A 1* 2* 3*']); });
  it('fehlt es im Modell, ist es entfallen', () => { expect(run([line(10, 'A', null), line(20, 'B', 1)], 'B')).toEqual(['only_ebom 10 ?', 'none 20 B 1*']); });
});

describe('Umbau im Modell', () => {
  it('erkennt ein Teil wieder, das in eine Gliederung gewandert ist', () => { const [place] = model('A'); expect(run([line(10, 'A', 1, { at: '1' })], [{ ...place!, path: 'g/1' }])).toEqual(['none 10 A g/1*']); });
  it('erkennt den Tausch auch nach dem Umhängen', () => { const [place] = model('B'); expect(run([line(10, 'A', 1, { at: 'h/1' })], [{ ...place!, path: 'g/1' }])).toEqual(['other_part 10 B g/1*']); });
  it('glaubt der Zuordnung von Hand, solange das Modell kein Bauteil hat', () => { expect(run([line(10, 'A', 1, { at: '1' })], '?')).toEqual(['none 10 A 1']); });
  it('nimmt jedes Bauteil an, zu dem das Modell gehört', () => { expect(run([line(10, 'B', 2)], 'A+B A+B')).toEqual(['none 10 B 1* 2*']); });
});
