import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EbomOp, RouteName } from '@plm/contracts';
import { copyEbom, editEbom, freezeEbom, openChildren, toProblem } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import { workbench, type Bench } from '@plm/testdata/workbench';

let s: TestSystem, b: Bench, me: { userId: number };
beforeAll(async () => {
  s = await startSystem({ parallelJobs: 0 }); me = { userId: s.user['dev:stueckliste'] };
  b = await workbench(s.db, w => {
    for (const k of ['schraube', 'mutter', 'scheibe', 'platte']) w.part(k, { state: 'released' });
    w.part('rohr', { unit: 'm' }); w.part('oel', { unit: 'l', cls: 'betriebsstoff', model: false }); w.part('alt', { usage: 'blocked' }); w.part('geheim', { area: 'kundenprojekt' });
    w.assembly('rad', { lines: [{ part: 'schraube', quantity: 4 }, { part: 'platte' }] });
    w.assembly('achse', { lines: [{ part: 'rad', quantity: 2 }, { part: 'mutter', quantity: 2, substitutes: ['scheibe'] }] });
    w.assembly('wagen', { lines: [{ part: 'achse', quantity: 2 }, { part: 'rohr', quantity: 1.5 }, { part: 'geheim' }] });
    w.assembly('leer'); w.assembly('fertig', { state: 'released', lines: [{ part: 'schraube' }] }); w.assembly('pruefung', { state: 'in_review', lines: [{ part: 'schraube' }] });
  });
  await s.app.rebuildIndexes();
});
afterAll(() => s?.stop());

const lines = async (key: string, user = me) => (await s.app.call('ebomLines', { id: b.revision[key]!, body: {} }, user));
const short = async (key: string) => (await lines(key)).lines.map(l => [l.findNo, l.part.name, l.quantity]);
const edit = async (key: string, ops: EbomOp[], o: { version?: number; dryRun?: boolean; user?: { userId: number } } = {}) => s.app.call('ebomEdit', { id: b.revision[key]!, body: { version: o.version ?? (await lines(key)).version, ops, ...(o.dryRun && { dryRun: true }) } }, o.user ?? me);
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const uidOf = async (key: string, part: string) => (await lines(key)).lines.find(l => l.part.name === part)!.lineUid;
/** Führt Schritte aus, prüft den neuen Stand und nimmt sie danach zurück: hinterher muss alles wieder genau so aussehen */
async function roundTrip(key: string, ops: EbomOp[], check: (list: Awaited<ReturnType<typeof short>>) => void | Promise<void>) {
  const strip = async () => (await lines(key)).lines.map(({ id: _, version: __, ...l }) => l), before = await strip(), { undo } = await edit(key, ops);
  await check(await short(key));
  await edit(key, undo);
  expect(await strip()).toEqual(before);
}

describe('EBOM lesen', () => {
  it('liefert Positionen in der Reihenfolge der Nummern mit Bauteil, Einheit und Alternativteilen', async () => {
    const { lines: [rad, mutter] } = await lines('achse');
    expect(rad).toMatchObject({ findNo: 10, quantity: 2, unit: 'Stk', hasChildren: true, part: { number: 'T-rad', state: 'in_work' }, substitutes: [] });
    expect(mutter).toMatchObject({ findNo: 20, hasChildren: false, substitutes: [{ number: 'T-scheibe' }] });
  });
  it('zeigt gesperrte Teile ohne Nummer und Namen und gesperrte Baugruppen gar nicht', async () => {
    const other = { userId: s.user['dev:getriebe'] }, hidden = (await lines('wagen', other)).lines[2]!;
    expect(hidden).toMatchObject({ findNo: 30, hasChildren: false, part: { hidden: true, number: '', name: '' } });
    expect(JSON.stringify(hidden)).not.toContain('geheim');
    expect(await problem(s.app.call('ebomLines', { id: s.revision['100700A']!, body: {} }, other))).toMatchObject({ code: 'not_found' });
  });
  it('wählt die Revision der Unterteile nach der Ansichtsregel', async () => {
    const codes = async (rule: string) => (await s.app.call('ebomLines', { id: s.revision['100400B']!, rule, body: {} }, me)).lines.filter(l => ['100410', '100411'].includes(l.part.number)).map(l => l.part.revision);
    expect(await codes('latest')).toEqual(['B', 'C']);
    expect(await codes('released')).toEqual(['A', 'B']);
    expect(await codes('date:2020-01-01')).toEqual(['B', 'C']);   // damals war noch nichts gültig
    const baseline = (await s.db.query<{ id: number }>('select id from baseline'))[0]!.id;
    expect(await codes(`baseline:${baseline}`)).toEqual(['A', 'A']);
  });
});

