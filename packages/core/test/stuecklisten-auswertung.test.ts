// Mengenübersicht, Masse, Vergleich und Baselines an kleinen, von Hand gerechneten Beispielen
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CompareRow } from '@plm/contracts';
import { compareEbom, toProblem } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import { workbench, type Bench, type Builder } from '@plm/testdata/workbench';

let s: TestSystem, me: { userId: number };
beforeAll(async () => { s = await startSystem({ parallelJobs: 0 }); me = { userId: s.user['dev:stueckliste'] }; });
afterAll(() => s?.stop());
const bench = async (prefix: string, describeIt: (w: Builder) => void): Promise<Bench> => { const b = await workbench(s.db, describeIt, prefix), c = s.app.context(me.userId); await c.parts.rebuild(); await c.structure.rebuild(); return b; };
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };

describe('Mengenübersicht und Masse', () => {
  const totals = async (id: number, rule?: string, user = me) => s.app.call('ebomTotals', { id, ...(rule && { rule }), body: {} }, user);
  const short = (t: Awaited<ReturnType<typeof totals>>) => Object.fromEntries(t.rows.map(r => [r.part.name, [r.quantity, r.unit, r.mass ?? null, ...(r.massEstimated ? ['geschätzt'] : []), ...(r.asRequired ? ['nach Bedarf'] : [])]]));
  it('multipliziert über die Ebenen und zählt mehrfach verbaute Teile zusammen', async () => {
    // Wagen: 2 Achsen, 4 Schrauben. Achse: 2 Räder, 1 Welle. Rad: 5 Schrauben, 1 Felge.
    const b = await bench('M1', w => {
      w.part('schraube', { attrs: { masse: .01 } }); w.part('felge', { attrs: { masse: 7 } }); w.part('welle', { attrs: { masse: 3.5 } });
      w.assembly('rad', { lines: [{ part: 'schraube', quantity: 5 }, { part: 'felge' }] }); w.assembly('achse', { lines: [{ part: 'rad', quantity: 2 }, { part: 'welle' }] }); w.assembly('wagen', { lines: [{ part: 'achse', quantity: 2 }, { part: 'schraube', quantity: 4 }] });
    }), t = await totals(b.revision['wagen']!);
    expect(short(t)).toEqual({ schraube: [24, 'Stk', .24], felge: [4, 'Stk', 28], welle: [2, 'Stk', 7], rad: [4, 'Stk', 28.2], achse: [2, 'Stk', 35.2] });
    expect(t).toMatchObject({ massKg: 35.24, massEstimated: false, massMissing: 0 });
  });
  it('rechnet Einheiten in die Grundeinheit um: Rohr in mm, Öl in ml, Fett in g', async () => {
    const b = await bench('M2', w => {
      w.part('rohr', { unit: 'm', attrs: { masse: 2 } }); w.part('oel', { unit: 'l', cls: 'betriebsstoff', attrs: { dichte: .9 } }); w.part('fett', { unit: 'kg', cls: 'betriebsstoff' });
      w.assembly('topf', { lines: [{ part: 'rohr', quantity: 1500, unit: 'mm' }, { part: 'oel', quantity: 500, unit: 'ml' }, { part: 'fett', quantity: 20, unit: 'g' }] }); w.assembly('satz', { lines: [{ part: 'topf', quantity: 2 }] });
    }), t = await totals(b.revision['satz']!);
    // Rohr 3 m zu 2 kg/m, Öl 1 l zu 0,9 kg/l aus der Dichte, Fett 40 g
    expect(short(t)).toEqual({ topf: [2, 'Stk', 6.94, 'geschätzt'], rohr: [3, 'm', 6], oel: [1, 'l', .9, 'geschätzt'], fett: [.04, 'kg', .04] });
    expect(t).toMatchObject({ massKg: 6.94, massEstimated: true, massMissing: 0 });
  });
  it('kennzeichnet fehlende Massen und nimmt dann die eigene Angabe der Baugruppe', async () => {
    const b = await bench('M3', w => {
      w.part('a', { attrs: { masse: 1 } }); w.part('ohne'); w.part('cad', { attrs: { masse_berechnet: 2 } });
      w.assembly('kauf', { attrs: { masse: 10 }, lines: [{ part: 'a' }, { part: 'ohne', quantity: 3 }] }); w.assembly('offen', { lines: [{ part: 'a' }, { part: 'ohne' }, { part: 'cad' }] }); w.assembly('nurkauf', { lines: [{ part: 'kauf', quantity: 2 }] });
    });
    expect(await totals(b.revision['offen']!)).toMatchObject({ massKg: 3, massEstimated: true, massMissing: 1 });
    expect(await totals(b.revision['nurkauf']!)).toMatchObject({ massKg: 20, massEstimated: true, massMissing: 0 });
    expect(short(await totals(b.revision['nurkauf']!))['ohne']).toEqual([6, 'Stk', null]);
  });
  it('nennt Teile nach Bedarf, ohne ihre Menge zu raten', async () => {
    const b = await bench('M4', w => { w.part('binder', { attrs: { masse: .002 } }); w.part('seil', { unit: 'm', attrs: { masse: .1 } }); w.assembly('x', { lines: [{ part: 'binder', asRequired: true }, { part: 'seil', quantity: 2 }] }); w.assembly('y', { lines: [{ part: 'x', quantity: 3 }, { part: 'binder', quantity: 5 }] }); });
    expect(short(await totals(b.revision['y']!))).toMatchObject({ binder: [5, 'Stk', .01, 'nach Bedarf'], seil: [6, 'm', .6] });
  });
  it('zählt gesperrte Teile mit, ohne sie zu verraten', async () => {
    const b = await bench('M5', w => { w.part('g', { area: 'kundenprojekt', attrs: { masse: 5 } }); w.part('h', { attrs: { masse: 1 } }); w.assembly('z', { lines: [{ part: 'g', quantity: 2 }, { part: 'h' }] }); }), t = await totals(b.revision['z']!, undefined, { userId: s.user['dev:getriebe'] });
    expect(t).toMatchObject({ massKg: 1, massMissing: 1 });
    expect(t.rows.find(r => r.part.hidden)).toMatchObject({ quantity: 2, part: { number: '', name: '' } });
  });
  it('rechnet das Getriebe je nach Ansichtsregel mit den passenden Revisionen', async () => {
    const [latest, released] = [await totals(s.revision['100100B']!), await totals(s.revision['100100B']!, 'released')], code = (t: typeof latest) => t.rows.find(r => r.part.number === '100411')!.part.revision;
    expect([code(latest), code(released)]).toEqual(['C', 'B']);
    expect(latest.rows.find(r => r.part.number === '100215')!.quantity).toBe(6 + 6 + 8 + 8);
    expect(latest.massKg).toBeGreaterThan(30);
  });
});

