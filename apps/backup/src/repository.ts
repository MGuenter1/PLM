// Aufbau des Sicherungsordners und die Entscheidung, was man zum Zurückholen braucht. Reine Rechnung bis auf `readLines`.
//
//   linien/<Beginn>/linie.json     eine ununterbrochene Folge von Änderungen. Nach jeder Wiederherstellung beginnt eine neue.
//   linien/<Beginn>/voll/<Zeit>/   Vollsicherungen, gültig erst mit stand.json
//   linien/<Beginn>/wal/           jede Änderung seit der ersten Vollsicherung, läuft ständig mit
//   linien/<Beginn>/bis.json       bis hierher ist alles sicher angekommen
//   dateien/ab/ab12…               hochgeladene Dateien nach Prüfsumme
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface Point { name: string; at: string }
export interface Full { dir: string; startedAt: string; finishedAt: string; bytes: number; /** erstes Stück der Änderungen, das diese Sicherung braucht */ firstWal: string }
export interface Line { dir: string; systemId: string; timeline: number; startedAt: string; /** gesichert bis */ until: string | null; /** nach einer Wiederherstellung geht es in einer neuen Linie weiter */ closed: boolean; fulls: Full[]; points: Point[] }

export const WAL_BYTES = 16 * 2 ** 20;
const hex = (n: number) => n.toString(16).toUpperCase().padStart(8, '0');
/** Name des Stücks, in dem eine Stelle wie „1/6B374D0“ liegt */
export function walName(timeline: number, lsn: string): string {
  const [high = '0', low = '0'] = lsn.split('/');
  return hex(timeline) + hex(parseInt(high, 16)) + hex(Math.floor(parseInt(low, 16) / WAL_BYTES));
}
export const lsnValue = (lsn: string): bigint => { const [high = '0', low = '0'] = lsn.split('/'); return (BigInt(`0x${high}`) << 32n) + BigInt(`0x${low}`); };
export const stamp = (at: Date): string => at.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

export async function saveJson(path: string, value: unknown): Promise<void> { await writeFile(`${path}.neu`, JSON.stringify(value, null, 2), { flush: true }); await rename(`${path}.neu`, path); }
const readJson = async <T>(path: string): Promise<T | null> => existsSync(path) ? JSON.parse(await readFile(path, 'utf8')) as T : null;
const folders = async (path: string) => existsSync(path) ? (await readdir(path, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name).sort() : [];

export async function readLines(root: string): Promise<Line[]> {
  const out: Line[] = [];
  for (const name of await folders(join(root, 'linien'))) {
    const dir = join(root, 'linien', name), head = await readJson<Pick<Line, 'systemId' | 'timeline' | 'startedAt'>>(join(dir, 'linie.json'));
    if (!head) continue;
    const fulls: Full[] = [];
    for (const f of await folders(join(dir, 'voll'))) { const info = await readJson<Omit<Full, 'dir'>>(join(dir, 'voll', f, 'stand.json')); if (info) fulls.push({ ...info, dir: join(dir, 'voll', f) }); }
    out.push({ ...head, dir, fulls, until: (await readJson<{ at: string }>(join(dir, 'bis.json')))?.at ?? null, closed: existsSync(join(dir, 'beendet')), points: await readJson<Point[]>(join(dir, 'punkte.json')) ?? [] });
  }
  return out.sort((a, b) => a.startedAt < b.startedAt ? -1 : 1);
}

export type Target = { kind: 'latest' } | { kind: 'time'; at: Date } | { kind: 'point'; name: string };
export interface Plan { line: Line; full: Full; target: Target }
export class BackupError extends Error {}

/** „neueste“, „punkt:<Name>“ oder eine Uhrzeit in der Zeitzone des Servers, etwa „2027-01-31 14:05“ */
export function parseTarget(text: string): Target {
  if (text === 'neueste') return { kind: 'latest' };
  if (text.startsWith('punkt:')) return { kind: 'point', name: text.slice(6) };
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4}) (.+)$/.exec(text.trim()), iso = german ? `${german[3]}-${german[2]!.padStart(2, '0')}-${german[1]!.padStart(2, '0')} ${german[4]}` : text.trim();
  const at = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.test(iso) ? new Date(iso.replace(' ', 'T')) : new Date(NaN);
  if (Number.isNaN(at.getTime())) throw new BackupError(`„${text}“ ist keine Uhrzeit. Beispiel: „31.01.2027 14:05“ oder „neueste“.`);
  return { kind: 'time', at };
}

export const show = (iso: string | Date): string => new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'medium' });
/** Zeiträume, aus denen sich jeder Augenblick zurückholen lässt */
export const ranges = (lines: readonly Line[]): { from: string; to: string }[] => lines.flatMap(l => l.fulls.length && l.until && l.until >= l.fulls[0]!.finishedAt ? [{ from: l.fulls[0]!.finishedAt, to: l.until }] : []);

/** Wählt Linie und Vollsicherung. Überschneiden sich Linien, gilt die jüngere: das ist der Stand, mit dem danach gearbeitet wurde. */
export function planRestore(lines: readonly Line[], target: Target): Plan {
  const usable = lines.filter(l => l.fulls.length), hint = ranges(lines).map(r => `${show(r.from)} bis ${show(r.to)}`).join(', ') || 'noch nichts';
  if (target.kind === 'latest') { const line = usable.at(-1); if (!line) throw new BackupError('Es gibt noch keine Vollsicherung.'); return { line, full: line.fulls.at(-1)!, target }; }
  const point = target.kind === 'point' ? lines.flatMap(line => line.points.filter(p => p.name === target.name).map(p => ({ line, at: p.at }))).at(-1) : undefined;
  if (target.kind === 'point' && !point) throw new BackupError(`Den Wiederherstellungspunkt „${target.name}“ gibt es nicht.`);
  const at = target.kind === 'time' ? target.at.toISOString() : point!.at;
  for (const line of (point ? [point.line] : usable).toReversed()) {
    const full = line.fulls.findLast(f => f.finishedAt <= at);
    if (full && line.until && at <= line.until) return { line, full, target };
    // Linie lief zu dieser Zeit noch nicht oder hatte noch keine Vollsicherung: eine ältere kann helfen
  }
  throw new BackupError(`Der Stand von ${show(at)} ist nicht gesichert. Möglich ist: ${hint}.`);
}

export interface Drop { lines: string[]; fulls: string[]; /** je Linie: alles vor diesem Stück */ wal: { dir: string; before: string }[] }
/** Was weg darf. Jeder Augenblick der letzten `days` Tage bleibt erreichbar, und die jüngste Vollsicherung bleibt immer. */
export function planDrop(lines: readonly Line[], now: Date, days: number): Drop {
  const limit = new Date(now.getTime() - days * 86_400_000).toISOString(), out: Drop = { lines: [], fulls: [], wal: [] }, newest = lines.findLast(l => l.fulls.length);
  for (const line of lines) {
    if (line.closed && line !== newest && (line.until ?? line.startedAt) < limit) { out.lines.push(line.dir); continue; }
    const first = Math.max(0, line.fulls.findLastIndex(f => f.finishedAt <= limit));
    for (const f of line.fulls.slice(0, first)) out.fulls.push(f.dir);
    const kept = line.fulls[first];
    if (kept) out.wal.push({ dir: join(line.dir, 'wal'), before: kept.firstWal });
  }
  return out;
}
