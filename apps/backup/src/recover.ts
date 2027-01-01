// Baut aus Vollsicherung und laufenden Änderungen eine Datenbank in einem eigenen Ordner auf. Benutzt von der Wiederherstellung und der Probe.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPg } from '@plm/db/pg';
import type { DbHandle } from '@plm/db';
import { BackupError, show, type Plan } from './repository.ts';
import { bin, log, run } from './tools.ts';

const ADMIN = process.env.PLM_PG_ADMIN ?? 'postgres', DATABASE = process.env.PLM_PG_DATABASE ?? 'plm';
export interface Recovered { db: DbHandle; socket: string; stop(): Promise<void> }

/** Startet eine Datenbank nur für diesen Prozess: kein Netz, Anmeldung nur über eine Datei in ihrem eigenen Ordner */
export async function recover({ line, full, target }: Plan, dir: string): Promise<Recovered> {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true, mode: 0o700 });
  log(`Vollsicherung vom ${show(full.finishedAt)} wird ausgepackt`);
  await run('tar', ['-xzf', join(full.dir, 'base.tar.gz'), '-C', dir]);
  await mkdir(join(dir, 'pg_wal'), { recursive: true });
  await run('tar', ['-xzf', join(full.dir, 'pg_wal.tar.gz'), '-C', join(dir, 'pg_wal')]);
  await writeFile(join(dir, 'recovery.signal'), '');

  // Diese Grenzen müssen mindestens so groß sein wie am Original, sonst bricht das Nachspielen ab
  const control = await run(bin('pg_controldata'), [dir]), limits = ['max_connections', 'max_worker_processes', 'max_wal_senders', 'max_prepared_xacts', 'max_locks_per_xact'].flatMap(name => {
    const value = new RegExp(`^${name} setting:\\s+(\\d+)`, 'm').exec(control)?.[1]; return value ? [`${name.replace('prepared_xacts', 'prepared_transactions').replace('locks_per_xact', 'locks_per_transaction')}=${value}`] : [];
  });
  const goal = target.kind === 'time' ? [`recovery_target_time=${target.at.toISOString().replace('T', ' ').replace('Z', '+00')}`] : target.kind === 'point' ? [`recovery_target_name=${target.name}`] : [];
  const settings = [...limits, ...goal, 'recovery_target_action=promote', 'recovery_target_timeline=current', `restore_command=${new URL('../wal-holen.sh', import.meta.url).pathname} "${join(line.dir, 'wal')}" %f "%p"`, 'listen_addresses=', `unix_socket_directories=${dir}`, 'archive_mode=off', 'hot_standby=on', 'shared_buffers=256MB', 'logging_collector=off', 'lc_messages=C'];
  const child: ChildProcess = spawn(bin('postgres'), ['-D', dir, ...settings.flatMap(s => ['-c', s])], { stdio: ['ignore', 'ignore', 'pipe'] });
  let noise = '', over = false;
  child.stderr!.on('data', (d: Buffer) => { noise = (noise + d.toString()).slice(-8000); });
  const ended = new Promise<void>(done => child.on('close', () => { over = true; done(); }));
  const db = openPg({ url: `postgres://${ADMIN}@localhost/${DATABASE}?host=${encodeURIComponent(dir)}`, max: 2 });
  const stop = async () => { await db.close().catch(() => {}); if (!over) child.kill('SIGINT'); await ended; };
  try {
    for (;;) {
      if (over) {
        if (noise.includes('recovery ended before configured recovery target was reached')) throw new BackupError(`Die Sicherung reicht nicht bis zum gewünschten Zeitpunkt, gesichert ist bis ${line.until ? show(line.until) : 'unbekannt'}. Mit „neueste“ geht der letzte gesicherte Stand.`);
        throw new Error(`PostgreSQL ist beim Nachspielen ausgestiegen: ${noise.slice(-1500)}`);
      }
      const [row] = await db.query<{ busy: boolean }>('select pg_is_in_recovery() as busy').catch(() => []);
      if (row && !row.busy) break;
      await new Promise(done => setTimeout(done, 250));
    }
  } catch (error) { await stop(); throw error; }
  return { db, socket: dir, stop };
}

/** Sucht in allen Tabellen und Indizes nach Schäden */
export async function checkDatabase({ socket }: Recovered): Promise<void> { await run(bin('pg_amcheck'), ['-h', socket, '-U', ADMIN, '--install-missing', '-j', '2', DATABASE]); }
/** Fassung von PostgreSQL, mit der ein Ordner angelegt wurde */
export const majorOf = async (dir: string): Promise<string> => (await readFile(join(dir, 'PG_VERSION'), 'utf8')).trim();