describe('EBOM bearbeiten', () => {
  it('fügt Positionen im nächsten Zehnerschritt an, auch mehrere auf einmal, und nimmt sie zurück', () => roundTrip('rad', [{ op: 'add', partId: b.part['mutter']!, quantity: 4 }, { op: 'add', partId: b.part['scheibe']!, quantity: 8, findNo: 15 }, { op: 'add', partId: b.part['oel']!, quantity: .25 }],
    async list => {
      expect(list).toEqual([[10, 'schraube', 4], [15, 'scheibe', 8], [20, 'platte', 1], [30, 'mutter', 4], [40, 'oel', .25]]);
      expect((await lines('rad')).lines.map(l => [l.unit, l.geometryExpected, l.origin])).toEqual([['Stk', true, 'manual'], ['Stk', true, 'manual'], ['Stk', true, 'manual'], ['Stk', true, 'manual'], ['l', false, 'manual']]);
    }));
  it('ändert Menge, Teil und Nummer, tauscht zwei Nummern und nimmt alles zurück', async () => roundTrip('achse', [{ op: 'update', lineUid: await uidOf('achse', 'rad'), findNo: 20, quantity: 3 }, { op: 'update', lineUid: await uidOf('achse', 'mutter'), findNo: 10, partId: b.part['schraube']! }],
    list => { expect(list).toEqual([[10, 'schraube', 2], [20, 'rad', 3]]); }));
  it('entfernt eine Position samt Alternativteil und Zuordnung und stellt sie wieder her', async () => {
    const paths = [[crypto.randomUUID()], [crypto.randomUUID(), crypto.randomUUID()]];
    await edit('achse', [{ op: 'update', lineUid: await uidOf('achse', 'mutter'), positionPaths: paths }]);
    expect((await lines('achse')).lines[1]!.positions).toBe(2);
    await roundTrip('achse', [{ op: 'remove', lineUid: await uidOf('achse', 'mutter') }], list => { expect(list).toEqual([[10, 'rad', 2]]); });
    expect((await s.db.query<{ n: number }>('select count(*)::int as n from alignment where revision_id = $1', [b.revision['achse']]))[0]!.n).toBe(2);
    await edit('achse', [{ op: 'update', lineUid: await uidOf('achse', 'mutter'), positionPaths: [] }]);
  });
  it('nummeriert neu und kommt zu den alten Nummern zurück', () => roundTrip('wagen', [{ op: 'renumber', start: 5, step: 5 }], list => { expect(list.map(l => l[0])).toEqual([5, 10, 15]); }));
  it('setzt Alternativteile in ihrer Reihenfolge', () => roundTrip('rad', [{ op: 'add', partId: b.part['mutter']!, quantity: 1, substitutes: [b.part['scheibe']!, b.part['schraube']!] }],
    async () => { expect((await lines('rad')).lines[2]!.substitutes.map(x => x.name)).toEqual(['scheibe', 'schraube']); }));
  it('schaltet auf „nach Bedarf“ und mit einer Menge wieder zurück', async () => {
    const lineUid = await uidOf('wagen', 'rohr');
    expect((await edit('wagen', [{ op: 'update', lineUid, asRequired: true }])).lines[1]).toMatchObject({ asRequired: true, quantity: null });
    expect((await edit('wagen', [{ op: 'update', lineUid, quantity: 1.5 }])).lines[1]).toMatchObject({ asRequired: false, quantity: 1.5 });
  });
  it('verschiebt eine Position in eine andere Baugruppe und zurück', async () => {
    const before = await lines('leer');
    await roundTrip('rad', [{ op: 'update', lineUid: await uidOf('rad', 'platte'), quantity: 2 }, { op: 'move', lineUid: await uidOf('rad', 'platte'), toRevisionId: b.revision['leer']! }], async list => {
      expect(list).toEqual([[10, 'schraube', 4]]);
      expect(await short('leer')).toEqual([[10, 'platte', 2]]);
    });
    expect((await lines('leer')).lines).toEqual(before.lines);
  });
  it('ändert mehrere Baugruppen ganz oder gar nicht und nimmt sie mit einem Aufruf zurück', async () => {
    const before = [await short('rad'), await short('achse')], version = async (k: string) => ({ revisionId: b.revision[k]!, version: (await lines(k)).version });
    const wrong = [{ ...await version('rad'), ops: [{ op: 'add' as const, partId: b.part['scheibe']!, quantity: 1 }] }, { ...await version('achse'), ops: [{ op: 'add' as const, partId: b.part['scheibe']!, quantity: 0 }] }];
    expect(await problem(s.app.call('ebomEditMany', { body: { edits: wrong } }, me))).toMatchObject({ code: 'validation', fields: [{ path: 'edits.1.ops.0.quantity', code: 'min' }] });
    expect(await short('rad')).toEqual(before[0]);
    const done = await s.app.call('ebomEditMany', { body: { edits: [wrong[0]!, { ...wrong[1]!, ops: [{ op: 'add', partId: b.part['scheibe']!, quantity: 3 }] }] } }, me);
    expect([(await short('rad')).at(-1), (await short('achse')).at(-1)]).toEqual([[30, 'scheibe', 1], [30, 'scheibe', 3]]);
    await s.app.call('ebomEditMany', { body: { edits: done.edits.map(e => ({ revisionId: e.revisionId, version: e.version, ops: e.undo })) } }, me);
    expect([await short('rad'), await short('achse')]).toEqual(before);
  });
  it('zeigt mit dryRun das Ergebnis und ändert nichts', async () => {
    const before = await lines('rad'), events = async () => (await s.db.query<{ n: number }>('select count(*)::int as n from event'))[0]!.n, was = await events();
    const out = await edit('rad', [{ op: 'add', partId: b.part['mutter']!, quantity: 4 }], { dryRun: true });
    expect([out.version, out.lines.map(l => l.part.name)]).toEqual([before.version, ['schraube', 'platte', 'mutter']]);
    expect([await lines('rad'), await events()]).toEqual([before, was]);
  });
  it('schreibt jede Änderung ins Protokoll der Baugruppe', async () => {
    const done = await edit('rad', [{ op: 'add', partId: b.part['mutter']!, quantity: 4 }]);
    await edit('rad', [{ op: 'update', lineUid: await uidOf('rad', 'mutter'), quantity: 6 }]);
    const rows = await s.db.query<{ action: string; before: unknown; after: unknown }>("select action, before, after from event where object_type = 'ebom' and part_id = $1 order by id desc limit 2", [b.part['rad']]);
    expect(rows[0]).toMatchObject({ action: 'line_changed', before: { findNo: 30, quantity: 4 }, after: { findNo: 30, quantity: 6 } });
    expect(rows[1]).toMatchObject({ action: 'line_added', after: { quantity: 4, partId: b.part['mutter'] } });
    await edit('rad', done.undo);
  });
  it('erhöht die Version nicht, wenn sich nichts ändert', async () => {
    const { version } = await lines('rad');
    expect(await edit('rad', [{ op: 'update', lineUid: await uidOf('rad', 'platte'), quantity: 1 }])).toMatchObject({ version, undo: [] });
  });
});

