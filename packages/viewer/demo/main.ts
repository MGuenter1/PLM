// Vorführung: das Beispielgetriebe oder eine kleine Lagerung mit bekannten Maßen, dazu ein Knopf je Funktion.
// Bildvergleiche steuern dieselbe Seite über "window.demo".
import type { Features, Scene } from '@plm/contracts';
import type { Measurement, Viewer } from '@plm/core/runtime';
import { createViewer } from '../src/index.ts';
import { at, drive, sample, type Item, type Sample } from './scene.ts';
import { plate, ring } from './solids.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T, dark = matchMedia('(prefers-color-scheme: dark)');
const viewer = createViewer($<HTMLCanvasElement>('view'), { theme: dark.matches ? 'dark' : 'light' });
dark.addEventListener('change', () => viewer.setTheme(dark.matches ? 'dark' : 'light'));

const log: { event: string; args: unknown[] }[] = [], measured: Measurement[] = [];
for (const event of ['select', 'hover', 'place', 'marker', 'progress'] as const) viewer.on(event, (...args: unknown[]) => { log.push({ event, args }); });
viewer.on('measure', m => { log.push({ event: 'measure', args: [m] }); measured.push(m); });
viewer.on('stats', s => { $('status').textContent = `${s.fps ? `${s.fps.toFixed(0)} Bilder/s · ` : ''}${s.drawCalls} Zeichenbefehle · ${s.triangles.toLocaleString('de')} Dreiecke`; });

let current: Sample | null = null;
const io = (s: Sample): { fetchPack(sha256: string): Promise<ArrayBuffer>; fetchFeatures(id: number): Promise<Features> } => ({ fetchPack: async k => s.packs.get(k)!.slice(0), fetchFeatures: async id => { const f = s.features.get(id); if (!f) throw new Error('Keine Merkmale vorhanden.'); return f; } });
async function show(s: Sample): Promise<void> {
  current = s;
  const { nodes } = s.scene, depth = nodes.parent.map(() => 0); nodes.parent.forEach((p, i) => { depth[i] = p < 0 ? 0 : depth[p]! + 1; });
  $('tree').replaceChildren(...nodes.name.map((name, i) => {
    const li = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.textContent = name; b.style.paddingLeft = `${12 + depth[i]! * 14}px`; b.dataset['node'] = String(i);
    b.onclick = () => viewer.select([i]); b.onmouseenter = () => viewer.highlight(i); b.onmouseleave = () => viewer.highlight(null); li.append(b); return li;
  }));
  await viewer.load(s.scene, io(s));
}
viewer.on('select', nodes => { for (const b of $('tree').querySelectorAll('button')) b.setAttribute('aria-pressed', String(nodes.includes(Number(b.dataset['node'])))); });

/** Vergleichsstand: Seitdem kam eine Schraube dazu, ein Abstandsring fiel weg, das Zahnrad wurde verschoben und ein Deckel dicker. */
async function older(): Promise<Scene> {
  const d = drive(), [, left, right, shaft] = d.root.children as [Item, Item, Item, Item], cover = left.children!.find(c => c.name === 'Deckel')!;
  right.children = right.children!.filter(c => c.name !== 'Schraube 2');
  shaft.children![1]!.at = at(0, 0, 14); shaft.children!.push({ name: 'Abstandsring', solid: 'abstandsring', color: '#b9bec6', at: at(0, 0, -40) });
  cover.solid = 'deckelAlt';
  const s = await sample(d.root, { ...d.solids, abstandsring: ring(10, 15, 14), deckelAlt: plate([[-30, -30], [30, -30], [30, 30], [-30, 30]], [{ x: 0, y: 0, r: 10.5 }], 3) }, { revision: 2 });
  for (const [k, v] of s.packs) current!.packs.set(k, v); for (const [k, v] of s.features) current!.features.set(k, v);
  return s.scene;
}
const selected = (): number[] => [...$('tree').querySelectorAll<HTMLElement>('[aria-pressed=true]')].map(b => Number(b.dataset['node']));
let cut = false, burst = 0, compared = false;
const tools: [string, (b: HTMLButtonElement) => void][] = [
  ['Alles zeigen', () => { viewer.show('all', true); viewer.isolate(null); viewer.fit(); }],
  ['Ausblenden', () => viewer.show(selected(), false)],
  ['Isolieren', () => viewer.isolate(selected().length ? selected() : null)],
  ['Schnitt', b => { cut = !cut; b.setAttribute('aria-pressed', String(cut)); viewer.section(cut ? [{ normal: [0, -1, 0], offset: 0 }] : []); }],
  ['Explosion', b => { burst = burst ? 0 : 1; b.setAttribute('aria-pressed', String(!!burst)); viewer.explode(burst); }],
  ['Vergleich', async b => { compared = !compared; b.setAttribute('aria-pressed', String(compared)); viewer.compare(compared ? await older() : null); }],
  ...([['Abstand', 'distance'], ['Winkel', 'angle'], ['Durchmesser', 'radius'], ['Kantenlänge', 'length']] as const).map(([label, mode]): [string, (b: HTMLButtonElement) => void] => [label, b => { const on = b.getAttribute('aria-pressed') !== 'true'; for (const x of $('tools').querySelectorAll('[data-measure]')) x.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-pressed', String(on)); viewer.measure(on ? mode : null); }]),
];
for (const [label, run] of tools) { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (['Abstand', 'Winkel', 'Durchmesser', 'Kantenlänge'].includes(label)) b.dataset['measure'] = ''; b.onclick = () => run(b); $('tools').append(b); }

const d = drive(), ready = sample(d.root, d.solids).then(show);
/** wartet, bis das Standbild fertig ist */
const settle = (): Promise<void> => (viewer as unknown as { settled(): Promise<void> }).settled();
declare global { interface Window { demo: { viewer: Viewer; ready: Promise<void>; log: typeof log; measured: Measurement[]; show: typeof show; sample: () => Sample | null; settle: typeof settle; older: typeof older } } }
window.demo = { viewer, ready, log, measured, show, sample: () => current, settle, older };
