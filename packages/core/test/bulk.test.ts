import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Input, RouteName } from '@plm/contracts';
import { toProblem } from '@plm/core';
import { generateParts } from '@plm/testdata/generator';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import type { Subject } from '../../testdata/src/people.ts';

let s: TestSystem, area: Record<string, number>;
beforeAll(async () => { s = await startSystem(); area = Object.fromEntries((await s.db.query<{ key: string; id: number }>('select key, id from area')).map(a => [a.key, a.id])); });
afterAll(async () => { const errors = s?.errors ?? []; await s?.stop(); expect(errors).toEqual([]); });

const call = <N extends RouteName>(name: N, input: Input<N>, who: Subject = 'dev:alle') => s.app.call(name, input, { userId: s.user[who] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const create = async (n: number, laenge = 10) => Promise.all(Array.from({ length: n }, async () => (await call('partCreate', { body: { classKey: 'drehteil', areaId: area['getriebe']!, name: `Reihe ${crypto.randomUUID()}`, attrs: { laenge, werkstoff: 's235jr', masse: 1, durchmesser: 10 } } })).revision));
const get = (id: number) => call('partGet', { id, body: {} });
type Change = Omit<Input<'bulkPreview'>['body'], 'selection' | 'onReleased'> & { onReleased?: 'skip' | 'new_revision' };
const preview = (revisionIds: number[], change: Change, who?: Subject) => call('bulkPreview', { body: { selection: { revisionIds }, onReleased: 'skip', ...change } }, who);

describe('Massenänderung', () => {
  it('zeigt vorher, was geschieht, ändert dann alle und nimmt es zurück', async () => {
    const revs = await create(4), ids = revs.map(r => r.id), shown = await preview(ids, { set: { laenge: 12 }, usage: 'phase_out' });
    expect(shown).toMatchObject({ total: 4, direct: 4, newRevisions: 0, skipped: 0, skippedBy: {}, errors: [] });
    expect(shown.samples[0]).toMatchObject({ part: { revisionId: expect.any(Number) }, before: { laenge: 10, $usage: 'active' }, after: { laenge: 12, $usage: 'phase_out' } });
    expect((await get(revs[0]!.partId)).revision.attrs['laenge']).toBe(10);   // die Vorschau schreibt nichts
    const done = await call('bulkExecute', { body: { token: shown.token } });
    expect(done).toEqual({ changed: 4, newRevisions: 0, undoToken: shown.token });
    expect(await get(revs[3]!.partId)).toMatchObject({ part: { usage: 'phase_out' }, revision: { attrs: { laenge: 12 } } });
    expect((await call('partHistory', { id: revs[0]!.partId, body: {} }))[1]).toMatchObject({ action: 'changed', before: { attrs: { laenge: 10 } }, after: { attrs: { laenge: 12 } }, note: expect.stringContaining('Massenänderung') });
    expect((await problem(call('bulkExecute', { body: { token: shown.token } }))).code).toBe('conflict');
    // Was seitdem jemand geändert hat, bleibt stehen
    await call('revisionPatch', { id: ids[1]!, body: { version: 2, set: { laenge: 99 } } }, 'dev:konstruktion');
    expect(await call('bulkUndo', { body: { token: done.undoToken! } })).toEqual({ changed: 3, newRevisions: 0, skipped: 1 });
    expect(await get(revs[0]!.partId)).toMatchObject({ part: { usage: 'active' }, revision: { attrs: { laenge: 10 } } });
    expect(await get(revs[1]!.partId)).toMatchObject({ part: { usage: 'phase_out' }, revision: { attrs: { laenge: 99 } } });
    expect((await problem(call('bulkUndo', { body: { token: done.undoToken! } }))).code).toBe('conflict');
  });
  it('gilt nur, solange sich nichts geändert hat, und nur für die Person, die sie geöffnet hat', async () => {
    const revs = await create(2), { token } = await preview(revs.map(r => r.id), { set: { laenge: 5 } });
    expect((await problem(call('bulkExecute', { body: { token } }, 'dev:konstruktion'))).code).toBe('not_found');
    expect((await problem(call('bulkExecute', { body: { token: 'erfunden' } }))).code).toBe('not_found');
    expect((await problem(call('bulkUndo', { body: { token } }))).code).toBe('conflict');
    await call('partPatch', { id: revs[1]!.partId, body: { version: 1, set: { lieferzeit: 3 } } });
    expect((await problem(call('bulkExecute', { body: { token } }))).code).toBe('conflict');
    expect((await get(revs[0]!.partId)).revision.attrs['laenge']).toBe(10);
  });
  it('sagt für jedes ausgelassene Teil, warum', async () => {
    const [same, wrong] = [(await create(1, 7))[0]!, (await create(1))[0]!], rev = (key: string) => s.revision[key]!;
    const ids = [same.id, wrong.id, rev('100310B'), rev('100412B'), rev('100212A') ?? 0, rev('100411C')].filter(Boolean);
    const out = await preview(ids, { set: { durchmesser: 10, laenge: 7 } });
    expect(out.skippedBy).toMatchObject({ unchanged: 1, locked: 1 });
    expect(out.skipped).toBe(Object.values(out.skippedBy).reduce((a, b) => a + b, 0));
    expect(out.total).toBe(out.direct + out.newRevisions + out.skipped);
    expect(out.errors.map(e => e.partId)).toContain(s.part['100411']);   // ein Zahnrad hat keinen Durchmesser
    expect((await preview([wrong.id], { set: { laenge: -5 } }))).toMatchObject({ direct: 0, skippedBy: { invalid: 1 }, errors: [{ partId: wrong.partId, fields: [{ path: 'laenge', code: 'min' }] }] });
    expect((await preview([rev('100412B')], { set: { breite: 44 } }))).toMatchObject({ skippedBy: { in_review: 1 } });
    expect((await preview([rev('100212A') ?? rev('100310B'), rev('100310B')], { usage: 'blocked' }, 'dev:getriebe'))).toMatchObject({ skippedBy: { forbidden: 1 }, direct: 1 });
    // Ein gesperrtes Teil verrät weder Nummer noch Namen
    const hidden = await preview([rev('100700A')], { usage: 'blocked' }, 'dev:getriebe');
    expect(hidden).toMatchObject({ direct: 0, skippedBy: { forbidden: 1 }, samples: [], errors: [] });
  });
  it('weist zurück, was für kein Teil gehen kann', async () => {
    const [r] = await create(1), at = async (change: Change, who?: Subject) => { const p = await problem(preview([r!.id], change, who)); return [p.code, p.fields?.[0]?.path, p.fields?.[0]?.code]; };
    expect(await at({})).toEqual(['validation', 'set', 'required']);
    expect(await at({ set: { sap_nummer: 'X' } })).toEqual(['validation', 'sap_nummer', 'duplicate']);
    expect(await at({ set: { masse_berechnet: 1 } })).toEqual(['validation', 'masse_berechnet', 'read_only']);
    expect(await at({ set: { ansprechpartner: 999_999 } })).toEqual(['validation', 'ansprechpartner', 'not_found']);
    expect(await at({ areaId: area['kundenprojekt']! }, 'dev:getriebe')).toEqual(['validation', 'areaId', 'not_found']);
    expect(await at({ areaId: area['normteile']! }, 'dev:getriebe')).toEqual(['forbidden', undefined, undefined]);
    expect(await at({ usage: 'blocked' }, 'dev:leser')).toEqual(['forbidden', undefined, undefined]);
  });
  it('legt für freigegebene Teile neue Revisionen an, gebündelt in einer Änderung, und löscht sie beim Zurücknehmen', async () => {
    const ids = [s.revision['100310B']!, s.revision['100313A']!, s.revision['100314A']!], [own] = await create(1);
    const shown = await preview([...ids, own!.id], { set: { werkstoff: 'c45' }, onReleased: 'new_revision', changeTitle: 'Neuer Werkstoff' });
    expect(shown).toMatchObject({ total: 4, direct: 1, newRevisions: 3 });
    const done = await call('bulkExecute', { body: { token: shown.token } });
    expect(done).toMatchObject({ changed: 1, newRevisions: 3, changeId: expect.any(Number) });
    const shaft = await get(s.part['100310']!);
    expect(shaft).toMatchObject({ part: { releasedRevisionId: ids[0] }, revision: { code: 'C', state: 'in_work', changeId: done.changeId, reason: 'Neuer Werkstoff', attrs: { werkstoff: 'c45' } } });
    expect(await s.db.query('select title, state, (select count(*) from change_item where change_id = c.id) as items from change_order c where id = $1', [done.changeId])).toEqual([{ title: 'Neuer Werkstoff', state: 'draft', items: 3 }]);
    // An einer der neuen Revisionen geht es weiter, sie bleibt
    await call('revisionPatch', { id: shaft.revision.id, body: { version: shaft.revision.version, set: { laenge: 230 } } });
    expect(await call('bulkUndo', { body: { token: shown.token } })).toEqual({ changed: 1, newRevisions: 2, skipped: 1 });
    expect((await get(s.part['100313']!)).part).toMatchObject({ latestRevisionId: ids[1], releasedRevisionId: ids[1], revisions: [{ code: 'A' }] });
    expect((await get(s.part['100310']!)).revision.code).toBe('C');
    expect(await s.db.query('select state from change_order where id = $1', [done.changeId])).toEqual([{ state: 'draft' }]);
    // Ohne Rest wird auch die Änderung abgebrochen, das 3D-Modell steht wieder auf dem alten Stand
    const again = await preview([ids[1]!], { set: { werkstoff: 'c45' }, onReleased: 'new_revision' }), models = () => s.db.query('select d.latest_revision_id as id from design d join part_design pd on pd.design_id = d.id where pd.part_id = $1', [s.part['100313']]);
    const model = await models(), { changeId } = await call('bulkExecute', { body: { token: again.token } });
    expect(await models()).not.toEqual(model);
    await call('bulkUndo', { body: { token: again.token } });
    expect(await models()).toEqual(model);
    expect(await s.db.query('select state from change_order where id = $1', [changeId])).toEqual([{ state: 'cancelled' }]);
  });
  it('ändert nach einem Filter und in gesperrten Ständen, was dort pflegbar ist', async () => {
    const query = { filters: [{ key: '$class', op: 'in' as const, values: ['lager'] }] }, body = { selection: { query }, set: { lieferzeit: 42 }, onReleased: 'skip' as const };
    const shown = await call('bulkPreview', { body });
    expect(shown).toMatchObject({ newRevisions: 0, skipped: 0 });
    await call('bulkExecute', { body: { token: shown.token } });
    expect((await get(s.part['100413']!)).part.attrs['lieferzeit']).toBe(42);
  });
});

// Die Zielzeit von 2 s belegt docs/abnahmen.md. Hier laufen andere Tests daneben, deshalb fängt die Grenze nur grobe Rückschritte ab.
it('ändert 10.000 Teile mit vollständigem Protokoll', async () => {
  await generateParts(s.db, { parts: 12_000 });
  await s.db.query('analyze');
  // Index ohne Neustart nachladen
  await s.app.context(s.user['dev:alle']).parts.rebuild(); await s.app.context(s.user['dev:alle']).structure.rebuild();
  const ids = (await s.db.query<{ id: number }>("select p.latest_revision_id as id from part p where p.number >= '200000' and length(p.number) = 6 order by p.id limit 10000")).map(r => r.id), timed = async <T>(run: () => Promise<T>) => { const t = performance.now(), out = await run(); return [out, Math.round(performance.now() - t)] as const; };
  const [shown, previewMs] = await timed(() => preview(ids, { set: { lieferzeit: 17 }, usage: 'phase_out' }));
  expect(shown).toMatchObject({ total: 10_000, direct: 10_000, skipped: 0 });
  const [done, executeMs] = await timed(() => call('bulkExecute', { body: { token: shown.token } }));
  expect(done.changed).toBe(10_000);
  expect((await s.db.query<{ n: number }>("select count(*) as n from event where note like 'Massenänderung vom%' and object_type = 'part' and after -> 'attrs' ->> 'lieferzeit' = '17'"))[0]!.n).toBe(10_000);
  const work = (await s.db.query<{ id: number }>("select id from part_revision where state = 'in_work' and part_id in (select id from part where number >= '200000')")).map(r => r.id);
  const [revisions, revisionMs] = await timed(async () => { const p = await preview(work, { set: { werkstoff: 'c45' } }); return call('bulkExecute', { body: { token: p.token } }); });
  const [undone, undoMs] = await timed(() => call('bulkUndo', { body: { token: shown.token } }));
  expect(undone.changed).toBe(10_000);
  console.log(`Massenänderung ${s.db.url ? 'PostgreSQL' : 'PGlite'}: 10.000 Teile, Vorschau ${previewMs} ms, Ausführen ${executeMs} ms, Rückgängig ${undoMs} ms; ${revisions.changed} Revisionen mit Vorschau ${revisionMs} ms`);
  if (s.db.url) expect(executeMs).toBeLessThan(8000);
}, 120_000);
