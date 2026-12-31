// Misst die Abnahmen der konfigurierbaren Attribute: zwei Serverprozesse an einer Datenbank mit vielen Teilen.
// PLM_DATABASE_URL=postgres://… node scripts/measure-config.ts   (vorher: npm run seed -- 100000). Der alte Stand gilt am Ende wieder, die Werte bleiben.
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { AttributeDef, ConfigCheck, PartClass } from '@plm/contracts';
import { openPg } from '@plm/db/pg';
import { createHttpClient } from '@plm/web/client/http';

const url = process.env.PLM_DATABASE_URL;
if (!url) throw new Error('PLM_DATABASE_URL fehlt.');
const db = openPg({ url }), servers: ChildProcess[] = [], KEY = `messung_${Date.now().toString(36)}`, results: Record<string, unknown> = {};
const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const timed = async <T>(name: string, run: () => Promise<T>) => { const t = performance.now(), out = await run(); results[name] = `${((performance.now() - t) / 1000).toFixed(2)} s`; console.log(name, results[name]); return out; };
const until = async (what: string, test: () => Promise<boolean>) => { for (const end = Date.now() + 30_000; ; await wait(20)) { if (await test()) return; if (Date.now() > end) throw new Error(`Nicht eingetreten: ${what}`); } };
const same = (name: string, a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${name}: ${JSON.stringify(a)} statt ${JSON.stringify(b)}`); };

async function start(port: number) {
  const child = spawn(process.execPath, ['apps/server/src/main.ts'], { env: { ...process.env, PORT: String(port), NODE_ENV: 'production', PLM_DEV_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'inherit'] }), base = `http://127.0.0.1:${port}`;
  servers.push(child);
  await new Promise<void>((done, fail) => { child.stdout!.on('data', data => { if (String(data).includes('Bereit unter')) done(); }); child.on('exit', code => fail(new Error(`Server beendet, ${code}`))); });
  return async (key: string) => {
    const [user] = await db.query<{ id: number }>('select id from app_user where subject = $1', [key]), response = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: user!.id }) }), cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    return createHttpClient({ base, fetch: ((to, init) => fetch(to, { ...init, headers: { ...(init?.headers as Record<string, string>), cookie } })) as typeof fetch });
  };
}
const fingerprint = async () => createHash('sha256').update((await db.query<{ x: string }>("select md5(string_agg(id::text || attrs::text, ',' order by id)) as x from part_revision union all select md5(string_agg(id::text || attrs::text, ',' order by id)) from part")).map(r => r.x).join()).digest('hex');

