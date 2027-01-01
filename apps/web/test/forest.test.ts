import { describe, expect, test } from 'vitest';
import type { EbomTree, Scene } from '@plm/contracts';
import { CLOSED, ebomForest, findPath, followUids, linkStructures, NONE, pathOf, pathsAbove, placesOf, sceneForest, toggled, visibleRows, withParents } from '../src/features/structure/forest.ts';

/** EBOM aus [Oberzeile, Teil] */
const ebom = (rows: [number, number][]): EbomTree => { const ids = [...new Set(rows.map(r => r[1]))]; return { parts: { id: ids }, nodes: { part: rows.map(r => ids.indexOf(r[1])), parent: rows.map(r => r[0]), lineId: rows.map((_, i) => 100 + i) } } as unknown as EbomTree; };
/** Szene aus [Oberknoten, Teil oder null] */
const model = (rows: [number, number | null][], reference: number[] = []): Scene => ({ nodes: { parent: rows.map(r => r[0]), partId: rows.map(r => r[1]), uid: rows.map((_, i) => `u${i}`), reference } }) as unknown as Scene;
// 1 Produkt: Gruppe 2 mit Schraube 9 und Welle 3, dazu Schraube 9 oben
const tree = ebom([[-1, 2], [0, 9], [0, 3], [-1, 9]]), scene = model([[-1, 1], [0, 2], [1, 9], [1, 9], [1, 3], [0, null], [5, 9], [0, 7], [0, 2], [8, 9]], [9]);

describe('Sichtbare Zeilen', () => {
  const list = (r: ReturnType<typeof visibleRows>) => [...r.node.subarray(0, r.count)];
  test('klappen einzeln und alle auf', () => {
    const f = ebomForest(tree), closed = visibleRows(f, CLOSED);
    expect(list(closed)).toEqual([0, 3]);
    expect([...closed.fold.subarray(0, 2)]).toEqual([1, 0]);
    const one = visibleRows(f, toggled(CLOSED, [pathOf(f, 0)]));
    expect(list(one)).toEqual([0, 1, 2, 3]); expect(one.rowOf(3)).toBe(3); expect([...one.level.subarray(0, 4)]).toEqual([1, 2, 2, 1]);
    expect(list(visibleRows(f, { all: true, except: new Set(['100']) }))).toEqual([0, 3]);
    expect(closed.rowOf(1)).toBe(-1);
  });
  test('zeigen beim Filtern die Treffer mit ihren Baugruppen', () => {
    const f = ebomForest(tree), { keep, hits } = withParents(f, n => n === 2);
    expect(hits).toBe(1); expect(list(visibleRows(f, { all: true, except: new Set() }, keep))).toEqual([0, 2]);
  });
  test('im 3D-Modell steht das Produkt selbst nicht in der Liste', () => expect(list(visibleRows(sceneForest(scene), CLOSED))).toEqual([1, 5, 7, 8]));
  test('Pfade führen wieder zum selben Knoten', () => {
    for (const f of [ebomForest(tree), sceneForest(scene)]) for (let n = f.base + 1; n < f.parent.length; n++) expect(findPath(f, pathOf(f, n))).toBe(n);
    expect(findPath(ebomForest(tree), '100.999')).toBe(-1); expect(pathsAbove(ebomForest(tree), 2)).toEqual(['100']);
  });
});

describe('Verbindung zwischen EBOM und 3D-Modell', () => {
  const links = linkStructures(tree, scene);
  test('gleiche Teile in derselben Baugruppe gehören zur selben Zeile, in jedem Exemplar', () => {
    expect(links.places(1)).toEqual([2, 3]); expect(links.places(2)).toEqual([4]); expect(links.places(0)).toEqual([1, 8]); expect(links.places(-1)).toEqual([0]);
  });
  test('reine Gliederung zählt nicht als Ebene, Fremdes und Referenzgeometrie gehören zu keiner Zeile', () => {
    expect(links.places(3)).toEqual([6]); expect(links.ebomOf[7]).toBe(NONE); expect(links.ebomOf[9]).toBe(NONE);
  });
  test('Zeilen des Abgleichs finden ihre Einbauorte über die Kennungen', () => {
    expect(followUids(scene, 0, ['u5', 'u6'])).toBe(6); expect(followUids(scene, 0, ['u6'])).toBe(-1); expect(placesOf(scene, 2, { positionPaths: [['u3'], ['u4']] })).toEqual([3, 4]);
  });
});

test('50.000 Zeilen: Aufklappen in unter 50 ms', () => {
  const rows: [number, number][] = [];
  for (let g = 0; g < 500; g++) { const at = rows.length; rows.push([-1, g + 1]); for (let i = 0; i < 99; i++) rows.push([at, 1000 + i]); }
  const big = ebom(rows), f = ebomForest(big), times: number[] = [];
  for (let i = 0; i < 12; i++) { const start = performance.now(); expect(visibleRows(f, { all: true, except: new Set(i % 2 ? ['100'] : []) }).count).toBe(i % 2 ? 49_901 : 50_000); times.push(performance.now() - start); }
  expect(times.sort((a, b) => a - b)[6]).toBeLessThan(50);
});
