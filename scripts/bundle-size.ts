// Prüft die Größe der Oberfläche beim Start: alles, was index.html sofort lädt, gzip-gepackt. 3D wird später nachgeladen und zählt nicht.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const LIMIT = 250_000, root = 'apps/web/dist', html = readFileSync(join(root, 'index.html'), 'utf8');
const files = [...html.matchAll(/(?:src|href)="\/?([^"]+\.(?:js|css))"/g)].map(m => m[1]!);
// Fest eingebundene weitere Teile gehören ebenfalls zum Start
for (const file of files) if (file.endsWith('.js')) for (const [, path] of readFileSync(join(root, file), 'utf8').matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) { const next = `assets/${path}`; if (!files.includes(next)) files.push(next); }
if (!files.length) throw new Error('Keine Dateien gefunden. Zuerst npm run build ausführen.');
const sizes = files.map(file => ({ file, bytes: gzipSync(readFileSync(join(root, file)), { level: 9 }).length })), total = sizes.reduce((sum, s) => sum + s.bytes, 0);
for (const s of sizes) console.log(`${(s.bytes / 1000).toFixed(1).padStart(7)} kB  ${s.file}`);
console.log(`${(total / 1000).toFixed(1).padStart(7)} kB  zusammen, erlaubt sind ${LIMIT / 1000} kB`);
if (total > LIMIT) { console.error('Die Oberfläche ist beim Start zu groß.'); process.exit(1); }