try {
  const open = await timed('Start beider Server', () => Promise.all([start(3101), start(3102)])), admin = await open[0]!('dev:administration'), users = [await open[0]!('dev:alle'), await open[1]!('dev:alle')];
  const { version, snapshot } = await admin.call('draftGet', { body: {} });
  if (version) throw new Error('Es gibt schon einen Entwurf. Bitte zuerst verwerfen.');
  const before = await fingerprint(), first = (await admin.call('configGet', { body: {} })).release;
  const attr = (key: string, set: Partial<AttributeDef>) => (x: typeof snapshot) => ({ ...x, attributes: x.attributes.map(a => a.key === key ? { ...a, ...set } : a) });
  const rule = (cls: string, set: PartClass['attributes'][number]) => (x: typeof snapshot) => ({ ...x, classes: x.classes.map(c => c.key === cls ? { ...c, attributes: [...c.attributes.filter(a => a.attributeKey !== set.attributeKey), set] } : c) });
  const edit = (...edits: ((x: typeof snapshot) => typeof snapshot)[]) => edits.reduce((x, run) => run(x), snapshot);
  console.log('Teile und Revisionen', (await db.query('select (select count(*)::int from part) as teile, (select count(*)::int from part_revision) as revisionen'))[0]);

  // 1. Probelauf über alles, was sich auf vorhandene Werte auswirkt, verglichen mit SQL
  await admin.call('draftPut', { body: { version: 0, snapshot: edit(attr('laenge', { maxValue: 150 }), attr('masse', { decimals: 1 }), attr('bestellnummer', { maxLength: 5 }), attr('zaehnezahl', { minValue: 20 }), attr('dichte', { state: 'retired' }), attr('drehzahl', { maxValue: 2000 }), attr('teilkreis', { formula: 'zaehnezahl * modul * 2' }), rule('lager', { attributeKey: 'tragzahl', sort: 1, requiredFrom: 'released', minValue: 30 })) } });
  let report!: ConfigCheck;
  for (let i = 1; i <= 3; i++) report = await timed(`Probelauf ${i}`, () => admin.call('draftCheck', { body: {} }));
  const count = async (where: string) => (await db.query<{ n: number }>(`select count(distinct p.id)::int as n from part p join part_revision r on r.part_id = p.id where ${where}`))[0]!.n;
  for (const [code, key, where] of [
    ['max', 'laenge', "(r.attrs->>'laenge')::numeric > 150"], ['decimals', 'masse', "(r.attrs->>'masse')::numeric <> round((r.attrs->>'masse')::numeric, 1)"], ['max_length', 'bestellnummer', "length(p.attrs->>'bestellnummer') > 5"], ['min', 'zaehnezahl', "(r.attrs->>'zaehnezahl')::int < 20"],
    ['retired', 'dichte', "r.attrs ? 'dichte'"], ['max', 'drehzahl', "(r.attrs->>'drehzahl')::int > 2000"], ['min', 'tragzahl', "p.class_key = 'lager' and (r.attrs->>'tragzahl')::numeric < 30"], ['recalculated', 'teilkreis', "round((r.attrs->>'zaehnezahl')::numeric * (r.attrs->>'modul')::numeric * 2, 3) is distinct from (r.attrs->>'teilkreis')::numeric and r.attrs ?& '{zaehnezahl,modul}'"],
  ] as const) { const own = report.findings.find(f => f.code === code && f.attributeKey === key)?.count ?? 0, sql = await count(where); console.log(`  ${key} ${code}: Probelauf ${own}, SQL ${sql}`); same(`${key} ${code}`, own, sql); }
  results['Geprüfte Teile'] = report.checked;
  await admin.call('draftDiscard', { body: {} });

  // 2. Neues Attribut an der Zylinderschraube, sichtbar und filterbar in beiden Prozessen
  const def: AttributeDef = { key: KEY, label: { de: 'Messung' }, dataType: 'list', listKey: 'oberflaechen', sort: 999, scope: ['revision'], isUnique: false, filterable: true, facet: true, editableAfterRelease: true, origin: 'manual', state: 'active' };
  await admin.call('draftPut', { body: { version: 0, snapshot: rule('zylinderschraube', { attributeKey: KEY, sort: 999 })({ ...snapshot, attributes: [...snapshot.attributes, def] }) } });
  await admin.call('draftCheck', { body: {} });
  const started = performance.now();
  await timed('Veröffentlichen', () => admin.call('draftPublish', { body: { version: 1, note: 'Messung' } }));
  await timed('Danach sichtbar in beiden Prozessen', () => Promise.all(users.map(u => until('sichtbar', async () => (await u.call('configGet', { body: {} })).classes.find(c => c.key === 'zylinderschraube')!.attributes.some(a => a.attributeKey === KEY)))));
  const [screw] = await db.query<{ id: number; part_id: number; version: number }>("select r.id, r.part_id, r.version from part_revision r join part p on p.latest_revision_id = r.id where p.class_key = 'zylinderschraube' and p.merged_into is null order by p.id desc limit 1");
  await timed('Wert eingetragen im zweiten Prozess', () => users[1]!.call('revisionPatch', { id: screw!.id, body: { version: screw!.version, set: { [KEY]: 'verzinkt' } } }));
  await timed('Danach filterbar in beiden Prozessen', async () => {
    const body = { filters: [{ key: KEY, op: 'in' as const, values: ['verzinkt'] }], sort: [], columns: [KEY], facets: [KEY], offset: 0, limit: 10 };
    await Promise.all(users.map(u => until('filterbar', async () => { try { const out = await u.call('partsQuery', { body }); return out.total === 1 && out.rows[0]!.id === screw!.part_id; } catch { return false; } })));
  });

  results['Vom Veröffentlichen bis filterbar'] = `${((performance.now() - started) / 1000).toFixed(2)} s, erlaubt 5 s`;

  // 3. Zurücknehmen
  await admin.call('configRestore', { id: first, body: {} });
  await admin.call('draftCheck', { body: {} });
  await timed('Zurücknehmen', () => admin.call('draftPublish', { body: { version: 1, note: 'Messung zurückgenommen' } }));
  const now = (await admin.call('draftGet', { body: {} })).snapshot;
  same('Konfiguration nach dem Zurücknehmen', { ...now, attributes: now.attributes.filter(a => a.key !== KEY) }, snapshot);
  same('Neuer Wert bleibt', (await db.query<{ x: string }>('select attrs->>$2 as x from part_revision where id = $1', [screw!.id, KEY]))[0]!.x, 'verzinkt');
  await db.query('update part_revision set attrs = attrs - $2::text where id = $1', [screw!.id, KEY]);
  same('Alle Werte wie vorher', await fingerprint(), before);
  results['Nach dem Zurücknehmen'] = 'Konfiguration und alle Werte wie vorher';
  console.table(results);
} finally { servers.forEach(s => s.kill()); await db.close(); }
