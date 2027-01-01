import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Change, Input, RouteName } from '@plm/contracts';
import { toProblem } from '@plm/core';
import { startSystem, until, type TestSystem } from '@plm/testdata/testing';
import { workbench, type Bench } from '@plm/testdata/workbench';
import type { Subject } from '../../testdata/src/people.ts';

let s: TestSystem;
const open: TestSystem[] = [];
beforeEach(async () => { s = await startSystem(); open.push(s); });
afterAll(async () => { for (const x of open) { const errors = x.errors; await x.stop(); expect(errors).toEqual([]); } });

const call = <N extends RouteName>(name: N, input: Input<N>, who: Subject = 'dev:konstruktion') => s.app.call(name, input, { userId: s.user[who] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const get = (id: number, who: Subject = 'dev:alle') => call('changeGet', { id, body: {} }, who);
const move = (c: Change, to: Input<'changeTransition'>['body']['to'], who: Subject = 'dev:konstruktion', more: Partial<Input<'changeTransition'>['body']> = {}) => call('changeTransition', { id: c.id, body: { version: c.version, to, ...more } }, who);
const notices = async (who: Subject) => (await call('notificationList', { body: {} }, who)).filter(n => Date.parse(n.createdAt) > started).map(n => [n.kind, n.payload.text.de]);
let started = 0;
beforeEach(() => { started = Date.now() - 2000; });
const states = async (ids: number[]) => [...new Set((await s.db.query<{ state: string }>('select state from part_revision where id = any($1::bigint[])', [ids])).map(r => r.state))];

/** Baugruppe aus einer Zahl von Teilen, alles in Arbeit und vollständig */
async function assembly(count: number): Promise<Bench> {
  const b = await workbench(s.db, w => {
    for (let i = 1; i < count; i++) w.part(`t${i}`, { cls: 'drehteil', model: false, attrs: { werkstoff: 's235jr', masse: 1, durchmesser: 10, laenge: 20 } });
    w.assembly('bg', { model: false, lines: Array.from({ length: count - 1 }, (_, i) => ({ part: `t${i + 1}` })) });
  });
  await s.app.rebuildIndexes();
  return b;
}
const gather = (b: Bench, title = 'Erste Freigabe') => call('changeCreate', { body: { title, addParts: Object.values(b.part).map(partId => ({ partId, action: 'new' as const })) } });

describe('Gemeinsame Freigabe', () => {
  it('gibt eine Baugruppe mit 200 Teilen ganz oder gar nicht frei', async () => {
    const b = await assembly(200), ids = Object.values(b.revision), draft = await gather(b);
    expect(draft).toMatchObject({ state: 'draft', number: expect.stringMatching(/^Ä-/) });
    expect(draft.items).toHaveLength(200);
    // Die Unterteile werden mit freigegeben, der Baugruppe fehlt deshalb nichts
    expect(draft.items.flatMap(i => i.missing)).toEqual([]);
    const review = await move(draft, 'in_review');
    expect(await states(ids)).toEqual(['in_review']);

    // Ein Fehler beim letzten Teil: nichts davon bleibt, auch kein Protokoll und keine Entscheidung
    const last = b.part['t199']!, before = await s.db.query('select count(*)::int as n from event');
    await s.db.exec(`create function stoerung() returns trigger language plpgsql as $$ begin if new.part_id = ${last} and new.state = 'released' then raise exception 'Störung'; end if; return new; end $$; create trigger stoerung before update on part_revision for each row execute function stoerung()`);
    expect((await problem(move(review, 'approved', 'dev:freigabe'))).status).toBeGreaterThanOrEqual(400);
    await s.db.exec('drop trigger stoerung on part_revision');
    s.errors.length = 0;
    expect(await states(ids)).toEqual(['in_review']);
    expect(await s.db.query('select count(*)::int as n from event')).toEqual(before);
    expect(await get(draft.id)).toMatchObject({ state: 'in_review', version: review.version, approvals: [{ step: 1 }] });
    expect((await get(draft.id)).approvals[0]!.decision).toBeUndefined();

    // Eine Lücke bei einem einzigen Teil hält alle auf und nennt das Teil
    await s.db.query("update part_revision set attrs = attrs - 'masse' where id = $1", [b.revision['t7']]);
    expect(await problem(move(review, 'approved', 'dev:freigabe'))).toMatchObject({ code: 'checks_failed', current: { missing: [{ attributeKey: 'masse', partId: b.part['t7'] }] } });
    expect(await states(ids)).toEqual(['in_review']);
    await s.db.query("update part_revision set attrs = attrs || '{\"masse\": 1}' where id = $1", [b.revision['t7']]);

    const done = await move(review, 'approved', 'dev:freigabe');
    expect(done).toMatchObject({ state: 'implemented', closedAt: expect.any(String), approvals: [{ decision: 'approved', decidedBy: s.user['dev:freigabe'] }] });
    expect(await states(ids)).toEqual(['released']);
    expect(await s.db.query('select count(*)::int as n from part p join part_revision r on r.id = p.released_revision_id where r.id = any($1::bigint[]) and r.change_id = $2', [ids, draft.id])).toEqual([{ n: 200 }]);
    // Der Stand der Baugruppe ist als Baseline festgehalten, der Index kennt ihn schon
    expect(await s.db.query('select kind, root_revision_id as root from baseline where root_revision_id = $1', [b.revision['bg']])).toEqual([{ kind: 'release', root: b.revision['bg'] }]);
    expect((await call('partGet', { id: last, body: {} }, 'dev:leser')).revision.state).toBe('released');
  });
  it('geht erst in Prüfung, wenn nichts fehlt, und nennt zu jeder Angabe das Teil', async () => {
    const b = await workbench(s.db, w => { w.part('welle', { cls: 'drehteil', model: false, attrs: { werkstoff: 's235jr', durchmesser: 10 } }); w.part('ring', { model: false }); w.assembly('bg', { model: false, lines: [{ part: 'welle' }, { part: 'ring' }] }); });
    await s.app.rebuildIndexes();
    const c = await call('changeCreate', { body: { title: 'Nur ein Teil davon', addParts: [{ partId: b.part['bg']!, action: 'new' }, { partId: b.part['welle']!, action: 'new' }] } });
    const welle = c.items.find(i => i.part.id === b.part['welle'])!, bg = c.items.find(i => i.part.id === b.part['bg'])!;
    expect(welle.missing).toEqual(['masse', 'laenge'].map(attributeKey => expect.objectContaining({ attributeKey, partId: b.part['welle'], revisionId: b.revision['welle'] })));
    expect(bg.missing).toEqual([expect.objectContaining({ check: 'children_released', partId: b.part['ring'] })]);
    const p = await problem(move(c, 'in_review'));
    expect(p).toMatchObject({ code: 'checks_failed', status: 422 });
    expect((p.current as { missing: unknown[] }).missing).toHaveLength(3);
    expect(await states(Object.values(b.revision))).toEqual(['in_work']);
  });
  it('löst die freigegebene Revision ab, zieht zurück und kündigt an', async () => {
    const [raised, gone, old] = ['100310', '100313', '100413'].map(n => s.part[n]!) as [number, number, number], was = (await call('partGet', { id: raised, body: {} })).part;
    let c = await call('changeCreate', { body: { title: 'Aufräumen', reasonKey: 'verbesserung', addParts: [{ partId: raised, action: 'revise' }, { partId: gone, action: 'withdraw' }, { partId: old, action: 'replace' }] } });
    expect(c.items.find(i => i.part.id === raised)).toMatchObject({ action: 'revise', part: { state: 'in_work' } });
    expect(c.items.find(i => i.part.id === old)!.missing).toMatchObject([{ attributeKey: '$replaced_by', partId: old }]);
    expect((await problem(move(c, 'in_review'))).code).toBe('checks_failed');
    const part = (await call('partGet', { id: old, body: {} })).part;
    await call('partPatch', { id: old, body: { version: part.version, replacedBy: raised } });
    c = await get(c.id, 'dev:konstruktion');
    const open = c.items.flatMap(i => i.missing);
    expect(open).toEqual([]);
    c = await move(await move(c, 'in_review'), 'approved', 'dev:freigabe');
    expect((await call('partGet', { id: raised, body: {} })).part.revisions.slice(-2).map(r => [r.code === was.revisions.at(-1)!.code, r.state])).toEqual([[true, 'superseded'], [false, 'released']]);
    expect((await call('partGet', { id: gone, body: {} })).revision.state).toBe('withdrawn');
    expect((await call('partGet', { id: old, body: {} })).part.usage).toBe('phase_out');
  });
  it('gilt erst ab dem Stichtag, wenn einer gesetzt ist', async () => {
    const b = await assembly(2);
    let c = await call('changeCreate', { body: { title: 'Später', effectiveOn: '2099-05-01', addParts: Object.values(b.part).map(partId => ({ partId, action: 'new' as const })) } });
    c = await move(await move(c, 'in_review'), 'approved', 'dev:freigabe');
    expect(c).toMatchObject({ state: 'approved', effectiveOn: '2099-05-01' });
    expect(await s.db.query('select distinct valid_from as day from part_revision where change_id = $1', [c.id])).toEqual([{ day: '2099-05-01' }]);
    await s.db.query("update change_order set effective_on = '2020-01-01' where id = $1", [c.id]);
    await s.app.enqueue('system.reminders', {});
    await until(async () => (await get(c.id)).state === 'implemented');
  });
});

describe('Vier Augen', () => {
  it('lässt niemanden die eigene Arbeit freigeben, auch nicht über eine Änderung', async () => {
    const b = await assembly(3), parts = Object.values(b.part).map(partId => ({ partId, action: 'new' as const }));
    // selbst angelegt und eingereicht
    const own = await move(await call('changeCreate', { body: { title: 'Eigene', addParts: parts } }, 'dev:alle'), 'in_review', 'dev:alle');
    expect(own.ownWork).toBe(true);
    expect(await problem(move(own, 'approved', 'dev:alle'))).toMatchObject({ code: 'forbidden', message: { de: expect.stringContaining('zweite Person') } });
    const back = await move(own, 'draft', 'dev:freigabe', { comment: 'Bitte noch einmal' });
    await move(back, 'cancelled', 'dev:alle');

    // fremde Änderung, aber an einem der Teile mitgearbeitet
    const other = await gather(b), part = await call('partGet', { id: b.part['t1']!, body: {} });
    await call('revisionPatch', { id: b.revision['t1']!, body: { version: part.revision.version, set: { laenge: 33 } } }, 'dev:alle');
    const asked = await move(await get(other.id, 'dev:konstruktion'), 'in_review');
    expect((await get(other.id)).ownWork).toBe(true);
    expect((await problem(move(asked, 'approved', 'dev:alle'))).code).toBe('forbidden');
    expect((await problem(move(asked, 'approved'))).code).toBe('forbidden');
    expect(await states(Object.values(b.revision))).toEqual(['in_review']);

    // Der Umweg über eine einzelne Revision ist zu, solange sie zur Änderung gehört
    const [row] = await s.db.query<{ version: number }>('select version from part_revision where id = $1', [b.revision['t2']]);
    expect(await problem(call('revisionTransition', { id: b.revision['t2']!, body: { version: row!.version, to: 'released' } }, 'dev:freigabe'))).toMatchObject({ code: 'locked', current: { changeId: other.id } });
    expect((await move(asked, 'approved', 'dev:freigabe')).state).toBe('implemented');
  });
  it('gilt nicht, wenn der Bereich darauf verzichtet, und hält das fest', async () => {
    await s.db.query("update area set single_person = true where key = 'getriebe'");
    await call('mePatch', { body: { locale: 'de' } }, 'dev:alle');
    const b = await assembly(2), c = await call('changeCreate', { body: { title: 'Allein', addParts: Object.values(b.part).map(partId => ({ partId, action: 'new' as const })) } }, 'dev:alle');
    const review = await move(c, 'in_review', 'dev:alle');
    expect(review.ownWork).toBe(false);
    expect((await move(review, 'approved', 'dev:alle')).state).toBe('implemented');
    expect(await s.db.query("select after from event where object_type = 'change' and action = 'approved' and object_id = $1", [String(c.id)])).toEqual([{ after: { state: 'implemented', singlePerson: true } }]);
  });
});

describe('Bearbeiten', () => {
  it('nimmt Teile auf und wieder heraus, ohne Spuren zu hinterlassen', async () => {
    const id = s.part['100310']!, before = (await call('partGet', { id, body: {} })).part;
    const c = await call('changeCreate', { body: { title: 'Versuch' } }), more = await call('changePatch', { id: c.id, body: { addParts: [{ partId: id, action: 'new' }] } });
    expect(more.items).toMatchObject([{ action: 'revise', fromRevisionId: before.releasedRevisionId }]);
    // Zweimal aufnehmen ist kein Fehler, in zwei Änderungen schon
    expect((await call('changePatch', { id: c.id, body: { addParts: [{ partId: id, action: 'revise' }] } })).items).toHaveLength(1);
    expect(await problem(call('changeCreate', { body: { title: 'Zweite', addParts: [{ partId: id, action: 'revise' }] } }))).toMatchObject({ code: 'validation', fields: [{ path: 'addParts.0', message: { de: expect.stringContaining(c.number) } }] });
    const less = await call('changePatch', { id: c.id, body: { version: more.version, removeParts: [id] } });
    expect(less.items).toEqual([]);
    expect((await call('partGet', { id, body: {} })).part.revisions).toEqual(before.revisions);
    // Ist schon daran gearbeitet, bleibt die Revision in Arbeit
    const again = await call('changePatch', { id: c.id, body: { addParts: [{ partId: id, action: 'revise' }] } }), revision = again.items[0]!.toRevisionId!;
    await call('revisionPatch', { id: revision, body: { version: 1, name: 'Bearbeitet' } });
    await call('changePatch', { id: c.id, body: { version: again.version, removeParts: [id] } });
    expect((await call('partGet', { id, body: {} })).revision).toMatchObject({ id: revision, state: 'in_work', name: 'Bearbeitet' });
  });
  it('prüft Angaben, Rechte und gleichzeitige Änderungen', async () => {
    expect(await problem(call('changeCreate', { body: { title: '  ' } }))).toMatchObject({ code: 'validation', fields: [{ path: 'title' }] });
    const c = await call('changeCreate', { body: { title: 'Angaben', dueOn: '2099-01-31' } });
    expect(c).toMatchObject({ title: 'Angaben', dueOn: '2099-01-31', ownerId: s.user['dev:konstruktion'] });
    expect(await problem(call('changePatch', { id: c.id, body: { version: c.version, reasonKey: 'quatsch', ownerId: 999_999, dueOn: '2099-02-31', set: { werkstoff: 's235jr' } } }))).toMatchObject({ code: 'validation', fields: ['reasonKey', 'ownerId', 'dueOn', 'werkstoff'].map(path => expect.objectContaining({ path })) });
    const next = await call('changePatch', { id: c.id, body: { version: c.version, title: 'Neu', dueOn: null, reasonKey: 'verbesserung' } });
    expect(next).toMatchObject({ title: 'Neu', reasonKey: 'verbesserung' });
    expect(next.dueOn).toBeUndefined();
    expect(await problem(call('changePatch', { id: c.id, body: { version: c.version, title: 'Zu spät' } }))).toMatchObject({ code: 'conflict', current: { title: 'Neu' } });
    expect((await problem(call('changePatch', { id: c.id, body: { version: next.version, title: 'x' } }, 'dev:leser'))).code).toBe('forbidden');
    expect((await problem(move(next, 'approved', 'dev:freigabe'))).code).toBe('transition');
    expect((await problem(move(next, 'in_review'))).code).toBe('checks_failed');   // noch kein Teil
  });
  it('verrät nichts über gesperrte Teile', async () => {
    const hidden = s.part['100700']!, area = (await s.db.query<{ id: number }>("select id from area where key = 'getriebe'"))[0]!.id;
    const c = await call('changeCreate', { body: { title: 'Gemischt', areaId: area, addParts: [{ partId: hidden, action: 'revise' }, { partId: s.part['100310']!, action: 'revise' }] } });
    const seen = await get(c.id, 'dev:getriebe'), row = seen.items.find(i => i.part.hidden)!;
    expect(row).toMatchObject({ part: { hidden: true, number: '' }, missing: [] });
    expect((await problem(call('changeCreate', { body: { title: 'x', areaId: area, addParts: [{ partId: hidden, action: 'revise' }] } }, 'dev:getriebe'))).fields).toMatchObject([{ path: 'addParts.0', code: 'not_found' }]);
    expect(await call('changeList', { body: {}, text: '100700' }, 'dev:getriebe')).toEqual([]);
  });
});

describe('Überblick', () => {
  it('zeigt die Auswirkung über den Verwendungsnachweis', async () => {
    const [sample] = await call('changeList', { body: {}, text: 'Ä-0001' }, 'dev:alle'), { rows, total } = await call('changeImpact', { id: sample!.id, body: {} }, 'dev:alle');
    expect(total).toBe(rows.length);
    expect(rows.map(r => r.parent.number)).toEqual(expect.arrayContaining(['100100']));
    expect(rows.find(r => r.parent.number === '100100')).toMatchObject({ level: 1, inChange: false });
    expect(rows.find(r => r.parent.number === '100400')).toMatchObject({ level: 1, via: [s.part['100411']], inChange: true });
  });
  it('sammelt, was zu entscheiden ist, und nimmt eigene Arbeit aus', async () => {
    const b = await assembly(2), c = await move(await gather(b), 'in_review'), single = await call('partCreate', { body: { classKey: 'drehteil', areaId: (await get(c.id)).areaId, name: 'Einzeln', attrs: { werkstoff: 's235jr', masse: 1, durchmesser: 10, laenge: 21 } } });
    await call('revisionTransition', { id: single.revision.id, body: { version: 1, to: 'in_review' } });
    const list = await call('workList', { body: {} }, 'dev:freigabe');
    expect(list.toDecide.map(d => d.change?.number ?? d.part?.id)).toEqual(expect.arrayContaining([single.part.id, c.number]));
    const mine = await call('workList', { body: {} });
    expect(mine.toDecide).toEqual([]);
    expect(mine.recent[0]!.id).toBe(single.part.id);
    expect((await call('changeList', { body: {}, open: true }, 'dev:freigabe')).find(x => x.id === c.id)).toMatchObject({ toDecide: true, parts: 2 });
    expect((await call('changeList', { body: {}, mine: true, state: 'in_review' })).map(x => [x.id, x.toDecide])).toEqual([[c.id, false]]);
  });
  it('nennt auf dem Schnellweg eine Änderung im Hintergrund', async () => {
    const { part, revision } = await call('partCreate', { body: { classKey: 'drehteil', areaId: (await s.db.query<{ id: number }>("select id from area where key = 'getriebe'"))[0]!.id, name: 'Schnell', attrs: { werkstoff: 's235jr', masse: 1, durchmesser: 10, laenge: 22 } } });
    await call('revisionTransition', { id: revision.id, body: { version: 1, to: 'in_review' } });
    await call('revisionTransition', { id: revision.id, body: { version: 2, to: 'released' } }, 'dev:freigabe');
    const changeId = (await call('partGet', { id: part.id, body: {} })).revision.changeId!;
    expect(await get(changeId)).toMatchObject({ state: 'implemented', items: [{ action: 'new', part: { id: part.id }, toRevisionId: revision.id }] });
  });
});

describe('Benachrichtigungen', () => {
  it('begleiten die Änderung', async () => {
    const b = await assembly(2);
    await call('subscribe', { id: b.part['t1']!, body: { on: true } }, 'dev:leser');
    expect((await call('partGet', { id: b.part['t1']!, body: {} }, 'dev:leser')).part.subscribed).toBe(true);
    let c = await gather(b);
    expect(await problem(move(c, 'in_review', 'dev:konstruktion', { assigneeId: s.user['dev:leser'] }))).toMatchObject({ code: 'validation', fields: [{ path: 'assigneeId' }] });
    c = await move(c, 'in_review', 'dev:konstruktion', { assigneeId: s.user['dev:freigabe'] });
    expect(await notices('dev:freigabe')).toEqual([['review', expect.stringContaining(c.number)]]);
    expect(await notices('dev:alle')).toEqual([]);
    expect((await problem(move(c, 'draft', 'dev:freigabe'))).code).toBe('validation');
    c = await move(c, 'draft', 'dev:freigabe', { comment: 'Länge prüfen' });
    expect((await notices('dev:konstruktion'))[0]).toEqual(['returned', expect.stringContaining('Länge prüfen')]);
    await move(await move(c, 'in_review'), 'approved', 'dev:freigabe');
    expect((await notices('dev:konstruktion'))[0]).toEqual(['released', expect.stringContaining('ist freigegeben')]);
    expect((await notices('dev:leser')).map(n => n[0])).toEqual(['released']);
  });
  it('tragen Kommentare zu allen im Gespräch, nicht zur schreibenden Person', async () => {
    const b = await assembly(2), partId = b.part['t1']!, root = await call('commentCreate', { id: partId, body: { body: 'Passt die Länge?' } }, 'dev:stueckliste');
    expect(await notices('dev:konstruktion')).toEqual([['comment', expect.stringContaining('Passt die Länge?')]]);
    await call('commentCreate', { id: partId, body: { parentId: root.id, body: 'Ja' } });
    expect(await notices('dev:stueckliste')).toEqual([['comment', expect.stringContaining('„Ja“')]]);
    expect(await notices('dev:konstruktion')).toHaveLength(1);
    expect(await problem(call('commentCreate', { id: partId, body: { body: 'x', anchor: { designRevisionId: 999_999, path: [], point: [0, 0, 0], camera: null } } }))).toMatchObject({ fields: [{ path: 'anchor' }] });
  });
  it('erinnern genau einmal vor Ablauf eines Datums', async () => {
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), b = await assembly(3);
    for (const [key, date] of [['t1', day(20)], ['t2', day(200)]] as const) await s.db.query("update part_revision set attrs = attrs || jsonb_build_object('zertifikat_bis', $2::text) where id = $1", [b.revision[key], date]);
    const c = await call('changeCreate', { body: { title: 'Bald fällig', dueOn: day(1) } });
    for (let i = 0; i < 2; i++) { const { id } = await s.app.enqueue('system.reminders', {}); await until(async () => (await s.db.query<{ state: string }>('select state from job where id = $1', [id]))[0]!.state === 'done'); }
    const got = (await notices('dev:konstruktion')).filter(n => n[0] === 'reminder').map(n => n[1]!);
    expect(got.filter(t => t.includes('T-t1'))).toHaveLength(1);
    expect(got.filter(t => t.includes('T-t2'))).toHaveLength(0);
    expect(got.filter(t => t.includes(c.number))).toHaveLength(1);
  });
});