describe('Regeln', () => {
  const wrong = async (key: string, ops: EbomOp[]) => { const p = await problem(edit(key, ops)); return [p.code, ...(p.fields ?? []).map(f => `${f.path} ${f.code}`)]; };
  it('prüft Mengen, Einheiten und Nummern', async () => {
    const [mutter, rohr, oel] = [b.part['mutter']!, b.part['rohr']!, b.part['oel']!];
    expect(await wrong('rad', [{ op: 'add', partId: mutter }])).toEqual(['validation', 'ops.0.quantity required']);
    expect(await wrong('rad', [{ op: 'add', partId: mutter, quantity: 1.5 }])).toEqual(['validation', 'ops.0.quantity decimals']);
    expect(await wrong('rad', [{ op: 'add', partId: rohr, quantity: 1.23456 }])).toEqual(['validation', 'ops.0.quantity decimals']);
    expect(await wrong('rad', [{ op: 'add', partId: rohr, quantity: 1, unit: 'kg' }, { op: 'add', partId: oel, quantity: 200, unit: 'ml' }])).toEqual(['validation', 'ops.0.unit unit']);
    expect(await wrong('rad', [{ op: 'add', partId: mutter, quantity: 1, findNo: 20 }])).toEqual(['validation', 'ops.0.findNo duplicate']);
    expect(await wrong('rad', [{ op: 'remove', lineUid: crypto.randomUUID() }])).toEqual(['validation', 'ops.0.lineUid unknown_line']);
  });
  it('lehnt gesperrte, zusammengeführte und nicht einsehbare Teile ab', async () => {
    expect(await wrong('rad', [{ op: 'add', partId: b.part['alt']!, quantity: 1 }])).toEqual(['validation', 'ops.0.partId blocked']);
    const all = { userId: s.user['dev:alle'] }, areaOnly = await s.db.query<{ id: number }>("select id from app_user where subject = 'dev:getriebe'");
    await s.db.query("insert into role_assignment (user_id, role_key, area_id) values ($1, 'bom', (select id from area where key = 'getriebe'))", [areaOnly[0]!.id]);
    await new Promise(done => setTimeout(done, 100));   // die Rechte liest das System nach der Meldung der Datenbank neu
    const own = { userId: areaOnly[0]!.id };
    expect(await problem(edit('rad', [{ op: 'add', partId: b.part['geheim']!, quantity: 1 }], { user: own }))).toMatchObject({ code: 'validation', fields: [{ path: 'ops.0.partId', code: 'unknown_part' }] });
    expect(await problem(edit('wagen', [{ op: 'remove', lineUid: await uidOf('wagen', 'geheim') }], { user: own }))).toMatchObject({ code: 'forbidden' });
    expect((await edit('rad', [{ op: 'add', partId: b.part['geheim']!, quantity: 1 }], { user: all, dryRun: true })).lines).toHaveLength(3);
    await s.db.query('update part set merged_into = $1 where id = $2', [b.part['schraube'], b.part['scheibe']]);
    expect(await wrong('rad', [{ op: 'add', partId: b.part['scheibe']!, quantity: 1 }])).toEqual(['validation', 'ops.0.partId merged']);
    await s.db.query('update part set merged_into = null where id = $1', [b.part['scheibe']]);
  });
  it('verhindert Kreise direkt, über Ebenen und über Alternativteile', async () => {
    const add = (part: string, more = {}): EbomOp => ({ op: 'add', partId: b.part[part]!, quantity: 1, ...more });
    expect(await wrong('rad', [add('rad')])).toEqual(['cycle']);
    expect(await problem(edit('rad', [add('wagen')]))).toMatchObject({ code: 'cycle', message: { de: 'T-wagen enthält T-rad bereits. Eine Baugruppe kann sich nicht selbst enthalten.' } });
    expect(await wrong('rad', [add('mutter', { substitutes: [b.part['achse']] })])).toEqual(['cycle']);
    expect(await wrong('rad', [{ op: 'update', lineUid: await uidOf('rad', 'platte'), partId: b.part['wagen']! }])).toEqual(['cycle']);
    // Zwei Baugruppen, die sich erst durch denselben Aufruf gegenseitig enthalten
    const edits = [{ revisionId: b.revision['leer']!, version: (await lines('leer')).version, ops: [add('wagen')] }, { revisionId: b.revision['rad']!, version: (await lines('rad')).version, ops: [add('leer')] }];
    expect(await problem(s.app.call('ebomEditMany', { body: { edits } }, me))).toMatchObject({ code: 'cycle' });
    expect(await short('leer')).toEqual([]);
  });
  it('verhindert auch einen Kreis, den zwei Personen im selben Augenblick bauen', async () => {
    const c = await workbench(s.db, w => { for (const k of ['p', 'q', 'r', 't']) w.assembly(k); }, 'C'), id = (k: string) => c.revision[k]!;
    await s.app.rebuildIndexes();
    const add = (to: string, part: string) => s.app.call('ebomEdit', { id: id(to), body: { version: 1, ops: [{ op: 'add', partId: c.part[part]!, quantity: 1 }] } }, me);
    const both = async (...runs: Promise<unknown>[]) => (await Promise.allSettled(runs)).map(r => r.status === 'fulfilled' ? 'ok' : toProblem(r.reason, 'x').code).sort();
    expect(await both(add('p', 'q'), add('q', 'p'))).toEqual(['cycle', 'ok']);
    // Über vier Baugruppen: r und t enthalten schon etwas, die beiden neuen Verbindungen schließen erst zusammen den Kreis
    const d = await workbench(s.db, w => { w.assembly('b'); w.assembly('d'); w.assembly('a', { lines: [] }); w.assembly('c'); }, 'D');
    const link = (to: string, part: string, version = 1) => s.app.call('ebomEdit', { id: d.revision[to]!, body: { version, ops: [{ op: 'add', partId: d.part[part]!, quantity: 1 }] } }, me);
    await s.app.rebuildIndexes();
    await link('b', 'c'); await link('d', 'a');
    expect(await both(link('a', 'b'), link('c', 'd'))).toEqual(['cycle', 'ok']);
  });
  it('ändert nichts an freigegebenen Ständen und an Ständen in Prüfung', async () => {
    for (const key of ['fertig', 'pruefung']) expect(await wrong(key, [{ op: 'renumber', start: 1, step: 1 }])).toEqual(['locked']);
    expect(await problem(edit('rad', [{ op: 'renumber', start: 1, step: 1 }], { user: { userId: s.user['dev:leser'] } }))).toMatchObject({ code: 'forbidden' });
  });
  it('lässt gleichzeitige Änderungen an verschiedenen Positionen zu und meldet sie an derselben', async () => {
    const { version } = await lines('achse'), rad = await uidOf('achse', 'rad'), mutter = await uidOf('achse', 'mutter');
    await edit('achse', [{ op: 'update', lineUid: rad, quantity: 3 }], { version });
    await edit('achse', [{ op: 'update', lineUid: mutter, quantity: 5 }], { version });   // noch mit der alten Version
    expect(await short('achse')).toEqual([[10, 'rad', 3], [20, 'mutter', 5]]);
    expect(await problem(edit('achse', [{ op: 'update', lineUid: rad, quantity: 9 }], { version }))).toMatchObject({ code: 'conflict', current: { version: version + 2, lines: [{ quantity: 3 }, { quantity: 5 }] } });
    await edit('achse', [{ op: 'update', lineUid: rad, quantity: 2 }, { op: 'update', lineUid: mutter, quantity: 2 }]);
  });
});

