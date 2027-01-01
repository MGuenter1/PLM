// Dieselben Prüfungen laufen über beide Zugänge der Oberfläche: HTTP zum Server und direkt im Browser.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LiveEvent } from '@plm/contracts';
import { until } from '@plm/testdata/testing';
import { adapters, problem, type Setup } from './setup.ts';

describe.each(adapters)('Zugang %s', (_, open) => {
  let s: Setup;
  beforeAll(async () => { s = await open(); });
  afterAll(() => s?.stop());

  it('configGet liefert die Konfiguration der angemeldeten Person', async () => {
    const config = await s.client.call('configGet', { body: {} });
    expect(config).toMatchObject({ release: 1, me: { displayName: 'Alex Berger' } });
    expect(config.classes).toHaveLength(21);
    expect((await (await s.as(s.system.user['dev:leser'])).call('configGet', { body: {} })).me.displayName).toBe('Jo Winter');
  });
  it('partGet liefert das Datenblatt, auch mit Ansichtsregel', async () => {
    const id = s.system.part['100411']!;
    expect(await s.client.call('partGet', { id, body: {} })).toMatchObject({ part: { number: '100411' }, revision: { code: 'C', attrs: { zaehnezahl: 54, modul: 2.25 } } });
    expect((await s.client.call('partGet', { id, rule: 'released', body: {} })).revision.code).toBe('B');
    expect((await s.client.call('partGet', { id, revision: s.system.revision['100411A']!, body: {} })).revision.code).toBe('A');
  });
  it('people nennt allen die Namen zu den Nummern', async () => {
    const people = await (await s.as(s.system.user['dev:leser'])).call('people', { body: {} }), { revision } = await s.client.call('partGet', { id: s.system.part['100411']!, body: {} });
    expect(people.find(p => p.id === revision.createdBy)).toEqual({ id: revision.createdBy, name: 'Kim Lang', active: true });
    expect(people.map(p => p.name)).toEqual([...people.map(p => p.name)].sort((a, b) => a.localeCompare(b, 'de')));
  });
  it('notificationList und notificationRead zeigen jedem nur die eigenen Benachrichtigungen', async () => {
    const list = await s.client.call('notificationList', { body: {} }), other = await s.as(s.system.user['dev:leser']);
    expect(list.map(n => [n.kind, n.readAt !== undefined])).toEqual([['comment', false], ['released', true]]);
    expect(list[0]!.payload).toMatchObject({ text: { de: expect.stringContaining('Zahnrad z54') }, partId: s.system.part['100411'] });
    expect(await other.call('notificationList', { body: {} })).toEqual([]);
    expect((await s.client.call('notificationList', { before: list[0]!.id, limit: 1, body: {} })).map(n => n.id)).toEqual([list[1]!.id]);
    await other.call('notificationRead', { body: { upTo: list[0]!.id } });   // ändert nichts bei anderen
    expect((await s.client.call('notificationList', { body: {} }))[0]!.readAt).toBeUndefined();
    await s.client.call('notificationRead', { body: { upTo: list[0]!.id } });
    expect((await s.client.call('notificationList', { body: {} })).every(n => n.readAt)).toBe(true);
  });
  it('partsQuery filtert und zählt', async () => {
    const out = await s.client.call('partsQuery', { body: { text: 'zahnrad', filters: [], sort: [], columns: ['zaehnezahl'], facets: ['$class'], offset: 0, limit: 10 } });
    expect(out.rows.map(r => [r.number, r.attrs['zaehnezahl']])).toEqual([['100411', 54], ['100511', 57]]);
  });
  it('partsRows, partsMatch und partsValues antworten für dieselben Revisionen', async () => {
    const { revisionIds, truncated } = await s.client.call('partsMatch', { body: { text: 'zahnrad', filters: [] } }), rows = await s.client.call('partsRows', { body: { revisionIds, columns: ['zaehnezahl'] } });
    expect([revisionIds.length, truncated]).toEqual([2, false]);
    expect(rows.map(r => r.revisionId)).toEqual(revisionIds);
    expect((await s.client.call('partsValues', { body: { revisionIds, key: 'zaehnezahl' } })).values).toEqual(rows.map(r => r.attrs['zaehnezahl']));
    expect(await problem(s.client.call('partsMatch', { body: { filters: [{ key: 'gibt_es_nicht', op: 'empty' }] } }))).toMatchObject({ code: 'validation', fields: [{ path: 'filters.0.key' }] });
  });
  it('suggest schlägt beim Tippen Teile vor, die genaue Nummer zuerst', async () => {
    expect((await s.client.call('suggest', { q: '100411', limit: 3, body: {} }))[0]).toMatchObject({ number: '100411' });
    expect((await s.client.call('suggest', { q: 'zahnr', body: {} })).map(r => r.number)).toEqual(expect.arrayContaining(['100411', '100511']));
  });
  it('ebomTree löst eine Baugruppe auf und verschweigt gesperrte', async () => {
    const { revision } = await s.client.call('partGet', { id: s.system.part['100100']!, body: {} }), tree = await s.client.call('ebomTree', { id: revision.id, rule: 'latest', body: {} }), first = await s.client.call('ebomTree', { id: revision.id, depth: 1, body: {} });
    expect(tree.nodes.part.length).toBeGreaterThan(first.nodes.part.length);
    expect(first.nodes.parent.every(p => p === -1)).toBe(true);
    expect(await problem(s.client.call('ebomTree', { id: 999_999, body: {} }))).toMatchObject({ code: 'not_found' });
  });
  it('scene liefert die 3D-Szene, Pakete und Bilder lassen sich lesen', async () => {
    const { part } = await s.client.call('partGet', { id: s.system.part['100100']!, body: {} }), detail = await s.client.call('partGet', { id: part.id, body: {} }), scene = await s.client.call('scene', { id: detail.revision.designs[0]!.designRevisionId, body: {} });
    expect(scene.nodes.parent).toHaveLength(77);
    const coarse = scene.packs.find(p => p.level === 2)!, gear = await s.client.call('partGet', { id: s.system.part['100411']!, body: {} });
    expect(Buffer.from((await s.read(s.client.fileUrl(coarse.sha256))).slice(0, 4)).toString()).toBe('glTF');
    expect(Buffer.from((await s.read(s.client.fileUrl(gear.revision.thumbnail!))).slice(1, 4)).toString()).toBe('PNG');
  });
  it('bearbeitet eine Design-BOM von Hand und nimmt es zurück', async () => {
    const { client } = s, areaId = (await client.call('configGet', { body: {} })).areas[0]!.id, screw = (await client.call('designList', { text: '100215', kind: 'part', limit: 5, body: {} })).rows[0]!;
    const top = await client.call('designCreate', { body: { name: 'Vorrichtung', kind: 'assembly', areaId } }), id = top.latestRevisionId;
    const { version, undo } = await client.call('designEdit', { id, body: { version: 1, ops: [{ op: 'add', designId: screw.id }] } });
    expect((await client.call('scene', { id, body: {} })).nodes.designId).toEqual([top.id, screw.id]);
    await client.call('designEdit', { id, body: { version, ops: undo } });
    expect((await client.call('scene', { id, body: {} })).nodes.designId).toEqual([top.id]);
    expect(await client.call('designReserve', { id: top.id, body: { reserve: true } })).toEqual({ reservedBy: s.system.user['dev:alle'] });
    const linked = await client.call('designParts', { id: top.id, body: { version: top.version, parts: [{ partId: s.system.part['100110']!, role: 'primary' }] } });
    expect(linked).toEqual(await client.call('designGet', { id: top.id, body: {} }));
    expect(linked.parts).toEqual([{ partId: s.system.part['100110'], role: 'primary' }]);
    const { shapes } = await client.call('scene', { id: screw.latestRevisionId, body: {} });
    expect((await client.call('features', { id: shapes[0]!.geometryId, body: {} })).edges.length).toBeGreaterThan(2);
    // Ohne exakte Merkmale kommt ein Fehler, dann misst der Viewer am Netz
    expect(await problem(client.call('features', { id: 999_999, body: {} }))).toMatchObject({ code: 'not_found' });
  });
  it('liest eine 3D-Datei ein: Auftrag, Bericht, Bestätigung, exakte Merkmale', async () => {
    const { client } = s, bytes = new Uint8Array([1, 2, 3]), file = await client.upload(new Blob([bytes]), 'halter.step'), [area] = (await client.call('configGet', { body: {} })).areas;
    const job = await client.call('importStart', { body: { fileId: file.id, areaId: area!.id, createParts: 'propose' } });
    await until(async () => (await client.call('jobGet', { id: job.id, body: {} })).state === 'done');
    const report = await client.call('importReport', { id: job.id, body: {} });
    expect([report.state, report.rows.map(r => [r.name, r.count, r.decision])]).toEqual(['proposed', [['Halter', 1, 'create'], ['Lasche', 2, 'create']]]);
    const done = await client.call('importConfirm', { id: job.id, body: { decisions: [{ rowId: report.rows[1]!.rowId, decision: 'ignore' }] } });
    expect([done.state, Boolean(done.rows[0]!.part), done.rows[1]!.part]).toEqual(['confirmed', true, undefined]);
    const { shapes, nodes } = await client.call('scene', { id: done.designRevisionId, body: {} });
    expect(nodes.name).toEqual(['Halter', 'Lasche:1', 'Lasche:2']);
    expect(await client.call('features', { id: shapes[0]!.geometryId, body: {} })).toEqual({ faces: [], edges: [] });
  });
  it('lädt eine Datei in Teilen hoch und liest sie wieder', async () => {
    const bytes = new Uint8Array(9_500_000).map((_, i) => i * 13 % 253), shares: number[] = [];
    const file = await s.client.upload(new Blob([bytes]), 'Gehäuse, Stand 3.step', share => shares.push(share));
    expect(file).toMatchObject({ name: 'Gehäuse, Stand 3.step', format: 'step', size: bytes.length });
    expect(shares.at(-1)).toBe(1);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
    expect(Buffer.compare(await s.read(s.client.fileUrl(file.sha256)), bytes)).toBe(0);
    // Derselbe Inhalt noch einmal: nichts wird übertragen
    const again: number[] = [], copy = await s.client.upload(new Blob([bytes]), 'Kopie.step', share => again.push(share));
    expect([copy.sha256, again]).toEqual([file.sha256, [1]]);
  });
  it('meldet Fehler in derselben Form', async () => {
    expect(await problem(s.client.call('partGet', { id: 99999, body: {} }))).toMatchObject({ code: 'not_found', status: 404, message: { de: expect.any(String) } });
    expect(await problem(s.client.call('partGet', { id: 0, body: {} }))).toMatchObject({ code: 'validation', status: 422, fields: [{ path: 'id' }] });
    const reader = await s.as(s.system.user['dev:leser']);
    expect(await problem(reader.upload(new Blob(['x']), 'x.stl'))).toMatchObject({ code: 'forbidden', status: 403 });
    expect(await problem(reader.call('draftGet', { body: {} }))).toMatchObject({ code: 'forbidden' });
  });
  it('bricht einen Aufruf auf Wunsch ab', async () => {
    const stop = new AbortController(), run = s.client.call('configGet', { body: {} }, { signal: stop.signal });
    stop.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('meldet Änderungen ohne Neuladen', async () => {
    const events: LiveEvent[] = [], off = s.client.live(e => events.push(e)), id = s.system.part['100411']!;
    // Erst wenn die Verbindung steht, kommt auch etwas an
    await until(async () => { await s.system.db.query('update part_revision set reason = reason where id = $1', [s.system.revision['100411C']]); return events.some(e => e.type === 'parts' && e.partIds.includes(id)); });
    off();
    const seen = events.length;
    await s.system.db.query('update part_revision set reason = reason where id = $1', [s.system.revision['100411C']]);
    await new Promise(done => setTimeout(done, 100));
    expect(events.length).toBe(seen);
  });
});
