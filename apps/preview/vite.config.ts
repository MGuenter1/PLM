import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';

const pglite = dirname(fileURLToPath(import.meta.resolve('@electric-sql/pglite')));

/**
 * Der Artifact-Dienst lehnt `.data` und `.tar.gz` ab (HTTP 415). Deshalb stehen beide als Base64 in eigenen JavaScript-Dateien.
 * Die Fassungen, auf die PGlite selbst verweist, werden nicht mit ausgeliefert, weil der Worker alles übergibt.
 */
function databaseFiles(): Plugin {
  const parts: Record<string, () => string> = {
    'virtual:pglite-data': () => `export const data = "${gzipSync(readFileSync(join(pglite, 'pglite.data')), { level: 9 }).toString('base64')}"`,
    'virtual:pg-trgm': () => `export const trgm = "${readFileSync(join(pglite, 'pg_trgm.tar.gz')).toString('base64')}"`,
  };
  return {
    name: 'plm-datenbank', enforce: 'pre',
    resolveId: id => id in parts ? `\0${id}` : /^@electric-sql\/pglite\/\w+\.wasm\?url$/.test(id) ? `${join(pglite, id.split('/').at(-1)!)}` : null,
    load: id => parts[id.slice(1)]?.() ?? null,
    generateBundle(_, bundle) { for (const name of Object.keys(bundle)) if (name.endsWith('.data')) delete bundle[name]; },
  };
}

/** occt-import-js und OpenCASCADE stehen unter LGPL-2.1, ihre Lizenztexte gehören dazu. */
function licenseTexts(): Plugin {
  const folder = dirname(fileURLToPath(import.meta.resolve('occt-import-js')));
  return { name: 'plm-lizenzen', generateBundle() { for (const name of ['license.occt-import-js.txt', 'license.occt.txt']) this.emitFile({ type: 'asset', fileName: `lizenzen/${name}`, source: readFileSync(join(folder, name), 'utf8') }); } };
}

export default defineConfig({
  root: import.meta.dirname,
  base: './',   // läuft in jedem Ordner und ohne fremde Adressen
  plugins: [databaseFiles(), licenseTexts()],
  worker: { format: 'es', plugins: () => [databaseFiles()] },
  build: { target: 'es2024', assetsInlineLimit: 0, modulePreload: { polyfill: false }, chunkSizeWarningLimit: 4000, rolldownOptions: { onwarn: (warning, show) => { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') show(warning); } } },
});
