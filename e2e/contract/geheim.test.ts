// AP14: Kein Weg verrät Nummer, Name, Anzahl oder Bild eines gesperrten Teils. Geprüft über beide Zugänge mit Namen, die es nur im gesperrten Bereich gibt.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routes, type Client, type LiveEvent, type RouteName } from '@plm/contracts';
import { until } from '@plm/testdata/testing';
import { workbench, type Bench } from '@plm/testdata/workbench';
import { ClientError } from '@plm/web/client/error';
import { adapters, type Setup } from './setup.ts';

// „wanderer“ war offen und wurde später gesperrt, alles andere war es von Anfang an
const SECRET = /zebrafink|okapi|nashorn|wanderer|kundenprojekt/i, NOWHERE = 9_999_999;
type Call = [name: RouteName, input: object];
const asCall = (c: Client, [name, input]: Call) => (c.call as (n: RouteName, i: unknown) => Promise<unknown>)(name, { body: {}, ...input });
/** Antwort oder Fehler als Text, ohne was bei jedem Aufruf anders ist */
const said = async (c: Client, call: Call): Promise<string> => {
  try { return JSON.stringify(await asCall(c, call)); } catch (e) { expect(e, call[0]).toBeInstanceOf(ClientError); const { requestId: _, ...problem } = (e as ClientError).problem as unknown as Record<string, unknown>; return `FEHLER ${JSON.stringify(problem)}`; }
};

