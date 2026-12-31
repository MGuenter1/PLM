import { readdirSync, readFileSync } from 'node:fs';
import type { Migration } from './migrate.ts';

/** Liest die Migrationen vom Datenträger. Die Vorschau bekommt dieselben Dateien beim Bauen eingebettet. */
export function readMigrations(dir = new URL('../migrations/', import.meta.url)): Migration[] {
  return readdirSync(dir).filter(name => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort().map(name => ({ id: name.slice(0, -4), sql: readFileSync(new URL(name, dir), 'utf8') }));
}
