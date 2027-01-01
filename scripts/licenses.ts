// Prüft, dass jede fremde Abhängigkeit eine erlaubte Lizenz hat. Läuft in der CI.
import { readFileSync } from 'node:fs';

const ALLOWED = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'MPL-2.0', 'PostgreSQL']);
/** Ausnahmen: Schriften, und der STEP-Leser der Vorschau. Er liegt unverändert und austauschbar als eigene Datei neben der Seite, der Server nutzt ihn nicht. */
const EXCEPTIONS: Record<string, string> = { 'occt-import-js': 'LGPL-2.1', '@fontsource-variable/figtree': 'OFL-1.1' };

const allowed = (text: string): boolean => {
  const plain = text.replace(/[()]/g, ' ').trim();
  if (/\sOR\s/.test(plain)) return plain.split(/\sOR\s/).some(allowed);
  return plain.split(/\sAND\s/).every(part => ALLOWED.has(part.trim()));
};
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { license?: string; link?: boolean }> };
const wrong: string[] = [];
let count = 0;
for (const [path, info] of Object.entries(lock.packages)) {
  if (!path.includes('node_modules/') || info.link) continue;
  count++;
  const name = path.slice(path.lastIndexOf('node_modules/') + 13);
  let license: unknown = info.license;
  try { const own = JSON.parse(readFileSync(`${path}/package.json`, 'utf8')) as { license?: unknown }; license ??= typeof own.license === 'object' ? (own.license as { type?: string } | null)?.type : own.license; } catch { /* nur für andere Betriebssysteme, hier nicht installiert */ }
  if (typeof license !== 'string' || !(allowed(license) || EXCEPTIONS[name] === license)) wrong.push(`${name}: ${String(license)}`);
}
if (wrong.length) { console.error(`Nicht erlaubte Lizenzen:\n  ${wrong.join('\n  ')}`); process.exit(1); }
console.log(`${count} Abhängigkeiten, alle mit erlaubter Lizenz`);
