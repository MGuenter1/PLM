// AP9 über beide Zugänge: gespeicherte Ansichten, Kommentare und gleichzeitiges Ändern
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restore, saveValues, valueOf } from '../../apps/web/src/features/parts/edit.ts';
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

  it('gleichzeitiges Ändern: Verschiedenes läuft zusammen, Gleiches entscheidet ein Mensch', async () => {
    const id = s.system.part['100411']!, config = await s.client.call('configGet', { body: {} }), other = await s.as(s.system.user['dev:konstruktion'] ?? Object.values(s.system.user)[1]!), load = () => s.client.call('partGet', { id, body: {} }), mine = await load(), breite = mine.revision.attrs['breite'] as number;
    // Jemand anders ändert eine andere Angabe: beides gilt
    const theirs = await saveValues(other, config, await other.call('partGet', { id, body: {} }), { masse: 1.8 }, { masse: mine.revision.attrs['masse']! });
    expect(theirs.clash).toBeUndefined();
    const merged = await saveValues(s.client, config, mine, { breite: 31 }, { breite });
    expect(merged.clash).toBeUndefined();
    expect(merged.detail.revision.attrs).toMatchObject({ breite: 31, masse: 1.8 });
    // Jemand anders ändert dieselbe Angabe: nichts wird überschrieben, bis die Person es ausdrücklich will
    await saveValues(other, config, merged.detail, { breite: 32 }, { breite: 31 });
    const clash = await saveValues(s.client, config, merged.detail, { breite: 33 }, { breite: 31 });
    expect(clash).toMatchObject({ clash: ['breite'], detail: { revision: { attrs: { breite: 32 } } } });
    expect((await load()).revision.attrs['breite']).toBe(32);
    const kept = await saveValues(s.client, config, clash.detail, { breite: 33 }, { breite: 32 });
    expect(kept.detail.revision.attrs['breite']).toBe(33);
    // Derselbe Wert von beiden ist kein Konflikt
    expect((await saveValues(s.client, config, mine, { breite: 33 }, { breite })).clash).toBeUndefined();
    // Rückgängig holt auch zurück, was mit der Wärmebehandlung von selbst weggefallen ist
    const hard = (await saveValues(s.client, config, await load(), { haertetiefe: 0.7 }, { haertetiefe: null })).detail, process = valueOf(hard, 'waermebehandlung');
    const soft = (await saveValues(s.client, config, hard, { waermebehandlung: null }, { waermebehandlung: process })).detail;
    expect(valueOf(soft, 'haertetiefe')).toBeNull();
    const back = restore(config, hard, soft, ['waermebehandlung']);
    const again = (await saveValues(s.client, config, soft, back.changes, back.seen)).detail;
    expect(again.revision.attrs).toMatchObject({ waermebehandlung: process, haertetiefe: 0.7 });
    // Angaben an Revision und Bauteil in einem Zug
    const both = await saveValues(s.client, config, again, { $name: 'Zahnrad z54 breit', $usage: 'phase_out' }, { $name: 'Zahnrad z54', $usage: 'active' });
    expect(both.detail).toMatchObject({ part: { usage: 'phase_out' }, revision: { name: 'Zahnrad z54 breit' } });
  });
});