describe('Vergleich', () => {
  const side = (item: CompareRow['left']) => item ? `${item.inName}/${item.name}${item.findNo ? ` ${item.findNo}` : ''} ${item.asRequired ? 'n. B.' : item.quantity}` : '-';
  const compare = async (left: [('ebom' | 'design'), number, string?], right: [('ebom' | 'design'), number, string?], multiLevel = false) => { const f = ([kind, revisionId, rule = 'latest']: typeof left) => ({ kind, revisionId, rule }), out = await s.app.call('bomCompare', { body: { left: f(left), right: f(right), multiLevel } }, me); return { same: out.same, rows: out.rows.filter(r => r.change !== 'same').map(r => [r.change, side(r.left), side(r.right), ...r.fields]) }; };
  let b: Bench;
  beforeAll(async () => {
    const u = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    b = await bench('V1', w => {
      for (const k of ['a', 'b', 'c', 'd', 'e']) w.part(k); w.part('seil', { unit: 'm' });
      w.assembly('kern1', { lines: [{ part: 'a', quantity: 2, uid: u(1) }, { part: 'e', uid: u(9) }] }); w.assembly('kern2', { lines: [{ part: 'a', quantity: 3, uid: u(1) }] });
      w.assembly('alt', { lines: [{ part: 'a', uid: u(1) }, { part: 'b', quantity: 2, uid: u(2) }, { part: 'c', uid: u(3), substitutes: ['d'] }, { part: 'seil', quantity: 500, unit: 'mm', uid: u(4) }, { part: 'kern1', uid: u(5) }, { part: 'd', uid: u(7) }] });
      w.assembly('neu', { lines: [{ part: 'a', uid: u(1) }, { part: 'e', quantity: 2, uid: u(2) }, { part: 'c', uid: u(3), findNo: 35 }, { part: 'seil', quantity: .5, uid: u(4) }, { part: 'kern1', quantity: 2, uid: u(5) }, { part: 'b', uid: u(8) }] });
    });
  });
  it('EBOM gegen EBOM: neu, entfallen, geändert mit allen Unterschieden', async () => {
    expect(await compare(['ebom', b.revision['alt']!], ['ebom', b.revision['neu']!])).toEqual({ same: 1, rows: [
      ['changed', 'alt/b 20 2', 'neu/e 20 2', 'part'], ['changed', 'alt/c 30 1', 'neu/c 35 1', 'findNo', 'substitutes'], ['changed', 'alt/seil 40 500', 'neu/seil 40 0.5', 'unit'], ['changed', 'alt/kern1 50 1', 'neu/kern1 50 2', 'quantity'],
      ['removed', 'alt/d 60 1', '-'], ['added', '-', 'neu/b 60 1']] });
  });
  it('erkennt mehrstufig, was in eine andere Baugruppe gewandert ist', async () => {
    const o = { state: 'released' } as const, all = { userId: s.user['dev:alle'] }, c = await bench('V2', w => {
      for (const k of ['p', 'q', 'r']) w.part(k, o);
      w.assembly('vorn', { ...o, lines: [{ part: 'p', quantity: 2 }, { part: 'q' }] }); w.assembly('hinten', { ...o, lines: [{ part: 'r' }] }); w.assembly('maschine', { ...o, lines: [{ part: 'vorn' }, { part: 'hinten' }] });
    });
    const next: Record<string, number> = {};
    for (const k of ['vorn', 'hinten', 'maschine']) next[k] = (await s.app.call('revisionCreate', { id: c.part[k]!, body: { fromRevisionId: c.revision[k]!, reason: 'Umbau' } }, all)).revision.id;
    // Im neuen Stand wandert q von vorn nach hinten, von p wird es eines mehr
    const vorn = await s.app.call('ebomLines', { id: next['vorn']!, body: {} }, me), uid = (name: string) => vorn.lines.find(l => l.part.name === name)!.lineUid;
    await s.app.call('ebomEdit', { id: next['vorn']!, body: { version: vorn.version, ops: [{ op: 'update', lineUid: uid('p'), quantity: 3 }, { op: 'move', lineUid: uid('q'), toRevisionId: next['hinten']! }] } }, me);
    expect(await compare(['ebom', c.revision['maschine']!, 'as_released'], ['ebom', next['maschine']!], true)).toEqual({ same: 1, rows: [
      ['changed', 'maschine/vorn 10 1', 'maschine/vorn 10 1', 'revision'], ['changed', 'maschine/hinten 20 1', 'maschine/hinten 20 1', 'revision'], ['changed', 'vorn/p 10 2', 'vorn/p 10 3', 'quantity'], ['moved', 'vorn/q 20 1', 'hinten/q 20 1']] });
  });
  it('zwei Revisionen einer Baugruppe über mehrere Ebenen, nur Unterschiede', async () => {
    const out = await compare(['ebom', s.revision['100100A']!, 'as_released'], ['ebom', s.revision['100100B']!, 'latest'], true);
    // Alle vier Baugruppen haben eine neuere Revision, darunter jede Änderung einmal
    expect(out.rows.filter(r => String(r[1]).startsWith('Stirnradgetriebe')).map(r => [r[0], ...r.slice(3)])).toEqual(Array(4).fill(['changed', 'revision']));
    expect(out.rows).toContainEqual(['changed', 'Zwischenwelle, montiert/Rillenkugellager 6306 50 2', 'Zwischenwelle, montiert/Rillenkugellager 6306-2RS 50 2', 'part']);
    expect(out.rows).toContainEqual(['added', '-', expect.stringContaining('Zwischenwelle, montiert/Sicherungsring')]);
    expect(out.same).toBeGreaterThan(10);
  });
  it('Design gegen Design: Anzahl, getauschtes Modell und Lage', async () => {
    const c = await bench('V4', w => {
      for (const k of ['a', 'b', 'c', 'd']) w.part(k); w.group('gruppe', ['a']); w.group('gruppe2', ['a', 'a']);
      w.assembly('eins', { places: [{ of: 'a', as: 'x1' }, { of: 'a', as: 'x2' }, { of: 'b', as: 'y' }, { of: 'c', as: 'z' }, { of: 'd', as: 'd', reference: true }, 'gruppe'] });
      w.assembly('zwei', { places: [{ of: 'a', as: 'x1' }, { of: 'a', as: 'x2' }, { of: 'a', as: 'x3' }, { of: 'd', as: 'y' }, { of: 'c', as: 'z', at: [0, 0, 5] }, 'gruppe'] });
    });
    // Beide Modelle benutzen für dieselben Einbauorte dieselben Kennungen, wie nach einem erneuten Import
    await s.db.query('update design_position n set position_uid = o.position_uid from design_position o where o.parent_revision_id = $1 and n.parent_revision_id = $2 and n.sort = case o.sort when 0 then 0 when 1 then 1 when 2 then 3 when 3 then 4 when 5 then 5 end', [c.model['eins'], c.model['zwei']]);
    expect(await compare(['design', c.model['eins']!], ['design', c.model['zwei']!])).toEqual({ same: 1, rows: [['changed', 'eins/a 2', 'zwei/a 3', 'quantity'], ['changed', 'eins/b 1', 'zwei/d 1', 'part'], ['moved', 'eins/c 1', 'zwei/c 1', 'placement']] });
  });
  it('Design gegen EBOM sagt dasselbe wie der Abgleich, von beiden Seiten', async () => {
    const model = (await s.app.call('alignmentGet', { id: s.revision['100100B']!, body: {} }, me)).designRevisionId!, out = await compare(['design', model], ['ebom', s.revision['100100B']!], true);
    expect(out.rows.map(r => [r[0], ...r.slice(3)]).sort()).toEqual([['added'], ['changed', 'part'], ['changed', 'quantity'], ['changed', 'quantity'], ['removed']]);
    expect(out.rows).toContainEqual(['changed', 'Antriebswelle, montiert/Zylinderschraube ISO 4762 M5×16 – 8.8 8', 'Antriebswelle, montiert/Zylinderschraube ISO 4762 M5×16 – 8.8 10 6', 'quantity']);
    const back = await compare(['ebom', s.revision['100100B']!], ['design', model], true);
    expect(back.rows.map(r => r[0]).sort()).toEqual(['added', 'changed', 'changed', 'changed', 'removed']);
  });
  it('compareEbom liefert zwei Revisionen eines Bauteils mit den damals gültigen Unterteilen', async () => {
    const rows = await compareEbom({ ...s.app.context(me.userId), requestId: crypto.randomUUID() }, s.revision['100400A']!, s.revision['100400B']!);
    expect(rows.find(r => r.left?.part?.number === '100411')).toMatchObject({ change: 'changed', fields: ['revision'], left: { part: { revision: 'A' } }, right: { part: { revision: 'C' } } });
  });
  it('vergleicht nichts, was jemand nicht sehen darf', async () => {
    const other = { userId: s.user['dev:getriebe'] }, nord = { kind: 'ebom' as const, revisionId: s.revision['100700A']!, rule: 'latest' };
    expect(await problem(s.app.call('bomCompare', { body: { left: nord, right: nord, multiLevel: false } }, other))).toMatchObject({ code: 'not_found' });
    const a = await s.app.call('bomCompare', { body: { left: { ...nord, revisionId: s.revision['100110A']! }, right: { ...nord, revisionId: s.revision['100100B']! }, multiLevel: true } }, other);
    expect(JSON.stringify(a)).not.toContain('Anschlussflansch');
  });
});

