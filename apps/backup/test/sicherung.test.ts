// Was gesichert ist, was man zum Zurückholen braucht und was weg darf: reine Rechnung, ohne Datenbank
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFiles, copyAll, dropFiles } from '../src/files.ts';
import { parseTarget, planDrop, planRestore, ranges, walName, type Line } from '../src/repository.ts';

const day = (n: number, hour = 1) => new Date(Date.UTC(2027, 0, n, hour)).toISOString(), full = (n: number) => ({ dir: `voll-${n}`, startedAt: day(n), finishedAt: day(n, 2), bytes: 1, firstWal: walName(1, `${n}/0`) });
const line = (name: string, fulls: number[], until: string, more: Partial<Line> = {}): Line => ({ dir: name, systemId: 'x', timeline: 1, startedAt: day(fulls[0]!), until, closed: false, fulls: fulls.map(full), points: [], ...more });
const at = (n: number, hour: number) => ({ kind: 'time' as const, at: new Date(day(n, hour)) });

describe('Zurückholen', () => {
  const lines = [line('a', [1, 2, 3], day(4, 12), { closed: true, points: [{ name: 'vor-neu', at: day(2, 5) }] }), line('b', [5, 6], day(7, 12))];
  it('nimmt die letzte Vollsicherung vor dem Zeitpunkt', () => {
    expect(planRestore(lines, at(2, 12))).toMatchObject({ line: { dir: 'a' }, full: { dir: 'voll-2' } });
    expect(planRestore(lines, at(2, 1))).toMatchObject({ full: { dir: 'voll-1' } });   // während der zweiten Vollsicherung
    expect(planRestore(lines, at(7, 3))).toMatchObject({ line: { dir: 'b' }, full: { dir: 'voll-6' } });
    expect(planRestore(lines, { kind: 'latest' })).toMatchObject({ line: { dir: 'b' }, full: { dir: 'voll-6' } });
    expect(planRestore(lines, { kind: 'point', name: 'vor-neu' })).toMatchObject({ full: { dir: 'voll-2' } });
  });
  it('sagt bei einer Lücke, was möglich ist', () => {
    for (const t of [at(1, 1), at(4, 20), at(8, 1)]) expect(() => planRestore(lines, t)).toThrow(/nicht gesichert\. Möglich ist: .+ bis .+, .+ bis /);
    expect(() => planRestore([], { kind: 'latest' })).toThrow('noch keine');
    expect(() => planRestore(lines, { kind: 'point', name: 'x' })).toThrow('gibt es nicht');
    expect(ranges(lines)).toEqual([{ from: day(1, 2), to: day(4, 12) }, { from: day(5, 2), to: day(7, 12) }]);
  });
  it('bevorzugt den Stand, mit dem nach einer Wiederherstellung weitergearbeitet wurde', () => {
    const overlap = [line('alt', [1], day(9)), line('neu', [3], day(8))];
    expect(planRestore(overlap, at(5, 1)).line.dir).toBe('neu');
    expect(planRestore(overlap, at(2, 5)).line.dir).toBe('alt');
  });
  it('liest Uhrzeiten, wie man sie schreibt, und lehnt Unsinn ab', () => {
    const wanted = new Date(2027, 0, 31, 14, 5);
    for (const text of ['31.01.2027 14:05', '2027-01-31 14:05', '2027-01-31T14:05:00']) expect(parseTarget(text)).toEqual({ kind: 'time', at: wanted });
    expect(parseTarget('2027-01-31T14:05:00Z')).toEqual({ kind: 'time', at: new Date('2027-01-31T14:05:00Z') });
    for (const text of ['gestern', '31.13.2027 14:05', '2027-01-31', '']) expect(() => parseTarget(text)).toThrow('keine Uhrzeit');
  });
});

it('wirft nur weg, was für die letzten 30 Tage niemand braucht', () => {
  const now = new Date(Date.UTC(2027, 1, 9, 12)), lines = [line('uralt', [1], day(3), { closed: true }), line('alt', [4, 8, 9, 12], day(39))];   // Grenze: 10. Januar, 12 Uhr
  expect(planDrop(lines, now, 30)).toEqual({ lines: ['uralt'], fulls: ['voll-4', 'voll-8'], wal: [{ dir: join('alt', 'wal'), before: walName(1, '9/0') }] });
  expect(planDrop([line('einzige', [1], day(2), { closed: true })], now, 30)).toMatchObject({ lines: [], fulls: [] });
});
it('rechnet Stellen in Namen um wie PostgreSQL', () => { expect([walName(1, '0/2000028'), walName(2, '1A/FF000000')]).toEqual(['000000010000000000000002', '000000020000001A000000FF']); });

it('kopiert nur unversehrte Dateien und behält Gelöschtes so lange wie die Sicherung', async () => {
  const root = await mkdtemp(join(tmpdir(), 'plm-sicherung-')), [from, to, marks] = ['von', 'nach', 'weg'].map(n => join(root, n)) as [string, string, string];
  const put = async (text: string, content = text) => { const sha = createHash('sha256').update(text).digest('hex'); await mkdir(join(from, sha.slice(0, 2)), { recursive: true }); await writeFile(join(from, sha.slice(0, 2), sha), content); return sha; };
  const [good, broken, none] = [await put('gut'), await put('kaputt', 'KAPUTT'), 'ab'.repeat(32)];
  expect(await copyAll(from, to, [good, broken, none])).toEqual({ copied: 1, there: 0, missing: 1, damaged: 1 });
  expect(await copyAll(from, to, [good])).toMatchObject({ there: 1 });
  expect(await checkFiles(to, [{ sha256: good, size: 3 }, { sha256: none, size: 1 }])).toMatchObject({ missing: 1, damaged: 0 });
  await writeFile(join(to, good.slice(0, 2), good), 'GUT');
  expect(await checkFiles(to, [{ sha256: good, size: 3 }])).toMatchObject({ damaged: 1 });
  const later = (days: number) => new Date(Date.now() + days * 86_400_000);
  expect(await dropFiles(to, marks, new Set(), later(0), 30)).toBe(0);
  expect(await dropFiles(to, marks, new Set(), later(29), 30)).toBe(0);
  expect(await dropFiles(to, marks, new Set(), later(31), 30)).toBe(1);
  expect(existsSync(join(to, good.slice(0, 2), good))).toBe(false);
});
