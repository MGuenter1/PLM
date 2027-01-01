// Ersatz der Vorschau für STEP und IGES mit occt-import-js. Läuft ohne Python überall.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { asUtf8, FileError, readSimpleCad, type RawFile, type SimpleResult } from '../src/index.ts';

const load = createRequire(import.meta.url)('occt-import-js') as (o: object) => Promise<{ ReadStepFile(b: Uint8Array, o: object): SimpleResult; ReadIgesFile(b: Uint8Array, o: object): SimpleResult }>;
const occt = await load({ print: () => {}, printErr: () => {} }), root = new URL('../../../', import.meta.url), soll = JSON.parse(readFileSync(new URL('apps/converter/test/dateien/soll.json', root), 'utf8')) as Record<string, { name: string; volumes: Record<string, number>; places: [string, number, number, number][] }>;
const read = (path: string): RawFile => {
  const format = path.endsWith('iges') ? 'iges' : 'step', bytes = new Uint8Array(readFileSync(new URL(path, root))), o = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: .001, angularDeflection: .1 };
  return readSimpleCad(format === 'step' ? occt.ReadStepFile(bytes, o) : occt.ReadIgesFile(bytes, o), bytes, format, path.split('/').at(-1)!.split('.')[0]!);
};
it.each(['halter.step', 'rolle.step', 'rolle.iges'])('%s: Anzahl, Namen und Volumen stimmen, Kopien teilen sich eine Form', file => {
  const raw = read(`apps/converter/test/dateien/${file}`), want = soll[file.split('.')[0]!]!, children = raw.models[raw.root]!.children;
  expect(children.map(c => raw.models[c.model]!.name)).toEqual(file === 'rolle.iges' ? ['Achse 1', 'Rad 1', 'Scheibe 1', 'Scheibe 2'] : want.places.map(p => p[0]));
  for (const [i, c] of children.entries()) { const s = raw.shapes[raw.models[c.model]!.shape]!, v = want.volumes[want.places[i]![0]]!; expect(Math.abs(s.volume! / v - 1), raw.models[c.model]!.name).toBeLessThan(.005); }
  expect(raw.shapes).toHaveLength(Object.keys(want.volumes).length);
});
it('liest Umlaute auch nach der Codepage von Windows', () => {
  const old = asUtf8(new Uint8Array(Buffer.from(readFileSync(new URL('apps/converter/test/dateien/halter.step', root), 'utf8'), 'latin1'))), raw = readSimpleCad(occt.ReadStepFile(old, {}), old, 'step', 'halter');
  expect(raw.models.map(m => m.name)).toContain('Bolzen Ø12');
});
it('IGES mit mehreren Körpern in einer Gruppe bleibt ein Teil mit dem richtigen Volumen', () => {
  const raw = read('apps/converter/test/dateien/halter.iges'), m = raw.models[raw.root]!, v = soll['halter']!.volumes;
  expect([m.name, m.children]).toEqual(['Halter', []]);
  expect(Math.abs(raw.shapes[m.shape]!.volume! / (v['Grundplatte']! + 2 * v['Bolzen Ø12']!) - 1)).toBeLessThan(.005);
});
it('liest das Getriebe mit Nummern, auch Lager aus mehreren Körpern als ein Teil', () => {
  const raw = read('packages/testdata/assets/sg200.step'), count = (m: number): number => raw.models[m]!.children.reduce((n, c) => n + 1 + count(c.model), 0);
  expect(raw.models[raw.root]!.name).toBe('Stirnradgetriebe SG-200');
  expect(count(raw.root)).toBe(76);
  expect(raw.models.find(m => m.name.startsWith('Rillenkugellager'))).toMatchObject({ children: [] });
  expect(raw.models.filter(m => !m.number).map(m => m.name)).toEqual(['Verschraubung Trennfuge', 'Einbauumgebung']);
});
it('meldet eine kaputte Datei verständlich', () => {
  const bytes = new Uint8Array([1, 2, 3]);
  expect(() => readSimpleCad(occt.ReadStepFile(bytes, {}), bytes, 'step', 'x')).toThrow(FileError);
});