describe('Baselines', () => {
  it('hält ein freigegebenes Produkt fest und zeigt es später unverändert', async () => {
    const b = await bench('B1', w => { w.part('x', { state: 'released' }); w.assembly('unten', { state: 'released', lines: [{ part: 'x', quantity: 2 }] }); w.assembly('oben', { state: 'released', lines: [{ part: 'unten' }] }); });
    const made = await s.app.call('baselineCreate', { body: { name: ' Serie 1 ', rootRevisionId: b.revision['oben']!, rule: 'released', note: '' } }, me);
    expect(made).toMatchObject({ name: 'Serie 1', kind: 'milestone', rootRevisionId: b.revision['oben'], createdBy: me.userId });
    expect(made.note).toBeUndefined();
    expect((await s.db.query('select part_id from baseline_item where baseline_id = $1', [made.id]))).toHaveLength(3);
    for (const k of ['x', 'oben']) expect((await s.app.call('baselineList', { id: b.part[k]!, body: {} }, me)).map(x => x.name)).toEqual(['Serie 1']);
    expect((await s.app.call('ebomLines', { id: b.revision['oben']!, rule: `baseline:${made.id}`, body: {} }, me)).lines[0]!.part.revisionId).toBe(b.revision['unten']);
  });
  it('nimmt nichts auf, was sich noch ändern kann, und nennt jedes offene Teil', async () => {
    const p = await problem(s.app.call('baselineCreate', { body: { name: 'Zu früh', rootRevisionId: s.revision['100100B']!, rule: 'latest' } }, me));
    expect(p).toMatchObject({ code: 'checks_failed' });
    const { missing } = p.current as { missing: { message: { de: string } }[] };
    expect(missing.map(m => m.message.de)).toContain('100411 ist noch nicht freigegeben.');
  });
  it('verlangt das Recht im Bereich und einen Namen', async () => {
    const body = { name: 'x', rootRevisionId: s.revision['100100A']!, rule: 'as_released' };
    expect(await problem(s.app.call('baselineCreate', { body }, { userId: s.user['dev:leser'] }))).toMatchObject({ code: 'forbidden' });
    expect(await problem(s.app.call('baselineCreate', { body: { ...body, name: '  ' } }, me))).toMatchObject({ code: 'validation', fields: [{ path: 'name' }] });
    expect(await s.app.call('baselineCreate', { body }, me)).toMatchObject({ rule: 'as_released' });
    expect((await s.app.call('baselineList', { id: s.part['100411']!, body: {} }, me)).map(b => b.name)).toEqual(['x', 'Nullserie 2026']);
  });
});
