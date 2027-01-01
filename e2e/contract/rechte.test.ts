// AP14: für jede Route und jede Grundrolle „darf“ und „darf nicht“, über beide Zugänge.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routes, type Client, type RouteName } from '@plm/contracts';
import { until } from '@plm/testdata/testing';
import { workbench, type Bench } from '@plm/testdata/workbench';
import { ClientError } from '@plm/web/client/error';
import { adapters, type Setup } from './setup.ts';

/**
 * Wer darf: K Konstruktion, S Stückliste, F Freigabe, V Verwaltung, L nur lesen.
 * M ist Konstruktion nur im Bereich Getriebe und arbeitet hier an einem Teil eines anderen, offenen Bereichs: lesen ja, ändern nein.
 */
const PEOPLE = { K: 'dev:konstruktion', S: 'dev:stueckliste', F: 'dev:freigabe', V: 'dev:administration', L: 'dev:leser', M: 'dev:getriebe' } as const;
type Who = keyof typeof PEOPLE;
const ALL = 'KSFVLM';
const MAY: Record<RouteName, string> = {
  configGet: ALL, mePatch: ALL, uploadStart: 'KSVM', uploadFinish: 'KSVM', jobGet: ALL, draftGet: 'V', draftPut: 'V', draftDiscard: 'V', draftCheck: 'V', draftPublish: 'V', configReleases: 'V', configRestore: 'V',
  partCreate: 'KS', partGet: ALL, partPatch: 'KS', partDelete: 'KS', partMerge: 'KS', partReplace: 'S', partHistory: ALL, duplicates: ALL, namePreview: ALL, revisionCreate: 'KS', revisionPatch: 'KS', revisionTransition: 'KS', revisionCompare: ALL, attachmentAdd: 'KS', attachmentRemove: 'KS', bulkPreview: 'KSM', bulkExecute: 'KSM', bulkUndo: 'KSM',
  partsQuery: ALL, partsRows: ALL, partsMatch: ALL, partsValues: ALL, suggest: ALL,
  ebomLines: ALL, ebomTree: ALL, ebomEdit: 'S', ebomEditMany: 'S', ebomTotals: ALL, whereUsed: ALL, bomCompare: ALL, baselineCreate: 'S', baselineList: ALL, alignmentGet: ALL, alignmentApply: 'S', alignmentTree: ALL, alignmentTreeApply: 'S', alignmentException: 'S',
  designCreate: 'K', designList: ALL, designGet: ALL, designEdit: 'K', designParts: 'K', importStart: 'K', importReport: 'KM', importConfirm: 'K', scene: ALL, features: ALL, designReserve: 'K',
  changeList: ALL, changeCreate: 'KS', changeGet: ALL, changePatch: 'KS', changeTransition: 'KS', changeImpact: ALL, commentList: ALL, commentCreate: 'KSFVL', commentResolve: 'KSFVL', notificationList: ALL, notificationRead: ALL, subscribe: ALL, workList: ALL,
  viewList: ALL, viewSave: ALL, viewDelete: ALL, tableImport: 'KSM', exportStart: ALL,
  webhookList: 'V', webhookSave: 'V', webhookDelete: 'V', webhookTest: 'V', people: ALL, userList: 'V', userCreate: 'V', userSave: 'V', userInvite: 'V', roleSave: 'V', areaSave: 'V', tokenList: 'V', tokenCreate: 'V', tokenRevoke: 'V', auditList: 'V', auditCheck: 'V', systemStatus: 'V',
};
/** Was nur in einem bestimmten Status geht, prüft zusätzlich eine eigene Zeile */
const RELEASE = { revision: 'F', change: 'F' };

