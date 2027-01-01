// Eigener, abgeschotteter Prozess für genau eine Datei. Spricht mit dem Dienst nur über Zeilen auf Ein- und Ausgabe und schreibt nur in seinen Ordner.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Worker } from 'node:worker_threads';
import { FileError, fileErrors, finish, fromExact, prepareGroup, readMesh, sha256, titleOf, type ExactModel, type PrepareGroup, type RawFile, type Step, type Unit } from '@plm/convert';

export interface Task { file: string; folder: string; name: string; format: string; unit?: Unit; cores: number; /** Python mit OpenCASCADE, leer = nicht vorhanden */ python: string; script: string }
export type Message = { progress: number; step: Step } | { hashes: string[] } | { done: true } | { error: { de: string; en: string }; code: FileError['code'] };
const task = JSON.parse(process.argv[2]!) as Task, say = (m: Message) => process.stdout.write(`${JSON.stringify(m)}\n`);
const answers = createInterface({ input: process.stdin })[Symbol.asyncIterator]();

/** Liest STEP oder IGES mit OpenCASCADE */
async function exact(): Promise<RawFile> {
  const kind = task.format === 'iges' ? 'IGES' : 'STEP';
  let problem = '';
  const code = await new Promise<number | null>((done, fail) => {
    const run = spawn(task.python, ['-I', task.script, task.file, task.folder, task.format, String(task.cores)], { stdio: ['ignore', 'pipe', 'inherit'] });
    run.on('error', fail); run.on('close', done);
    createInterface({ input: run.stdout }).on('line', line => { if (!line.startsWith('{')) return; const m = JSON.parse(line) as { progress?: number; step?: string; error?: string }; if (m.error) problem = m.error; else say({ progress: (m.progress ?? 0) * .6, step: m.step === 'mesh' ? 'mesh' : 'read' }); });
  });
  if (problem === 'empty') throw fileErrors.empty();
  if (problem === 'memory') throw fileErrors.tooLarge();
  if (problem) throw fileErrors.unreadable(kind);
  if (code !== 0) throw new FileError(`Die ${kind}-Datei enthält Flächen, an denen die Umwandlung scheitert. Bitte neu exportieren.`, `The ${kind} file contains surfaces that cannot be converted. Please export it again.`);
  const raw = fromExact(JSON.parse(readFileSync(join(task.folder, 'modell.json'), 'utf8')) as ExactModel, readFileSync(join(task.folder, 'netze.bin')));
  // Ohne eigenen Namen heißt das Modell wie die Datei
  const root = raw.models[raw.root]!;
  if (/^(Baugruppe|Ohne Namen|COMPOUND|SOLID|Open CASCADE STEP translator.*)$/i.test(root.name)) root.name = titleOf(task.name);
  return raw;
}

/** Verteilt Gruppen auf Rechenkerne. Kleine Dateien brauchen das nicht. */
function pool(size: number): { prepare: PrepareGroup; close(): void } {
  const idle: Worker[] = [], waiting: ((w: Worker) => void)[] = [], all: Worker[] = [];
  const take = () => { const w = idle.pop(); if (w) return Promise.resolve(w); if (all.length < size) { const made = new Worker(new URL('./group-worker.ts', import.meta.url)); all.push(made); return Promise.resolve(made); } return new Promise<Worker>(done => waiting.push(done)); };
  const free = (w: Worker) => { const next = waiting.shift(); if (next) next(w); else idle.push(w); };
  return {
    prepare: async shapes => {
      const worker = await take();
      try {
        return await new Promise((done, fail) => {
          worker.once('error', fail);
          worker.once('message', (m: { prepared?: Awaited<ReturnType<PrepareGroup>>; error?: string }) => { worker.off('error', fail); if (m.prepared) done(m.prepared); else fail(new Error(m.error)); });
          worker.postMessage(shapes);
        });
      } finally { free(worker); }
    },
    close: () => { for (const w of all) void w.terminate(); },
  };
}

try {
  const raw = task.format === 'step' || task.format === 'iges' ? await exact() : await readMesh({ name: task.name, format: task.format, bytes: readFileSync(task.file) }, task.unit);
  say({ progress: .62, step: 'prepare' });
  const triangles = raw.shapes.reduce((n, s) => n + (s ? s.indices.length / 3 : 0), 0), workers = triangles > 150_000 && task.cores > 1 ? pool(task.cores) : null;
  const result = await finish(raw, {
    known: async hashes => { say({ hashes }); const line = await answers.next(); return new Set(line.done ? [] : (JSON.parse(line.value) as string[])); },
    save: async bytes => { const name = await sha256(bytes); writeFileSync(join(task.folder, `blob-${name}`), bytes); return name; },
    progress: (share, step) => { say({ progress: .62 + share * .33, step }); },
  }, workers?.prepare ?? prepareGroup, workers ? task.cores : 1);
  workers?.close();
  writeFileSync(join(task.folder, 'ergebnis.json'), JSON.stringify(result));
  process.stdout.write(`${JSON.stringify({ done: true } satisfies Message)}\n`, () => process.exit(0));
} catch (error) {
  const known = error instanceof FileError ? error : error instanceof RangeError || /Cannot create a string longer|allocation/i.test(String(error)) ? fileErrors.tooLarge() : null;
  if (!known) { console.error(error); process.exit(4); }
  process.stdout.write(`${JSON.stringify({ error: known.text, code: known.code } satisfies Message)}\n`, () => process.exit(3));
}
