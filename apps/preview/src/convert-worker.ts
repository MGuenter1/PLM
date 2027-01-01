// Liest genau eine 3D-Datei und endet danach. occt-import-js (LGPL-2.1) liegt unverändert als eigene Datei daneben und wird nur für STEP und IGES geladen.
import { asUtf8, FileError, fileErrors, finish, readMesh, readSimpleCad, sha256, titleOf, type SimpleResult } from '@plm/convert';
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url';
import type { Message, Task } from './convert.ts';

const scope = self as unknown as Worker, say = (m: Message, transfer: Transferable[] = []) => scope.postMessage(m, transfer);
// Kreisbögen in Schritten von höchstens 0,1 rad: damit stimmt das Volumen auf etwa 0,2 %
const QUALITY = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: .001, angularDeflection: .1 };
let answer: (known: string[]) => void = () => {};

async function run({ name, format, bytes: given, unit }: Task): Promise<void> {
  const bytes = format === 'step' ? asUtf8(given) : given;
  say({ progress: .05, step: 'read' });
  let raw;
  if (format === 'step' || format === 'iges') {
    const { default: load } = await import('occt-import-js') as unknown as { default: (o: object) => Promise<{ ReadStepFile(b: Uint8Array, o: object): SimpleResult; ReadIgesFile(b: Uint8Array, o: object): SimpleResult }> };
    const occt = await load({ locateFile: () => new URL(wasmUrl, import.meta.url).href, print: () => {}, printErr: () => {} });
    raw = readSimpleCad(format === 'step' ? occt.ReadStepFile(bytes, QUALITY) : occt.ReadIgesFile(bytes, QUALITY), bytes, format, titleOf(name));
  } else raw = await readMesh({ name, format, bytes }, unit);
  say({ progress: .5, step: 'prepare' });
  const blobs: [string, Uint8Array<ArrayBuffer>][] = [];
  const result = await finish(raw, {
    known: hashes => new Promise(done => { answer = known => done(new Set(known)); say({ hashes }); }),
    save: async data => { const own = new Uint8Array(data), sha = await sha256(own); blobs.push([sha, own]); return sha; },
    progress: (share, step) => say({ progress: .5 + share * .45, step }),
  });
  say({ result, blobs }, [...new Set(blobs.map(b => b[1].buffer))]);
}
scope.onmessage = ({ data }: MessageEvent<Task | string[]>) => {
  if (Array.isArray(data)) { answer(data); return; }
  run(data).catch((error: unknown) => {
    const known = error instanceof FileError ? error : error instanceof RangeError || /memory|allocation/i.test(String(error)) ? fileErrors.tooLarge() : null;
    if (!known) console.error(error);
    const { text, code } = known ?? fileErrors.unreadable(data.format.toUpperCase());
    say({ error: text, code });
  });
};
