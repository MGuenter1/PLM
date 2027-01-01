// Umwandlung einer 3D-Datei. Jede Datei bekommt einen eigenen Prozess ohne Netz und mit Grenzen, der Dienst selbst liest nie fremde Inhalte.
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { scenePicture } from '@plm/convert';
import { ProblemError, type FileStore } from '@plm/core';
import type { Converted, Converter } from '@plm/core/converted';
import type { Message, Task } from './child.ts';

export interface ConverterOptions {
  files: FileStore;
  /** Python mit OpenCASCADE. Ohne geht nur, was kein exaktes Lesen braucht. */
  python?: string | undefined;
  maxBytes?: number; timeoutMs?: number; memoryMb?: number; cores?: number;
  log?: (text: string) => void;
}
const here = (path: string) => new URL(path, import.meta.url).pathname;
/** Sucht ein Python mit OpenCASCADE: zuerst PLM_PYTHON, dann die üblichen Namen */
export function findPython(): string | undefined {
  for (const name of [process.env.PLM_PYTHON, 'python3', 'python'].filter(n => n !== undefined)) if (spawnSync(name, ['-I', '-c', 'import OCP.STEPCAFControl'], { stdio: 'ignore' }).status === 0) return name;
  return undefined;
}
const text = (de: string, en: string) => ({ text: { de, en } });

export function createConverter({ files, python, maxBytes = 2 * 1024 ** 3, timeoutMs = 15 * 60_000, memoryMb = 8192, cores = Math.min(4, availableParallelism()), log = () => {} }: ConverterOptions): Converter {
  return {
    picture: scenePicture,
    async convert(file, options) {
      const mb = (n: number) => (n / 1e6).toFixed(0), minutes = Math.max(1, Math.round(timeoutMs / 60_000));
      if (file.size > maxBytes) throw new ProblemError('too_large', text(`Die Datei ist mit ${mb(file.size)} MB zu groß für die Umwandlung, möglich sind ${mb(maxBytes)} MB. Bitte die Baugruppe in kleinere Dateien teilen.`, `At ${mb(file.size)} MB the file is too large to convert, the limit is ${mb(maxBytes)} MB. Please split the assembly into smaller files.`));
      if (!file.size) throw new ProblemError('validation', text('Die Datei ist leer.', 'The file is empty.'));
      if ((file.format === 'step' || file.format === 'iges') && !python) throw new ProblemError('validation', text('Auf diesem Server fehlt der Umwandler für STEP und IGES.', 'This server has no converter for STEP and IGES.'));
      const folder = await mkdtemp(join(tmpdir(), 'plm-3d-')), source = join(folder, `eingabe.${file.format}`);
      try {
        await pipeline(Readable.fromWeb(await files.get(file.sha256) as never), createWriteStream(source));
        const task: Task = { file: source, folder, name: file.name, format: file.format, cores, python: python ?? '', script: here('../python/occt.py'), ...(options.unit && { unit: options.unit }) };
        const node = [process.execPath, '--max-old-space-size=4096', '--disable-warning=ExperimentalWarning', here('./child.ts'), JSON.stringify(task)];
        const guarded = python && process.platform === 'linux' ? [python, '-I', here('../python/sandbox.py'), String(Math.ceil(timeoutMs / 1000) * cores), String(memoryMb), String(Math.ceil(maxBytes / 2 ** 20) * 4), ...node] : node;
        // Nur das Nötigste an Umgebung: keine Zugangsdaten des Dienstes
        const child = spawn(guarded[0]!, guarded.slice(1), { cwd: folder, detached: true, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: folder, TMPDIR: folder, LANG: 'C.UTF-8' } });
        let expired = false, problem: ProblemError | null = null, noise = '', done = false, chain: Promise<void> = Promise.resolve();
        const kill = () => { try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* schon beendet */ } };
        const timer = setTimeout(() => { expired = true; kill(); }, timeoutMs), abandon = (error: unknown) => { problem ??= error instanceof ProblemError ? error : new ProblemError('internal', { cause: error }); kill(); };
        child.stderr.on('data', (d: Buffer) => { noise = (noise + d.toString()).slice(-4000); });
        child.stdin.on('error', () => {});
        createInterface({ input: child.stdout }).on('line', line => {
          chain = chain.then(async () => {
            if (!line.startsWith('{')) return;
            const m = JSON.parse(line) as Message;
            if ('hashes' in m) child.stdin.write(`${JSON.stringify([...await options.known(m.hashes)])}\n`);
            else if ('progress' in m) await options.progress(m.progress, m.step);
            else if ('error' in m) problem = new ProblemError(m.code, { text: m.error });
            else done = true;
          }).catch(abandon);
        });
        const code = await new Promise<number | string | null>((end, fail) => { child.on('error', fail); child.on('close', (c, signal) => end(c ?? signal)); }).finally(() => clearTimeout(timer));
        await chain;
        kill();
        if (expired) throw new ProblemError('too_large', text(`Die Umwandlung hat länger als ${minutes} Minuten gedauert und wurde beendet. Bitte die Baugruppe in kleinere Dateien teilen.`, `The conversion took longer than ${minutes} minutes and was stopped. Please split the assembly into smaller files.`));
        if (problem) throw problem as ProblemError;
        if (!done) { log(`Umwandlung endete mit ${code}: ${noise}`); throw new ProblemError('validation', text('Die Datei ließ sich nicht umwandeln, der Vorgang ist abgebrochen. Vermutlich ist sie beschädigt oder zu groß. Bitte neu exportieren.', 'The file could not be converted, the process was aborted. It is probably damaged or too large. Please export it again.')); }
        const result = JSON.parse(await readFile(join(folder, 'ergebnis.json'), 'utf8')) as Converted, queue = (await readdir(folder)).filter(n => n.startsWith('blob-')), images = new Set(result.shapes.flatMap(s => s?.ready ? [s.ready.thumbnail] : []));
        // Erst jetzt in den Speicher: ein abgebrochener Lauf hinterlässt nichts
        await Promise.all(Array.from({ length: 8 }, async () => { for (let name = queue.pop(); name; name = queue.pop()) { const sha = name.slice(5), saved = await options.save(await readFile(join(folder, name)), images.has(sha) ? 'image/png' : 'model/gltf-binary'); if (saved !== sha) throw new Error('Ein Anzeigepaket kam beschädigt an'); } }));
        await options.progress(.98, 'save');
        return result;
      } finally { await rm(folder, { recursive: true, force: true }); }
    },
  };
}
