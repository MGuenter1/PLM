import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Attrs, Input, RouteName } from '@plm/contracts';
import { toProblem } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import type { Subject } from '../../testdata/src/people.ts';

let s: TestSystem, getriebe: number, normteile: number, kundenprojekt: number;
beforeAll(async () => {
  s = await startSystem();
  const area = Object.fromEntries((await s.db.query<{ key: string; id: number }>('select key, id from area')).map(a => [a.key, a.id]));
  [getriebe, normteile, kundenprojekt] = [area['getriebe']!, area['normteile']!, area['kundenprojekt']!];
});
afterAll(async () => { const errors = s?.errors ?? []; await s?.stop(); expect(errors).toEqual([]); });

const call = <N extends RouteName>(name: N, input: Input<N>, who: Subject = 'dev:alle') => s.app.call(name, input, { userId: s.user[who] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const paths = async (run: Promise<unknown>) => { const p = await problem(run); return [p.code, ...(p.fields ?? []).map(f => `${f.path}:${f.code}`)]; };
const create = (body: Partial<Input<'partCreate'>['body']> = {}, who?: Subject) => call('partCreate', { body: { classKey: 'drehteil', areaId: getriebe, name: `Probe ${crypto.randomUUID()}`, attrs: {}, ...body } }, who);
const screw = (laenge: number, more: Attrs = {}) => ({ classKey: 'zylinderschraube', areaId: normteile, name: '', attrs: { norm: 'iso_4762', gewinde: 'm8', laenge, festigkeitsklasse: '8_8', ...more } });
const detail = (id: number, revision?: number) => call('partGet', { id, ...(revision && { revision }), body: {} });
const events = async (partId: number) => (await call('partHistory', { id: partId, body: {} })).map(e => e.action);

describe('Anlegen', () => {
  it('vergibt Nummer, Name nach Regel und erste Revision, sofort auffindbar und mit Protokoll', async () => {
    const { part, revision } = await create(screw(35));
    expect(part).toMatchObject({ number: expect.stringMatching(/^\d{6}$/), baseUnit: 'Stk', usage: 'active', version: 1, latestRevisionId: revision.id });
    expect(revision).toMatchObject({ code: 'A', state: 'in_work', name: 'Zylinderschraube ISO 4762 M8×35 – 8.8', names: { en: expect.stringContaining('Socket head screw') } });
    expect((await call('partsQuery', { body: { text: 'm8×35', filters: [], sort: [], columns: [], facets: [], offset: 0, limit: 5 } })).rows.map(r => r.number)).toEqual([part.number]);
    expect(await call('partHistory', { id: part.id, body: {} })).toMatchObject([{ action: 'created', actorId: s.user['dev:alle'], after: { number: part.number, attrs: { laenge: 35 } } }]);
  });
  it('nennt jede unpassende Angabe mit ihrem Feld', async () => {
    expect(await paths(create({ classKey: 'zylinderschraube', attrs: { gewinde: 'm99', laenge: -1, teilkreis: 4, erfunden: 1 } }))).toEqual(['validation', 'teilkreis:read_only', 'erfunden:unknown', 'gewinde:not_in_list', 'laenge:min', 'norm:required']);
    expect(await paths(create({ attrs: { zaehnezahl: 4 } }))).toEqual(['validation', 'zaehnezahl:unknown']);
    expect(await paths(create({ classKey: 'bauteil' }))).toEqual(['validation', 'classKey:not_allowed']);
    expect(await paths(create({ classKey: 'fehlt' }))).toEqual(['validation', 'classKey:unknown']);
    expect(await paths(create({ baseUnit: 'Eimer' }))).toEqual(['validation', 'baseUnit:unknown']);
    expect(await paths(create({ attrs: { masse_berechnet: 3 } }))).toEqual(['validation', 'masse_berechnet:read_only']);
    expect(await paths(create({ attrs: { ansprechpartner: 999_999 } }))).toEqual(['validation', 'ansprechpartner:not_found']);
    expect(await paths(create({ name: '' }))).toEqual(['validation', 'name:required']);
    expect(await paths(create({ name: 'x'.repeat(201) }))).toEqual(['validation', 'name:max_length']);
  });
  it('achtet auf Rechte und Bereiche', async () => {
    expect(await paths(create({}, 'dev:leser'))).toEqual(['forbidden']);
    expect(await paths(create({ areaId: kundenprojekt }, 'dev:getriebe'))).toEqual(['validation', 'areaId:not_found']);
    expect(await paths(create({ areaId: normteile }, 'dev:getriebe'))).toEqual(['forbidden']);
    expect((await create({ areaId: getriebe }, 'dev:getriebe')).part.areaId).toBe(getriebe);
  });
  it('200 gleichzeitige Anlagen ergeben 200 verschiedene Nummern, auch neben von Hand vergebenen', async () => {
    const [{ next }] = await s.db.query<{ next: number }>("select next_value as next from number_scheme where key = 'part'") as [{ next: number }];
    for (const off of [3, 50, 51, 120]) await s.db.query("insert into part (number, class_key, base_unit, area_id, created_by) values ($1, 'drehteil', 'Stk', $2, $3)", [String(next + off), getriebe, s.user['dev:alle']]);
    const made = await Promise.all(Array.from({ length: 200 }, (_, i) => create({ name: `Gleichzeitig ${i}` })));
    expect(new Set(made.map(m => m.part.number)).size).toBe(200);
    await s.db.query('delete from part where latest_revision_id is null');
  });
  it('lässt nach einem Abbruch höchstens Lücken', async () => {
    const before = (await create()).part.number;
    await problem(create({ designRevisionId: 999_999 }));
    expect(Number((await create()).part.number)).toBeGreaterThan(Number(before));
  });
});

describe('Kopieren', () => {
  it('übernimmt Werte und Namen, aber keine Werte, die nur zum Original gehören', async () => {
    const source = await create({ name: 'Buchse lang', attrs: { durchmesser: 30, laenge: 80, werkstoff: 's235jr', sap_nummer: 'SAP-1', lieferzeit: 12 } });
    const copy = await create({ attrs: { laenge: 60, werkstoff: null }, name: undefined, copyFrom: { revisionId: source.revision.id, ebom: false }, duplicateNote: 'Kürzere Ausführung' });
    expect(copy).toMatchObject({ part: { predecessorId: source.part.id, attrs: { lieferzeit: 12 } }, revision: { name: 'Buchse lang', attrs: { durchmesser: 30, laenge: 60 } } });
    expect(copy.part.attrs).not.toHaveProperty('sap_nummer');
    expect(copy.revision.attrs).not.toHaveProperty('werkstoff');
  });
  it('kopiert die Stückliste nur mit dem Recht dazu', async () => {
    const body = { classKey: 'baugruppe', name: 'Zwischenwelle, Variante', copyFrom: { revisionId: s.revision['100400B']!, ebom: true } };
    expect(await paths(create(body, 'dev:konstruktion'))).toEqual(['forbidden']);
    const copy = await create(body), lines = (id: number) => s.db.query<{ find: number }>('select find_no as find, child_part_id, quantity from ebom_line where revision_id = $1 order by find_no', [id]);
    expect(await lines(copy.revision.id)).toEqual(await lines(s.revision['100400B']!));
  });
  it('verrät kein Original aus einem gesperrten Bereich', async () => {
    expect(await paths(create({ copyFrom: { revisionId: s.revision['100700A']!, ebom: false } }, 'dev:getriebe'))).toEqual(['not_found']);
  });
});

describe('Dubletten', () => {
  it('verlangt einen Grund, wenn es das Teil wohl schon gibt', async () => {
    const first = await create(screw(45));
    const p = await problem(create(screw(45, { festigkeitsklasse: '8_8' })));
    expect(p).toMatchObject({ code: 'duplicate', fields: [{ path: 'duplicateNote' }], current: [{ part: { number: first.part.number }, score: 1 }] });
    // Andere Festigkeit ist ein anderes Teil
    expect((await create(screw(45, { festigkeitsklasse: '10_9' }))).part.number).not.toBe(first.part.number);
    const again = await create({ ...screw(45), duplicateNote: 'Andere Bezugsquelle' });
    expect((await call('partHistory', { id: again.part.id, body: {} })).at(-1)).toMatchObject({ action: 'created', note: 'Andere Bezugsquelle' });
  });
  it('findet gleiche und ähnliche Namen, gleiche Norm mit Maßen und gleiche Form', async () => {
    const find = async (body: Input<'duplicates'>['body'], who?: Subject) => (await call('duplicates', { body }, who)).map(h => [h.part.number, h.reasons.join()]);
    expect(await find({ name: 'ZAHNRAD Z54' })).toContainEqual(['100411', 'name']);
    expect(await find({ name: 'Zwischnwelle' })).toContainEqual(['100410', 'name']);
    expect((await find({ attrs: { norm: 'din_625', innendurchmesser: 30, aussendurchmesser: 72, breite: 19 } })).map(h => h[0])).toEqual(['100413', '100416']);
    const [shape] = await s.db.query<{ hash: string }>('select g.shape_hash as hash from geometry g join design_revision dr on dr.geometry_id = g.id join revision_design rd on rd.design_revision_id = dr.id where rd.revision_id = $1', [s.revision['100411C']]);
    expect(await find({ shapeHash: shape!.hash })).toContainEqual(['100411', 'geometry']);
    expect(await find({ shapeHash: shape!.hash, exceptPartId: s.part['100411']! })).toEqual([]);
    expect(await find({ name: 'Anschlussflansch Nord' })).toContainEqual(['100700', 'name']);
    expect(await find({ name: 'Anschlussflansch Nord' }, 'dev:getriebe')).not.toContainEqual(['100700', 'name']);
  });
  it('hält eindeutige Werte auch bei gleichzeitigen Änderungen eindeutig', async () => {
    const two = [await create(), await create()], set = (p: typeof two[0], v: string) => call('partPatch', { id: p.part.id, body: { version: p.part.version, set: { sap_nummer: v } } });
    const results = await Promise.allSettled(two.map(p => set(p, 'SAP-77')));
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = two[results.findIndex(r => r.status === 'rejected')]!, won = two[results.findIndex(r => r.status === 'fulfilled')]!;
    expect(await problem(set(lost, 'sap-77'))).toMatchObject({ code: 'validation' });
    expect(await problem(set(lost, 'SAP-77'))).toMatchObject({ code: 'duplicate', fields: [{ path: 'sap_nummer', message: { de: expect.stringContaining(won.part.number) } }] });
    // Wer den Wert abgibt, macht ihn frei
    await call('partPatch', { id: won.part.id, body: { version: won.part.version + 1, set: { sap_nummer: null } } });
    expect((await set(lost, 'SAP-77')).part.attrs['sap_nummer']).toBe('SAP-77');
  });
});

describe('Ändern', () => {
  it('meldet einen Konflikt mit dem aktuellen Stand, wenn zwei dasselbe ändern', async () => {
    const { part, revision } = await create({ attrs: { laenge: 10 } }), patch = (laenge: number, who: Subject) => call('revisionPatch', { id: revision.id, body: { version: revision.version, set: { laenge } } }, who);
    const results = await Promise.allSettled([patch(11, 'dev:alle'), patch(12, 'dev:konstruktion')]), won = results.findIndex(r => r.status === 'fulfilled');
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const lost = toProblem((results[1 - won] as PromiseRejectedResult).reason, 'x');
    expect(lost).toMatchObject({ code: 'conflict', current: { revision: { version: 2, attrs: { laenge: [11, 12][won] } } } });
    expect((await detail(part.id)).revision.attrs['laenge']).toBe([11, 12][won]);
    const head = (await detail(part.id)).part;
    await call('partPatch', { id: part.id, body: { version: head.version, usage: 'phase_out' } });
    expect(await problem(call('partPatch', { id: part.id, body: { version: head.version, usage: 'blocked' } }))).toMatchObject({ code: 'conflict', current: { part: { usage: 'phase_out' } } });
  });
  it('führt berechnete Werte und die Benennung nach Regel mit, ein eigener Name bleibt', async () => {
    const { part, revision } = await create(screw(55)), patch = (body: Omit<Input<'revisionPatch'>['body'], 'version'>, version: number) => call('revisionPatch', { id: revision.id, body: { version, ...body } });
    expect((await patch({ set: { laenge: 65 } }, 1)).revision).toMatchObject({ name: 'Zylinderschraube ISO 4762 M8×65 – 8.8', names: { en: expect.stringContaining('M8×65') } });
    expect((await patch({ name: '  Meine   Schraube ' }, 2)).revision).toMatchObject({ name: 'Meine Schraube', names: {} });
    expect((await patch({ set: { laenge: 75 } }, 3)).revision.name).toBe('Meine Schraube');
    expect((await patch({ name: '' }, 4)).revision.name).toBe('Zylinderschraube ISO 4762 M8×75 – 8.8');
    expect((await patch({ set: { laenge: 75 } }, 5)).revision.version).toBe(5);   // nichts geändert, nichts geschrieben
    const [entry] = await call('partHistory', { id: part.id, body: {} });
    expect(entry).toMatchObject({ action: 'changed', before: { name: 'Meine Schraube' }, after: { name: 'Zylinderschraube ISO 4762 M8×75 – 8.8' } });
    const gear = await create({ classKey: 'zahnrad', attrs: { zaehnezahl: 20, modul: 2 } });
    expect(gear.revision.attrs['teilkreis']).toBe(40);
    expect((await call('revisionPatch', { id: gear.revision.id, body: { version: 1, set: { modul: 3 } } })).revision.attrs['teilkreis']).toBe(60);
  });
  it('lässt in gesperrten Ständen nur zu, was nach der Freigabe pflegbar ist', async () => {
    const id = s.part['100310']!, { part, revision } = await detail(id);
    expect(revision.state).toBe('released');
    expect(await paths(call('revisionPatch', { id: revision.id, body: { version: revision.version, set: { laenge: 1 } } }))).toEqual(['locked', 'laenge:locked']);
    expect(await paths(call('revisionPatch', { id: revision.id, body: { version: revision.version, name: 'Neu', reason: 'x' } }))).toEqual(['locked', 'name:locked', 'reason:locked']);
    expect((await call('partPatch', { id, body: { version: part.version, set: { lieferzeit: 21 } } })).part.attrs['lieferzeit']).toBe(21);
    expect(await paths(call('revisionPatch', { id: revision.id, body: { version: revision.version, set: { lieferzeit: 3 } } }))).toEqual(['validation', 'lieferzeit:wrong_scope']);
    expect(await paths(call('revisionPatch', { id: s.revision['100700A']!, body: { version: 1, set: {} } }, 'dev:getriebe'))).toEqual(['not_found']);
    expect(await paths(call('revisionPatch', { id: revision.id, body: { version: revision.version, set: {} } }, 'dev:freigabe'))).toEqual(['forbidden']);
  });
  it('hält Nachfolger frei von Kreisen', async () => {
    const [a, b, c] = [await create(), await create(), await create()], follow = async (from: typeof a, to: number) => call('partPatch', { id: from.part.id, body: { version: (await detail(from.part.id)).part.version, replacedBy: to } });
    await follow(a, b.part.id); await follow(b, c.part.id);
    expect(await paths(follow(c, a.part.id))).toEqual(['validation', 'replacedBy:cycle']);
    expect(await paths(follow(c, c.part.id))).toEqual(['validation', 'replacedBy:cycle']);
    expect(await paths(follow(c, 999_999))).toEqual(['validation', 'replacedBy:not_found']);
    expect((await detail(a.part.id)).part.replacedBy).toBe(b.part.id);
  });
  it('wechselt die Klasse nur vor der ersten Freigabe, was keinen Platz hat, entfällt mit Protokoll', async () => {
    const { part } = await create({ classKey: 'drehteil', attrs: { durchmesser: 40, laenge: 100, werkstoff: 's235jr' } });
    const out = await call('partPatch', { id: part.id, body: { version: 1, classKey: 'fraesteil' } });
    expect(out).toMatchObject({ part: { classKey: 'fraesteil' }, revision: { attrs: { laenge: 100, werkstoff: 's235jr' } } });
    expect(out.revision.attrs).not.toHaveProperty('durchmesser');
    expect((await call('partHistory', { id: part.id, body: {} }))[0]).toMatchObject({ before: { attrs: { durchmesser: 40 } }, after: { attrs: { durchmesser: null } } });
    const released = await detail(s.part['100310']!);
    expect((await problem(call('partPatch', { id: released.part.id, body: { version: released.part.version, classKey: 'fraesteil' } }))).code).toBe('locked');
  });
  it('verschiebt in einen anderen Bereich nur mit Recht auf beiden Seiten', async () => {
    const { part } = await create({}, 'dev:getriebe');
    expect(await paths(call('partPatch', { id: part.id, body: { version: 1, areaId: normteile } }, 'dev:getriebe'))).toEqual(['forbidden']);
    expect(await paths(call('partPatch', { id: part.id, body: { version: 1, areaId: kundenprojekt } }, 'dev:getriebe'))).toEqual(['validation', 'areaId:not_found']);
    await call('partPatch', { id: part.id, body: { version: 1, areaId: kundenprojekt } });
    expect(await paths(call('partGet', { id: part.id, body: {} }, 'dev:getriebe'))).toEqual(['not_found']);
  });
});

describe('Löschen und Dokumente', () => {
  it('löscht nur, was nie freigegeben war und niemand benutzt', async () => {
    const { part } = await create();
    await create({ copyFrom: { revisionId: (await detail(part.id)).revision.id, ebom: false }, name: 'Kopie davon' });
    await call('partDelete', { id: part.id, body: {} });
    expect(await paths(call('partGet', { id: part.id, body: {} }))).toEqual(['not_found']);
    expect((await call('partsRows', { body: { revisionIds: [part.latestRevisionId], columns: [] } }))).toEqual([]);
    expect(await s.db.query("select action from event where part_id = $1 order by id", [part.id])).toEqual([{ action: 'created' }, { action: 'deleted' }]);
    for (const number of ['100310', '100411', '100412']) expect((await problem(call('partDelete', { id: s.part[number]!, body: {} }))).code, number).toBe('locked');
  });
  it('hängt Dokumente nur in Arbeit an', async () => {
    const who = { userId: s.user['dev:alle'] }, { part, revision } = await create(), up = await call('uploadStart', { body: { name: 'Zeichnung.pdf', size: 4 } });
    if (!('chunkSize' in up)) throw new Error('Hochladen erwartet');
    await s.app.writeChunk(up.id, 0, new TextEncoder().encode('%PDF'), who);
    const file = await call('uploadFinish', { upload: up.id, body: {} });
    const out = await call('attachmentAdd', { id: revision.id, body: { fileId: file.id, kind: 'drawing', title: '' } });
    expect(out).toMatchObject({ version: 2, attachments: [{ kind: 'drawing', title: 'Zeichnung.pdf', size: 4 }] });
    // Eine fremde Datei lässt sich nicht über ihre Nummer öffnen
    const other = await create({}, 'dev:konstruktion');
    await call('partPatch', { id: part.id, body: { version: 1, areaId: kundenprojekt } });
    const own = await create({}, 'dev:getriebe');
    expect(await paths(call('attachmentAdd', { id: own.revision.id, body: { fileId: file.id, kind: 'other', title: 'x' } }, 'dev:getriebe'))).toEqual(['validation', 'fileId:not_found']);
    expect((await call('attachmentAdd', { id: other.revision.id, body: { fileId: file.id, kind: 'other', title: 'x' } }, 'dev:konstruktion')).attachments).toHaveLength(1);
    expect((await problem(call('attachmentAdd', { id: s.revision['100310B']!, body: { fileId: file.id, kind: 'other', title: 'x' } }))).code).toBe('locked');
    expect((await call('attachmentRemove', { id: revision.id, attachment: out.attachments[0]!.id, body: {} })).attachments).toEqual([]);
    expect(await events(part.id)).toEqual(['detached', 'changed', 'attached', 'created']);
  });
  it('blättert im Protokoll', async () => {
    const { part, revision } = await create();
    for (let i = 1; i <= 5; i++) await call('revisionPatch', { id: revision.id, body: { version: i, set: { laenge: i } } });
    const first = await call('partHistory', { id: part.id, limit: 4, body: {} }), rest = await call('partHistory', { id: part.id, before: first.at(-1)!.id, limit: 4, body: {} });
    expect([first.length, rest.length, rest.at(-1)!.action]).toEqual([4, 2, 'created']);
    expect(await paths(call('partHistory', { id: s.part['100700']!, body: {} }, 'dev:getriebe'))).toEqual(['not_found']);
  });
});