describe.each(adapters)('Rechte %s', (_, open) => {
  let s: Setup, b: Bench, boss: Client, area: number, geometry: number, n = 0;
  const people = {} as Record<Who, Client>;
  beforeAll(async () => {
    s = await open(); boss = s.client;
    b = await workbench(s.system.db, w => {
      const other = { area: 'normteile' } as const;
      w.part('schraube', other); w.part('mutter', other); w.part('frei', { ...other, state: 'released' }); w.part('frei2', { ...other, state: 'released' }); w.part('frei3', { ...other, state: 'released' }); w.part('pruefen', { ...other, state: 'in_review' });
      w.assembly('bock', { ...other, places: ['schraube', 'mutter'], lines: [{ part: 'schraube', paths: ['schraube#1'] }] });
      w.assembly('turm', { ...other, state: 'released', places: ['frei'], lines: [{ part: 'frei', paths: ['frei#1'] }] });
    }, 'R');
    await s.system.app.rebuildIndexes();
    area = (await s.system.db.query<{ id: number }>("select id from area where key = 'normteile'"))[0]!.id;
    geometry = (await s.system.db.query<{ id: number }>('select g.id from geometry g join design_revision dr on dr.geometry_id = g.id join design d on d.id = dr.design_id where d.area_id = $1 and g.features is not null limit 1', [area]))[0]!.id;
    for (const [who, subject] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) people[who] = await s.as(s.system.user[subject]);
  }, 30_000);
  afterAll(() => s?.stop());

  const change = async (addParts: { partId: number; action: 'new' }[] = []) => boss.call('changeCreate', { body: { title: `Probe ${++n}`, areaId: area, addParts } });
  const part = async () => (await boss.call('partCreate', { body: { classKey: 'normteil', areaId: area, name: `Probe ${++n}`, attrs: {}, duplicateNote: 'Test' } }));
  const version = async (id: number) => (await boss.call('ebomLines', { id, body: {} })).version, query = { filters: [], sort: [], columns: [], facets: [], offset: 0, limit: 1 };
  const import_ = async (c: Client, name: string, text = 'x') => (await c.upload(new Blob([text]), name)).id;
  /** Eine sinnvolle Eingabe je Route. Was geändert wird, entsteht jedes Mal neu. */
  const INPUT: { [N in RouteName]?: (me: Client) => Promise<object> | object } = {
    uploadStart: () => ({ body: { name: 'x.pdf', size: 3 } }), uploadFinish: () => ({ upload: '00000000-0000-4000-8000-000000000000' }),
    jobGet: async me => ({ id: (await me.call('exportStart', { body: { kind: 'parts', format: 'csv', query } })).id }),
    draftCheck: async () => { await draft(); return {}; }, draftDiscard: async () => { await draft(); return {}; }, draftPut: async () => { const d = await boss.call('draftGet', { body: {} }); return { body: { version: d.version, snapshot: d.snapshot } }; }, draftPublish: async () => { await draft(); return { body: { version: -1, note: '' } }; }, configRestore: async () => ({ id: (await boss.call('configReleases', { body: {} }))[0]!.id }),
    partCreate: () => ({ body: { classKey: 'normteil', areaId: area, name: `Neu ${++n}`, attrs: {}, duplicateNote: 'Test' } }), partGet: () => ({ id: b.part['bock'] }), partPatch: async () => { const p = (await part()).part; return { id: p.id, body: { version: p.version, usage: 'phase_out' } }; }, partDelete: async () => ({ id: (await part()).part.id }),
    partMerge: () => ({ id: b.part['mutter'], body: { intoPartId: b.part['frei'], dryRun: true } }), partReplace: () => ({ id: b.part['schraube'], body: { withPartId: b.part['frei'], dryRun: true } }), partHistory: () => ({ id: b.part['bock'] }), duplicates: () => ({ body: { name: 'bock' } }), namePreview: () => ({ body: { classKey: 'normteil', attrs: {} } }),
    revisionCreate: me => { const key = me === people.S ? 'frei3' : 'frei2'; return { id: b.part[key], body: { fromRevisionId: b.revision[key], reason: 'Test' } }; }, revisionPatch: async () => { const r = (await part()).revision; return { id: r.id, body: { version: r.version, name: `Anders ${++n}` } }; }, revisionTransition: async () => { const r = (await part()).revision; return { id: r.id, body: { version: r.version, to: 'in_review' } }; },
    revisionCompare: () => ({ id: b.revision['bock'], other: b.revision['turm'] }), attachmentAdd: async me => ({ id: b.revision['mutter'], body: { fileId: await import_(me, 'x.pdf').catch(() => 1), kind: 'other', title: 'x' } }),
    attachmentRemove: async () => { const r = (await part()).revision, fileId = await import_(boss, 'y.pdf'); return { id: r.id, attachment: (await boss.call('attachmentAdd', { id: r.id, body: { fileId, kind: 'other', title: 'y' } })).attachments[0]!.id }; },
    bulkPreview: () => ({ body: { selection: { revisionIds: [b.revision['mutter']] }, usage: 'phase_out', onReleased: 'skip' } }), bulkExecute: async me => ({ body: { token: await me.call('bulkPreview', { body: { selection: { revisionIds: [b.revision['mutter']!] }, usage: 'phase_out', onReleased: 'skip' } }).then(p => p.token, () => 'x') } }), bulkUndo: () => ({ body: { token: 'gibt-es-nicht' } }),
    partsQuery: () => ({ body: query }), partsRows: () => ({ body: { revisionIds: [b.revision['bock']], columns: [] } }), partsMatch: () => ({ body: { filters: [] } }), partsValues: () => ({ body: { revisionIds: [b.revision['bock']], key: '$number' } }), suggest: () => ({ q: 'bock' }),
    ebomLines: () => ({ id: b.revision['bock'] }), ebomTree: () => ({ id: b.revision['bock'] }), ebomTotals: () => ({ id: b.revision['bock'] }), whereUsed: () => ({ id: b.part['schraube'] }), baselineList: () => ({ id: b.part['turm'] }), alignmentGet: () => ({ id: b.revision['bock'] }), alignmentTree: () => ({ id: b.revision['bock'] }),
    ebomEdit: async () => ({ id: b.revision['bock'], body: { version: await version(b.revision['bock']!), dryRun: true, ops: [{ op: 'add', partId: b.part['mutter'], quantity: 1 }] } }), ebomEditMany: async () => ({ body: { dryRun: true, edits: [{ revisionId: b.revision['bock'], version: await version(b.revision['bock']!), ops: [{ op: 'add', partId: b.part['mutter'], quantity: 1 }] }] } }),
    bomCompare: () => ({ body: { left: { kind: 'ebom', revisionId: b.revision['bock'], rule: 'latest' }, right: { kind: 'ebom', revisionId: b.revision['turm'], rule: 'latest' }, multiLevel: false } }), baselineCreate: () => ({ body: { name: `Stand ${++n}`, rootRevisionId: b.revision['turm'], rule: 'latest' } }),
    alignmentApply: async () => { const a = await boss.call('alignmentGet', { id: b.revision['bock']!, body: {} }); return { id: b.revision['bock'], body: { version: a.version, rowIds: [a.rows.find(r => r.deviation !== 'none')!.rowId], dryRun: true } }; }, alignmentTreeApply: async () => { const a = await boss.call('alignmentGet', { id: b.revision['bock']!, body: {} }); return { id: b.revision['bock'], body: { items: [{ revisionId: b.revision['bock'], version: a.version, rowIds: [a.rows.find(r => r.deviation !== 'none')!.rowId] }], dryRun: true } }; },
    alignmentException: async () => { const a = await boss.call('alignmentGet', { id: b.revision['bock']!, body: {} }); return { id: b.revision['bock'], body: { version: a.version, rowId: a.rows.find(r => r.deviation !== 'none')!.rowId, reason: null } }; },
    designCreate: () => ({ body: { name: `Modell ${++n}`, kind: 'part', areaId: area } }), designGet: () => ({ id: b.design['bock'] }), designEdit: async () => ({ id: b.model['bock'], body: { version: (await boss.call('designGet', { id: b.design['bock']!, body: {} })).revisions.at(-1)!.version, dryRun: true, ops: [{ op: 'add', designId: b.design['mutter'] }] } }),
    designParts: async () => { const d = await boss.call('designCreate', { body: { name: `Modell ${++n}`, kind: 'part', areaId: area } }); return { id: d.id, body: { version: d.version, parts: [] } }; }, scene: () => ({ id: b.model['bock'] }), features: () => ({ id: geometry }), designReserve: async () => ({ id: (await boss.call('designCreate', { body: { name: `Modell ${++n}`, kind: 'part', areaId: area } })).id, body: { reserve: true } }),
    importStart: async me => ({ body: { fileId: await import_(me, 'halter.step').catch(() => 1), areaId: area, createParts: 'none' } }), importReport: me => proposal(me), importConfirm: async me => ({ ...await proposal(me), body: { decisions: [] } }),
    changeCreate: () => ({ body: { title: `Neu ${++n}`, areaId: area } }), changeGet: async () => ({ id: (await change()).id }), changeImpact: async () => ({ id: (await change()).id }), changePatch: async () => { const c = await change(); return { id: c.id, body: { version: c.version, title: 'Anders' } }; }, changeTransition: async () => { const c = await change(); return { id: c.id, body: { version: c.version, to: 'cancelled' } }; },
    commentList: () => ({ id: b.part['bock'] }), commentCreate: () => ({ id: b.part['bock'], body: { body: 'Test' } }), commentResolve: async () => ({ id: (await boss.call('commentCreate', { id: b.part['bock']!, body: { body: 'Test' } })).id }), notificationRead: () => ({ body: { upTo: 1 } }), subscribe: () => ({ id: b.part['bock'], body: { on: true } }),
    viewList: () => ({ target: 'parts' }), viewSave: () => ({ body: { name: `Ansicht ${++n}`, target: 'parts', definition: {}, shared: 'private' } }), viewDelete: async me => ({ id: (await me.call('viewSave', { body: { name: `Ansicht ${++n}`, target: 'parts', definition: {}, shared: 'private' } })).id }),
    tableImport: async me => ({ body: { fileId: await import_(me, 'x.csv', 'Nummer;Benennung\r\nR-mutter;Mutter neu\r\n').catch(() => 1), target: 'parts', areaId: area, dryRun: true } }), exportStart: () => ({ body: { kind: 'parts', format: 'csv', query } }),
    webhookSave: () => ({ body: { url: 'https://beispiel.test/x', events: ['part.created'], active: false } }), webhookDelete: async () => ({ id: await hook() }), webhookTest: async () => ({ id: await hook() }),
    userCreate: () => ({ body: { displayName: `Neu ${++n}`, email: `neu${n}@beispiel.test`, roles: [] } }), userSave: async () => ({ id: (await user()).id, body: { active: true, roles: [] } }), userInvite: async () => ({ id: (await user()).id }), roleSave: () => ({ key: 'probe', body: { key: 'probe', label: { de: 'Probe' }, permissions: ['read'] } }), areaSave: () => ({ body: { key: `probe${++n}`, name: { de: 'Probe' }, restricted: false, active: true } }),
    tokenCreate: () => ({ body: { name: 'Probe', userId: s.system.user['dev:leser'] } }), tokenRevoke: async () => ({ id: (await boss.call('tokenCreate', { body: { name: 'Probe', userId: s.system.user['dev:leser'] } })).token.id }),
  };
  const draft = async () => { const d = await boss.call('draftGet', { body: {} }); await boss.call('draftPut', { body: { version: d.version, snapshot: d.snapshot } }); };
  const hook = async () => (await boss.call('webhookSave', { body: { url: 'https://beispiel.test/x', events: ['part.created'], active: false } })).webhook.id, user = () => boss.call('userCreate', { body: { displayName: `Neu ${++n}`, email: `neu${n}@beispiel.test`, roles: [] } });
  let job: number | undefined;
  /** Ein Import von Kim: nur wer selbst eingelesen hat, sieht den Vorschlag */
  const proposal = async (me: Client) => {
    if (me !== people.K) return { id: job ??= await start() };
    return { id: await start() };
  };
  const start = async () => { const j = await people.K.call('importStart', { body: { fileId: await import_(people.K, 'halter.step'), areaId: area, createParts: 'none' } }); await until(async () => (await people.K.call('jobGet', { id: j.id, body: {} })).state !== 'running' && (await people.K.call('jobGet', { id: j.id, body: {} })).state !== 'waiting'); return j.id; };

  const tryIt = async (c: Client, name: RouteName, input: object): Promise<string> => { try { await (c.call as (n: RouteName, i: unknown) => Promise<unknown>)(name, { body: {}, ...input }); return 'ok'; } catch (e) { if (!(e instanceof ClientError)) throw e; return e.problem.code; } };
  // Ein Entwurf, den es gerade nicht gibt, oder eine Kennung, die nur das Recht prüft: diese Antworten heißen „durfte“
  const EXPECTED: Partial<Record<RouteName, string>> = { uploadFinish: 'not_found', draftPublish: 'conflict', revisionTransition: 'checks_failed', bulkUndo: 'not_found', configRestore: 'not_found' };

  it.each(Object.keys(routes) as RouteName[])('%s', async name => {
    const got: Record<string, string> = {};
    for (const who of Object.keys(PEOPLE) as Who[]) got[who] = await tryIt(people[who], name, await INPUT[name]?.(people[who]) ?? {});
    const want = Object.fromEntries((Object.keys(PEOPLE) as Who[]).map(who => [who, MAY[name].includes(who) ? EXPECTED[name] ?? 'ok' : 'forbidden']));
    expect(got).toEqual(want);
  });
  it('einlesen ändert nur Teile, die man ändern darf', async () => {
    const body = { target: 'parts' as const, areaId: area, dryRun: true }, csv = 'Nummer;Benennung\r\nR-mutter;Mutter neu\r\n', run = async (me: Client) => { const r = await me.call('tableImport', { body: { ...body, fileId: await import_(me, 'x.csv', csv) } }); return [r.updated, r.failed]; };
    expect([await run(people.K), await run(people.M)]).toEqual([[1, 0], [0, 1]]);
  });
  it('freigeben darf nur die Freigabe', async () => {
    const got: string[] = [];
    for (const who of Object.keys(PEOPLE) as Who[]) { const r = (await boss.call('partGet', { id: b.part['pruefen']!, body: {} })).revision; if (await tryIt(people[who], 'revisionTransition', { id: r.id, body: { version: r.version, to: 'released' } }) !== 'forbidden') got.push(who); }
    expect(got.join('')).toBe(RELEASE.revision);
    const c = await change([{ partId: (await part()).part.id, action: 'new' }]);
    await s.system.db.query("update change_order set state = 'in_review' where id = $1", [c.id]);
    const decide: string[] = [];
    for (const who of Object.keys(PEOPLE) as Who[]) if (await tryIt(people[who], 'changeTransition', { id: c.id, body: { version: (await boss.call('changeGet', { id: c.id, body: {} })).version, to: 'rejected', comment: 'Test' } }) !== 'forbidden') decide.push(who);
    expect(decide.join('')).toBe(RELEASE.change);
  });
  it('ein Wert ohne Leserecht steht in keiner Antwort und lässt sich nicht erfragen', async () => {
    const SECRET = 'nur-fuer-freigabe-4711', part = b.part['mutter']!, revision = b.revision['mutter']!, db = s.system.db;
    await boss.call('revisionPatch', { id: revision, body: { version: (await boss.call('partGet', { id: part, body: {} })).revision.version, set: { bemerkung: SECRET } } });
    const d = await boss.call('draftGet', { body: {} }), attributes = d.snapshot.attributes.map(a => a.key === 'bemerkung' ? { ...a, readRoles: ['approver'] } : a), put = await boss.call('draftPut', { body: { version: d.version, snapshot: { ...d.snapshot, attributes } } });
    await boss.call('draftPublish', { body: { version: put.version, note: 'Leserecht' } });
    const bock = b.revision['bock']!, query = { filters: [], sort: [], columns: ['bemerkung'], facets: [], offset: 0, limit: 500 }, c = await change([{ partId: part, action: 'new' }]);
    const version = (await boss.call('partGet', { id: part, body: {} })).revision.version;
    const calls: [RouteName, object][] = [['partGet', { id: part }], ['partHistory', { id: part, limit: 200 }], ['revisionCompare', { id: revision, other: b.revision['schraube'] }], ['partsQuery', { body: query }], ['partsRows', { body: { revisionIds: [revision], columns: ['bemerkung'] } }], ['partsValues', { body: { revisionIds: [revision], key: 'bemerkung' } }],
      ['partsQuery', { body: { ...query, facets: ['bemerkung'] } }], ['partsQuery', { body: { ...query, filters: [{ key: 'bemerkung', op: 'contains', value: 'freigabe' }] } }], ['partsQuery', { body: { ...query, sort: [{ key: 'bemerkung', dir: 'asc' }] } }], ['changeGet', { id: c.id }], ['ebomLines', { id: bock }], ['suggest', { q: SECRET }],
      ['revisionPatch', { id: revision, body: { version: 99, name: 'x' } }], ['bulkPreview', { body: { selection: { revisionIds: [revision] }, set: { bemerkung: 'neu' }, onReleased: 'skip' } }], ['bomCompare', { body: { left: { kind: 'ebom', revisionId: bock, rule: 'latest' }, right: { kind: 'ebom', revisionId: b.revision['turm'], rule: 'latest' }, multiLevel: true } }], ['duplicates', { body: { name: 'mutter' } }]];
    const answers = async (me: Client) => { const out: string[] = []; for (const [name, input] of calls) try { out.push(JSON.stringify(await (me.call as (n: RouteName, i: unknown) => Promise<unknown>)(name, { body: {}, ...input }))); } catch (e) { out.push(JSON.stringify((e as ClientError).problem)); } return out; };
    const shown = async (me: Client) => (await answers(me)).flatMap((text, i) => text.includes(SECRET) ? [calls[i]![0]] : []);
    expect(await shown(people.K)).toEqual([]);
    expect(await shown(people.F)).toEqual(expect.arrayContaining(['partGet', 'partHistory', 'partsRows', 'partsValues']));
    // Filtern, sortieren und zählen verraten den Wert auch nicht über Umwege
    for (const body of [{ ...query, filters: [{ key: 'bemerkung', op: 'contains' as const, value: 'freigabe' }] }, { ...query, sort: [{ key: 'bemerkung', dir: 'asc' as const }] }, { ...query, facets: ['bemerkung'] }]) expect(await tryIt(people.K, 'partsQuery', { body })).not.toBe('ok');
    // Ein Speichern ohne Leserecht lässt den Wert stehen
    await people.K.call('revisionPatch', { id: revision, body: { version, name: 'Mutter neu' } });
    expect((await db.query<{ v: string }>("select attrs->>'bemerkung' as v from part_revision where id = $1", [revision]))[0]!.v).toBe(SECRET);
  });
  it('ohne Konto geht nichts', async () => {
    const gone = await user(), c = await s.as(gone.id);
    for (const name of Object.keys(routes) as RouteName[]) expect(await tryIt(c, name, {}), name).toMatch(/^(forbidden|validation)$/);   // ohne Rolle: kein einziges Recht
    await boss.call('userSave', { id: gone.id, body: { active: false, roles: [] } });
    for (const name of Object.keys(routes) as RouteName[]) expect(await tryIt(c, name, {}), name).toBe('unauthenticated');
  });
});
