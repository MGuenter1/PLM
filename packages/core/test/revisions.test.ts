import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Attrs, Input, RouteName } from '@plm/contracts';
import { toProblem } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import { workbench } from '@plm/testdata/workbench';
import type { Subject } from '../../testdata/src/people.ts';

// Jeder Test beginnt mit dem unveränderten Getriebe, Freigaben lassen sich nicht zurücknehmen
let s: TestSystem, area: Record<string, number>;
const open: TestSystem[] = [];
beforeEach(async () => { s = await startSystem(); open.push(s); area = Object.fromEntries((await s.db.query<{ key: string; id: number }>('select key, id from area')).map(a => [a.key, a.id])); });
afterAll(async () => { for (const x of open) { const errors = x.errors; await x.stop(); expect(errors).toEqual([]); } });

const call = <N extends RouteName>(name: N, input: Input<N>, who: Subject = 'dev:konstruktion') => s.app.call(name, input, { userId: s.user[who] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const get = (id: number, revision?: number) => call('partGet', { id, ...(revision && { revision }), body: {} }, 'dev:alle');
const create = async (attrs: Attrs = { werkstoff: 's235jr', masse: 1, durchmesser: 10, laenge: 20 }, who: Subject = 'dev:konstruktion', more: Partial<Input<'partCreate'>['body']> = {}) => (await call('partCreate', { body: { classKey: 'drehteil', areaId: area['getriebe']!, name: `Probe ${crypto.randomUUID()}`, attrs, ...more } }, who));
const move = async (revision: number, to: Input<'revisionTransition'>['body']['to'], who: Subject, more: Partial<Input<'revisionTransition'>['body']> = {}) => {
  const [row] = await s.db.query<{ part: number; version: number }>('select part_id as part, version from part_revision where id = $1', [revision]);
  return call('revisionTransition', { id: revision, body: { version: row!.version, to, ...more } }, who);
};
const line = (revision: number, child: number, find = 10, quantity = 1) => s.db.query("insert into ebom_line (revision_id, find_no, child_part_id, quantity, unit) values ($1, $2, $3, $4, 'Stk')", [revision, find, child, quantity]);
const release = async (revision: number) => { await move(revision, 'in_review', 'dev:konstruktion'); return move(revision, 'released', 'dev:freigabe'); };

describe('Statuswechsel', () => {
  it('führt vom Anlegen bis zur Ablösung und sperrt danach', async () => {
    const { part, revision } = await create();
    expect((await move(revision.id, 'in_review', 'dev:konstruktion')).revision.state).toBe('in_review');
    expect((await problem(call('revisionPatch', { id: revision.id, body: { version: 2, set: { laenge: 5 } } }))).code).toBe('locked');
    const a = await move(revision.id, 'released', 'dev:freigabe', { comment: 'Passt' });
    expect(a).toMatchObject({ part: { releasedRevisionId: revision.id }, revision: { state: 'released', releasedBy: s.user['dev:freigabe'], missing: [] } });
    const b = await call('revisionCreate', { id: part.id, body: { fromRevisionId: revision.id, reason: 'Länger' } });
    expect(b).toMatchObject({ part: { latestRevisionId: b.revision.id, releasedRevisionId: revision.id }, revision: { code: 'B', state: 'in_work', reason: 'Länger', attrs: a.revision.attrs } });
    await call('revisionPatch', { id: b.revision.id, body: { version: 1, set: { laenge: 25 } } });
    await release(b.revision.id);
    expect((await get(part.id)).part.revisions.map(r => [r.code, r.state])).toEqual([['A', 'superseded'], ['B', 'released']]);
    expect((await get(part.id, revision.id)).revision.attrs['laenge']).toBe(20);
    expect((await call('partHistory', { id: part.id, body: {} })).map(e => e.action)).toEqual(['superseded', 'released', 'submitted', 'changed', 'created', 'released', 'submitted', 'created']);
    expect(await s.db.query('select decision, decided_by as by, comment from approval where revision_id = $1', [revision.id])).toEqual([{ decision: 'approved', by: s.user['dev:freigabe'], comment: 'Passt' }]);
    // Die Datenbank sperrt den Stand auch gegen Umwege
    await expect(line(b.revision.id, s.part['100310']!)).rejects.toThrow(/gesperrt/);
  });
  it('sagt bei übernommenen Dokumenten, aus welcher Revision sie stammen', async () => {
    const { part, revision } = await create(), up = await call('uploadStart', { body: { name: 'Zeichnung_A.pdf', size: 4 } });
    if (!('chunkSize' in up)) throw new Error('Hochladen erwartet');
    await s.app.writeChunk(up.id, 0, new TextEncoder().encode('%PDF'), { userId: s.user['dev:konstruktion'] });
    const file = await call('uploadFinish', { upload: up.id, body: {} });
    const [first] = (await call('attachmentAdd', { id: revision.id, body: { fileId: file.id, kind: 'drawing', title: '' } })).attachments;
    expect(first).not.toHaveProperty('inherited');
    await release(revision.id);
    const b = await call('revisionCreate', { id: part.id, body: { fromRevisionId: revision.id, reason: 'Länger' } });
    expect((await get(part.id, b.revision.id)).revision.attachments).toMatchObject([{ title: 'Zeichnung_A.pdf', inherited: 'A' }]);
    expect((await get(part.id, revision.id)).revision.attachments[0]).not.toHaveProperty('inherited');
  });
  it('verlangt Rechte, Begründung und einen vorgesehenen Übergang', async () => {
    const { revision } = await create();
    expect((await problem(move(revision.id, 'released', 'dev:freigabe'))).code).toBe('transition');
    expect((await problem(move(revision.id, 'superseded', 'dev:alle'))).code).toBe('transition');
    expect((await problem(move(revision.id, 'in_review', 'dev:leser'))).code).toBe('forbidden');
    expect(await problem(move(revision.id, 'withdrawn', 'dev:konstruktion'))).toMatchObject({ code: 'validation', fields: [{ path: 'comment' }] });
    await move(revision.id, 'in_review', 'dev:konstruktion');
    expect((await problem(move(revision.id, 'released', 'dev:konstruktion'))).code).toBe('forbidden');
    expect(await problem(move(revision.id, 'in_work', 'dev:freigabe', { comment: '  ' }))).toMatchObject({ code: 'validation', fields: [{ path: 'comment' }] });
    const back = await move(revision.id, 'in_work', 'dev:freigabe', { comment: 'Radius fehlt' });
    expect(back.revision.state).toBe('in_work');
    expect((await s.db.query('select decision, comment from approval where revision_id = $1', [revision.id]))).toEqual([{ decision: 'rejected', comment: 'Radius fehlt' }]);
    // Wer zurückweist, darf danach trotzdem freigeben
    expect((await release(revision.id)).revision.state).toBe('released');
    expect((await problem(call('revisionTransition', { id: revision.id, body: { version: 1, to: 'withdrawn', comment: 'x' } }, 'dev:freigabe')))).toMatchObject({ code: 'conflict', current: { revision: { state: 'released' } } });
    expect((await problem(call('revisionTransition', { id: s.revision['100700A']!, body: { version: 1, to: 'in_review' } }, 'dev:getriebe'))).code).toBe('not_found');
  });
  it('braucht eine zweite Person, außer der Bereich verzichtet darauf', async () => {
    const own = await create(undefined, 'dev:alle');
    await move(own.revision.id, 'in_review', 'dev:alle');
    expect(await problem(move(own.revision.id, 'released', 'dev:alle'))).toMatchObject({ code: 'forbidden', message: { de: expect.stringContaining('zweite Person') } });
    // Auch wer nur etwas geändert hat, war beteiligt
    const other = await create();
    await call('revisionPatch', { id: other.revision.id, body: { version: 1, set: { laenge: 33 } } }, 'dev:alle');
    await move(other.revision.id, 'in_review', 'dev:konstruktion');
    expect((await problem(move(other.revision.id, 'released', 'dev:alle'))).code).toBe('forbidden');
    await s.db.query("update area set single_person = true where key = 'getriebe'");
    await s.app.call('mePatch', { body: { locale: 'de' } }, { userId: s.user['dev:alle'] });   // liest die Bereiche neu
    expect((await move(own.revision.id, 'released', 'dev:alle')).revision.state).toBe('released');
    expect((await call('partHistory', { id: own.part.id, body: {} }))[0]).toMatchObject({ action: 'released', after: { singlePerson: true } });
  });
  it('nennt alles, was fehlt, genau wie das Datenblatt', async () => {
    const { part, revision } = await create({ werkstoff: 's235jr' });
    const missing = (await get(part.id)).revision.missing;
    expect(missing.map(m => m.attributeKey).sort()).toEqual(['durchmesser', 'laenge', 'masse']);
    expect(await problem(move(revision.id, 'in_review', 'dev:konstruktion'))).toMatchObject({ code: 'checks_failed', status: 422, current: { missing } });
  });
  it('verwirft und zieht zurück, Zeiger folgen, Kennungen kommen nicht wieder', async () => {
    const { part, revision } = await create();
    await release(revision.id);
    const b = await call('revisionCreate', { id: part.id, body: { fromRevisionId: revision.id, reason: 'Versuch' } });
    const back = await move(b.revision.id, 'withdrawn', 'dev:konstruktion', { comment: 'Doch nicht' });
    expect(back.part).toMatchObject({ latestRevisionId: revision.id, releasedRevisionId: revision.id });
    const c = await call('revisionCreate', { id: part.id, body: { fromRevisionId: revision.id, reason: 'Neuer Versuch' } });
    expect(c.revision).toMatchObject({ code: 'C', seq: 3 });
    const gone = await move(revision.id, 'withdrawn', 'dev:freigabe', { comment: 'Fehler im Werkstoff' });
    expect(gone.part.releasedRevisionId).toBeUndefined();
    expect(gone.part.latestRevisionId).toBe(c.revision.id);
  });
});

describe('Baugruppen', () => {
  const assembly = async () => { const top = await create({}, 'dev:konstruktion', { classKey: 'baugruppe' }), sub = await create({}, 'dev:konstruktion', { classKey: 'baugruppe' }), leaf = await create(); await line(top.revision.id, sub.part.id); await line(top.revision.id, s.part['100310']!, 20); await line(sub.revision.id, leaf.part.id, 10, 2); return { top, sub, leaf }; };
  it('gibt nur mit freigegebenen Unterteilen frei und friert deren Stand ein', async () => {
    const { top, sub, leaf } = await assembly();
    expect((await get(top.part.id)).revision.missing).toMatchObject([{ check: 'children_released', partId: sub.part.id, message: { de: expect.stringContaining(sub.part.number) } }]);
    expect(await problem(move(top.revision.id, 'in_review', 'dev:konstruktion'))).toMatchObject({ code: 'checks_failed', current: { missing: [{ partId: sub.part.id }] } });
    await release(leaf.revision.id); await release(sub.revision.id); await release(top.revision.id);
    const frozen = async (id: number) => (await s.db.query<{ r: number }>('select child_revision_id as r from ebom_line where revision_id = $1 order by find_no', [id])).map(x => x.r);
    expect(await frozen(top.revision.id)).toEqual([sub.revision.id, s.revision['100310B']]);
    expect(await frozen(sub.revision.id)).toEqual([leaf.revision.id]);
    // Eine neue Revision übernimmt die Stückliste, aber nicht die eingefrorenen Stände
    const next = await call('revisionCreate', { id: sub.part.id, body: { fromRevisionId: sub.revision.id, reason: 'Mehr' } });
    expect(await frozen(next.revision.id)).toEqual([null]);
    expect(await s.db.query('select line_uid from ebom_line where revision_id = $1', [next.revision.id])).toEqual(await s.db.query('select line_uid from ebom_line where revision_id = $1', [sub.revision.id]));
  });
  it('nimmt offene Unterteile auf Wunsch mit, ganz oder gar nicht', async () => {
    const { top, sub, leaf } = await assembly(), states = () => Promise.all([top, sub, leaf].map(async x => (await get(x.part.id)).revision.state));
    await call('revisionPatch', { id: leaf.revision.id, body: { version: 1, set: { masse: null } } });
    const p = await problem(move(top.revision.id, 'in_review', 'dev:konstruktion', { withChildren: true }));
    expect(p).toMatchObject({ code: 'checks_failed', current: { missing: [{ check: 'required_attributes', attributeKey: 'masse', partId: leaf.part.id, message: { de: expect.stringContaining(leaf.part.number) } }] } });
    expect(await states()).toEqual(['in_work', 'in_work', 'in_work']);
    await call('revisionPatch', { id: leaf.revision.id, body: { version: 2, set: { masse: 2 } } });
    await move(leaf.revision.id, 'in_review', 'dev:konstruktion');
    await move(top.revision.id, 'in_review', 'dev:konstruktion', { withChildren: true });
    expect(await states()).toEqual(['in_review', 'in_review', 'in_review']);
    await move(top.revision.id, 'released', 'dev:freigabe', { withChildren: true });
    expect(await states()).toEqual(['released', 'released', 'released']);
    expect((await s.db.query<{ r: number }>('select child_revision_id as r from ebom_line where revision_id = $1', [sub.revision.id]))[0]!.r).toBe(leaf.revision.id);
  });
  it('nennt Unterteile aus gesperrten Bereichen ohne Nummer', async () => {
    const top = await create({}, 'dev:getriebe', { classKey: 'baugruppe' });
    await line(top.revision.id, s.part['100700']!);
    const { missing } = (await call('partGet', { id: top.part.id, body: {} }, 'dev:getriebe')).revision;
    expect(missing).toEqual([{ check: 'children_released', message: expect.objectContaining({ de: expect.not.stringContaining('100700') }) }]);
  });
  it('verlangt einen sauberen Abgleich und hält bei der Freigabe die Einbauorte fest', async () => {
    const b = await workbench(s.db, w => {
      w.part('schraube', { state: 'released' }); w.part('scheibe', { state: 'released' });
      w.assembly('gruppe', { places: ['schraube', 'schraube', 'schraube', 'scheibe'], lines: [{ part: 'schraube', quantity: 2 }, { part: 'scheibe' }] });
    });
    const id = b.revision['gruppe']!, open = [{ check: 'alignment_clean', message: { de: 'Eine Abweichung zwischen Design-BOM und EBOM ist offen.', en: expect.any(String) } }];
    expect((await get(b.part['gruppe']!)).revision.missing).toEqual(open);
    expect(await problem(move(id, 'in_review', 'dev:konstruktion'))).toMatchObject({ code: 'checks_failed', current: { missing: open } });
    // Eine begründete Abweichung hält die Freigabe nicht mehr auf
    const a = await call('alignmentGet', { id, body: {} }, 'dev:stueckliste');
    await call('alignmentException', { id, body: { version: a.version, rowId: a.rows.find(r => r.deviation === 'quantity')!.rowId, reason: 'Dritte Schraube liegt lose bei' } }, 'dev:stueckliste');
    expect((await get(b.part['gruppe']!)).revision.missing).toEqual([]);
    await release(id);
    expect(await s.db.query('select line_uid::text as line, created_by as by from alignment where revision_id = $1 and line_uid = $2::uuid', [id, b.line('gruppe', 'scheibe')])).toEqual([{ line: b.line('gruppe', 'scheibe'), by: s.user['dev:freigabe'] }]);
  });
});

describe('Neue Revision', () => {
  it('nimmt Dokumente, Zuordnung und Modellstand mit', async () => {
    const id = s.part['100310']!, from = s.revision['100310B']!, before = await get(id, from);
    const { revision } = await call('revisionCreate', { id, body: { fromRevisionId: from, reason: 'Anderer Absatz' } });
    expect(revision.designs).toMatchObject([{ designId: before.revision.designs[0]!.designId, label: 'C.1' }]);
    expect(revision.designs[0]!.designRevisionId).not.toBe(before.revision.designs[0]!.designRevisionId);
    expect(await s.db.query('select state from design_revision where id = $1', [revision.designs[0]!.designRevisionId])).toEqual([{ state: 'in_work' }]);
    const asm = s.part['100100']!, [head] = await s.db.query<{ released: number }>('select released_revision_id as released from part where id = $1', [asm]);
    expect(head).toBeDefined();
  });
  it('lässt je Bauteil nur eine offene Revision zu, auch gleichzeitig', async () => {
    const id = s.part['100310']!, body = { fromRevisionId: s.revision['100310B']!, reason: 'Zweimal' };
    const results = await Promise.allSettled([call('revisionCreate', { id, body }), call('revisionCreate', { id, body }, 'dev:alle')]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(toProblem((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason, 'x')).toMatchObject({ code: 'duplicate', current: { revision: { code: 'C' } } });
    expect((await problem(call('revisionCreate', { id: s.part['100411']!, body: { fromRevisionId: s.revision['100411B']!, reason: 'x' } }))).code).toBe('duplicate');
    expect((await problem(call('revisionCreate', { id: s.part['100411']!, body: { fromRevisionId: s.revision['100310B']!, reason: 'x' } }))).code).toBe('not_found');
    expect((await problem(call('revisionCreate', { id, body: { ...body, reason: '  ' } }))).code).toBe('validation');
  });
  it('ordnet sich einer Änderung in Arbeit zu', async () => {
    const id = s.part['100310']!, insert = async (state: string) => (await s.db.query<{ id: number }>("insert into change_order (number, title, state, area_id, owner_id, created_by) values ($1, 'Probe', $2, $3, $4, $4) returning id", [crypto.randomUUID(), state, area['getriebe'], s.user['dev:konstruktion']]))[0]!.id;
    const [draft, closed] = [await insert('draft'), await insert('approved')], body = { fromRevisionId: s.revision['100310B']!, reason: 'Sammeländerung' };
    expect((await problem(call('revisionCreate', { id, body: { ...body, changeId: closed } }))).code).toBe('locked');
    expect(await problem(call('revisionCreate', { id, body: { ...body, changeId: 999_999 } }))).toMatchObject({ code: 'validation', fields: [{ path: 'changeId' }] });
    const { revision } = await call('revisionCreate', { id, body: { ...body, changeId: draft } });
    expect(await s.db.query('select action, from_revision_id as "from", to_revision_id as "to" from change_item where change_id = $1', [draft])).toEqual([{ action: 'revise', from: body.fromRevisionId, to: revision.id }]);
  });
});

describe('Zwei Revisionen vergleichen', () => {
  it('nennt geänderte Angaben, Positionen und Geometrie', async () => {
    const b = await workbench(s.db, w => { w.part('schraube', { state: 'released' }); w.assembly('gruppe', { state: 'released', places: ['schraube', 'schraube'], lines: [{ part: 'schraube', quantity: 2, paths: ['schraube#1', 'schraube#2'] }] }); });
    const a = b.revision['gruppe']!, next = (await call('revisionCreate', { id: b.part['gruppe']!, body: { fromRevisionId: a, reason: 'Mehr' } })).revision, model = b.model['gruppe']!, own = next.designs[0]!.designRevisionId;
    expect(own).not.toBe(model);   // eigener Modellstand, noch mit gleicher Form
    const compare = (who: Subject = 'dev:alle', left = a, right = next.id) => call('revisionCompare', { id: left, other: right, body: {} }, who);
    expect(await compare()).toEqual({ attributes: [], ebom: [], geometry: { changed: false, leftDesignRevisionId: model, rightDesignRevisionId: own } });

    await call('revisionPatch', { id: next.id, body: { version: next.version, name: 'Gruppe neu' } });
    await s.db.query('update ebom_line set quantity = 3 where revision_id = $1', [next.id]);
    const c = await compare();
    expect(c.attributes).toEqual([{ key: '$name', left: 'gruppe', right: 'Gruppe neu' }]);
    expect(c.ebom).toMatchObject([{ change: 'changed', fields: ['quantity'], left: { quantity: 2 }, right: { quantity: 3 } }]);
    expect(c.geometry).toEqual({ changed: false, leftDesignRevisionId: model, rightDesignRevisionId: own });
    await s.db.query('update design_position set transform[4] = transform[4] + 5 where parent_revision_id = $1 and sort = 0', [own]);
    expect((await compare()).geometry.changed).toBe(true);
  });
  it('zeigt gesperrte Bauteile nicht', async () => {
    expect(await problem(call('revisionCompare', { id: s.revision['100700A']!, other: s.revision['100700A']!, body: {} }, 'dev:getriebe'))).toMatchObject({ code: 'not_found' });
  });
});
