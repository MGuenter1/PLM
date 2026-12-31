// Umsetzung 2 des Zugangs: dieselbe Fachlogik im selben Browser. Seite und Worker reden über einen MessagePort.
import type { Client, LiveEvent, Output, RouteName } from '@plm/contracts';
import { toProblem, type App } from '@plm/core';
import { ClientError, isProblem, offline } from '@plm/web/client/error';
import { uploadInParts } from '@plm/web/client/upload';

export interface Person { id: number; name: string; roles: string[] }
export interface Hello { userId: number; users: Person[]; /** Adressen aller Dateien, die der Browser schon hat */ files: Record<string, string>; /** Daten bleiben nach dem Schließen erhalten */ kept: boolean }
type Ask = { id: number } & ({ call: RouteName; input: unknown; requestId: string } | { chunk: string; nr: number; data: ArrayBuffer } | { signIn: number } | { hello: true } | { reset: true });
type Answer = { id: number; ok: unknown } | { id: number; problem: unknown } | { event: LiveEvent } | { file: string; url: string };
/** Browser und Node haben beide MessagePort, aber mit verschiedenen Typen */
export interface Port { postMessage(message: unknown, transfer?: Transferable[]): void; addEventListener(type: 'message', run: (event: MessageEvent) => void): void; start?(): void }

export interface ServeOptions { app: App; port: Port; userId: number; users: Person[]; kept: boolean; files: () => Record<string, string>; /** meldet jede neue Datei */ onFile(run: (sha256: string, url: string) => void): void; reset(): Promise<void> }
/** Seite des Workers */
export function serve({ app, port, userId, users, kept, files, onFile, reset }: ServeOptions): void {
  const send = (answer: Answer) => port.postMessage(answer), listen = () => app.subscribe(userId, event => send({ event }));
  let off = listen();
  onFile((file, url) => send({ file, url }));
  const run = (ask: Ask): Promise<unknown> | unknown => {
    if ('call' in ask) return app.callRaw(ask.call, ask.input, { userId, requestId: ask.requestId });
    if ('chunk' in ask) return app.writeChunk(ask.chunk, ask.nr, new Uint8Array(ask.data), { userId });
    if ('signIn' in ask) { userId = ask.signIn; off(); off = listen(); return {}; }
    if ('reset' in ask) return reset();
    return { userId, users, files: files(), kept } satisfies Hello;
  };
  port.addEventListener('message', async event => {
    const ask = event.data as Ask;
    try { const ok = await run(ask); send({ id: ask.id, ok: ok ?? {} }); }
    catch (error) { send({ id: ask.id, problem: toProblem(error, 'requestId' in ask ? ask.requestId : String(ask.id)) }); }
  });
  port.start?.();
}

export interface LocalClient { client: Client; hello: Hello; signIn(userId: number): Promise<void>; reset(): Promise<void> }
/** Seite der Oberfläche */
export async function connect(port: Port): Promise<LocalClient> {
  const open = new Map<number, { done: (v: unknown) => void; fail: (e: unknown) => void }>(), listeners = new Set<(event: LiveEvent) => void>();
  let next = 0, files: Record<string, string> = {};
  port.addEventListener('message', event => {
    const answer = event.data as Answer;
    if ('event' in answer) { listeners.forEach(run => run(answer.event)); return; }
    if ('file' in answer) { files[answer.file] = answer.url; return; }
    const waiting = open.get(answer.id);
    open.delete(answer.id);
    if ('ok' in answer) waiting?.done(answer.ok); else waiting?.fail(new ClientError(isProblem(answer.problem) ? answer.problem : offline()));
  });
  port.start?.();
  const ask = (what: object, transfer: Transferable[] = []) => new Promise<unknown>((done, fail) => { const id = ++next; open.set(id, { done, fail }); port.postMessage({ id, ...what }, transfer); });
  const hello = await ask({ hello: true }) as Hello;
  files = { ...hello.files, ...files };
  const call = <N extends RouteName>(name: N, input: object, { signal }: { signal?: AbortSignal } = {}) => new Promise<Output<N>>((done, fail) => {
    if (signal?.aborted) { fail(signal.reason); return; }
    signal?.addEventListener('abort', () => fail(signal.reason), { once: true });
    ask({ call: name, input, requestId: crypto.randomUUID() }).then(v => done(v as Output<N>), fail);
  });
  const client: Client = {
    call,
    upload: (file, name, onProgress) => uploadInParts(client.call, async (chunk, nr, data) => { await ask({ chunk, nr, data }, [data]); }, file, name, onProgress),
    fileUrl: sha256 => files[sha256] ?? '',
    live(onEvent) { listeners.add(onEvent); return () => { listeners.delete(onEvent); }; },
  };
  return { client, hello, signIn: async id => { await ask({ signIn: id }); }, reset: async () => { await ask({ reset: true }); } };
}
