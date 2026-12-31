// Konfiguration als Datei: vom Testsystem ins produktive System, als Sicherung oder als Vorlage. Läuft im Browser, der Server prüft den Inhalt beim Speichern des Entwurfs.
import { ProblemError } from '../problem.ts';
import type { Snapshot } from './snapshot.ts';

const FORMAT = 'plm-konfiguration', VERSION = 1, LISTS = ['units', 'lists', 'groups', 'attributes', 'classes', 'numberSchemes', 'revisionSchemes', 'states', 'transitions'] as const;
export interface ConfigFile { snapshot: Snapshot; /** Nummer des Stands im Herkunftssystem */ release: number; exportedAt: string }

export const exportConfig = (snapshot: Snapshot, release: number, now: Date): string => JSON.stringify({ format: FORMAT, version: VERSION, release, exportedAt: now.toISOString(), snapshot: Object.fromEntries(LISTS.map(k => [k, snapshot[k]])) }, null, 2) + '\n';

export function importConfig(text: string): ConfigFile {
  const bad = (de: string, en: string) => new ProblemError('validation', { text: { de, en } });
  let file: Partial<ConfigFile> & { format?: unknown; version?: unknown };
  try { file = JSON.parse(text.replace(/^\uFEFF/, '')) as typeof file; } catch { throw bad('Die Datei ist beschädigt oder keine Konfiguration.', 'The file is damaged or not a configuration.'); }
  if (typeof file !== 'object' || file === null || file.format !== FORMAT || typeof file.version !== 'number') throw bad('Das ist keine Konfiguration dieses Systems.', 'This is not a configuration of this system.');
  if (file.version > VERSION) throw bad('Die Datei stammt aus einer neueren Fassung des Systems. Bitte dieses System zuerst aktualisieren.', 'The file comes from a newer version of the system. Please update this system first.');
  const snapshot = file.snapshot as Partial<Snapshot> | undefined;
  if (!snapshot || LISTS.some(k => !Array.isArray(snapshot[k]))) throw bad('In der Datei fehlt ein Teil der Konfiguration.', 'A part of the configuration is missing in the file.');
  return { snapshot: snapshot as Snapshot, release: Number(file.release) || 0, exportedAt: String(file.exportedAt ?? '') };
}

/** Ergänzt einen Stand um den Inhalt einer Datei: Gleiche Schlüssel nehmen die Angaben aus der Datei, alles andere bleibt. Zum Ersetzen einfach den Stand aus der Datei speichern. */
export function mergeConfig(base: Snapshot, file: Snapshot): Snapshot {
  const join = <T>(a: T[], b: T[], key: (x: T) => string): T[] => { const own = new Map(b.map(x => [key(x), x])); return [...a.map(x => own.get(key(x)) ?? x), ...b.filter(x => !a.some(y => key(y) === key(x)))]; }, byKey = (x: { key: string }) => x.key;
  const items = new Map(base.lists.map(l => [l.key, l.items]));
  return {
    units: join(base.units, file.units, u => u.code), groups: join(base.groups, file.groups, byKey), attributes: join(base.attributes, file.attributes, byKey), classes: join(base.classes, file.classes, byKey),
    lists: join(base.lists, file.lists.map(l => ({ ...l, items: join(items.get(l.key) ?? [], l.items, byKey) })), byKey),
    numberSchemes: join(base.numberSchemes, file.numberSchemes, byKey), revisionSchemes: join(base.revisionSchemes, file.revisionSchemes, byKey), states: join(base.states, file.states, byKey), transitions: join(base.transitions, file.transitions, t => `${t.from} ${t.to}`),
  };
}
