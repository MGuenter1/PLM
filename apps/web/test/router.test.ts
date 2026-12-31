import { expect, test } from 'vitest';
import { forTest } from '../src/router.ts';

const { encode, decode, parse, print } = forTest;
test('Adressen überstehen den Weg durch ein Artifact, das nur Buchstaben, Ziffern und Bindestriche durchlässt', () => {
  expect(encode('bauteile/17')).toBe('bauteile-17');
  for (const text of ['', 'bauteile', 'bauteile/17?rev=4', 'bauteile?q=Welle%20Ø%2030&klasse=drehteil', 'verwaltung/klassen/en-aw', 'struktur/17?ansicht=released']) {
    const hash = encode(text);
    expect(hash).toMatch(/^[A-Za-z0-9-]*$/);
    expect(decode(hash)).toBe(text);
  }
});
test('Eine Ansicht bleibt beim Schreiben und Lesen gleich, leere Angaben fallen weg', () => {
  const place = { path: ['bauteile', 'a/b'], query: { q: 'Ø 30 & mehr', status: 'in_arbeit' } };
  expect(parse(print(place))).toEqual(place);
  expect(print({ path: ['bauteile'], query: { q: '' } })).toBe('bauteile');
});
test('Unsinnige Adressen führen nicht zum Absturz', () => {
  for (const text of ['x-', 'x-zz', '%E0%A4%A', '///', 'x-ff']) expect(() => parse(decode(text))).not.toThrow();
});
