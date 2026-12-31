// AP4 über beide Zugänge: jede Route einmal mit Ergebnis und Fehler. Die Regeln selbst prüfen die Tests in packages/core.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Input } from '@plm/contracts';
import { adapters, problem, type Setup } from './setup.ts';

describe.each(adapters)('Bauteile %s', (_, open) => {
  let s: Setup, area: number;
  beforeAll(async () => { s = await open(); area = (await s.client.call('configGet', { body: {} })).areas.find(a => a.key === 'getriebe')!.id; });
  afterAll(() => s?.stop());
  const create = (body: Partial<Input<'partCreate'>['body']>) => s.client.call('partCreate', { body: { classKey: 'drehteil', areaId: area, attrs: {}, ...body } });

  it('partCreate, partPatch, revisionPatch, partHistory und partDelete', async () => {
    const { part, revision } = await create({ name: 'Vertragsbuchse', attrs: { laenge: 20 } });
    expect(part.number).toMatch(/^\d{6}$/);
    expect((await s.client.call('partPatch', { id: part.id, body: { version: 1, usage: 'phase_out', set: { lieferzeit: 5 } } })).part).toMatchObject({ usage: 'phase_out', version: 2, attrs: { lieferzeit: 5 } });
    expect((await s.client.call('revisionPatch', { id: revision.id, body: { version: 1, set: { laenge: 21 }, validFrom: '2027-02-01' } })).revision).toMatchObject({ version: 2, attrs: { laenge: 21 }, validFrom: '2027-02-01' });
    expect(await problem(s.client.call('revisionPatch', { id: revision.id, body: { version: 1, set: { laenge: 22 } } }))).toMatchObject({ code: 'conflict', status: 409, current: { revision: { attrs: { laenge: 21 } } } });
    const history = await s.client.call('partHistory', { id: part.id, limit: 2, body: {} });
    expect(history.map(e => [e.objectType, e.action])).toEqual([['revision', 'changed'], ['part', 'changed']]);
    expect((await s.client.call('partHistory', { id: part.id, before: history[1]!.id, body: {} })).map(e => e.action)).toEqual(['created']);
    await s.client.call('partDelete', { id: part.id, body: {} });
    expect(await problem(s.client.call('partGet', { id: part.id, body: {} }))).toMatchObject({ code: 'not_found' });
  });
  it('duplicates und namePreview', async () => {
    const attrs = { norm: 'iso_4762', gewinde: 'm10', laenge: 40, festigkeitsklasse: '8_8' };
    expect(await s.client.call('namePreview', { body: { classKey: 'zylinderschraube', attrs } })).toEqual({ name: 'Zylinderschraube ISO 4762 M10×40 – 8.8' });
    expect((await s.client.call('duplicates', { body: { classKey: 'zylinderschraube', attrs } }))[0]).toMatchObject({ part: { number: '100212' }, reasons: ['standard_and_size'], score: 1 });
    expect(await problem(create({ classKey: 'zylinderschraube', attrs }))).toMatchObject({ code: 'duplicate', fields: [{ path: 'duplicateNote' }], current: [{ part: { number: '100212' } }] });
  });
  it('attachmentAdd und attachmentRemove', async () => {
    const { revision } = await create({ name: 'Teil mit Zeichnung' }), file = await s.client.upload(new Blob(['%PDF-1.7']), 'Zeichnung.pdf');
    const added = await s.client.call('attachmentAdd', { id: revision.id, body: { fileId: file.id, kind: 'drawing', title: 'Zeichnung' } });
    expect(added.attachments).toMatchObject([{ kind: 'drawing', title: 'Zeichnung', sha256: file.sha256 }]);
    expect((await s.client.call('attachmentRemove', { id: revision.id, attachment: added.attachments[0]!.id, body: {} })).attachments).toEqual([]);
    expect(await problem(s.client.call('attachmentRemove', { id: revision.id, attachment: added.attachments[0]!.id, body: {} }))).toMatchObject({ code: 'not_found' });
  });
});
