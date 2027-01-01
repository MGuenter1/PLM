// Start der Vorschau: dieselbe Oberfläche, aber Datenbank und Fachlogik laufen in einem Worker im selben Browser.
import { startApp } from '@plm/web/app';
import { hashRouter } from '@plm/web/router';
import './boot.css';
import { connect, type Port } from './rpc.ts';

const text = document.getElementById('boot-text')!;
/** Kleine Merker. Manche Browser erlauben das in eingebetteten Seiten nicht, dann geht es ohne. */
const notes = { get(key: string) { try { return localStorage.getItem(`plm-${key}`); } catch { return null; } }, set(key: string, value: string) { try { localStorage.setItem(`plm-${key}`, value); } catch { /* geht auch ohne */ } } };

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), channel = new MessageChannel();
const ready = new Promise<void>((done, fail) => {
  worker.onmessage = ({ data }: MessageEvent<{ step?: string; ready?: true; failed?: string }>) => { if (data.step) text.textContent = data.step; if (data.ready) done(); if (data.failed) fail(new Error(data.failed)); };
  worker.onerror = event => fail(new Error(event.message || 'Der Hintergrunddienst ließ sich nicht laden.'));
});
// `?teile=20000` in der Adresse füllt die Vorschau zum Messen, e2e/tempo.spec.ts nutzt das
const wanted = Math.min(100_000, Number(new URLSearchParams(location.search).get('teile')) || 0);
worker.postMessage({ port: channel.port2, person: Number(notes.get('person')) || null, fresh: notes.get('neu') === '1', ...(wanted && { parts: wanted }) }, [channel.port2]);
try {
  await ready;
  notes.set('neu', '');
  const { client, hello, signIn } = await connect(channel.port1 as Port);
  startApp({
    client, router: hashRouter(),
    auth: { users: async () => hello.users, signIn: async id => { await signIn(id); notes.set('person', String(id)); } },
    preview: { kept: hello.kept, async reset() { notes.set('neu', '1'); history.replaceState(null, '', '#'); location.reload(); } },
  }, document.getElementById('root')!);
} catch (error) {
  text.textContent = `Die Vorschau startet in diesem Browser nicht. Bitte einen aktuellen Browser verwenden. (${error instanceof Error ? error.message : String(error)})`;
}
