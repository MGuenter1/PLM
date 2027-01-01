import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Input, RouteName } from '@plm/contracts';
import { createDispatch, enqueue, isWrite, record, toProblem, type Handlers } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem;
beforeAll(async () => { s = await startSystem({ parallelJobs: 0 }); });
afterAll(() => s?.stop());
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const call = <N extends RouteName>(name: N, input: Input<N>, who: keyof TestSystem['user'] = 'dev:alle', requestId?: string) => s.app.call(name, input, { userId: s.user[who], requestId });

describe('Verteiler', () => {
  it('wandelt Text aus der Adresse um und prüft ihn', async () => {
    const out = await s.app.callRaw('partGet', { id: String(s.part['100411']), rule: 'released', fremd: 'x' }, { userId: s.user['dev:leser'] });
    expect(out).toMatchObject({ part: { number: '100411' }, revision: { code: 'B' } });
    expect(await problem(s.app.callRaw('partGet', { id: 'abc' }, { userId: s.user['dev:leser'] }))).toMatchObject({ code: 'validation', status: 422, fields: [{ path: 'id' }] });
    expect(await problem(s.app.callRaw('partGet', { id: '1', rule: 'date:morgen' }, { userId: s.user['dev:leser'] }))).toMatchObject({ code: 'validation', fields: [{ path: 'rule', code: 'pattern' }] });
  });
  it('nennt alle fehlerhaften Felder mit verständlichem Text', async () => {
    const out = await problem(s.app.callRaw('uploadStart', { body: { size: 'groß' } }, { userId: s.user['dev:alle'] }));
    expect(out.fields).toEqual([{ path: 'name', code: 'required', message: { de: 'Diese Angabe fehlt.', en: 'This value is missing.' } }, { path: 'size', code: 'type', message: expect.anything() }]);
  });
  it('prüft das Recht der Route und kennt nur aktive Benutzer', async () => {
    expect(await problem(call('draftGet', { body: {} }, 'dev:leser'))).toMatchObject({ code: 'forbidden', status: 403 });
    expect(await problem(s.app.callRaw('configGet', {}, { userId: 99999 }))).toMatchObject({ code: 'unauthenticated', status: 401 });
  });
  it('sagt bei noch fehlenden Funktionen klar Bescheid', async () => expect(await problem(createDispatch({ handlers: {} })('auditCheck', { body: {} }, s.app.context(s.user['dev:alle'])))).toMatchObject({ code: 'unavailable', message: { de: 'Diese Funktion ist noch nicht fertig.' } }));
  it('bemerkt eine Antwort, die nicht zum Vertrag passt', async () => {
    const dispatch = createDispatch({ checkOutput: true, handlers: { jobGet: async () => ({ id: 'x' }) as never } });
    expect(await problem(dispatch('jobGet', { id: 1 }, s.app.context(s.user['dev:alle'])))).toMatchObject({ code: 'internal' });
  });
  it('verrät keine Meldung der Datenbank', async () => {
    const run = (sql: string) => problem(createDispatch({ handlers: { mePatch: async ctx => { await ctx.db.query(sql); return ctx.config.me; } } })('mePatch', { body: {} }, s.app.context(s.user['dev:alle'])));
    const released = s.revision['100310B'], codes: [string, string][] = [
      [`update part_revision set name = 'x' where id = ${released}`, 'locked'], [`update part_revision set state = 'in_work' where id = ${released}`, 'transition'], ["insert into unit (code, dimension, label) values ('mm', 'x', '{}')", 'duplicate'],
      ['update part set area_id = 9999', 'validation'], ["update part set usage_state = 'x'", 'validation'], ['select * from gibt_es_nicht', 'internal'],
    ];
    for (const [sql, code] of codes) { const out = await run(sql); expect(out.code, sql).toBe(code); expect(JSON.stringify(out)).not.toMatch(/part_revision|relation|constraint|gibt_es_nicht/); }
  });
  it('kennt lesende und schreibende Routen', () => { expect(isWrite('partsQuery')).toBe(false); expect(isWrite('partGet')).toBe(false); expect(isWrite('mePatch')).toBe(true); });
});

