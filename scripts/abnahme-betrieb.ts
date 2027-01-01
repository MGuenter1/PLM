// Belegt die Abnahmen von AP15 am echten System in Docker: einrichten mit einem Befehl, Totalausfall, Rückkehr zu einem Zeitpunkt, Aktualisierung mit Rückweg.
// Arbeitet in einer eigenen Kopie mit eigenem Projektnamen und räumt alles wieder weg. Aufruf: node scripts/abnahme-betrieb.ts [Bauteile] [--mit-umwandler]
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const parts = Number(process.argv[2] ?? 1000), withConverter = process.argv.includes('--mit-umwandler'), base = mkdtempSync(join(tmpdir(), 'plm-abnahme-')), repo = join(base, 'plm'), deploy = join(repo, 'deploy'), store = join(base, 'sicherung'), origin = 'https://localhost:18443';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';   // selbst ausgestelltes Zertifikat auf diesem Rechner
process.removeAllListeners('warning');
const env = { ...process.env, PLM_PROJEKT: 'plm-abnahme', PLM_HTTPS_PORT: '18443', PLM_HTTP_PORT: '18080', JA: '1', OHNE_NETZ: '1' };
const wait = (ms: number) => new Promise(done => setTimeout(done, ms)), results: [string, string][] = [], note = (what: string, value: string) => { results.push([what, value]); console.log(`== ${what}: ${value}`); };
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(`Nicht erfüllt: ${what}`); console.log(`   ✓ ${what}`); };
const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Abnahme', '-c', 'user.email=abnahme@example.invalid', ...a], { encoding: 'utf8' }).trim();
const docker = (...a: string[]) => execFileSync('docker', a, { encoding: 'utf8', env }).trim();
const compose = (...a: string[]) => execFileSync('docker', ['compose', ...a], { cwd: deploy, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'inherit'] });
function plm(...a: string[]): { ok: boolean; out: string; seconds: number } {
  const start = Date.now(), r = spawnSync('./plm', a, { cwd: deploy, env, encoding: 'utf8', maxBuffer: 2 ** 28 }), out = `${r.stdout}${r.stderr}`, seconds = (Date.now() - start) / 1000;
  console.log(`-- ./plm ${a.join(' ')} (${seconds.toFixed(1)} s)`);
  return { ok: r.status === 0, out, seconds };
}
const must = (r: ReturnType<typeof plm>) => { if (!r.ok) { console.error(r.out.slice(-6000)); throw new Error('./plm ist gescheitert'); } return r; };

let cookie = '';
async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const raw = body instanceof Uint8Array, ask = () => fetch(origin + path, { method, signal: AbortSignal.timeout(10_000), headers: { cookie, origin, ...(body !== undefined && { 'content-type': raw ? 'application/octet-stream' : 'application/json' }) }, ...(body !== undefined && { body: raw ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body) }) }), r = await ask().catch(ask);   // nach einem Neustart ist die alte Verbindung noch einmal tot
  for (const c of r.headers.getSetCookie()) { const pair = c.split(';')[0]!, name = pair.split('=')[0]!; cookie = [...cookie.split('; ').filter(x => x && !x.startsWith(`${name}=`)), pair].join('; '); }
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : undefined) as T;
}
const email = 'administration@example.invalid', password = `Abnahme ${crypto.randomUUID()}`;
async function login(): Promise<void> { cookie = ''; await api('POST', '/auth/login', { email, password }); }
let areaId = 0;
const create = async (name: string) => { const d = await api<{ part: { number: string } }>('POST', '/api/parts', { classKey: 'drehteil', areaId, name, attrs: {} }); return d.part.number; };
const sql = (text: string) => docker('exec', 'plm-abnahme-db-1', 'psql', '-U', 'postgres', '-d', 'plm', '-Atc', `set search_path = plm, public; ${text}`).split('\n').slice(1).join('\n');
const has = (name: string) => sql(`select count(*) from part_revision where name = '${name}'`) === '1';
async function upload(name: string, bytes: Uint8Array): Promise<{ id: number; sha256: string }> {
  const up = await api<{ id: string; chunkSize: number }>('POST', '/api/uploads', { name, size: bytes.length });
  for (let i = 0; i * up.chunkSize < bytes.length; i++) await api('PUT', `/api/uploads/${up.id}/${i}`, bytes.slice(i * up.chunkSize, (i + 1) * up.chunkSize));
  return api('POST', `/api/uploads/${up.id}/finish`, {});
}
const loads = async (sha: string) => (await fetch(`${origin}/api/files/${sha}`, { headers: { cookie } })).ok;
/** Wartet, bis der Dienst einen Stand nach `since` gesichert hat */
async function secured(since: number): Promise<void> { for (const end = Date.now() + 90_000; Date.now() < end; await wait(500)) if (Number(sql('select coalesce(extract(epoch from secured_at) * 1000, 0) from backup_state')) > since) return; throw new Error('Die Sicherung kommt nicht voran'); }

