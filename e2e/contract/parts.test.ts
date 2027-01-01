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
  it('revisionCreate und revisionTransition', async () => {
    const reviewer = await s.as(s.system.user['dev:freigabe']), { part, revision } = await create({ name: 'Vertragswelle', attrs: { durchmesser: 20, laenge: 90, werkstoff: 'c45_c' } });
    const to = (id: number, version: number, state: 'in_review' | 'released', client = s.client) => client.call('revisionTransition', { id, body: { version, to: state } });
    expect(await problem(to(revision.id, 1, 'in_review'))).toMatchObject({ code: 'checks_failed', status: 422, current: { missing: [{ check: 'required_attributes', attributeKey: 'masse' }] } });
    await s.client.call('revisionPatch', { id: revision.id, body: { version: 1, set: { masse: 0.25 } } });
    await to(revision.id, 2, 'in_review');
    expect(await problem(to(revision.id, 3, 'released'))).toMatchObject({ code: 'forbidden', status: 403 });
    expect((await to(revision.id, 3, 'released', reviewer)).part.releasedRevisionId).toBe(revision.id);
    const next = await s.client.call('revisionCreate', { id: part.id, body: { fromRevisionId: revision.id, reason: 'Länger' } });
    expect(next.revision).toMatchObject({ code: 'B', state: 'in_work', attrs: { masse: 0.25 } });
    expect(await problem(s.client.call('revisionCreate', { id: part.id, body: { fromRevisionId: revision.id, reason: 'Noch einmal' } }))).toMatchObject({ code: 'duplicate', current: { revision: { id: next.revision.id } } });
  });
  it('bulkPreview, bulkExecute und bulkUndo', async () => {
    const parts = [await create({ name: 'Reihe 1', attrs: { laenge: 1 } }), await create({ name: 'Reihe 2', attrs: { laenge: 2 } })], length = async () => Promise.all(parts.map(async p => (await s.client.call('partGet', { id: p.part.id, body: {} })).revision.attrs['laenge']));
    const body = { selection: { revisionIds: parts.map(p => p.revision.id) }, set: { laenge: 2 }, onReleased: 'skip' as const }, shown = await s.client.call('bulkPreview', { body });
    expect(shown).toMatchObject({ total: 2, direct: 1, newRevisions: 0, skipped: 1, skippedBy: { unchanged: 1 }, samples: [{ before: { laenge: 1 }, after: { laenge: 2 } }] });
    expect(await s.client.call('bulkExecute', { body: { token: shown.token } })).toEqual({ changed: 1, newRevisions: 0, undoToken: shown.token });
    expect(await length()).toEqual([2, 2]);
    expect(await problem(s.client.call('bulkExecute', { body: { token: shown.token } }))).toMatchObject({ code: 'conflict', status: 409 });
    expect(await s.client.call('bulkUndo', { body: { token: shown.token } })).toEqual({ changed: 1, newRevisions: 0, skipped: 0 });
    expect(await length()).toEqual([1, 2]);
  });
  it('partMerge und partReplace', async () => {
    const [a, b, top] = [await create({ name: 'Scheibe doppelt' }), await create({ name: 'Scheibe richtig' }), await create({ classKey: 'baugruppe', name: 'Baugruppe mit Scheibe' })];
    const added = await s.client.call('ebomEdit', { id: top.revision.id, body: { version: top.revision.version, ops: [{ op: 'add', partId: a.part.id, quantity: 3 }] } });
    expect(added.lines).toHaveLength(1);
    const child = async () => (await s.client.call('ebomLines', { id: top.revision.id, body: {} })).lines.map(l => [l.part.id, l.quantity]);
    expect((await s.client.call('partReplace', { id: a.part.id, body: { withPartId: b.part.id, dryRun: true } })).affected.map(p => p.id)).toEqual([top.part.id]);
    expect(await child()).toEqual([[a.part.id, 3]]);
    expect((await s.client.call('partReplace', { id: a.part.id, body: { withPartId: b.part.id } })).skipped).toBeUndefined();
    expect(await child()).toEqual([[b.part.id, 3]]);
    expect((await s.client.call('partMerge', { id: b.part.id, body: { intoPartId: a.part.id } })).affected.map(p => p.id)).toEqual([top.part.id]);
    expect(await child()).toEqual([[a.part.id, 3]]);
    expect(await problem(s.client.call('partMerge', { id: b.part.id, body: { intoPartId: a.part.id } }))).toMatchObject({ code: 'locked', status: 423 });
  });
  it('revisionCompare', async () => {
    const [a, b] = [await create({ name: 'Scheibe eins' }), await create({ name: 'Scheibe zwei' })];
    const { attributes, ebom, geometry } = await s.client.call('revisionCompare', { id: a.revision.id, other: b.revision.id, body: {} });
    expect(attributes).toEqual([{ key: '$name', left: 'Scheibe eins', right: 'Scheibe zwei' }]);
    expect({ ebom, geometry }).toEqual({ ebom: [], geometry: { changed: false } });
    expect(await problem(s.client.call('revisionCompare', { id: a.revision.id, other: 999_999_999, body: {} }))).toMatchObject({ code: 'not_found', status: 404 });
  });
  it('attachmentAdd und attachmentRemove', async () => {
    const { revision } = await create({ name: 'Teil mit Zeichnung' }), file = await s.client.upload(new Blob(['%PDF-1.7']), 'Zeichnung.pdf');
    const added = await s.client.call('attachmentAdd', { id: revision.id, body: { fileId: file.id, kind: 'drawing', title: 'Zeichnung' } });
    expect(added.attachments).toMatchObject([{ kind: 'drawing', title: 'Zeichnung', sha256: file.sha256 }]);
    expect((await s.client.call('attachmentRemove', { id: revision.id, attachment: added.attachments[0]!.id, body: {} })).attachments).toEqual([]);
    expect(await problem(s.client.call('attachmentRemove', { id: revision.id, attachment: added.attachments[0]!.id, body: {} }))).toMatchObject({ code: 'not_found' });
  });
});
