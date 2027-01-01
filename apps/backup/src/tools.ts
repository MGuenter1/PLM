// Aufrufe der Werkzeuge von PostgreSQL
import { spawn } from 'node:child_process';

export const log = (text: string, detail?: unknown): void => console.log(new Date().toISOString(), text, detail ?? '');
export const bin = (name: string): string => `${process.env.PLM_PG_BIN ?? '/usr/lib/postgresql/19/bin'}/${name}`;

/** Führt ein Programm aus und liefert seine Ausgabe. Scheitert es, steht sein letzter Satz im Fehler. */
export function run(command: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { env: { ...process.env, LC_ALL: 'C', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', noise = '';
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { noise = (noise + d.toString()).slice(-4000); });
    child.on('error', fail);
    child.on('close', code => code === 0 ? done(out) : fail(new Error(`${command.split('/').at(-1)} endete mit ${code}: ${noise.trim() || out.trim().slice(-1000)}`)));
  });
}
/** Zugang für Werkzeuge: das Kennwort gehört nie in die Liste der Prozesse */
export function access(url: string): { env: NodeJS.ProcessEnv; args: string[] } {
  const u = new URL(url);
  return { env: { PGPASSWORD: decodeURIComponent(u.password), PGAPPNAME: 'plm-sicherung' }, args: ['-h', u.hostname, '-p', u.port || '5432', '-U', decodeURIComponent(u.username)] };
}
