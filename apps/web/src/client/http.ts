import { routes, type Client, type LiveEvent, type RouteName } from '@plm/contracts';
import { ClientError, isProblem, offline } from './error.ts';
import { uploadInParts } from './upload.ts';

export interface HttpOptions { /** leer = derselbe Server wie die Seite */ base?: string; fetch?: typeof fetch; onSignedOut?: () => void }
const wait = (ms: number) => new Promise<void>(done => { setTimeout(done, ms); });

/** Umsetzung 1: ruft den Server über HTTP. */
export function createHttpClient({ base = '', fetch: send = (...a) => fetch(...a), onSignedOut }: HttpOptions = {}): Client {
  const request = async (path: string, init: RequestInit & { headers?: Record<string, string> }, tries: number): Promise<Response> => {
    for (let round = 1; ; round++) {
      let response: Response | undefined;
      try { response = await send(base + path, { credentials: 'same-origin', ...init }); }
      catch (error) { if (init.signal?.aborted) throw error; }
      if (response?.ok) return response;
      const text = response && await response.text(), body = text ? (() => { try { return JSON.parse(text) as unknown; } catch { return null; } })() : null;
      const problem = isProblem(body) ? body : offline(init.headers?.['x-request-id']);
      // Nur wenn der Server nicht antwortet: derselbe Aufruf mit derselben Kennung wird nie doppelt ausgeführt
      if (problem.code === 'unavailable' && !isProblem(body) && round < tries) { await wait(300 * 3 ** (round - 1)); continue; }
      if (problem.code === 'unauthenticated') onSignedOut?.();
      throw new ClientError(problem);
    }
  };
  const call = async (name: RouteName, input: object, { signal }: { signal?: AbortSignal } = {}): Promise<unknown> => {
    const route = routes[name], { body, ...rest } = input as Record<string, unknown> & { body?: unknown }, query = new URLSearchParams();
    const path = route.path.replace(/:(\w+)/g, (_, key: string) => { const v = rest[key]; delete rest[key]; return encodeURIComponent(String(v)); });
    for (const [key, v] of Object.entries(rest)) if (v !== undefined) query.set(key, String(v));
    const get = route.method === 'GET', suffix = query.size ? `?${query}` : '';
    const response = await request(path + suffix, { method: route.method, headers: get ? {} : { 'content-type': 'application/json', 'x-request-id': crypto.randomUUID() }, ...(!get && { body: JSON.stringify(body ?? {}) }), ...(signal && { signal }) }, 3);
    return response.json();
  };
  const client: Client = {
    call: call as Client['call'],
    upload: (file, name, onProgress) => uploadInParts(client.call, async (upload, nr, data) => { await request(`/api/uploads/${encodeURIComponent(upload)}/${nr}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: data }, 4); }, file, name, onProgress),
    fileUrl: sha256 => `${base}/api/files/${sha256}`,
    live(onEvent) {
      const stop = new AbortController();
      void (async () => {
        for (let round = 0, first = true; !stop.signal.aborted; round++) {
          try {
            const response = await send(`${base}/api/events`, { credentials: 'same-origin', signal: stop.signal, headers: { accept: 'text/event-stream' } });
            if (response.status === 401) { onSignedOut?.(); return; }
            if (!response.ok || !response.body) throw new Error(String(response.status));
            // Während der Unterbrechung kann sich alles geändert haben
            if (!first) onEvent({ type: 'resync' });
            first = false; round = 0;
            let rest = '';
            for (const reader = response.body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader(); ;) {
              const { value, done } = await reader.read();
              if (done) break;
              const blocks = (rest + value).split('\n\n');
              rest = blocks.pop()!;
              for (const block of blocks) for (const line of block.split('\n')) if (line.startsWith('data: ')) onEvent(JSON.parse(line.slice(6)) as LiveEvent);
            }
          } catch { /* unten erneut versuchen */ }
          if (!stop.signal.aborted) await wait(Math.min(15_000, 500 * 2 ** round) * (.7 + Math.random() * .6));
        }
      })();
      return () => stop.abort();
    },
  };
  return client;
}
