// Holt Datenbank und Dateien auf einen Zeitpunkt zurück. Läuft nur, während das System angehalten ist, siehe deploy/plm.
// Der bisherige Stand bleibt unberührt, bis der neue fertig geprüft ist, und liegt danach als „vorher“ daneben.
import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { copyAll } from './files.ts';
import { majorOf, recover } from './recover.ts';
import { BackupError, planRestore, readLines, show, stamp, type Target } from './repository.ts';
import { log } from './tools.ts';

export async function restore({ root, data, pgData, target }: { root: string; data: string; /** Ordner der echten Datenbank */ pgData: string; target: Target }): Promise<{ reached: string; seconds: number }> {
  if (existsSync(join(pgData, 'postmaster.pid'))) throw new BackupError('Die Datenbank läuft noch oder wurde nicht sauber beendet. Erst anhalten, dann zurückholen.');
  const start = Date.now(), plan = planRestore(await readLines(root), target), fresh = `${pgData}.neu`;
  const back = await recover(plan, fresh);
  let reached: string;
  try {
    const [state] = await back.db.query<{ at: string }>('select beat_at as at from backup_state');
    reached = target.kind === 'time' ? target.at.toISOString() : state!.at;
    if (await majorOf(fresh) !== '19') throw new BackupError('Diese Sicherung stammt von einer anderen Fassung von PostgreSQL.');
    const all = (await back.db.query<{ sha256: string }>('select sha256 from blob')).map(r => r.sha256), n = await copyAll(join(root, 'dateien'), join(data, 'blobs'), all), lost = n.damaged + all.filter(sha => !existsSync(join(data, 'blobs', sha.slice(0, 2), sha))).length;
    log(`Dateien: ${n.there} schon da, ${n.copied} zurückgeholt${lost ? `, ${lost} fehlen auch in der Sicherung` : ''}`);
    await back.db.tx(async tx => {
      await tx.query('update backup_state set secured_at = null, error = null');
      await tx.query('delete from server_process');
      await tx.query("insert into backup_run (kind, started_at, ok, note) values ('restore', to_timestamp($1::float8), true, $2::jsonb)", [start / 1000, JSON.stringify({ de: `Stand vom ${show(reached)}` })]);
    });
  } finally { await back.stop(); }
  // Ab hier nur noch Umbenennen
  for (const name of existsSync(dirname(pgData)) ? await readdir(dirname(pgData)) : []) if (name.startsWith('vorher-')) await rm(join(dirname(pgData), name), { recursive: true, force: true });
  if (existsSync(pgData)) await rename(pgData, join(dirname(pgData), `vorher-${stamp(new Date())}`));
  await mkdir(dirname(pgData), { recursive: true });
  await rename(fresh, pgData);
  await chmod(pgData, 0o700);
  // Die Datenbank hat ab jetzt eine eigene Geschichte: der Dienst beginnt eine neue Linie mit einer neuen Vollsicherung
  for (const line of await readLines(root)) if (!line.closed) await writeFile(join(line.dir, 'beendet'), '');
  return { reached, seconds: (Date.now() - start) / 1000 };
}