describe('Verwendung', () => {
  const used = async (key: string, all: boolean) => (await s.app.call('whereUsed', { id: b.part[key]!, all, body: {} }, me)).rows.map(r => [r.parent.name, r.quantity, r.level, r.top, ...(r.substitute ? ['alternativ'] : [])]);
  it('nennt direkte Baugruppen und Stellen als Alternativteil', async () => {
    expect(await used('mutter', false)).toEqual([['achse', 2, 1, false]]);
    expect(await used('scheibe', false)).toEqual([['achse', 2, 1, false, 'alternativ']]);
  });
  it('summiert über alle Ebenen bis zum Produkt', async () => { expect(await used('platte', true)).toEqual([['rad', 1, 1, false], ['achse', 2, 2, false], ['wagen', 4, 3, true]]); });
  it('richtet sich nach der Ansichtsregel, auch bei Alternativteilen', async () => {
    const o = { state: 'released' } as const, all = { userId: s.user['dev:alle'] };
    const c = await workbench(s.db, w => {
      for (const k of ['a', 'b']) w.part(k, o);
      for (const k of ['box', 'solo']) w.assembly(k, { ...o, lines: [{ part: 'a', quantity: 2, substitutes: ['b'] }] });
      w.assembly('regal', { ...o, lines: [{ part: 'box', quantity: 3 }] });
    }, 'R');
    await s.app.rebuildIndexes();
    // Die neuen Revisionen B brauchen ein Teil weniger und erlauben das Alternativteil nicht mehr
    for (const k of ['box', 'solo']) {
      const id = (await s.app.call('revisionCreate', { id: c.part[k]!, body: { fromRevisionId: c.revision[k]!, reason: 'Umbau' } }, all)).revision.id, { version, lines: [l] } = await s.app.call('ebomLines', { id, body: {} }, me);
      await s.app.call('ebomEdit', { id, body: { version, ops: [{ op: 'update', lineUid: l!.lineUid, quantity: 1 }, { op: 'substitutes', lineUid: l!.lineUid, partIds: [] }] } }, me);
    }
    const under = async (key: string, rule: string) => (await s.app.call('whereUsed', { id: c.part[key]!, all: true, rule, body: {} }, me)).rows.map(r => [r.parent.name, r.parent.revision, r.quantity, r.top]);
    expect(await under('a', 'latest')).toEqual([['box', 'B', 1, false], ['solo', 'B', 1, true], ['regal', 'A', 3, true]]);
    expect(await under('a', 'released')).toEqual([['box', 'A', 2, false], ['solo', 'A', 2, true], ['regal', 'A', 6, true]]);
    expect(await under('b', 'latest')).toEqual([]);
    expect(await under('b', 'released')).toEqual([['box', 'A', 2, false], ['solo', 'A', 2, true]]);
    // Das freigegebene Regal enthält Box A, Solo A kommt in keinem neuesten Stand mehr vor
    expect(await under('b', 'as_released')).toEqual([['box', 'A', 2, false]]);
    expect((await under('a', 'as_released')).map(r => r.slice(0, 2))).toEqual([['box', 'A'], ['box', 'B'], ['solo', 'B'], ['regal', 'A']]);
  });
  it('verrät gesperrte Teile nicht', async () => { expect(await problem(s.app.call('whereUsed' as RouteName, { id: b.part['geheim']!, body: {} } as never, { userId: s.user['dev:getriebe'] }))).toMatchObject({ code: 'not_found' }); });
});