try {
  // Eigene Kopie, damit die Aktualisierung echte Fassungen von Git bekommt
  execFileSync('git', ['clone', '-q', process.cwd(), repo]);
  for (const f of [['ls-files', '-mo', '--exclude-standard'], ['diff', '--cached', '--name-only']].map(a => execFileSync('git', a, { encoding: 'utf8' })).join('\n').split('\n').filter(f => f && existsSync(f))) { execFileSync('mkdir', ['-p', join(repo, f, '..')]); copyFileSync(f, join(repo, f)); }
  for (const f of ['deploy/compose.override.yaml', ...readdirSync('deploy/zertifikate').filter(f => f.endsWith('.crt')).map(f => `deploy/zertifikate/${f}`)]) if (existsSync(f)) copyFileSync(f, join(repo, f));
  git('add', '-A'); if (git('status', '--porcelain')) git('commit', '-qm', 'Stand zum Prüfen');

  const begun = Date.now(), first = must(plm('start', '--adresse', 'localhost', '--tls', 'intern', '--sicherung', store));
  note('Einrichten und Starten mit einem Befehl', `${first.seconds.toFixed(0)} s samt Bauen`);
  check(!/KENNWORT|PLM_SECRET/.test(first.out), 'keine Kennwörter in der Ausgabe');
  // Frischer Server bis zur Anmeldung, genau wie in der Anleitung
  const account = must(plm('konto', email, 'Erste Person')), secret = new RegExp(`${origin}/einladung#(\\S+)`).exec(account.out)?.[1];
  check(!!secret, 'Link für das erste Konto');
  await api('POST', '/auth/password', { secret, password }); await login();
  check((await api<{ me: { displayName: string } }>('GET', '/api/config')).me.displayName === 'Erste Person', 'angemeldet am leeren System');
  note('Frischer Server bis zur ersten Anmeldung', `${((Date.now() - begun) / 1000).toFixed(0)} s`);
  // Das erste Konto verwaltet nur. Die übrigen Rollen gibt es sich selbst, wie in der Verwaltung
  const own = (await api<{ id: number; email: string }[]>('GET', '/api/admin/users')).find(u => u.email === email)!;
  await api('PUT', `/api/admin/users/${own.id}`, { active: true, roles: ['admin', 'designer', 'bom', 'approver'].map(roleKey => ({ roleKey, areaId: null })) });
  compose('run', '--rm', '-T', '-v', `${repo}/scripts:/plm/scripts:ro`, 'server', 'sh', '-c', `umask 007; node scripts/seed.ts ${parts} 2>/dev/null`);
  compose('restart', 'server'); must(plm('start'));
  await login();
  areaId = (await api<{ areas: { id: number; key: string }[] }>('GET', '/api/config')).areas.find(a => a.key === 'getriebe')!.id;
  must(plm('sichern'));
  note('Datenbank', `${sql("select pg_size_pretty(pg_database_size('plm'))")}, ${sql('select count(*) from part')} Bauteile`);

  if (withConverter) {
    const file = await upload('halter.step', readFileSync('apps/converter/test/dateien/halter.step')), { id } = await api<{ id: number }>('POST', '/api/design-imports', { fileId: file.id, areaId, createParts: 'propose' });
    let job = { state: '', error: undefined as unknown };
    for (let i = 0; i < 240 && !['done', 'failed'].includes(job.state); i++) { await wait(500); job = await api('GET', `/api/jobs/${id}`); }
    if (job.state !== 'done') console.error(job, compose('logs', 'umwandler'));
    check(job.state === 'done', 'STEP-Datei im abgeschotteten Dienst umgewandelt');
  }

  // 1. Totalausfall: Datenbank und Dateien sind weg, es bleibt nur der Ordner der Sicherung
  const drawing = await upload('zeichnung.pdf', new Uint8Array(6_000_000).map((_, i) => i * 7 % 251));
  await secured(Date.now());
  let lastAt = 0, n = 0;
  for (const end = Date.now() + 12_000; Date.now() < end; await wait(100)) { await create(`Ausfall ${++n}`); lastAt = Date.now(); }
  docker('kill', 'plm-abnahme-db-1', 'plm-abnahme-sicherung-1');   // wie ein Stromausfall, ohne jedes Aufräumen
  const crash = Date.now();
  compose('down', '-v'); must({ ...plm('hilfe'), ok: true });
  check(!plm('start').ok, 'Start ohne Datenbank verweigert sich, statt leer neu anzufangen');
  const total = must(plm('wiederherstellen', 'neueste'));
  await login();
  const names = Number(sql("select max(substr(name, 9)::int) from part_revision where name like 'Ausfall %'"));
  note('Totalausfall, Datenverlust', `${n - names} von ${n} Änderungen der letzten 12 s verloren (letzte ${((crash - lastAt) / 1000).toFixed(1)} s vor dem Ausfall)`);
  note('Totalausfall, Dauer der Wiederherstellung', `${total.seconds.toFixed(0)} s bis das System wieder antwortet`);
  check(names >= n - 50, 'Datenverlust unter 5 Minuten');
  check(await loads(drawing.sha256), 'hochgeladene Datei ist wieder da');

  // 2. Rückkehr zu einem Zeitpunkt: ein Versehen ungeschehen machen
  await secured(0);
  await create('Vor dem Versehen'); await wait(1500);
  const moment = new Date(); await wait(1500);
  await create('Das Versehen'); sql('delete from notification'); await secured(Date.now());
  const back = must(plm('wiederherstellen', moment.toISOString()));
  check(has('Vor dem Versehen') && !has('Das Versehen'), 'genau der gewählte Zeitpunkt ist zurück');
  note('Zurück auf einen Zeitpunkt', `${back.seconds.toFixed(0)} s, davon ${/Ausfall insgesamt: (\d+)/.exec(back.out)?.[1]} s nicht erreichbar`);
  await secured(0);
  check(sql("select count(*) from event") !== '0' && !plm('wiederherstellen', '2020-01-01 00:00').ok, 'nicht gesicherter Zeitpunkt wird abgelehnt, ohne etwas anzuhalten');

  // 3. Probe
  must(plm('probe'));
  note('Probe der Wiederherstellung', sql("select 'Dauer ' || round(extract(epoch from finished_at - started_at)::numeric, 1) || ' s, Abstand ' || round(loss_seconds::numeric, 1) || ' s' from backup_run where kind = 'test' and ok order by id desc limit 1"));

  // 4. Aktualisierung mit Umbau der Datenbank, zurück, und eine Fassung, die nicht startet
  const old = git('rev-parse', '--short=12', 'HEAD');
  writeFileSync(join(repo, 'packages/db/migrations/9990_probe.sql'), 'create table probe_neu (id int);\n'); git('add', '-A'); git('commit', '-qm', 'Neue Fassung'); const good = git('rev-parse', 'HEAD');
  appendFileSync(join(repo, 'packages/db/migrations/9990_probe.sql'), ''); writeFileSync(join(repo, 'packages/db/migrations/9991_kaputt.sql'), 'select 1/0;\n'); git('add', '-A'); git('commit', '-qm', 'Kaputte Fassung'); const bad = git('rev-parse', 'HEAD');
  git('checkout', '-q', '--detach', old);
  await login(); await create('Vor der Aktualisierung');
  const up = must(plm('aktualisieren', good));
  check(sql("select to_regclass('plm.probe_neu') is not null") === 't', 'neue Fassung hat die Datenbank angepasst');
  note('Aktualisierung', `${/Ausfall: (\d+)/.exec(up.out)?.[1]} s nicht erreichbar`);
  await login(); await create('Nach der Aktualisierung');
  must(plm('zurueck'));
  check(sql("select to_regclass('plm.probe_neu') is null") === 't' && has('Vor der Aktualisierung') && !has('Nach der Aktualisierung'), 'Rückweg stellt alte Fassung und alte Datenbank her');
  const broken = plm('aktualisieren', bad);
  check(!broken.ok && has('Vor der Aktualisierung') && git('rev-parse', '--short=12', 'HEAD') === old, 'Fassung, die nicht startet, geht von selbst zurück');
  await login();
  check((await api<{ warnings: unknown[]; processes: { kind: string }[] }>('GET', '/api/admin/status')).processes.some(p => p.kind === 'server'), 'System antwortet danach wieder');
  const logs = compose('logs', '--no-log-prefix', 'server', 'sicherung'), secrets = readFileSync(join(deploy, '.env'), 'utf8').split('\n').filter(l => /KENNWORT|SECRET/.test(l)).map(l => l.split('=')[1]!).filter(Boolean);
  check(secrets.every(s => !logs.includes(s)), 'keine Kennwörter in den Protokollen');
  console.log('\n| Was | Ergebnis |\n| --- | --- |\n' + results.map(r => `| ${r[0]} | ${r[1]} |`).join('\n'));
} catch (error) {
  console.error(error);
  try { console.error(compose('logs', '--tail', '40')); } catch { /* schon abgebaut */ }
  process.exitCode = 1;
} finally {
  if (process.env.BEHALTEN !== '1') {
    spawnSync('docker', ['compose', '--profile', 'werkzeug', 'down', '-v', '--remove-orphans'], { cwd: deploy, env });
    spawnSync('docker', ['run', '--rm', '-u', '0', '-v', `${base}:/b`, '--entrypoint', 'rm', 'postgres:19', '-rf', '/b/sicherung', '/b/plm']);
  }
}
