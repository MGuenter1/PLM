import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConfirmImport, ImportReport, Input, Output, RouteName } from '@plm/contracts';
import { designJobs, ProblemError, toProblem } from '@plm/core';
import { fakeConverter, model, type FakeChild, type FakeFile } from '@plm/testdata/fake-converter';
import { startSystem, until, type TestSystem } from '@plm/testdata/testing';

// Statt des Umwandlers liefert dieser Test fertige Modelle. Das echte Lesen der Dateien prüft apps/converter.
const at = (x: number, y = 0) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, 0];
const files = new Map<string, () => FakeFile>();
let s: TestSystem, area: number;
beforeEach(async () => { files.clear(); s = await startSystem({ jobs: designJobs(fakeConverter(files)) }); area = (await s.db.query<{ id: number }>("select id from area where key = 'getriebe'"))[0]!.id; });
afterEach(async () => { await s.stop(); });
const call = <N extends RouteName>(name: N, input: Input<N>, who: keyof TestSystem['user'] = 'dev:konstruktion'): Promise<Output<N>> => s.app.call(name, input, { userId: s.user[who] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
async function start(name: string, more: Partial<Input<'importStart'>['body']> = {}) {
  const up = await call('uploadStart', { body: { name, size: 3 } }) as { id: string };
  await s.app.writeChunk(up.id, 0, new Uint8Array([1, 2, 3]), { userId: s.user['dev:konstruktion'] });
  const file = await call('uploadFinish', { upload: up.id, body: {} } as never) as { id: number };
  const job = await call('importStart', { body: { fileId: file.id, areaId: area, createParts: 'propose', ...more } });
  await until(async () => ['done', 'failed'].includes((await call('jobGet', { id: job.id, body: {} })).state));
  return job.id;
}
const report = (id: number) => call('importReport', { id, body: {} });
const confirm = (id: number, decisions: ConfirmImport['decisions'] = []) => call('importConfirm', { id, body: { decisions } });
const positions = (state: number) => s.db.query<{ uid: string; name: string; design: number; reference: boolean; fixed: number | null }>('select position_uid as uid, name, child_design_id as design, is_reference as reference, child_revision_id as fixed from design_position where parent_revision_id = $1 order by sort', [state]);
const row = (r: ImportReport, name: string) => r.rows.find(x => x.name === name)!;
const latest = async (design: number) => (await call('designGet', { id: design, body: {} })).revisions.at(-1)!;

const gear = (o: { shift?: number; lever?: number; extra?: boolean } = {}) => () => ({
  sizes: [10, o.lever ?? 20, 30], models: [model('Vorrichtung', -1, [[1, 'Platte:1', at(0)], [2, 'Hebel:1', at(o.shift ?? 50)], [3, 'Spanner:1', at(100)]]), model('Platte', 0), model('Hebel', 1), model('Spanner', -1, [[4, 'Stift:1', at(1)], [4, 'Stift:2', at(2)], ...o.extra ? [[4, 'Stift:3', at(3)] satisfies FakeChild] : []]), model('Stift', 2)],
});

describe('3D-Datei einlesen', () => {
  it('zeigt zuerst einen Vorschlag und legt erst beim Bestätigen Modelle und Bauteile an', async () => {
    files.set('neu.step', gear());
    const job = await start('neu.step'), r = await report(job);
    expect(r).toMatchObject({ state: 'proposed', fileName: 'neu.step', kept: 0, added: 5, removed: 0, uncertain: 0, hasStructure: true });
    expect(r.rows.map(x => [x.name, x.count, x.change, x.decision, x.path])).toEqual([['Vorrichtung', 1, 'new', 'create', []], ['Platte', 1, 'new', 'create', ['Vorrichtung']], ['Hebel', 1, 'new', 'create', ['Vorrichtung']], ['Spanner', 1, 'new', 'create', ['Vorrichtung']], ['Stift', 2, 'new', 'create', ['Vorrichtung', 'Spanner']]]);
    // Der Vorschlag lässt sich ansehen, taucht aber nirgends sonst auf
    expect((await call('scene', { id: r.designRevisionId, body: {} })).nodes.name).toHaveLength(6);
    expect((await call('designList', { text: 'Vorrichtung', body: {} })).rows).toEqual([]);
    expect(await problem(call('designGet', { id: r.designId, body: {} }))).toMatchObject({ code: 'not_found' });

    const done = await confirm(job);
    expect(done.state).toBe('confirmed');
    const top = row(done, 'Vorrichtung'), design = await call('designGet', { id: done.designId, body: {} });
    expect([design.number, design.revisions.map(x => x.label), top.part!.classKey, row(done, 'Hebel').part!.classKey]).toEqual([`M-${top.part!.number}`, ['A.1'], 'baugruppe', 'fertigungsteil']);
    expect((await call('scene', { id: done.designRevisionId, body: {} })).nodes.partId).toEqual([top, ...['Platte', 'Hebel', 'Spanner', 'Stift', 'Stift'].map(n => row(done, n))].map(x => x.part!.id));
    // Filterliste und Vorschaubild sind sofort da, das Bild der Baugruppe kurz danach
    expect(row(done, 'Hebel').part!.thumbnail).toBeDefined();
    await until(async () => Boolean((await latest(done.designId)).thumbnail));
    expect(await problem(confirm(job))).toMatchObject({ code: 'conflict' });
  });

  it('übernimmt beim zweiten Einlesen Kennungen und Bauteile und führt nur Geändertes weiter', async () => {
    files.set('eins.step', gear()); files.set('zwei.step', gear({ shift: 60, lever: 21 })); files.set('drei.step', gear({ shift: 60, lever: 21, extra: true }));
    const one = await confirm(await start('eins.step')), before = await positions(one.designRevisionId);
    const job = await start('zwei.step', { targetDesignId: one.designId }), two = await report(job);
    expect(two).toMatchObject({ designId: one.designId, kept: 5, added: 0, removed: 0, uncertain: 0 });
    expect(two.rows.map(r => [r.name, r.change, r.decision])).toEqual([['Vorrichtung', 'changed', 'link'], ['Platte', 'same', 'link'], ['Hebel', 'changed', 'link'], ['Spanner', 'same', 'link'], ['Stift', 'same', 'link']]);
    expect((await latest(one.designId)).label).toBe('A.1');
    const done = await confirm(job), after = await positions(done.designRevisionId);
    expect(after.map(p => [p.uid, p.fixed])).toEqual(before.map(p => [p.uid, null]));
    expect(await Promise.all(['Vorrichtung', 'Platte', 'Hebel', 'Spanner'].map(async n => (await latest(row(done, n).designId!)).label))).toEqual(['A.2', 'A.1', 'A.2', 'A.1']);
    // Die Revisionen der Bauteile zeigen auf den neuen Stand
    expect(await s.db.query('select rd.design_revision_id as id from revision_design rd join part_revision r on r.id = rd.revision_id where r.part_id = $1', [row(done, 'Vorrichtung').part!.id])).toEqual([{ id: done.designRevisionId }]);
    const three = await confirm(await start('drei.step', { targetDesignId: one.designId }));
    expect([three.kept, three.added, (await latest(row(three, 'Spanner').designId!)).label]).toEqual([5, 1, 'A.2']);
  });

  const wheels = (more: FakeChild[] = []) => () => ({ sizes: [10, 20], models: [model('Wagen', -1, [[1, 'Rahmen', at(0)], [2, 'Rad_VL', at(10)], [3, 'Rad_VR', at(20)], [4, 'Rad_HL', at(30)], ...more]), model('Rahmen', 0), model('Rad_VL', 1), model('Rad_VR', 1), model('Rad_HL', 1)] });
  it('fasst gleiche Formen zu einem Bauteil mit mehreren Einbauorten zusammen und erkennt sie wieder', async () => {
    files.set('wagen.step', wheels());
    const job = await start('wagen.step'), r = await report(job);
    expect(r.rows.map(x => [x.name, x.count, x.decision, x.members])).toEqual([['Wagen', 1, 'create', undefined], ['Rahmen', 1, 'create', undefined], ['Rad', 3, 'create', ['Rad_VL', 'Rad_VR', 'Rad_HL']]]);
    expect(r.notes.at(-1)!.de).toBe('Gleiche Formen sind zu je einem Bauteil zusammengefasst: 3 × Rad.');
    const done = await confirm(job), places = await positions(done.designRevisionId);
    expect(places.map(p => [p.name, p.design === row(done, 'Rad').designId])).toEqual([['Rahmen', false], ['Rad_VL', true], ['Rad_VR', true], ['Rad_HL', true]]);
    const again = await report(await start('wagen.step', { targetDesignId: done.designId }));
    expect(again).toMatchObject({ kept: 4, added: 0, removed: 0, uncertain: 0 });
    expect(again.rows.map(x => [x.name, x.change, x.members])).toEqual([['Wagen', 'changed', undefined], ['Rahmen', 'same', undefined], ['Rad', 'same', undefined]]);
  });
  it('trennt Zusammengefasstes auf Wunsch, und beim nächsten Einlesen bleibt es getrennt', async () => {
    files.set('wagen.step', wheels([[2, 'Ersatzrad', at(40)]]));
    const job = await start('wagen.step'), r = await report(job), wheel = row(r, 'Rad');
    expect(await problem(confirm(job, [{ rowId: row(r, 'Rahmen').rowId, decision: 'create', split: true }]))).toMatchObject({ code: 'validation' });
    expect(await problem(confirm(job, [{ rowId: wheel.rowId, decision: 'link', split: true }]))).toMatchObject({ code: 'validation' });
    const done = await confirm(job, [{ rowId: wheel.rowId, decision: 'create', split: true }]), names = ['Rad_VL', 'Rad_VR', 'Rad_HL'];
    expect(done.rows.map(x => [x.name, x.count])).toEqual([['Wagen', 1], ['Rahmen', 1], ['Rad_VL', 2], ['Rad_VR', 1], ['Rad_HL', 1]]);
    expect(new Set(names.map(n => row(done, n).part!.id)).size).toBe(3);
    expect((await positions(done.designRevisionId)).map(p => [p.design, p.fixed])).toEqual(['Rahmen', ...names, 'Rad_VL'].map(n => [row(done, n).designId, null]));
    expect((await call('scene', { id: done.designRevisionId, body: {} })).nodes.partId.slice(1)).toEqual(['Rahmen', ...names, 'Rad_VL'].map(n => row(done, n).part!.id));
    expect(await report(await start('wagen.step', { targetDesignId: done.designId }))).toMatchObject({ kept: 5, added: 0, removed: 0, uncertain: 0 });
  });

  it('nimmt eine STEP-Datei in eine von Hand angelegte Design-BOM auf, ohne Zuordnungen zu verlieren', async () => {
    const make = async (name: string, kind: 'part' | 'assembly', partId?: number) => call('designCreate', { body: { name, kind, areaId: area, ...(partId && { partId }) } });
    const [klasse] = await s.db.query<{ id: number; number: string }>("select p.id, p.number from part p join part_revision r on r.id = p.latest_revision_id where r.state = 'in_work' and not exists (select 1 from part_design d where d.part_id = p.id) order by p.id limit 1");
    const top = await make('Vorrichtung', 'assembly'), plate = await make('Platte', 'part', klasse!.id), pin = await make('Stift', 'part');
    await call('designEdit', { id: top.latestRevisionId, body: { version: 1, ops: [{ op: 'add', designId: plate.id }, { op: 'add', designId: pin.id }, { op: 'add', designId: pin.id }] } });
    const before = await positions(top.latestRevisionId);
    files.set('später.step', () => ({ sizes: [10, 30], models: [model('Export 1', -1, [[1, 'Base:1', at(4)], [2, 'Stift.001', at(5)], [2, 'Stift.002', at(6)]]), model(`${klasse!.number} Base`, 0), model('Stift', 1)] }));
    const job = await start('später.step', { targetDesignId: top.id }), r = await report(job);
    expect(r).toMatchObject({ kept: 3, added: 0, removed: 0, uncertain: 0 });
    const done = await confirm(job);
    expect((await positions(done.designRevisionId)).map(p => p.uid)).toEqual(before.map(p => p.uid));
    expect((await call('designGet', { id: plate.id, body: {} })).revisions.at(-1)).toMatchObject({ hasGeometry: true });
    expect((await call('scene', { id: done.designRevisionId, body: {} })).nodes.partId[1]).toBe(klasse!.id);
  });

  it('verlangt bei unsicheren Treffern eine Entscheidung und trennt sie auf Wunsch', async () => {
    files.set('a.step', () => ({ sizes: [10, 20], models: [model('Halter', -1, [[1, 'Bolzen:1', at(0)], [1, 'Bolzen:2', at(10)], [2, 'Rad:1', at(30)]]), model('Bolzen', 0), model('Rad', 1)] }));
    // Das Rad heißt jetzt anders, beide Bolzen sind verschoben
    files.set('b.step', () => ({ sizes: [10, 20], models: [model('Halter', -1, [[1, 'Bolzen:1', at(3)], [1, 'Bolzen:2', at(14)], [2, 'Scheibe:1', at(30)]]), model('Bolzen', 0), model('Scheibe', 1)] }));
    const one = await confirm(await start('a.step')), before = await positions(one.designRevisionId), wheel = row(one, 'Rad');
    const job = await start('b.step', { targetDesignId: one.designId }), r = await report(job), open = r.rows.filter(x => x.decision === 'open');
    expect(open.map(x => [x.name, x.change, x.method, x.previous, Boolean(x.positionUid)])).toEqual([['Scheibe', 'changed', 'geometry', 'Rad', false], ['Bolzen:1', 'moved', 'location', undefined, true], ['Bolzen:2', 'moved', 'location', undefined, true]]);
    const refused = await problem(confirm(job));
    expect(refused.fields).toEqual([{ path: 'decisions', code: 'required', message: { de: 'Bei 3 unsicheren Zeilen fehlt noch die Entscheidung.', en: '3 uncertain rows still need a decision.' } }]);
    expect((await problem(confirm(job, [{ rowId: 'm1', decision: 'link', same: false }, { rowId: 'gibtsnicht', decision: 'link' }]))).fields!.map(f => f.path)).toEqual(['decisions.1.rowId', 'decisions', 'decisions.0.same']);
    const done = await confirm(job, [{ rowId: open[0]!.rowId, decision: 'create', same: false }, { rowId: open[1]!.rowId, decision: 'link', same: true }, { rowId: open[2]!.rowId, decision: 'link', same: false }]);
    const after = await positions(done.designRevisionId), disc = row(done, 'Scheibe');
    expect([after[0]!.uid === before[0]!.uid, after[1]!.uid === before[1]!.uid, after[2]!.uid === before[2]!.uid]).toEqual([true, false, false]);
    expect(disc.designId).not.toBe(wheel.designId);
    expect(disc.part!.id).not.toBe(wheel.part!.id);
    expect((await latest(wheel.designId!)).label).toBe('A.1');
    expect(done).toMatchObject({ kept: 1, added: 2, removed: 2 });
  });

  it('nennt ähnlich benannte Bauteile, ohne sie zu verknüpfen, und rät die Klasse aus dem Namen', async () => {
    const name = (await call('partGet', { id: s.part['100215']!, body: {} })).revision.name, short = name.replace(/ – .*$/, '').replace('×', 'x');
    expect(short).not.toBe(name);
    files.set('bock.step', () => ({ sizes: [10, 20, 30], models: [model('Bock', -1, [[1, 'a', at(0)], [2, 'b', at(1)], [3, 'c', at(2)]]), model(short, 0), model('Lagerbock', 1), model('Rillenkugellager 6004', 2)] }));
    const job = await start('bock.step'), r = await report(job), screw = row(r, short);
    expect(screw).toMatchObject({ decision: 'create' }); expect(screw.candidates.map(c => c.id)).toContain(s.part['100215']);
    expect(row(r, 'Lagerbock').candidates).toEqual([]);
    const done = await confirm(job, [{ rowId: screw.rowId, decision: 'link', partId: s.part['100215']! }]).catch(e => toProblem(e, 'x')), made = 'rows' in done ? done : await confirm(job, []);
    expect([row(made, 'Lagerbock'), row(made, 'Rillenkugellager 6004'), row(made, 'Bock')].map(x => x.part!.classKey)).toEqual(['fertigungsteil', 'normteil', 'baugruppe']);
  });
  it('benutzt vorhandene Bauteile: Nummer aus dem Namen, eigene Wahl, Referenz und gar keines', async () => {
    const [free] = await s.db.query<{ id: number; number: string }>("select p.id, p.number from part p join part_revision r on r.id = p.latest_revision_id where r.state = 'in_work' and not exists (select 1 from part_design d where d.part_id = p.id) order by p.id limit 1"), screw = s.part['100215']!;
    files.set('teile.step', () => ({ sizes: [10, 20, 40, 50], models: [model('Aufbau', -1, [[1, 'x', at(0)], [2, 'y', at(1)], [3, 'z', at(2)], [4, 'w', at(3)]]), model(`Lasche ${free!.number}`, 0), model('Schild', 1), model('Tisch', 2), model('Muster', 3)] }));
    const job = await start('teile.step'), r = await report(job);
    expect(row(r, `Lasche ${free!.number}`)).toMatchObject({ decision: 'link', part: { id: free!.id } });
    const bad = await problem(confirm(job, [{ rowId: 'm2', decision: 'link' }, { rowId: 'm3', decision: 'link', partId: free!.id }]));
    expect(bad.fields!.map(f => f.path)).toEqual(['decisions.0.partId', 'decisions.1.partId']);
    expect(await problem(confirm(job, [{ rowId: 'm2', decision: 'link', partId: screw }]))).toMatchObject({ code: 'duplicate' });
    expect((await problem(confirm(job, [{ rowId: 'm2', decision: 'create', create: { classKey: 'gibtsnicht', areaId: area, attrs: {} } }]))).fields![0]!.path).toBe('decisions.0.create.classKey');
    // Gibt es ein Teil dieses Namens schon, kommt dieselbe Rückfrage wie beim Anlegen von Hand
    expect(await problem(confirm(job, [{ rowId: 'm2', decision: 'create', create: { classKey: 'kaufteil', areaId: area, name: 'Typenschild', attrs: {} } }]))).toMatchObject({ code: 'duplicate', fields: [{ path: 'decisions.0.create.duplicateNote' }] });
    const done = await confirm(job, [{ rowId: 'm2', decision: 'create', create: { classKey: 'kaufteil', areaId: area, name: 'Leistungsschild', attrs: {} } }, { rowId: 'm3', decision: 'reference' }, { rowId: 'm4', decision: 'ignore' }]);
    expect([row(done, 'Schild').part, row(done, 'Tisch').part, row(done, 'Muster').part]).toEqual([expect.objectContaining({ name: 'Leistungsschild', classKey: 'kaufteil' }), undefined, undefined]);
    expect((await positions(done.designRevisionId)).map(p => p.reference)).toEqual([false, false, true, false]);
  });

  it('merkt, wenn inzwischen jemand am Modell gearbeitet oder eine neuere Datei eingelesen hat', async () => {
    files.set('eins.step', gear()); files.set('zwei.step', gear({ shift: 60 }));
    const one = await confirm(await start('eins.step')), older = await start('zwei.step', { targetDesignId: one.designId }), newer = await start('zwei.step', { targetDesignId: one.designId });
    expect((await report(older)).state).toBe('replaced');
    expect(await problem(confirm(older))).toMatchObject({ code: 'conflict' });
    const state = await latest(one.designId), [first] = await positions(state.id);
    await call('designEdit', { id: state.id, body: { version: state.version, ops: [{ op: 'update', positionUid: first!.uid, name: 'Grundplatte' }] } });
    expect((await problem(confirm(newer))).message.de).toMatch(/seit dem Einlesen geändert/);
    // Eine Reservierung hält auch einen Import auf
    await call('designReserve', { id: one.designId, body: { reserve: true } }, 'dev:alle');
    const up = await s.db.query<{ id: number }>("select id from file where name = 'zwei.step' limit 1");
    expect(await problem(call('importStart', { body: { fileId: up[0]!.id, areaId: area, targetDesignId: one.designId, createParts: 'none' } }))).toMatchObject({ code: 'locked' });
  });

  it('legt nach der Freigabe die nächste Revision des Modells an', async () => {
    const [d] = await s.db.query<{ id: number; code: string; name: string; seq: number; state: number }>("select d.id, l.code, d.name, r.seq, l.id as state from design d join design_revision l on l.id = d.latest_revision_id join part_design pd on pd.design_id = d.id join part p on p.id = pd.part_id join part_revision r on r.id = p.latest_revision_id where l.state = 'released' and r.state = 'released' and d.kind = 'part' order by d.id limit 1");
    files.set('neuer.step', () => ({ sizes: [77], models: [model(d!.name, 0)] }));
    const job = await start('neuer.step', { targetDesignId: d!.id }), r = await report(job);
    expect(r.rows[0]!.note!.de).toMatch(/nächsten Revision/);
    await confirm(job);
    const { revisions } = await call('designGet', { id: d!.id, body: {} });
    expect([revisions.at(-1)!.iteration, revisions.at(-1)!.code > d!.code, revisions.find(x => x.id === d!.state)!.state]).toEqual([1, true, 'released']);
  });

  it('meldet, was mit der Datei nicht stimmt, und räumt alte Vorschläge weg', async () => {
    const pdf = await call('uploadStart', { body: { name: 'plan.pdf', size: 3 } }) as { id: string };
    await s.app.writeChunk(pdf.id, 0, new Uint8Array([1, 2, 3]), { userId: s.user['dev:konstruktion'] });
    const file = await call('uploadFinish', { upload: pdf.id, body: {} } as never) as { id: number };
    expect((await problem(call('importStart', { body: { fileId: file.id, areaId: area, createParts: 'none' } }))).fields![0]!.message.de).toMatch(/keine 3D-Datei/);
    files.set('kaputt.step', () => { throw new ProblemError('validation', { text: { de: 'Die Datei ist beschädigt.', en: 'The file is damaged.' } }); });
    const broken = await start('kaputt.step');
    expect(await call('jobGet', { id: broken, body: {} })).toMatchObject({ state: 'failed', error: { de: 'Die Datei ist beschädigt.' } });
    expect((await problem(report(broken))).message.de).toBe('Die Datei ist beschädigt.');
    s.errors.length = 0;

    files.set('neu.step', gear());
    const job = await start('neu.step'), count = async () => (await s.db.query<{ n: number }>('select count(*)::int as n from design'))[0]!.n, before = await count();
    await s.db.query("update design_revision set created_at = now() - interval '40 days' where pending");
    const { id } = await s.app.enqueue('system.cleanup', {});
    await until(async () => (await s.db.query("select 1 from job where id = $1 and state = 'done'", [id])).length > 0);
    expect(before - await count()).toBe(4);
    expect((await report(job)).state).toBe('replaced');
  });

  it('benutzt eine Schraube mit, die es in einer anderen Baugruppe schon gibt', async () => {
    files.set('eins.step', gear()); files.set('andere.step', () => ({ sizes: [30, 90], models: [model('Andere', -1, [[1, 'Stift:1', at(0)], [2, 'Klotz:1', at(9)]]), model('Stift', 0), model('Klotz', 1)] }));
    const one = await confirm(await start('eins.step')), other = await confirm(await start('andere.step'));
    expect([row(other, 'Stift').designId, row(other, 'Stift').part!.id, row(other, 'Stift').note!.de]).toEqual([row(one, 'Stift').designId, row(one, 'Stift').part!.id, expect.stringMatching(/mitverwendet/)]);
  });
});