describe('Schreiben', () => {
  const twice: Handlers = { mePatch: async (ctx, { body }) => { await record(ctx.db, { actorId: ctx.actor.id, objectType: 'probe', objectId: 1, partId: 1, action: 'probe', after: body, requestId: ctx.requestId }); return ctx.config.me; } };
  const count = async (id: string) => (await s.db.query<{ n: number }>('select count(*) as n from event where request_id = $1::uuid', [id]))[0]!.n;

  it('führt denselben Aufruf nur einmal aus, auch gleichzeitig', async () => {
    const id = randomUUID(), onCommitted = vi.fn(async () => {}), dispatch = createDispatch({ handlers: twice, onCommitted }), base = s.app.context(s.user['dev:alle']);
    const answers = await Promise.all([1, 2, 3].map(() => dispatch('mePatch', { body: { locale: 'de' } }, base, id)));
    for (const answer of answers) expect(answer).toEqual(answers[0]);   // aus JSONB kommt eine andere Reihenfolge der Schlüssel zurück
    expect(await dispatch('mePatch', { body: { locale: 'de' } }, base, id.toUpperCase())).toEqual(answers[0]);
    expect(await count(id)).toBe(1);
    expect(onCommitted.mock.calls).toEqual([[[1]]]);
  });
  it('lehnt dieselbe Kennung für einen anderen Aufruf ab', async () => {
    const id = randomUUID();
    await call('mePatch', { body: { settings: { a: 1 } } }, 'dev:alle', id);
    expect(await problem(call('mePatch', { body: { settings: { a: 2 } } }, 'dev:alle', id))).toMatchObject({ code: 'validation' });
    expect(await problem(call('mePatch', { body: {} }, 'dev:alle', 'keine-uuid'))).toMatchObject({ code: 'validation', fields: [{ path: 'X-Request-Id' }] });
  });
  it('nimmt nach einem Fehler alles zurück und lässt einen neuen Versuch zu', async () => {
    const id = randomUUID(); let broken = true;
    const dispatch = createDispatch({ handlers: { mePatch: async (ctx, input) => { const out = await twice.mePatch!(ctx, input); if (broken) throw new Error('Absturz'); return out; } } }), base = s.app.context(s.user['dev:alle']);
    expect(await problem(dispatch('mePatch', { body: {} }, base, id))).toMatchObject({ code: 'internal' });
    expect(await count(id)).toBe(0);
    broken = false;
    await dispatch('mePatch', { body: {} }, base, id);
    expect(await count(id)).toBe(1);
  });
  it('versucht es nach einer Verklemmung der Datenbank erneut', async () => {
    let round = 0;
    const dispatch = createDispatch({ handlers: { mePatch: async ctx => { if (++round < 3) throw Object.assign(new Error('deadlock detected'), { code: '40P01' }); return ctx.config.me; } } });
    await dispatch('mePatch', { body: {} }, s.app.context(s.user['dev:alle']));
    expect(round).toBe(3);
  });
  it('speichert eigene Einstellungen und zeigt sie sofort', async () => {
    expect(await call('mePatch', { body: { locale: 'en', settings: { farben: 'dunkel', dichte: 'eng' } } }, 'dev:leser')).toMatchObject({ locale: 'en', settings: { farben: 'dunkel' } });
    await call('mePatch', { body: { settings: { dichte: null } } }, 'dev:leser');
    expect((await call('configGet', { body: {} }, 'dev:leser')).me).toMatchObject({ locale: 'en', settings: { farben: 'dunkel' } });
    expect((await call('configGet', { body: {} }, 'dev:leser')).me.settings).not.toHaveProperty('dichte');
  });
});

describe('Konfiguration und Rechte', () => {
  it('liefert die Konfiguration mit Klassen, Attributen und eigenen Rechten', async () => {
    const config = await call('configGet', { body: {} });
    expect(config).toMatchObject({ release: 1, me: { displayName: 'Alex Berger' } });
    expect(config.classes.find(c => c.key === 'zahnrad')?.attributes.length).toBeGreaterThan(20);
    expect(config.areas.map(a => a.key)).toEqual(['getriebe', 'normteile', 'kundenprojekt']);
  });
  it('zeigt einen gesperrten Bereich nur Berechtigten', async () => {
    expect((await call('configGet', { body: {} }, 'dev:getriebe')).areas.map(a => a.key)).toEqual(['getriebe', 'normteile']);
    expect(await problem(call('partGet', { id: s.part['100700']!, body: {} }, 'dev:getriebe'))).toMatchObject({ code: 'not_found' });
    const tree = await call('ebomTree', { id: s.revision['100110A']!, depth: 1, body: {} }, 'dev:getriebe');
    expect(tree.parts.hidden).toEqual([1]);
    expect(tree.parts.number).toEqual(['100100', '']);
    expect(tree.parts.name[1]).toBe('');
    const query = { filters: [], sort: [], columns: [], facets: ['$area'], offset: 0, limit: 500 };
    const all = await call('partsQuery', { body: query }), some = await call('partsQuery', { body: query }, 'dev:getriebe');
    expect(all.total - some.total).toBe(1);
    expect(JSON.stringify(some)).not.toContain('100700');
    expect((await call('partsRows', { body: { revisionIds: [s.revision['100700A']!], columns: ['laenge'] } }, 'dev:getriebe'))[0]).toMatchObject({ hidden: true, number: '', name: '', attrs: {} });
  });
  it('rechnet Rechte je Bereich, auch geerbt', async () => {
    const actor = s.app.context(s.user['dev:getriebe']).actor, id = async (key: string) => (await s.db.query<{ id: number }>('select id from area where key = $1', [key]))[0]!.id;
    expect(actor.can('part.edit')).toBe(true);
    expect(actor.can('part.edit', await id('getriebe'))).toBe(true);
    expect(actor.can('part.edit', await id('normteile'))).toBe(false);
    expect(actor.can('part.edit', null)).toBe(false);
    await s.db.query("insert into area (key, name, parent_id, restricted) values ('sg', '{\"de\":\"SG\"}', $1, true)", [await id('getriebe')]);
    await vi.waitFor(async () => { const fresh = s.app.context(s.user['dev:getriebe']).actor; expect(fresh.can('part.edit', await id('sg'))).toBe(true); });
    expect((s.app.context(s.user['dev:getriebe']).actor.visibleAreas as Set<number>).has(await id('sg'))).toBe(true);
  });
});

describe('Aufträge abfragen', () => {
  it('zeigt einen Auftrag nur dem Auftraggeber und dem Betrieb', async () => {
    const job = await enqueue(s.db, 'probe', { a: 1 }, { createdBy: s.user['dev:konstruktion'] });
    expect(await call('jobGet', { id: job.id, body: {} }, 'dev:konstruktion')).toMatchObject({ kind: 'probe', state: 'waiting' });
    expect(await call('jobGet', { id: job.id, body: {} }, 'dev:administration')).toMatchObject({ id: job.id });
    expect(await problem(call('jobGet', { id: job.id, body: {} }, 'dev:leser'))).toMatchObject({ code: 'not_found' });
  });
});
