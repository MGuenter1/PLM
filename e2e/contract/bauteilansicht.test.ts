// AP9 über beide Zugänge: gespeicherte Ansichten und Kommentare
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adapters, problem, type Setup } from './setup.ts';

describe.each(adapters)('Ansichten und Kommentare %s', (_, open) => {
  let s: Setup;
  beforeAll(async () => { s = await open(); });
  afterAll(() => s?.stop());

  it('viewSave, viewList und viewDelete', async () => {
    const reader = await s.as(s.system.user['dev:leser']), definition = { filter: '[]', spalten: 'laenge', sort: '' }, base = { target: 'parts' as const, definition }, names = async (client = s.client) => (await client.call('viewList', { target: 'parts', body: {} })).map(v => v.name);
    const own = await s.client.call('viewSave', { body: { ...base, name: ' Schrauben ', shared: 'private' } });
    expect(own).toMatchObject({ name: 'Schrauben', definition, shared: 'private', version: 1 });
    expect(await names()).toEqual(['Schrauben']);
    expect(await names(reader)).toEqual([]);
    expect(await problem(reader.call('viewDelete', { id: own.id, body: {} }))).toMatchObject({ code: 'not_found' });
    const shared = await s.client.call('viewSave', { body: { ...base, id: own.id, version: 1, name: 'Alle Schrauben', shared: 'all' } });
    expect(shared).toMatchObject({ id: own.id, shared: 'all', version: 2 });
    expect(await names(reader)).toEqual(['Alle Schrauben']);
    expect(await s.client.call('viewList', { target: 'structure', body: {} })).toEqual([]);
    expect(await problem(s.client.call('viewSave', { body: { ...base, id: own.id, version: 1, name: 'Zu spät', shared: 'all' } }))).toMatchObject({ code: 'conflict', current: { name: 'Alle Schrauben' } });
    expect(await problem(reader.call('viewSave', { body: { ...base, id: own.id, version: 2, name: 'Fremd', shared: 'private' } }))).toMatchObject({ code: 'forbidden' });
    expect(await problem(reader.call('viewSave', { body: { ...base, name: 'Für alle', shared: 'all' } }))).toMatchObject({ code: 'forbidden' });
    expect(await problem(s.client.call('viewSave', { body: { ...base, name: ' ', shared: 'private' } }))).toMatchObject({ code: 'validation', fields: [{ path: 'name' }] });
    expect(await problem(s.client.call('viewSave', { body: { ...base, name: 'Ohne Bereich', shared: 'area' } }))).toMatchObject({ code: 'validation', fields: [{ path: 'areaId' }] });
    await s.client.call('viewDelete', { id: own.id, body: {} });
    expect(await names()).toEqual([]);
  });

  it('eine Ansicht für einen gesperrten Bereich sieht dort nur, wer ihn sehen darf', async () => {
    const area = (await s.client.call('configGet', { body: {} })).areas.find(a => a.restricted)!, reader = await s.as(s.system.user['dev:getriebe']);
    const view = await s.client.call('viewSave', { body: { target: 'parts', definition: {}, name: 'Kundenprojekt', shared: 'area', areaId: area.id } });
    expect(view.areaId).toBe(area.id);
    expect(await reader.call('viewList', { target: 'parts', body: {} })).toEqual([]);
    await s.client.call('viewDelete', { id: view.id, body: {} });
  });

  it('commentCreate, commentList und commentResolve', async () => {
    const id = s.system.part['100411']!, revisionId = s.system.revision['100411C']!, list = () => s.client.call('commentList', { id, body: {} }), before = (await list()).length;
    const first = await s.client.call('commentCreate', { id, body: { body: ' Breite geprüft? ', revisionId } });
    expect(first).toMatchObject({ partId: id, revisionId, body: 'Breite geprüft?' });
    const answer = await s.client.call('commentCreate', { id, body: { body: 'Ja', parentId: first.id } });
    expect((await s.client.call('commentCreate', { id, body: { body: 'Danke', parentId: answer.id } })).parentId).toBe(first.id);
    expect((await s.client.call('commentResolve', { id: answer.id, body: {} }))).toMatchObject({ id: first.id, resolvedAt: expect.any(String) });
    await s.client.call('commentCreate', { id, body: { body: 'Doch nicht', parentId: first.id } });
    const all = (await list()).slice(before);
    expect(all.map(c => c.body)).toEqual(['Breite geprüft?', 'Ja', 'Danke', 'Doch nicht']);
    expect(all[0]!.resolvedAt).toBeUndefined();   // eine Antwort öffnet das Gespräch wieder
    expect(await problem(s.client.call('commentCreate', { id, body: { body: '  ' } }))).toMatchObject({ code: 'validation', fields: [{ path: 'body' }] });
    expect(await problem(s.client.call('commentCreate', { id: s.system.part['100100']!, body: { body: 'x', parentId: first.id } }))).toMatchObject({ code: 'validation', fields: [{ path: 'parentId' }] });
    expect(await problem(s.client.call('commentList', { id: 999_999, body: {} }))).toMatchObject({ code: 'not_found' });
    expect((await s.client.call('partHistory', { id, limit: 1, body: {} }))[0]).toMatchObject({ objectType: 'comment', action: 'created' });
  });
});
