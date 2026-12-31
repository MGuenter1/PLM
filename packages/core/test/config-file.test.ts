// Ausgeben, Einlesen und Ergänzen laufen ohne Server, genau so benutzt sie die Verwaltung im Browser.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportConfig, importConfig, lintSnapshot, mergeConfig, type Snapshot } from '@plm/core/config-draft';
import { toProblem } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem, live: Snapshot;
const admin = () => ({ userId: s.user['dev:administration'] });
beforeAll(async () => { s = await startSystem(); live = (await s.app.call('draftGet', { body: {} }, admin())).snapshot; });
afterAll(() => s.stop());

describe('Konfiguration als Datei', () => {
  it('kommt unverändert zurück und lässt sich als Entwurf speichern', async () => {
    const text = exportConfig(live, 1, new Date('2026-12-31T10:00:00Z')), file = importConfig('\uFEFF' + text);
    expect(file).toEqual({ snapshot: live, release: 1, exportedAt: '2026-12-31T10:00:00.000Z' });
    await s.app.call('draftPut', { body: { version: 0, snapshot: file.snapshot } }, admin());
    expect(await s.app.call('draftCheck', { body: {} }, admin())).toEqual({ ok: true, checked: 0, added: 0, changed: 0, retired: 0, findings: [] });
  });
  it('weist Fremdes, Beschädigtes und Neueres mit einem klaren Satz ab', () => {
    const read = (text: string) => { try { importConfig(text); } catch (e) { return toProblem(e, 'x').message.de; } return ''; }, file = JSON.parse(exportConfig(live, 1, new Date())) as Record<string, unknown> & { snapshot: object };
    expect([read('{'), read('null'), read('[]'), read('{"format":"x"}'), read(JSON.stringify({ ...file, version: 2 })), read(JSON.stringify({ ...file, snapshot: { ...file.snapshot, classes: undefined } }))]).toEqual([
      expect.stringMatching(/beschädigt/), ...Array<unknown>(3).fill(expect.stringMatching(/keine Konfiguration dieses Systems/)), expect.stringMatching(/neueren Fassung/), expect.stringMatching(/fehlt ein Teil/)]);
  });
  it('ergänzt den eigenen Stand, statt ihn zu ersetzen', () => {
    const mass = live.attributes.find(a => a.key === 'masse')!, list = live.lists[0]!, empty: Snapshot = { units: [], lists: [], groups: [], attributes: [], classes: [], numberSchemes: [], revisionSchemes: [], states: [], transitions: [] };
    const out = mergeConfig(live, { ...empty, attributes: [{ ...mass, label: { de: 'Gewicht' } }, { ...mass, key: 'neu' }], lists: [{ ...list, items: [{ key: 'zz', label: { de: 'Z' }, sort: 99, active: true }] }] });
    expect(out.attributes).toHaveLength(live.attributes.length + 1);
    expect(out.attributes.find(a => a.key === 'masse')!.label.de).toBe('Gewicht');
    expect(out.lists.find(l => l.key === list.key)!.items.map(i => i.key)).toEqual([...list.items.map(i => i.key), 'zz']);
    expect(mergeConfig(live, empty)).toEqual(live);
    expect(lintSnapshot(out, { live, roles: ['admin'] }).filter(f => f.severity === 'error' && f.code !== 'role')).toEqual([]);
  });
});
