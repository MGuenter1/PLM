// Der Dienst: schreibt jede Änderung der Datenbank laufend mit, kopiert neue Dateien, sichert nachts voll und probt einmal im Monat.
// Alles liegt in einem Ordner, am besten auf einem anderen Datenträger. Der Zustand steht in der Datenbank und damit auf der Seite „System“.
import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import type { DbHandle } from '@plm/db';
import { checkFiles, copyAll, dropFiles } from './files.ts';
import { checkDatabase, recover } from './recover.ts';
import { lsnValue, planDrop, planRestore, readLines, saveJson, stamp, walName, type Full, type Line } from './repository.ts';
import { access, bin, log, run } from './tools.ts';

export interface Options { url: string; db: DbHandle; root: string; /** Dateien des Systems */ data: string; /** Platz für die Probe */ work: string; keepDays: number; /** Stunde der nächtlichen Vollsicherung */ hour: number; tickMs?: number }
const SLOT = 'plm_sicherung', DAY = 86_400_000, TEST_DAYS = 30;
type Text = { de: string; en: string };
class Trouble extends Error { readonly text: Text; constructor(de: string, en: string) { super(de); this.text = { de, en }; } }

export function createService({ url, db, root, data, work, keepDays, hour, tickMs = 30_000 }: Options) {
  const blobs = join(data, 'blobs'), copies = join(root, 'dateien'), tools = access(url), wait = (ms: number) => new Promise(done => setTimeout(done, ms));
  let line: Line | null = null, receiver: ChildProcess | null = null, noise = '', stopped = false, filesUntil: string | null = null, known = new Set<string>(), filesBad: Trouble | null = null, heavy: Promise<unknown> | null = null, lastTry = 0;

  const identity = async () => {
    const [row] = await db.query<{ system: string; timeline: number }>('select (select system_identifier::text from pg_control_system()) as system, (select timeline_id from pg_control_checkpoint()) as timeline');
    return row!;
  };
  /** Setzt die laufende Linie fort oder beginnt eine neue, wenn seitdem etwas verloren ging oder zurückgeholt wurde */
  async function openLine(): Promise<Line> {
    const me = await identity(), last = (await readLines(root)).at(-1), [slot] = await db.query<{ lost: boolean }>("select coalesce(wal_status = 'lost', false) as lost from pg_replication_slots where slot_name = $1", [SLOT]);
    // Eine leere neue Datenbank neben einer alten Sicherung: weiterzumachen hieße, den leeren Stand für den neuesten zu halten
    if (last && last.systemId !== me.system) throw new Trouble('Im Ordner der Sicherung liegt die Sicherung einer anderen Datenbank. Entweder sie zurückholen (./plm wiederherstellen neueste) oder einen leeren Ordner angeben.', 'The backup folder holds the backup of another database. Either restore it (./plm wiederherstellen neueste) or set an empty folder.');
    if (last && !last.closed && last.timeline === me.timeline && slot && !slot.lost) return last;
    if (last && !last.closed) await writeFile(join(last.dir, 'beendet'), '');
    if (slot) await db.query('select pg_drop_replication_slot($1)', [SLOT]);
    await db.query('select pg_create_physical_replication_slot($1, true)', [SLOT]);
    const now = new Date(), dir = join(root, 'linien', `${stamp(now)}-${randomBytes(2).toString('hex')}`);
    await mkdir(join(dir, 'wal'), { recursive: true }); await mkdir(join(dir, 'voll'));
    await saveJson(join(dir, 'linie.json'), { systemId: me.system, timeline: me.timeline, startedAt: now.toISOString() });
    log('Neue Sicherungslinie begonnen');
    return { dir, systemId: me.system, timeline: me.timeline, startedAt: now.toISOString(), until: null, closed: false, fulls: [], points: [] };
  }
  const follow = (to: Line) => {
    noise = '';
    const child = receiver = spawn(bin('pg_receivewal'), [...tools.args, '-D', join(to.dir, 'wal'), '-S', SLOT, '--synchronous', '--no-loop'], { env: { ...process.env, LC_ALL: 'C', ...tools.env }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr!.on('data', (d: Buffer) => { noise = (noise + d.toString()).slice(-2000); });
    child.on('error', e => { noise = String(e); receiver = null; });
    child.on('close', () => { if (receiver === child) receiver = null; if (!stopped) log('Mitschreiben unterbrochen', noise.trim()); });
  };
  const halt = async () => { const child = receiver; if (!child) return; const gone = new Promise(done => child.once('close', done)); receiver = null; child.kill('SIGINT'); await gone; };

  /**
   * Kopiert neue Dateien. Der Abstand von 15 Minuten fängt Einträge auf, deren Transaktion länger lief.
   * Stimmt die Anzahl danach nicht, etwa nach dem Aufräumen oder bei Einträgen mit altem Datum, wird alles verglichen.
   */
  async function saveFiles(all: boolean): Promise<void> {
    const now = new Date().toISOString(), since = all ? null : filesUntil;
    const rows = (since ? await db.query<{ sha256: string }>("select sha256 from blob where created_at > $1::timestamptz - interval '15 minutes'", [since]) : await db.query<{ sha256: string }>('select sha256 from blob')).map(r => r.sha256);
    const fresh = since ? rows.filter(sha => !known.has(sha)) : rows, n = await copyAll(blobs, copies, fresh);
    if (!since) known = new Set();
    for (const sha of fresh) known.add(sha);
    if (n.copied) log(`${n.copied} neue Dateien gesichert`);
    filesUntil = now;
    if (since && (n.missing || n.damaged)) return saveFiles(true);
    if (since) { const [is] = await db.query<{ n: number }>('select count(*)::int as n from blob'); if (is!.n !== known.size) await saveFiles(true); return; }
    // Was fehlt, kann gerade aufgeräumt worden sein: nur zählen, was die Datenbank auch danach noch kennt
    const lost = n.missing ? (await db.query<{ sha256: string }>('select sha256 from blob where sha256 = any($1::text[])', [rows])).filter(r => !existsSync(join(blobs, r.sha256.slice(0, 2), r.sha256)) && !existsSync(join(copies, r.sha256.slice(0, 2), r.sha256))).length : 0;
    filesBad = lost || n.damaged ? new Trouble(`Im Dateispeicher fehlen ${lost} Dateien, ${n.damaged} sind beschädigt.`, `${lost} files are missing from storage, ${n.damaged} are damaged.`) : null;
  }

  /** Ein Durchgang: Zeitstempel setzen, Dateien kopieren, abwarten, bis beides sicher angekommen ist */
  async function pass(): Promise<string> {
    const [slot] = await db.query<{ lost: boolean }>("select coalesce(wal_status = 'lost', false) as lost from pg_replication_slots where slot_name = $1", [SLOT]);
    if (!line || !slot || slot.lost) { await halt(); line = await openLine(); }
    if (!receiver) follow(line);
    const [beat] = await db.query<{ at: string }>('insert into backup_state (beat_at) values (clock_timestamp()) on conflict (only_one) do update set beat_at = excluded.beat_at returning beat_at as at');
    const at = beat!.at, [pos] = await db.query<{ lsn: string }>('select pg_current_wal_flush_lsn()::text as lsn'), goal = lsnValue(pos!.lsn);
    await saveFiles(filesUntil === null);
    for (let i = 0; ; i++) {
      const [r] = await db.query<{ lsn: string | null }>("select flush_lsn::text as lsn from pg_stat_replication where application_name = 'plm-sicherung'");
      if (r?.lsn && lsnValue(r.lsn) >= goal) break;
      if (!receiver || i > 200) { if (receiver) await halt(); throw new Trouble('Die Änderungen der Datenbank kommen nicht in der Sicherung an.', 'Database changes are not reaching the backup.'); }
      await wait(100);
    }
    await saveJson(join(line.dir, 'bis.json'), { at });
    line.until = at;
    const disk = await statfs(root), lines = await readLines(root), from = lines.find(l => l.fulls.length)?.fulls[0]?.finishedAt ?? null, base = lines.at(-1)?.fulls.at(-1)?.finishedAt ?? null;
    await db.query('update backup_state set secured_at = $1::timestamptz, restorable_from = $2::timestamptz, base_at = $3::timestamptz, free_bytes = $4, error = $5::jsonb', [base ? at : null, from, base, disk.bavail * disk.bsize, filesBad ? JSON.stringify(filesBad.text) : null]);
    return at;
  }

  /** Vollsicherung, gleich danach gegen ihr eigenes Verzeichnis geprüft */
  async function makeFull(): Promise<void> {
    const to = line; if (!to) return;
    const startedAt = new Date(), dir = join(to.dir, 'voll', stamp(startedAt)), part = join(to.dir, `voll-${stamp(startedAt)}.neu`);
    try {
      await run(bin('pg_basebackup'), [...tools.args, '-D', part, '-Ft', '--compress=client-gzip:1', '-X', 'stream', '--checkpoint=fast', '--manifest-checksums=SHA256'], tools.env);
      await run(bin('pg_verifybackup'), ['-n', part]);
      const finishedAt = new Date(), sizes = await Promise.all((await readdir(part)).map(async f => (await stat(join(part, f))).size)), bytes = sizes.reduce((a, b) => a + b, 0);
      const label = await run('tar', ['-xzOf', join(part, 'base.tar.gz'), 'backup_label']), lsn = /START WAL LOCATION: (\S+)/.exec(label)?.[1];
      if (!lsn) throw new Error('backup_label ohne Startstelle');
      await rename(part, dir);
      const info: Omit<Full, 'dir'> = { startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), bytes, firstWal: walName(to.timeline, lsn) };
      await saveJson(join(dir, 'stand.json'), info);
      to.fulls.push({ ...info, dir });
      await note('base', startedAt, true);
      log(`Vollsicherung fertig: ${(bytes / 1e6).toFixed(0)} MB in ${Math.round((finishedAt.getTime() - startedAt.getTime()) / 1000)} s`);
    } finally { await rm(part, { recursive: true, force: true }); }
  }
  const note = (kind: 'base' | 'test', since: Date, ok: boolean, loss: number | null = null, text: Text | null = null) => db.query('insert into backup_run (kind, started_at, ok, loss_seconds, note) values ($1, $2::timestamptz, $3, $4, $5::jsonb)', [kind, since.toISOString(), ok, loss, text && JSON.stringify(text)]);

  /** Packt fertige Stücke und wirft weg, was niemand mehr braucht. Die jüngsten bleiben ungepackt, daran erkennt das Mitschreiben seine Stelle. */
  async function clean(): Promise<void> {
    const drop = planDrop(await readLines(root), new Date(), keepDays);
    for (const dir of [...drop.fulls, ...drop.lines]) await rm(dir, { recursive: true, force: true });
    for (const { dir, before } of drop.wal) for (const name of await readdir(dir)) if (/^[0-9A-F]{24}/.test(name) && name.slice(0, 24) < before) await rm(join(dir, name), { force: true });
    if (line) {
      const dir = join(line.dir, 'wal'), ready = (await readdir(dir)).filter(n => /^[0-9A-F]{24}$/.test(n)).sort().slice(0, -2), part = join(line.dir, 'packen.neu');
      for (const name of ready) { await pipeline(createReadStream(join(dir, name)), createGzip({ level: 1 }), createWriteStream(part, { flush: true })); await rename(part, join(dir, `${name}.gz`)); await rm(join(dir, name)); }
    }
    await dropFiles(copies, join(root, 'weg'), new Set((await db.query<{ sha256: string }>('select sha256 from blob')).map(r => r.sha256)), new Date(), keepDays);
  }

  /** Probe: holt den neuesten Stand in eine eigene Datenbank zurück und sucht nach Lücken und Schäden. Die echte läuft ungestört weiter. */
  async function rehearse(): Promise<boolean> {
    const since = new Date();
    try {
      const before = await tick(), back = await recover(planRestore(await readLines(root), { kind: 'latest' }), join(work, 'probe'));
      try {
        const [state] = await back.db.query<{ at: string }>('select beat_at as at from backup_state'), loss = Math.max(0, (since.getTime() - Date.parse(state!.at)) / 1000);
        if (state!.at < before) throw new Trouble('Die zurückgeholte Datenbank ist älter als erwartet.', 'The restored database is older than expected.');
        await checkDatabase(back);
        const count = 'select (select count(*) from plm_meta.migration) as migrations, (select count(*) from part) as parts, (select count(*) from event) as events', [is] = await back.db.query<{ migrations: number; parts: number; events: number }>(count), [must] = await db.query<typeof is>(count);
        if (is!.migrations !== must!.migrations || is!.events > must!.events) throw new Trouble('Die zurückgeholte Datenbank passt nicht zum laufenden System.', 'The restored database does not match the running system.');
        const files = await checkFiles(copies, await back.db.query('select sha256, size from blob'));
        if (files.missing || files.damaged) throw new Trouble(`In der Sicherung fehlen ${files.missing} Dateien, ${files.damaged} sind beschädigt.`, `${files.missing} files are missing from the backup, ${files.damaged} are damaged.`);
        await note('test', since, true, loss);
        log(`Probe bestanden in ${((Date.now() - since.getTime()) / 1000).toFixed(1)} s: ${is!.parts} Bauteile, ${is!.events} Einträge im Protokoll, ${files.checked} Dateien nachgerechnet`);
        return true;
      } finally { await back.stop(); }
    } catch (error) {
      log('FEHLER Probe der Wiederherstellung', error);
      await note('test', since, false, null, error instanceof Trouble ? error.text : null).catch(() => {});
      return false;
    } finally { await rm(join(work, 'probe'), { recursive: true, force: true }); }
  }

  /** Je eines nach dem anderen: Durchgänge untereinander, und die großen Aufgaben untereinander */
  const queue = <T>(work: () => Promise<T>) => { let last: Promise<unknown> = Promise.resolve(); return (): Promise<T> => { const mine = last.then(work, work); last = mine.catch(() => {}); return mine; }; };
  const tick = queue(pass);
  let big: Promise<unknown> = Promise.resolve();
  const alone = <T>(work: () => Promise<T>) => (): Promise<T> => { const mine = big.then(work, work); big = mine.catch(() => {}); return mine; };
  const full = alone(makeFull), tidy = alone(clean), test = alone(rehearse);

  /** Große Aufgaben laufen nacheinander neben dem Mitschreiben her */
  async function plan(): Promise<void> {
    if (!line) return;
    const last = line.fulls.at(-1)?.finishedAt, now = new Date(), night = new Date(now); night.setHours(hour, 0, 0, 0);
    if (!last || (now >= night && Date.parse(last) < night.getTime())) { await full(); await saveFiles(true); await tidy(); await tick(); }
    const [done] = await db.query<{ at: string; ok: boolean }>("select finished_at as at, ok from backup_run where kind = 'test' order by id desc limit 1");
    if (!done || now.getTime() - Date.parse(done.at) > (done.ok ? TEST_DAYS : 1) * DAY) await test();
  }

  return {
    tick, full, test, tidy,
    /** Läuft bis `stop` */
    async run(): Promise<void> {
      for (let bad = ''; !stopped;) {
        const start = Date.now();
        try {
          await tick();
          if (bad) { log('Sicherung läuft wieder'); bad = ''; }
          if (!heavy && Date.now() - lastTry > 600_000) heavy = plan().catch(async error => { lastTry = Date.now(); log('FEHLER Vollsicherung', error); await db.query('update backup_state set error = $1::jsonb', [JSON.stringify({ de: 'Die Vollsicherung ist gescheitert. Einzelheiten stehen im Protokoll des Dienstes.', en: 'The full backup has failed. Details are in the log of the service.' })]).catch(() => {}); }).finally(() => { heavy = null; });
        } catch (error) {
          const text = error instanceof Trouble ? error.text : null, code = (error as { code?: string }).code, missing = code === '42P01' || code === '3F000';
          const now = missing ? 'Warten auf den Server: er richtet die Datenbank gerade ein' : `FEHLER Sicherung: ${String(error)}`;
          if (now !== bad) log(bad = now, noise.trim());
          if (!missing) await db.query('update backup_state set error = $1::jsonb', [JSON.stringify(text ?? { de: 'Einzelheiten stehen im Protokoll des Dienstes.', en: 'Details are in the log of the service.' })]).catch(() => {});
        }
        for (const until = start + (bad ? 3000 : tickMs); Date.now() < until && !stopped;) await wait(100);
      }
    },
    async stop(): Promise<void> { stopped = true; await halt(); },
  };
}