describe.each(adapters)('Gesperrte Teile %s', (_, open) => {
  let s: Setup, b: Bench, me: Client, boss: Client, secret: { words: string[]; shas: string[]; parts: Set<number> }, known: { change: number; openChange: number; comment: number; baseline: number; openBaseline: number; view: number; file: number; fileSha: string; attachment: number; job: number; copy: number; old: number }, quiet: string[] = [];
  const heard: LiveEvent[] = [], day = '2026-06-01';

  /** Alles, was Treffer zählt oder auflistet, ohne Bezug auf ein bestimmtes Teil */
  const counting = (facets: string[]): Call[] => [
    ['partsQuery', { body: { filters: [], sort: [{ key: '$number', dir: 'asc' }], columns: facets, facets, offset: 0, limit: 500 } }], ['partsMatch', { body: { filters: [] } }], ...['zebra', 'T-', 'okapi', 'nashorn', '100'].flatMap((q): Call[] => [['suggest', { q }], ['designList', { text: q }], ['changeList', { text: q }], ['partsQuery', { body: { text: q, filters: [], sort: [], columns: [], facets: [], offset: 0, limit: 50 } }]]),
    ['designList', {}], ['designList', { unlinked: true }], ['changeList', {}], ['viewList', { target: 'parts' }], ['viewList', { target: 'structure' }], ['notificationList', {}], ['workList', {}], ['configGet', {}], ['people', {}],
    ['duplicates', { body: { name: 'zebrafink', classKey: 'normteil' } }], ['duplicates', { body: { name: 'okapi' } }], ['bulkPreview', { body: { selection: { query: { filters: [] } }, usage: 'phase_out', onReleased: 'new_revision' } }],
  ];
  const still = (text: string) => text.replace(/"(indexVersion|tookMs|token)":("[^"]*"|[\d.]+)/g, '');

  beforeAll(async () => {
    s = await open();
    const { db, user } = s.system;
    // Mika hat im eigenen Bereich alle Rollen: geprüft wird die Sicht, nicht ein fehlendes Recht
    await db.query("insert into role_assignment (user_id, role_key, area_id) select $1, r.key, a.id from role r, area a where r.key in ('bom', 'approver') and a.key = 'getriebe'", [user['dev:getriebe']]);
    await until(() => s.system.app.context(user['dev:getriebe']).actor.can('ebom.edit'));
    boss = s.client; me = await s.as(user['dev:getriebe']);
    const filterable = (await me.call('configGet', { body: {} })).attributes.filter(a => a.facet && a.state === 'active').map(a => a.key), facets = ['$class', '$area', '$state', '$usage', ...filterable];
    // Erst nur Gesperrtes: nichts davon darf irgendeine Antwort ändern
    const before = await Promise.all(counting(facets).map(async c => still(await said(me, c))));
    await workbench(db, w => { w.part('nashorn1', { area: 'kundenprojekt' }); w.assembly('nashorn2', { area: 'kundenprojekt', places: ['nashorn1'], lines: [{ part: 'nashorn1' }] }); }, 'N');
    const area = (await db.query<{ id: number }>("select id from area where key = 'kundenprojekt'"))[0]!.id;
    const quietChange = await boss.call('changeCreate', { body: { title: 'Nashorn still', areaId: area } });
    await boss.call('viewSave', { body: { name: 'Nashorn Ansicht', target: 'parts', definition: {}, shared: 'area', areaId: area } });
    await s.system.app.rebuildIndexes();   // die Werkbank schreibt am Auslöser vorbei
    const after = await Promise.all(counting(facets).map(async c => still(await said(me, c))));
    quiet = after.flatMap((text, i) => text === before[i] ? [] : [`${counting(facets)[i]![0]}: ${text.slice(0, 300)}`]);

    b = await workbench(db, w => {
      w.part('schraube', { area: 'normteile', state: 'released' }); w.part('offen'); w.part('wanderer'); w.part('vorgaenger'); w.part('doppelt');
      w.part('zebrafink', { area: 'kundenprojekt', attrs: { bemerkung: 'zebrafink' } });
      w.assembly('okapi', { area: 'kundenprojekt', places: ['schraube', 'offen'], lines: [{ part: 'schraube', paths: ['schraube#1'] }, { part: 'offen' }] });
      w.assembly('halle', { places: ['zebrafink', 'offen', 'okapi'], lines: [{ part: 'zebrafink', paths: ['zebrafink#1'] }, { part: 'offen', substitutes: ['zebrafink'] }, { part: 'okapi' }] });
      w.part('zebrafinkfrei', { area: 'kundenprojekt', state: 'released' });
      w.assembly('okapifrei', { area: 'kundenprojekt', state: 'released', places: ['schraube'], lines: [{ part: 'schraube' }] });
      w.assembly('torhaus', { state: 'released', places: ['zebrafinkfrei', 'schraube'], lines: [{ part: 'zebrafinkfrei' }, { part: 'schraube' }] });
      w.assembly('kran', { places: ['offen', 'zebrafink'], lines: [{ part: 'offen' }] });
    });
    await s.system.app.rebuildIndexes();
    const version = async (part: string) => (await boss.call('partGet', { id: b.part[part]!, body: {} })).part.version, sheet = async (part: string) => (await boss.call('ebomLines', { id: b.revision[part]!, body: {} })).version;
    // Mika beobachtet das Teil noch, als es offen ist, und bekommt eine Nachricht mit Nummer und Name
    await me.call('subscribe', { id: b.part['wanderer']!, body: { on: true } });
    await boss.call('commentCreate', { id: b.part['wanderer']!, body: { body: 'Wanderer bitte ansehen' } });
    expect(JSON.stringify(await me.call('notificationList', { body: {} }))).toContain('wanderer');
    await boss.call('partPatch', { id: b.part['wanderer']!, body: { version: await version('wanderer'), areaId: area } });

    const file = await boss.upload(new Blob(['Nashorn Zeichnung']), 'nashorn.pdf'), attached = await boss.call('attachmentAdd', { id: b.revision['zebrafink']!, body: { fileId: file.id, kind: 'drawing', title: 'Nashorn Blatt 1' } });
    const comment = await boss.call('commentCreate', { id: b.part['zebrafink']!, body: { body: 'Nashorn prüfen' } }), openBaseline = await boss.call('baselineCreate', { body: { name: 'Stand Torhaus', rootRevisionId: b.revision['torhaus']!, rule: 'latest' } }), baseline = await boss.call('baselineCreate', { body: { name: 'Stand Nashorn', rootRevisionId: b.revision['okapifrei']!, rule: 'latest' } });
    // Alles, was im Protokoll offener Teile von einem gesperrten spricht
    await boss.call('ebomEdit', { id: b.revision['kran']!, body: { version: await sheet('kran'), ops: [{ op: 'add', partId: b.part['zebrafink']!, quantity: 1 }] as never } });
    const copy = await boss.call('partCreate', { body: { classKey: 'normteil', areaId: (await db.query<{ id: number }>("select id from area where key = 'getriebe'"))[0]!.id, name: 'Kopie', attrs: { bemerkung: 'selbst geschrieben' }, copyFrom: { revisionId: b.revision['zebrafink']!, ebom: false }, duplicateNote: 'Test' } });
    await boss.call('partReplace', { id: b.part['vorgaenger']!, body: { withPartId: b.part['zebrafink']! } });
    await boss.call('partMerge', { id: b.part['doppelt']!, body: { intoPartId: b.part['zebrafink']! } });
    const change = await boss.call('changeCreate', { body: { title: 'Nashorn Umbau', areaId: area, addParts: [{ partId: b.part['offen']!, action: 'new' }] } }), openChange = await boss.call('changeCreate', { body: { title: 'Halle umbauen', areaId: (await db.query<{ id: number }>("select id from area where key = 'getriebe'"))[0]!.id, addParts: [{ partId: b.part['zebrafink']!, action: 'new' }, { partId: b.part['halle']!, action: 'new' }] } });
    const view = await boss.call('viewSave', { body: { name: 'Nashorn zwei', target: 'parts', definition: { text: 'zebrafink' }, shared: 'private' } }), job = await boss.call('exportStart', { body: { kind: 'ebom', format: 'csv', revisionId: b.revision['okapi']! } });
    await until(async () => (await boss.call('jobGet', { id: job.id, body: {} })).state === 'done');
    known = { change: change.id, openChange: openChange.id, comment: comment.id, baseline: baseline.id, openBaseline: openBaseline.id, view: view.id, file: file.id, fileSha: file.sha256, attachment: attached.attachments.at(-1)!.id, job: job.id, copy: copy.part.id, old: quietChange.id };

    const hidden = await db.query<{ id: number; number: string; name: string }>("select p.id, p.number, r.name from part p join part_revision r on r.part_id = p.id join area a on a.id = p.area_id where a.key = 'kundenprojekt'");
    const open_ = new Set((await db.query<{ name: string }>("select r.name from part_revision r join part p on p.id = r.part_id join area a on a.id = p.area_id where a.key <> 'kundenprojekt'")).map(r => r.name));
    // Bilder und Pakete, die nur an gesperrten Modellen hängen, und die Ausgabe von eben
    const shas = await db.query<{ sha: string; seen: boolean }>(
      `with m as (select dr.geometry_id, dr.thumbnail_sha256 as t, d.area_id not in (select id from area where key = 'kundenprojekt') and not exists (select 1 from part_design pd join part p on p.id = pd.part_id join area a on a.id = p.area_id where pd.design_id = d.id and a.key = 'kundenprojekt') as seen from design_revision dr join design d on d.id = dr.design_id),
        f as (select t as sha, seen from m where t is not null union all select g.thumbnail_sha256, seen from m join geometry g on g.id = m.geometry_id where g.thumbnail_sha256 is not null union all select l->>'sha256', seen from m join geometry g on g.id = m.geometry_id, jsonb_array_elements(g.lods) l)
       select sha, bool_or(seen) as seen from f group by sha`);
    const result = (await boss.call('jobGet', { id: job.id, body: {} })).result as { sha256: string };
    secret = { parts: new Set(hidden.map(h => h.id)), words: [change.number, quietChange.number, ...new Set(hidden.flatMap(h => [h.number, ...(open_.has(h.name) ? [] : [h.name])]))], shas: [...shas.filter(x => !x.seen).map(x => x.sha), file.sha256, result.sha256] };
    me.live(e => { heard.push(e); });
  }, 60_000);
  afterAll(() => s?.stop());

  const leak = (text: string): string | null => SECRET.exec(text)?.[0] ?? secret.words.find(w => text.includes(w)) ?? secret.shas.find(x => text.includes(x)) ?? null;

  it('ändert durch gesperrte Teile keine einzige Trefferzahl und keine Liste', () => { expect(quiet).toEqual([]); });

  it('nennt in keiner Antwort und keiner Fehlermeldung etwas Gesperrtes', async () => {
    const revisions = Object.values(b.revision), parts = [...Object.values(b.part), known.copy], designs = Object.values(b.design), models = Object.values(b.model), rules = ['latest', 'released', 'as_released', `date:${day}`, `baseline:${known.openBaseline}`, `baseline:${known.baseline}`], z = b.part['zebrafink']!, zr = b.revision['zebrafink']!;
    const everything = { filters: [], sort: [], columns: ['bemerkung', 'werkstoff'], facets: ['$class', '$area'], offset: 0, limit: 500 };
    const version = async (id: number) => (await boss.call('ebomLines', { id, body: {} })).version, halle = await version(b.revision['halle']!), line = b.line('halle', 'zebrafink'), other = b.line('halle', 'offen');
    const calls: Call[] = [
      ...counting(['$class', '$area']), ['partsQuery', { body: everything }], ['partsRows', { body: { revisionIds: revisions, columns: ['bemerkung'] } }], ['partsValues', { body: { revisionIds: revisions, key: 'bemerkung' } }], ['partsValues', { body: { revisionIds: revisions, key: '$number' } }],
      ...['$number', '$name'].flatMap((key): Call[] => [['partsQuery', { body: { ...everything, filters: [{ key, op: 'contains', value: 'zebra' }] } }], ['partsQuery', { body: { ...everything, facets: [key] } }]]),
      ...parts.flatMap((id): Call[] => [...rules.map((rule): Call => ['partGet', { id, rule }]), ['partHistory', { id, limit: 200 }], ['whereUsed', { id, all: true }], ...rules.map((rule): Call => ['whereUsed', { id, rule }]), ['baselineList', { id }], ['commentList', { id }], ['partsQuery', { body: { ...everything, within: { partId: id, rule: 'latest' } } }], ['subscribe', { id, body: { on: true } }], ['partMerge', { id, body: { intoPartId: z, dryRun: true } }], ['partMerge', { id: z, body: { intoPartId: id, dryRun: true } }], ['partReplace', { id, body: { withPartId: z, dryRun: true } }]]),
      ...revisions.flatMap((id): Call[] => [...rules.flatMap((rule): Call[] => [['ebomLines', { id, rule }], ['ebomTree', { id, rule }], ['ebomTotals', { id, rule }]]), ['revisionCompare', { id, other: zr }], ['revisionCompare', { id: b.revision['halle']!, other: id }], ['alignmentGet', { id }], ['alignmentTree', { id }], ['revisionTransition', { id, body: { version: 1, to: 'in_review' } }], ['revisionPatch', { id, body: { version: 99, name: 'x' } }],
        ['bomCompare', { body: { left: { kind: 'ebom', revisionId: b.revision['halle']!, rule: 'latest' }, right: { kind: 'ebom', revisionId: id, rule: 'latest' }, multiLevel: true } }]]),
      ...models.flatMap((id): Call[] => [...rules.map((rule): Call => ['scene', { id, rule }]), ['bomCompare', { body: { left: { kind: 'design', revisionId: id, rule: 'latest' }, right: { kind: 'ebom', revisionId: b.revision['halle']!, rule: 'latest' }, multiLevel: true } }], ['designEdit', { id, body: { version: 1, ops: [{ op: 'add', designId: b.design['zebrafink']!, name: 'x' }], dryRun: true } }]]),
      ...designs.flatMap((id): Call[] => [['designGet', { id }], ['designReserve', { id, body: { reserve: false } }], ['designParts', { id, body: { version: 1, parts: [{ partId: z, role: 'alternative' }] } }]]),
      ...[known.change, known.openChange, known.old].flatMap((id): Call[] => [['changeGet', { id }], ['changeImpact', { id }], ['changePatch', { id, body: { version: 99, title: 'x' } }], ['changeTransition', { id, body: { version: 1, to: 'in_review' } }]]),
      ['changeCreate', { body: { title: 'Versuch', areaId: 1, addParts: [{ partId: z, action: 'revise' }] } }], ['jobGet', { id: known.job }], ['commentResolve', { id: known.comment }], ['viewDelete', { id: known.view }], ['importReport', { id: known.job }], ['importStart', { body: { fileId: known.file, areaId: 1, createParts: 'none' } }], ['tableImport', { body: { fileId: known.file, target: 'parts', dryRun: true } }],
      ['attachmentAdd', { id: b.revision['offen']!, body: { fileId: known.file, kind: 'other', title: 'x' } }], ['attachmentRemove', { id: zr, attachment: known.attachment }], ['uploadStart', { body: { name: 'x.pdf', size: 17, sha256: known.fileSha } }],
      ['partCreate', { body: { classKey: 'normteil', areaId: 1, name: 'Abschrift', attrs: {}, copyFrom: { revisionId: zr, ebom: false } } }], ['partCreate', { body: { classKey: 'normteil', areaId: 1, name: 'zebrafin', attrs: {} } }],
      ['ebomEdit', { id: b.revision['halle']!, body: { version: halle, dryRun: true, ops: [{ op: 'add', partId: z, quantity: 1 }] } }], ['ebomEdit', { id: b.revision['halle']!, body: { version: halle, dryRun: true, ops: [{ op: 'update', lineUid: line, quantity: 3 }] } }], ['ebomEdit', { id: b.revision['halle']!, body: { version: halle, dryRun: true, ops: [{ op: 'remove', lineUid: line }] } }],
      ['ebomEdit', { id: b.revision['halle']!, body: { version: halle, dryRun: true, ops: [{ op: 'substitutes', lineUid: other, partIds: [z] }] } }], ['ebomEditMany', { body: { dryRun: true, edits: [{ revisionId: b.revision['okapi']!, version: 1, ops: [{ op: 'remove', lineUid: b.line('okapi', 'offen') }] }] } }],
      ['bulkPreview', { body: { selection: { revisionIds: revisions }, usage: 'phase_out', onReleased: 'new_revision' } }], ['duplicates', { body: { exceptPartId: z, name: 'offen' } }], ['baselineCreate', { body: { name: 'x', rootRevisionId: b.revision['okapi']!, rule: 'latest' } }],
    ];
    const found: string[] = [];
    for (const call of calls) { const text = await said(me, call), hit = leak(text); if (hit) found.push(`${call[0]} ${JSON.stringify(call[1]).slice(0, 120)} verrät „${hit}“: …${text.slice(Math.max(0, text.indexOf(hit) - 120), text.indexOf(hit) + 60)}`); }
    expect([...new Set(found)]).toEqual([]);
    // Gegenprobe: wer alles sieht, findet die Wörter. Sonst prüfte der Test nichts.
    expect(leak(await said(boss, ['partHistory', { id: b.part['halle']!, limit: 200 }])) ?? leak(await said(boss, ['ebomLines', { id: b.revision['halle']! }]))).toBeTruthy();
  }, 120_000);

  it('antwortet auf eine gesperrte Nummer genau wie auf eine, die es nicht gibt', async () => {
    const z = b.part['zebrafink']!, zr = b.revision['zebrafink']!, ids: Partial<Record<RouteName, [id: number, body?: object]>> = {
      partGet: [z], partPatch: [z, { version: 1, usage: 'blocked' }], partDelete: [z], partMerge: [z, { intoPartId: b.part['offen'] }], partReplace: [z, { withPartId: b.part['offen'] }], partHistory: [z], revisionCreate: [z, { fromRevisionId: zr, reason: 'x' }], revisionPatch: [zr, { version: 1, name: 'x' }], revisionTransition: [zr, { version: 1, to: 'in_review' }], attachmentAdd: [zr, { fileId: known.file, kind: 'other', title: 'x' }],
      ebomLines: [b.revision['okapi']!], ebomTree: [b.revision['okapi']!], ebomEdit: [b.revision['okapi']!, { version: 1, ops: [{ op: 'remove', lineUid: b.line('okapi', 'offen') }] }], ebomTotals: [b.revision['okapi']!], whereUsed: [z], baselineList: [z], alignmentGet: [b.revision['okapi']!], alignmentApply: [b.revision['okapi']!, { version: 1, rowIds: ['x'] }], alignmentTree: [b.revision['okapi']!], alignmentTreeApply: [b.revision['okapi']!, { items: [{ revisionId: NOWHERE, version: 1, rowIds: ['x'] }] }], alignmentException: [b.revision['okapi']!, { version: 1, rowId: 'x', reason: 'abc' }],
      designGet: [b.design['zebrafink']!], designEdit: [b.model['okapi']!, { version: 1, ops: [{ op: 'remove', positionUid: '00000000-0000-4000-8000-000000000000' }] }], designParts: [b.design['zebrafink']!, { version: 1, parts: [] }], designReserve: [b.design['zebrafink']!, { reserve: true }], scene: [b.model['okapi']!], changeGet: [known.change], changePatch: [known.change, { version: 1, title: 'x' }], changeTransition: [known.change, { version: 1, to: 'cancelled' }], changeImpact: [known.change],
      commentList: [z], commentCreate: [z, { body: 'x' }], commentResolve: [known.comment], subscribe: [z, { on: true }], viewDelete: [known.view], jobGet: [known.job], importReport: [known.job], importConfirm: [known.job, { decisions: [] }],
    };
    const same = (text: string) => text.replaceAll(String(NOWHERE), '#');
    for (const [name, [id, body = {}]] of Object.entries(ids) as [RouteName, [number, object?]][]) {
      const hit = await said(me, [name, { id, body }]), nothing = await said(me, [name, { id: NOWHERE, body }]);
      expect(nothing, name).toContain('FEHLER');
      expect(same(hit).replaceAll(String(id), '#'), name).toBe(same(nothing));
    }
    // Wo eine gesperrte Nummer im Inhalt steht
    const inside: [Call, Call][] = [
      [['revisionCompare', { id: b.revision['offen']!, other: zr }], ['revisionCompare', { id: b.revision['offen']!, other: NOWHERE }]], [['attachmentAdd', { id: b.revision['offen']!, body: { fileId: known.file, kind: 'other', title: 'x' } }], ['attachmentAdd', { id: b.revision['offen']!, body: { fileId: NOWHERE, kind: 'other', title: 'x' } }]],
      [['importStart', { body: { fileId: known.file, areaId: 1, createParts: 'none' } }], ['importStart', { body: { fileId: NOWHERE, areaId: 1, createParts: 'none' } }]], [['tableImport', { body: { fileId: known.file, target: 'parts', dryRun: true } }], ['tableImport', { body: { fileId: NOWHERE, target: 'parts', dryRun: true } }]],
      ...(['partMerge', 'partReplace'] as const).map((name): [Call, Call] => { const at = (x: number) => ({ id: b.part['offen']!, body: name === 'partMerge' ? { intoPartId: x, dryRun: true } : { withPartId: x, dryRun: true } }); return [[name, at(z)], [name, at(NOWHERE)]]; }),
      [['partCreate', { body: { classKey: 'normteil', areaId: 1, name: 'y', attrs: {}, copyFrom: { revisionId: zr, ebom: false } } }], ['partCreate', { body: { classKey: 'normteil', areaId: 1, name: 'y', attrs: {}, copyFrom: { revisionId: NOWHERE, ebom: false } } }]],
      [['ebomEdit', { id: b.revision['offen']!, body: { version: 1, dryRun: true, ops: [{ op: 'add', partId: z, quantity: 1 }] } }], ['ebomEdit', { id: b.revision['offen']!, body: { version: 1, dryRun: true, ops: [{ op: 'add', partId: NOWHERE, quantity: 1 }] } }]],
      [['changePatch', { id: known.openChange, body: { version: 1, addParts: [{ partId: b.part['wanderer']!, action: 'new' }] } }], ['changePatch', { id: known.openChange, body: { version: 1, addParts: [{ partId: NOWHERE, action: 'new' }] } }]],
      [['uploadStart', { body: { name: 'x.pdf', size: 17, sha256: known.fileSha } }], ['uploadStart', { body: { name: 'x.pdf', size: 17, sha256: 'a'.repeat(64) } }]],
    ];
    for (const [hit, nothing] of inside) expect((await said(me, hit)).replace(/"id":"[0-9a-f-]{36}"/, ''), JSON.stringify(hit)).toBe((await said(me, nothing)).replace(/"id":"[0-9a-f-]{36}"/, ''));
  }, 60_000);

  it('gibt in der Ausgabe als Datei nichts Gesperrtes aus', async () => {
    const query = { filters: [], sort: [], columns: ['bemerkung'], facets: [], offset: 0, limit: 0 }, side = (kind: 'ebom' | 'design', id: number) => ({ kind, revisionId: id, rule: 'latest' });
    for (const body of [{ kind: 'parts', query }, { kind: 'parts', revisionIds: Object.values(b.revision) }, { kind: 'ebom', revisionId: b.revision['halle']!, multiLevel: true, columns: ['bemerkung'] }, { kind: 'compare', compare: { left: side('design', b.model['halle']!), right: side('ebom', b.revision['halle']!) } }]) {
      const job = await me.call('exportStart', { body: { ...body, format: 'csv' } as never });
      await until(async () => ['done', 'failed'].includes((await me.call('jobGet', { id: job.id, body: {} })).state));
      const { state, result } = await me.call('jobGet', { id: job.id, body: {} }) as { state: string; result?: { sha256: string } };
      expect(state, body.kind).toBe('done');
      const text = new TextDecoder('utf-8').decode(await new Response(await s.system.app.context(s.system.user['dev:getriebe']).files.get(result!.sha256) as never).arrayBuffer());
      expect(text.length).toBeGreaterThan(20);
      expect(leak(text), body.kind).toBeNull();
    }
    expect(await said(me, ['exportStart', { body: { kind: 'ebom', format: 'csv', revisionId: b.revision['okapi']! } }])).toBe(await said(me, ['exportStart', { body: { kind: 'ebom', format: 'csv', revisionId: NOWHERE } }]));
  }, 60_000);

  it('meldet live nichts über gesperrte Teile', async () => {
    const version = async (part: string) => (await boss.call('partGet', { id: b.part[part]!, body: {} })).part.version;
    heard.length = 0;
    await boss.call('partPatch', { id: b.part['zebrafink']!, body: { version: await version('zebrafink'), usage: 'phase_out' } });
    await boss.call('commentCreate', { id: b.part['zebrafink']!, body: { body: 'Nashorn live' } });
    const job = await boss.call('exportStart', { body: { kind: 'ebom', format: 'csv', revisionId: b.revision['okapi']! } });
    await until(async () => (await boss.call('jobGet', { id: job.id, body: {} })).state === 'done');
    await boss.call('partPatch', { id: b.part['kran']!, body: { version: await version('kran'), usage: 'phase_out' } });
    await until(() => heard.some(e => e.type === 'parts' && e.partIds.includes(b.part['kran']!)));
    expect(heard.flatMap(e => e.type === 'parts' ? e.partIds.filter(id => secret.parts.has(id)) : [])).toEqual([]);
    expect([leak(JSON.stringify(heard)), heard.filter(e => e.type === 'job')]).toEqual([null, []]);
  });

  it('nennt jede Route in einer dieser Prüfungen oder begründet, warum nicht', () => {
    // Verwaltung: wer das darf, sieht ohnehin alles oder bekommt nur Kennungen. Diese Routen prüft „rechte.test.ts“.
    const elsewhere = Object.entries(routes).filter(([, r]) => /^(config|user|system)\./.test(r.needs)).map(([n]) => n), source = s ? new Set([...elsewhere, 'mePatch', 'notificationRead', 'uploadFinish', 'namePreview', 'bulkExecute', 'bulkUndo', 'designCreate', 'features', 'viewSave', 'exportStart']) : new Set<string>();
    const tested = ['configGet', 'uploadStart', 'jobGet', 'partCreate', 'partGet', 'partPatch', 'partDelete', 'partMerge', 'partReplace', 'partHistory', 'duplicates', 'revisionCreate', 'revisionPatch', 'revisionTransition', 'revisionCompare', 'attachmentAdd', 'attachmentRemove', 'bulkPreview', 'partsQuery', 'partsRows', 'partsMatch', 'partsValues', 'suggest', 'ebomLines', 'ebomTree', 'ebomEdit', 'ebomEditMany', 'ebomTotals', 'whereUsed', 'bomCompare', 'baselineCreate', 'baselineList', 'alignmentGet', 'alignmentApply', 'alignmentTree', 'alignmentTreeApply', 'alignmentException', 'designList', 'designGet', 'designEdit', 'designParts', 'importStart', 'importReport', 'importConfirm', 'scene', 'designReserve', 'changeList', 'changeCreate', 'changeGet', 'changePatch', 'changeTransition', 'changeImpact', 'commentList', 'commentCreate', 'commentResolve', 'notificationList', 'subscribe', 'workList', 'viewList', 'viewDelete', 'tableImport', 'people'];
    expect(Object.keys(routes).filter(n => !tested.includes(n) && !source.has(n))).toEqual([]);
  });
});
