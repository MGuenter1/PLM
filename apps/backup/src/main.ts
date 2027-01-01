// Sicherung: der Dienst selbst und seine Befehle. Aufgerufen über deploy/plm, Anleitung in docs/betrieb.md.
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPg } from '@plm/db/pg';
import { BackupError, parseTarget, planRestore, ranges, readLines, saveJson, show } from './repository.ts';
import { restore } from './restore.ts';
import { createService } from './service.ts';
import { log } from './tools.ts';

const env = process.env, root = env.PLM_BACKUP_DIR ?? '/sicherung', data = env.PLM_DATA_DIR ?? '/daten', [command = 'dienst', ...rest] = process.argv.slice(2);
const open = () => { if (!env.PLM_BACKUP_URL) throw new BackupError('PLM_BACKUP_URL fehlt.'); return openPg({ url: env.PLM_BACKUP_URL, max: 4, onError: e => log('Datenbank', String(e)) }); };
/** Der laufende Dienst antwortet auf Bitten, die als Datei in seinem Ordner liegen */
const inbox = join(root, 'bitte.json');

async function service(): Promise<void> {
  const db = open();
  await mkdir(root, { recursive: true });
  const s = createService({ url: env.PLM_BACKUP_URL!, db, root, data, work: env.PLM_PROBE_DIR ?? '/probe', keepDays: Number(env.PLM_BACKUP_KEEP_DAYS || 30), hour: Number(env.PLM_BACKUP_HOUR || 1) });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, async () => { log('Wird beendet'); await s.stop(); await db.close().catch(() => {}); process.exit(0); });
  log('Dienst für die Sicherung gestartet');
  await rm(inbox, { force: true });
  // Auf einem neuen Rechner weiß man sonst nicht, welche Version zu dieser Sicherung gehört
  if (env.PLM_VERSION) await writeFile(join(root, 'fassung.txt'), env.PLM_VERSION);
  const asked = setInterval(async () => {
    if (!existsSync(inbox)) return;
    const { kind, answer, name } = JSON.parse(await readFile(inbox, 'utf8')) as { kind: string; answer: string; name?: string };
    await rm(inbox);
    try {
      if (kind === 'punkt') {
        await db.query('select pg_create_restore_point($1)', [name]);
        const at = new Date().toISOString(); await s.tick();
        const line = (await readLines(root)).at(-1)!;
        if (!line.fulls.length) throw new BackupError('Es gibt noch keine Vollsicherung. Bitte kurz warten.');
        await saveJson(join(line.dir, 'punkte.json'), [...line.points, { name, at }]);
      } else if (kind === 'sichern') { await s.tick(); await s.full(); await s.tick(); } else if (kind === 'probe' && !await s.test()) throw new BackupError('Die Probe ist gescheitert. Einzelheiten stehen im Protokoll des Dienstes.');
      await writeFile(join(root, answer), JSON.stringify({ ok: true }));
    } catch (e) { log(`FEHLER ${kind}`, e); await writeFile(join(root, answer), JSON.stringify({ ok: false, text: e instanceof BackupError ? e.message : 'Das hat nicht geklappt. Einzelheiten stehen im Protokoll des Dienstes.' })); }
  }, 300);
  await s.run();
  clearInterval(asked);
}
async function ask(kind: string, name?: string): Promise<void> {
  const answer = `antwort-${crypto.randomUUID()}.json`;
  await saveJson(inbox, { kind, answer, name });
  for (const until = Date.now() + 6 * 3_600_000; !existsSync(join(root, answer)) || !(await readFile(join(root, answer), 'utf8'));) { if (Date.now() > until) throw new BackupError('Der Dienst antwortet nicht.'); await new Promise(done => setTimeout(done, 200)); }
  const { ok, text } = JSON.parse(await readFile(join(root, answer), 'utf8')) as { ok: boolean; text?: string };
  await rm(join(root, answer));
  if (!ok) throw new BackupError(text);
}

try {
  if (command === 'dienst') await service();
  else if (command === 'sichern') { await ask('sichern'); console.log('Vollsicherung fertig.'); }
  else if (command === 'probe') { const start = Date.now(); await ask('probe'); console.log(`Probe bestanden nach ${((Date.now() - start) / 1000).toFixed(0)} s.`); }
  else if (command === 'punkt') { if (!/^[\w.-]{1,60}$/.test(rest[0] ?? '')) throw new BackupError('Der Name darf nur Buchstaben, Ziffern, Punkt und Bindestrich enthalten.'); await ask('punkt', rest[0]); }
  else if (command === 'zeiten') {
    const lines = await readLines(root), all = ranges(lines);
    console.log(all.length ? `Jeder Zeitpunkt in diesen Bereichen lässt sich zurückholen:\n${all.map(r => `  ${show(r.from)} bis ${show(r.to)}`).join('\n')}` : 'Es gibt noch keine Vollsicherung.');
    for (const p of lines.flatMap(l => l.points)) console.log(`  punkt:${p.name}  ${show(p.at)}`);
  }
  else if (command === 'pruefen') planRestore(await readLines(root), parseTarget(rest.join(' ')));
  else if (command === 'wiederherstellen') {
    const { reached, seconds } = await restore({ root, data, pgData: env.PGDATA ?? '/var/lib/postgresql/19/docker', target: parseTarget(rest.join(' ')) });
    console.log(`Zurückgeholt ist der Stand vom ${show(reached)}, in ${seconds.toFixed(0)} s.`);
  }
  else throw new BackupError(`Unbekannter Befehl „${command}“.`);
} catch (error) { console.error(error instanceof BackupError ? error.message : error); process.exit(1); }
