/** Eine Ansicht: `path` nennt sie, `query` enthält Filter, Revision und Ähnliches. */
export interface Place { path: string[]; query: Record<string, string> }
export interface Router { get(): Place; href(place: Place): string; go(place: Place, replace?: boolean): void; subscribe(run: () => void): () => void }

/** Von Hand verstümmelte Adressen sollen nichts zum Absturz bringen. */
const plain = (text: string) => { try { return decodeURIComponent(text); } catch { return text; } };
const parse = (text: string): Place => { const [path = '', query = ''] = text.split('?', 2); return { path: path.split('/').filter(Boolean).map(plain), query: Object.fromEntries(new URLSearchParams(query)) }; };
const print = ({ path, query }: Place) => { const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== '')).toString(); return path.map(encodeURIComponent).join('/') + (q && `?${q}`); };

function create(read: () => string, href: (text: string) => string, event: 'popstate' | 'hashchange'): Router {
  const runs = new Set<() => void>();
  let last = '', place: Place = { path: [], query: {} };
  // Dieselbe Adresse liefert dasselbe Objekt, sonst zeichnet React endlos neu
  const get = () => { const text = read(); if (text !== last) { last = text; place = parse(text); } return place; };
  const tell = () => runs.forEach(run => run());
  return {
    get, href: p => href(print(p)),
    go(p, replace) { history[replace ? 'replaceState' : 'pushState'](null, '', href(print(p))); tell(); },
    subscribe(run) { if (!runs.size) addEventListener(event, tell); runs.add(run); return () => { runs.delete(run); if (!runs.size) removeEventListener(event, tell); }; },
  };
}
/** Auf dem Server: echte Adressen wie /bauteile/17?rev=4 */
export const pathRouter = (): Router => create(() => (location.pathname + location.search).slice(1), text => `/${text}`, 'popstate');

// In einem Artifact kommt nur ein einfaches #name durch: Buchstaben, Ziffern und Bindestriche. Alles andere steht hexadezimal dahinter.
const encode = (text: string) => /^[A-Za-z0-9/]*$/.test(text) ? text.replaceAll('/', '-') : `x-${Array.from(new TextEncoder().encode(text), b => b.toString(16).padStart(2, '0')).join('')}`;
const decode = (hash: string) => { const hex = /^x-((?:[0-9a-f]{2})*)$/.exec(hash)?.[1]; return hex === undefined ? hash.replaceAll('-', '/') : new TextDecoder().decode(Uint8Array.from(hex.match(/../g) ?? [], b => parseInt(b, 16))); };
export const hashRouter = (): Router => create(() => decode(location.hash.slice(1)), text => `#${encode(text)}`, 'hashchange');
export const forTest = { encode, decode, parse, print };
