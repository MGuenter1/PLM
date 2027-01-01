// Liste aller Bausteine Dritter und Prüfung auf bekannte Schwachstellen.
//   npm run bausteine               schreibt docs/bausteine.md neu
//   npm run bausteine -- --pruefen  Liste aktuell? Schwachstellen bekannt? Läuft in der CI bei jeder Änderung und einmal in der Woche.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const FILE = 'docs/bausteine.md', checking = process.argv.includes('--pruefen');
/** Bekannt und für uns ohne Folgen. Kennung → Begründung. Jede Ausnahme gehört in die Pull Request, die sie einführt. */
const ACCEPTED: Record<string, string> = {};

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { version?: string; license?: string; link?: boolean; dev?: boolean; devOptional?: boolean }> };
const npm = new Map<string, [name: string, version: string, license: string]>();
for (const [path, p] of Object.entries(lock.packages)) {
  if (!path.includes('node_modules/') || p.link || p.dev || p.devOptional) continue;
  const name = path.slice(path.lastIndexOf('node_modules/') + 13), own = existsSync(`${path}/package.json`) ? (JSON.parse(readFileSync(`${path}/package.json`, 'utf8')) as { license?: unknown }).license : undefined;
  npm.set(`${name} ${p.version}`, [name, p.version!, p.license ?? (typeof own === 'string' ? own : 'siehe Paket')]);
}
interface Pypi { info: { license_expression?: string | null; license?: string | null; classifiers: string[] }; vulnerabilities: { id: string; aliases: string[]; summary?: string | null; details?: string; fixed_in: string[]; withdrawn?: string | null }[] }
const python = await Promise.all(readFileSync('deploy/umwandler.txt', 'utf8').split('\n').filter(l => /^[a-z]/i.test(l)).map(async line => {
  const [name, version] = line.trim().split('==') as [string, string], r = await fetch(`https://pypi.org/pypi/${name}/${version}/json`);
  if (!r.ok) throw new Error(`PyPI antwortet für ${name} mit ${r.status}`);
  const { info, vulnerabilities } = await r.json() as Pypi, short = info.license && info.license.length < 40 ? info.license : undefined;
  return { name, version, license: info.license_expression || short || info.classifiers.find(c => c.startsWith('License ::'))?.split(' :: ').at(-1) || 'siehe Paket', vulnerabilities: vulnerabilities.filter(v => !v.withdrawn) };
}));
const docker = readFileSync('deploy/Dockerfile', 'utf8'), images = [...docker.matchAll(/^ARG \w+=(\S+:\S+)$/gm)].map(m => m[1]!).concat([...readFileSync('deploy/compose.yaml', 'utf8').matchAll(/image: ((?!plm-)[a-z]+:\S+)$/gm)].map(m => m[1]!));
const table = (rows: readonly (readonly string[])[]) => rows.map(r => `| ${r.join(' | ')} |`).join('\n'), IMAGE: Record<string, [string, string]> = { node: ['Node.js, führt Server und Werkzeuge aus', 'MIT'], postgres: ['PostgreSQL, die Datenbank', 'PostgreSQL'], python: ['Python, führt OpenCASCADE aus', 'PSF-2.0'], caddy: ['Caddy, HTTPS vor dem Server', 'Apache-2.0'] };
const text = `# Bausteine Dritter

Erzeugt mit \`npm run bausteine\`, nicht von Hand ändern. Die CI prüft bei jeder Änderung und einmal in der Woche, ob die Liste stimmt und ob eine Schwachstelle bekannt ist (Quellen: npm und PyPI). Werkzeuge, die nur beim Entwickeln laufen, stehen nicht hier.

## Grundabbilder

Jedes enthält dazu Pakete von Debian. Sicherheitsupdates dafür holt \`./plm auffrischen\`.

| Abbild | Wofür | Lizenz |
| --- | --- | --- |
${table([...new Set(images)].sort().map(i => [`\`${i}\``, ...(IMAGE[i.split(':')[0]!] ?? ['', ''])]))}

## JavaScript

| Paket | Fassung | Lizenz |
| --- | --- | --- |
${table([...npm.values()].sort((a, b) => a[0] < b[0] ? -1 : 1))}

## Python, nur im Umwandler für 3D-Dateien

\`cadquery-ocp\` enthält OpenCASCADE 8.0.1 (LGPL-2.1 mit Ausnahme), unverändert und austauschbar.

| Paket | Fassung | Lizenz |
| --- | --- | --- |
${table(python.map(p => [p.name, p.version, p.license]))}
`;
if (!checking) { writeFileSync(FILE, text); console.log(`${FILE}: ${npm.size} Pakete von npm, ${python.length} von PyPI, ${new Set(images).size} Grundabbilder`); process.exit(0); }

const bad: string[] = [];
if (!existsSync(FILE) || readFileSync(FILE, 'utf8') !== text) bad.push(`${FILE} ist veraltet. Bitte npm run bausteine ausführen und mit einchecken.`);
const audit = spawnSync('npm', ['audit', '--omit=dev', '--json'], { encoding: 'utf8', maxBuffer: 2 ** 26 }), report = JSON.parse(audit.stdout || '{}') as { vulnerabilities?: Record<string, { via: (string | { url: string; title: string; severity: string })[] }> };
if (!report.vulnerabilities) bad.push(`npm audit hat nicht geantwortet: ${audit.stderr.slice(0, 300)}`);
for (const [name, v] of Object.entries(report.vulnerabilities ?? {})) for (const a of v.via) if (typeof a === 'object' && !(a.url.split('/').at(-1)! in ACCEPTED)) bad.push(`${name}: ${a.title} (${a.severity}) ${a.url}`);
for (const p of python) for (const v of p.vulnerabilities) if (![v.id, ...v.aliases].some(id => id in ACCEPTED)) bad.push(`${p.name} ${p.version}: ${v.id} ${v.summary ?? v.details?.slice(0, 120) ?? ''}, behoben in ${v.fixed_in.join(', ') || 'noch keiner Fassung'}`);
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
console.log(`Liste aktuell, keine bekannte Schwachstelle in ${npm.size + python.length} Paketen`);