describe('Für die Freigabe', () => {
  it('kopiert viele Stücklisten auf einmal, mit gleicher Kennung, Alternativteilen und auf Wunsch der Zuordnung', async () => {
    const path = [crypto.randomUUID()], copy = await workbench(s.db, w => { w.assembly('rad2'); w.assembly('achse2'); }, 'K');
    await edit('achse', [{ op: 'update', lineUid: await uidOf('achse', 'mutter'), positionPaths: [path] }]);
    await s.db.tx(db => copyEbom(db, [{ from: b.revision['rad']!, to: copy.revision['rad2']! }, { from: b.revision['achse']!, to: copy.revision['achse2']! }], { userId: me.userId, alignment: true }));
    await s.app.rebuildIndexes();
    const [old, now] = [await lines('achse'), await s.app.call('ebomLines', { id: copy.revision['achse2']!, body: {} }, me)];
    expect(now.lines.map(({ id: _, version: __, ...l }) => l)).toEqual(old.lines.map(({ id: _, version: __, ...l }) => l));
    expect(now.lines[1]).toMatchObject({ positions: 1, version: 1 });
    expect((await s.app.call('ebomLines', { id: copy.revision['rad2']!, body: {} }, me)).lines).toHaveLength(2);
    await edit('achse', [{ op: 'update', lineUid: await uidOf('achse', 'mutter'), positionPaths: [] }]);
  });
  it('nennt offene Unterteile und friert die gültigen Revisionen ein', async () => {
    const [rad, achse] = [b.revision['rad']!, b.revision['achse']!];
    expect(await openChildren(s.db, [achse])).toEqual([{ revisionId: achse, partId: b.part['rad'], childRevisionId: rad }]);
    expect(await openChildren(s.db, [achse, rad])).toEqual([]);   // beide zusammen
    expect(await problem(s.db.tx(db => freezeEbom(db, [achse])))).toMatchObject({ code: 'checks_failed' });
    await s.db.tx(async db => {
      await freezeEbom(db, [achse, rad]);
      expect((await db.query<{ r: number }>('select child_revision_id as r from ebom_line where revision_id = any($1::bigint[]) order by revision_id, find_no', [[achse, rad]])).map(x => x.r)).toEqual([b.revision['schraube'], b.revision['platte'], rad, b.revision['mutter']]);
      throw new Error('zurück');
    }).catch(() => {});
  });
  it('ändert für andere Pakete ohne Version, mit denselben Prüfungen', async () => {
    const run = (userId: number, ops: EbomOp[]) => s.db.tx(db => editEbom({ ...s.app.context(userId), db, requestId: crypto.randomUUID() }, b.revision['rad']!, ops, { note: 'Teil ersetzt' }));
    const { edits: [done] } = await run(me.userId, [{ op: 'add', partId: b.part['mutter']!, quantity: 1 }]);
    expect((await s.db.query<{ note: string }>('select note from event order by id desc limit 1'))[0]!.note).toBe('Teil ersetzt');
    await run(me.userId, done!.undo);
    expect(await problem(run(s.user['dev:leser'], [{ op: 'renumber', start: 1, step: 1 }]))).toMatchObject({ code: 'forbidden' });
  });
});
