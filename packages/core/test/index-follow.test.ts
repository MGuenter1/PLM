// Nachführen, Neuaufbau, Rechte und Sonderfälle der beiden Indizes am Beispielgetriebe
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { PartRow, PartsQuery } from '@plm/contracts';
import { createApp, type App } from '@plm/core';
import { generateParts } from '@plm/testdata/generator';
import { memoryFiles, memoryUploads, startSystem, until, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem, second: App;
beforeAll(async () => {
  s = await startSystem();
  second = await createApp({ db: s.db, files: memoryFiles(), uploads: memoryUploads(), parallelJobs: 0 });
});
afterAll(async () => { await second?.stop(); await s?.stop(); });
const ctx = (who: Parameters<typeof pickUser>[0] = 'dev:alle', app = s.app) => app.context(pickUser(who)), pickUser = (who: keyof TestSystem['user']) => s.user[who];
const ask = (q: Partial<PartsQuery>, who?: Parameters<typeof pickUser>[0], app?: App) => { const c = ctx(who, app); return c.parts.query({ filters: [], sort: [], columns: [], facets: [], offset: 0, limit: 500, ...q }, c.actor); };
const row = (number: string, app?: App): PartRow => ask({ filters: [{ key: '$number', op: 'in', values: [number] }] }, 'dev:alle', app).rows[0]!;
const free = async (sql: string, params: unknown[] = []) => { for (const t of ['part', 'part_revision']) await s.db.query(`alter table ${t} disable trigger ${t === 'part' ? 'part_notify' : 'revision_guard'}`); try { await s.db.query(sql, params); } finally { for (const t of ['part', 'part_revision']) await s.db.query(`alter table ${t} enable trigger ${t === 'part' ? 'part_notify' : 'revision_guard'}`); } };

it('eine Änderung an der Datenbank erscheint in jedem Prozess', async () => {
  await s.db.query("update part set usage_state = 'blocked' where number = '100511'");
  await until(() => row('100511').usage === 'blocked' && row('100511', second).usage === 'blocked');
  await s.db.query("update part set usage_state = 'active' where number = '100511'");
  await until(() => row('100511').usage === 'active' && row('100511', second).usage === 'active');
});
it('Zusammengeführte Teile verschwinden, ihre Nummer findet das Ziel', async () => {
  const before = ask({}).total;
  await s.db.query('update part set merged_into = $1 where id = $2', [s.part['100411'], s.part['100511']]);
  await until(() => ask({}).total === before - 1);
  expect(ask({ text: '100511' }).rows.map(r => r.number)).toContain('100411');
  await s.db.query('update part set merged_into = null where id = $1', [s.part['100511']]);
  await until(() => ask({}).total === before);
  expect(ask({ text: '100511' }).rows.map(r => r.number)).not.toContain('100411');
});
it('die Freigabe eines Unterteils ändert, was der Baugruppe fehlt', async () => {
  const [line] = await s.db.query<{ up: string; down: number; released: number }>("select p.number as up, c.id as down, c.released_revision_id as released from part p join part_revision r on r.id = p.latest_revision_id join ebom_line l on l.revision_id = r.id join part c on c.id = l.child_part_id where r.state in ('in_work', 'in_review') and c.released_revision_id is not null order by p.id, l.id limit 1");
  const missing = row(line!.up).missing;
  await s.db.query('update part set released_revision_id = null where id = $1', [line!.down]);
  await until(() => row(line!.up).missing === missing + 1);
  await s.db.query('update part set released_revision_id = $2 where id = $1', [line!.down, line!.released]);
  await until(() => row(line!.up).missing === missing);
});
it('ein offener Änderungsauftrag erscheint und verschwindet mit seinem Status', async () => {
  const open = () => ask({ filters: [{ key: '$open_change', op: 'in', values: [true] }] }).rows.map(r => r.number), before = open(), number = ['100511', '100411', '100100'].find(n => !before.includes(n))!;
  const [order] = await s.db.query<{ id: number }>("insert into change_order (number, title, area_id, owner_id, created_by) select 'T-1', 'Test', area_id, created_by, created_by from part where id = $1 returning id", [s.part[number]]);
  await s.db.query("insert into change_item (change_id, part_id, action) values ($1, $2, 'revise')", [order!.id, s.part[number]]);
  await until(() => open().includes(number));
  await s.db.query("update change_order set state = 'cancelled' where id = $1", [order!.id]);
  await until(() => !open().includes(number));
});
it('ein neues Vorschaubild des Modells erscheint von selbst', async () => {
  const [model] = await s.db.query<{ id: number; number: string }>('select d.id, p.number from design_revision d join revision_design x on x.design_revision_id = d.id join part p on p.latest_revision_id = x.revision_id where coalesce(d.geometry_id, d.file_id) is not null order by d.id limit 1'), sha = 'ab'.repeat(32);
  await s.db.query("insert into blob (sha256, size, media_type) values ($1, 1, 'image/png')", [sha]);
  await s.db.query('update design_revision set thumbnail_sha256 = $2 where id = $1', [model!.id, sha]);
  await until(() => row(model!.number).thumbnail === sha);
});
it('ohne Leserecht bleibt ein Attribut verborgen, auch beim Suchen', async () => {
  const c = ctx(), config = { ...c.config }, name = ask({ facets: ['werkstoff'] }).facets['werkstoff']!;
  expect(name.kind).toBe('values');
  await s.db.tx(async db => { await db.query("update attribute_def set read_roles = '{admin}' where key = 'werkstoff'"); await db.query("insert into config_release (state, snapshot, published_at) values ('published', '{}', now())"); });
  await until(() => { try { ask({ facets: ['werkstoff'] }, 'dev:leser'); return false; } catch { return true; } });
  expect(() => ask({ filters: [{ key: 'werkstoff', op: 'not_empty' }] }, 'dev:leser')).toThrowError(expect.objectContaining({ code: 'validation' }));
  expect(ask({ columns: ['werkstoff'] }, 'dev:leser').rows.every(r => !('werkstoff' in r.attrs))).toBe(true);
  expect(ask({ text: '42CrMo4' }).total).toBeGreaterThan(ask({ text: '42CrMo4' }, 'dev:leser').total);
  expect(config.attributes.length).toBeGreaterThan(0);
});
it('Gesperrte Teile zählen nirgends mit und stehen in Zeilen ohne Nummer und Namen', async () => {
  const [hidden] = await s.db.query<{ id: number; revision: number }>("update part set area_id = (select id from area where key = 'kundenprojekt') where number = '100411' returning id, latest_revision_id as revision");
  await until(() => row('100411').areaId === ctx().config.areas.find(a => a.key === 'kundenprojekt')!.id);
  const c = ctx('dev:getriebe');
  expect(ask({}, 'dev:getriebe').rows.some(r => r.id === hidden!.id)).toBe(false);
  expect(c.parts.rows([hidden!.revision], ['zaehnezahl'], c.actor)[0]).toMatchObject({ hidden: true, number: '', name: '', attrs: {} });
  expect(c.parts.values([hidden!.revision], 'zaehnezahl', c.actor)).toEqual([null]);
  expect(c.parts.suggest('100411', 8, c.actor)).toEqual([]);
});
it('Vorschläge: genaue Nummer zuerst, dann Anfang der Benennung', () => {
  const c = ctx(), names = c.parts.suggest('zahnr', 8, c.actor).map(r => r.name.toLowerCase());
  expect(c.parts.suggest('100511', 3, c.actor)[0]!.number).toBe('100511');
  expect(names[0]).toMatch(/^zahnr/);
});
it('eine Baseline muss erst geladen sein, der Aufruf über die Route erledigt das', async () => {
  const root = s.revision['100411C']!, [b] = await s.db.query<{ id: number }>("insert into baseline (name, kind, root_revision_id, rule, created_by) values ('T', 'milestone', $1, 'latest', $2) returning id", [root, s.user['dev:alle']]);
  expect(() => ctx().structure.explode(root, `baseline:${b!.id}`, ctx().actor)).toThrow('nicht geladen');
  expect(await s.app.call('ebomTree', { id: root, rule: `baseline:${b!.id}`, body: {} }, { userId: s.user['dev:alle'] })).toMatchObject({ rule: `baseline:${b!.id}` });
  await expect(s.app.call('ebomTree', { id: root, rule: 'baseline:999999', body: {} }, { userId: s.user['dev:alle'] })).rejects.toMatchObject({ code: 'not_found' });
});
it('viele Änderungen auf einmal und ein Neuaufbau mittendrin, danach stimmt alles mit der Datenbank überein', async () => {
  const before = ask({}).total, release = ctx().parts.version;
  const load = generateParts(s.db, { parts: 1200, batch: 200 });
  await load;
  // Neue Konfiguration: beide Prozesse bauen neu auf, während weiter geändert wird
  await s.db.query("insert into config_release (state, snapshot, published_at) values ('published', '{}', now())");
  for (let i = 0; i < 10; i++) await s.db.query("update part set usage_state = case usage_state when 'active' then 'phase_out' else 'active' end where number::int between 200000 + $1::int * 50 and 200049 + $1::int * 50", [i]);
  await until(() => ask({}).total === before + 1200 && ask({}, 'dev:alle', second).total === before + 1200, 20_000);
  expect(ctx().parts.version).toBeGreaterThan(release);
  for (const app of [s.app, second]) expect(await app.checkIndexes()).toMatchObject({ ok: true, wrong: [] });
}, 60_000);
it('der nächtliche Vergleich findet und berichtigt eine verpasste Änderung', async () => {
  await free("update part set usage_state = 'blocked' where number = '100100'");
  expect(row('100100').usage).not.toBe('blocked');
  expect(await s.app.checkIndexes()).toMatchObject({ ok: false, wrong: [s.part['100100']] });
  expect(row('100100').usage).toBe('blocked');
  expect(ctx().parts.status().checkOk).toBe(false);
  expect(s.errors).toEqual([]);
});
