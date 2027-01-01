// Was im Betrieb nicht stimmt. Dieselbe Liste steht auf der Seite „System“ und geht als Benachrichtigung an alle, die das System überwachen.
import type { SystemWarning } from '@plm/contracts';
import type { Db, FileStore } from '../runtime.ts';

const MINUTE = 60_000, DAY = 86_400_000;
/** Ab hier gilt die Sicherung als stehen geblieben. Zugesagt sind höchstens 5 Minuten Datenverlust, gemeldet wird also vorher. */
export const LATE_MS = 4 * MINUTE;
const SETUP_MS = 30 * MINUTE;
const LOW_SPACE = 5e9, BASE_DAYS = 2, TEST_DAYS = 40;

export interface BackupRow { secured_at: string | null; base_at: string | null; restorable_from: string | null; free_bytes: number | null; error: { de: string; en?: string } | null }
export interface TestRow { started_at: string; finished_at: string; ok: boolean; loss_seconds: number | null; note: { de: string; en?: string } | null }
export const readBackup = async (db: Db): Promise<{ state?: BackupRow; test?: TestRow }> => {
  const [state] = await db.query<BackupRow>('select secured_at, base_at, restorable_from, free_bytes, error from backup_state');
  const [test] = await db.query<TestRow>("select started_at, finished_at, ok, loss_seconds, note from backup_run where kind = 'test' order by id desc limit 1");
  return { ...(state && { state }), ...(test && { test }) };
};

/** `backupSince`: seit wann dieser Server eine Sicherung erwartet, leer = er braucht keine (Entwicklung, Vorschau) */
export async function findTrouble({ db, files }: { db: Db; files: FileStore }, now: Date, backupSince?: Date): Promise<SystemWarning[]> {
  const out: SystemWarning[] = [], add = (code: string, de: string, en: string, urgent = true) => { out.push({ code, text: { de, en }, urgent }); }, age = (at: string | null | undefined) => at ? now.getTime() - Date.parse(at) : Infinity;
  const { state, test } = await readBackup(db);
  if (state) {
    // Die allererste Vollsicherung darf dauern
    const starting = !state.secured_at && !state.error && !!backupSince && age(backupSince.toISOString()) < SETUP_MS;
    if (!starting && age(state.secured_at) > LATE_MS) add('backup.late', `Die Sicherung steht still.${state.error ? ` ${state.error.de}` : ''}`, `The backup has stopped.${state.error ? ` ${state.error.en ?? state.error.de}` : ''}`);
    else if (state.error) add('backup.error', state.error.de, state.error.en ?? state.error.de);
    if (state.base_at && age(state.base_at) > BASE_DAYS * DAY) add('backup.base', `Seit mehr als ${BASE_DAYS} Tagen gibt es keine neue Vollsicherung.`, `There has been no new full backup for more than ${BASE_DAYS} days.`);
    if (state.free_bytes !== null && state.free_bytes < LOW_SPACE) add('backup.space', 'Der Speicherplatz für die Sicherung wird knapp.', 'Storage for the backup is running low.');
  } else if (backupSince && age(backupSince.toISOString()) > LATE_MS) add('backup.missing', 'Es läuft keine Sicherung.', 'No backup is running.');
  if (test && !test.ok) add('backup.test', `Die Probe der Wiederherstellung ist gescheitert.${test.note ? ` ${test.note.de}` : ''}`, `The restore test has failed.${test.note ? ` ${test.note.en ?? test.note.de}` : ''}`);
  else if (test && age(test.finished_at) > TEST_DAYS * DAY) add('backup.test', `Seit mehr als ${TEST_DAYS} Tagen gab es keine Probe der Wiederherstellung.`, `There has been no restore test for more than ${TEST_DAYS} days.`);

  const free = await files.free?.().catch(() => null) ?? null;
  if (free !== null && free < LOW_SPACE) add('storage.space', 'Der Speicherplatz für Dateien wird knapp.', 'Storage for files is running low.');
  const [converter] = await db.query<{ alive: boolean; any: boolean }>("select coalesce(bool_or(seen_at > $1::timestamptz - interval '5 minutes'), false) as alive, count(*) > 0 as any from server_process where kind = 'converter'", [now.toISOString()]);
  if (converter!.any && !converter!.alive) add('converter.gone', 'Der Dienst für 3D-Dateien meldet sich nicht mehr. Hochgeladene Dateien warten.', 'The service for 3D files no longer responds. Uploaded files are waiting.');
  const [failed] = await db.query<{ n: number }>("select count(*)::int as n from job where state = 'failed' and finished_at > $1::timestamptz - interval '1 day'", [now.toISOString()]);
  if (failed!.n) add('jobs.failed', `In den letzten 24 Stunden sind ${failed!.n} Aufträge gescheitert.`, `${failed!.n} jobs have failed in the last 24 hours.`, false);
  return out;
}

/** Meldet neue dringende Störungen einmal an alle, die das System in allen Bereichen überwachen. Mehrere Server dürfen das gleichzeitig tun. */
export async function tellTrouble(db: Db, found: readonly SystemWarning[]): Promise<number> {
  const urgent = found.filter(w => w.urgent), codes = urgent.map(w => w.code);
  return db.tx(async tx => {
    await tx.query('delete from system_alert where code <> all($1::text[])', [codes]);
    const fresh = new Set((await tx.query<{ code: string }>('insert into system_alert (code) select unnest($1::text[]) on conflict do nothing returning code', [codes])).map(r => r.code));
    for (const { code, text } of urgent) if (fresh.has(code)) await tx.query(
      `insert into notification (user_id, kind, payload) select distinct u.id, 'system', $1::jsonb from app_user u join role_assignment a on a.user_id = u.id and a.area_id is null join role r on r.key = a.role_key where u.active and 'system.operate' = any(r.permissions)`, [JSON.stringify({ text })]);
    return fresh.size;
  });
}
