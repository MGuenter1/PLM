// Hochgeladene Dateien sichern und zurückholen. Jede heißt nach ihrer Prüfsumme, deshalb lässt sich jede Kopie nachrechnen.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const spot = (root: string, sha: string) => join(root, sha.slice(0, 2), sha);
export type Copied = 'copied' | 'there' | 'missing' | 'damaged';

/** Kopiert eine Datei und rechnet dabei ihre Prüfsumme nach. Erst die geprüfte Kopie bekommt den endgültigen Namen. */
export async function copyFile(from: string, to: string, sha: string): Promise<Copied> {
  const source = spot(from, sha), target = spot(to, sha), part = `${target}.neu`;
  if (existsSync(target)) return 'there';
  if (!existsSync(source)) return 'missing';
  await mkdir(dirname(target), { recursive: true });
  const hash = createHash('sha256'), file = await open(part, 'w');
  try { for await (const d of createReadStream(source)) { hash.update(d as Buffer); await file.writeFile(d as Buffer); } await file.sync(); } finally { await file.close(); }
  if (hash.digest('hex') !== sha) { await rm(part); return 'damaged'; }
  await rename(part, target);
  return 'copied';
}
export async function copyAll(from: string, to: string, all: readonly string[]): Promise<Record<Copied, number>> {
  const count = { copied: 0, there: 0, missing: 0, damaged: 0 }, queue = all.values();
  await Promise.all(Array.from({ length: 4 }, async () => { for (const sha of queue) count[await copyFile(from, to, sha)]++; }));
  return count;
}
/** Prüft Dateien der Sicherung: alle auf Vorhandensein und Größe, eine Stichprobe auf ihren Inhalt */
export async function checkFiles(root: string, all: readonly { sha256: string; size: number }[], sample = 200): Promise<{ missing: number; damaged: number; checked: number }> {
  let missing = 0, damaged = 0;
  for (const f of all) { const s = await stat(spot(root, f.sha256)).catch(() => null); if (!s) missing++; else if (s.size !== f.size) damaged++; }
  const picked = [...all].map(f => [Math.random(), f] as const).sort((a, b) => a[0] - b[0]).slice(0, sample).map(x => x[1]);
  for (const f of picked) {
    if ((await stat(spot(root, f.sha256)).catch(() => null))?.size !== f.size) continue;   // schon gezählt
    const hash = createHash('sha256'); for await (const d of createReadStream(spot(root, f.sha256))) hash.update(d as Buffer);
    if (hash.digest('hex') !== f.sha256) damaged++;
  }
  return { missing, damaged, checked: picked.length };
}
/**
 * Dateien, die das System nicht mehr kennt, bleiben so lange in der Sicherung, wie man zu einem Stand zurück kann, der sie braucht.
 * Ab wann sie überflüssig waren, merkt sich eine leere Datei unter `weg`.
 */
export async function dropFiles(root: string, marks: string, known: ReadonlySet<string>, now: Date, days: number): Promise<number> {
  let gone = 0;
  await mkdir(marks, { recursive: true });
  for (const folder of existsSync(root) ? await readdir(root) : []) for (const name of await readdir(join(root, folder))) {
    const mark = join(marks, name);
    if (known.has(name)) { await rm(mark, { force: true }); continue; }
    const since = await stat(mark).catch(() => null);
    if (!since) { await writeFile(mark, ''); await utimes(mark, now, now); }
    else if (now.getTime() - since.mtimeMs > days * 86_400_000) { await rm(join(root, folder, name), { force: true }); await rm(mark, { force: true }); gone++; }
  }
  return gone;
}
