import { describe, expect, it } from 'vitest';
import { expression, scopeOf } from '@plm/core';
import type { AttrValue } from '@plm/contracts';

const { parse, evaluate, references, check, roundTo, ExpressionError } = expression;
const values: Record<string, AttrValue> = { volumen: 250, dichte: 7.85, laenge: 40, werkstoff: 'c45', nachweise: ['ce', 'atex'], gehaertet: true, temperatur: { min: -20, max: 80 } };
const run = (text: string) => evaluate(parse(text), scopeOf(values));
const fails = (text: string) => { try { parse(text); } catch (e) { if (e instanceof ExpressionError) return e.at; throw e; } return 'gültig'; };

describe('Ausdruckssprache', () => {
  it.each<[string, unknown]>([
    ['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['10 - 4 - 3', 3], ['100 / 10 / 5', 2], ['-laenge + 50', 10], ['2 * -3', -6], ['- 2 * 3', -6],
    ['volumen * dichte / 1000', 1.9625], ['round(volumen * dichte / 1000, 2)', 1.96], ['round(1.005, 2)', 1.01], ['round(-2.5)', -3], ['round(12.5)', 13],
    ["werkstoff = 'c45' and laenge >= 40", true], ["not werkstoff = 'c45'", false], ["werkstoff != 'c45' or gehaertet", true], ['not gehaertet or laenge > 10 and laenge < 100', true],
    ["nachweise = 'atex'", true], ["nachweise = 'ul'", false], ["nachweise != 'ul'", true], ["if(laenge > 100, 'lang', 'kurz')", 'kurz'], ['min(3, laenge, 7)', 3], ['max(3, fehlt, 7)', 7],
    ["concat('M', 8, '×', laenge)", 'M8×40'], ["'it\\'s'", "it's"], ['1.5 == 1.5', true], ['1 <> 2', true], ['LAENGE', 40],
  ])('rechnet %s', (text, result) => expect(run(text)).toEqual(result));

  it('behandelt fehlende Werte nachvollziehbar', () => {
    expect(run('fehlt * 2')).toBeNull();
    expect(run('fehlt = null')).toBe(true);
    expect(run("fehlt != 'x'")).toBe(true);
    expect(run('fehlt < 5')).toBe(false);
    expect(run('not fehlt')).toBe(true);
    expect(run('laenge / 0')).toBeNull();
    expect(run("werkstoff + 1")).toBeNull();
    expect(run('min(fehlt)')).toBeNull();
    expect(run("concat('a', fehlt, 'b')")).toBe('ab');
  });
  it('nennt die Stelle eines Fehlers', () => {
    expect(fails('1 + ')).toBe(4);
    expect(fails('laenge ; 1')).toBe(7);
    expect(fails('(1 + 2')).toBe(6);
    expect(fails('summe(1)')).toBe(0);
    expect(fails('round()')).toBe(0);
    expect(fails('1 < 2 < 3')).toBe(6);
    expect(fails('laenge breite')).toBe(7);
    expect(fails('and 1')).toBe(0);
    expect(fails('')).toBe(0);
    expect(fails("'offen")).toBe(0);
  });
  it('führt nie Code aus und lässt sich nicht überlasten', () => {
    expect(run('constructor')).toBeNull();
    expect(fails('constructor(1)')).toBe(0);
    expect(typeof fails('('.repeat(500))).toBe('number');
    expect(typeof fails('1+'.repeat(1200) + '1')).toBe('number');
  });
  it('findet gelesene Attribute', () => expect([...references(parse("if(a > 1, concat(b, 'x'), -c)"))]).toEqual(['a', 'b', 'c']));
  it('prüft Typen vor dem Veröffentlichen', () => {
    const type = (key: string) => ({ laenge: 'number', werkstoff: 'text', gehaertet: 'boolean' } as const)[key as 'laenge'];
    const bad = (text: string) => { try { check(parse(text), type); return null; } catch (e) { return (e as Error).message; } };
    expect(check(parse('laenge * 2 > 5 and gehaertet'), type)).toBe('boolean');
    expect(check(parse("if(gehaertet, 'a', null)"), type)).toBe('text');
    expect(bad('breite * 2')).toContain('breite');
    expect(bad('werkstoff * 2')).toContain('Zahl');
    expect(bad('laenge and gehaertet')).toContain('Bedingung');
    expect(bad("laenge = 'x'")).toContain('vergleichen');
  });
  it('rundet ohne Gleitkommafehler', () => { expect(roundTo(1.255, 2)).toBe(1.26); expect(roundTo(1e21, 2)).toBe(1e21); expect(roundTo(1.23e-7, 3)).toBe(0); expect(roundTo(-1.005, 2)).toBe(-1.01); });
});
