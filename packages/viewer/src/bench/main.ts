// 3D-Testseite: misst den Zeichenweg des Prototyps und jede Maßnahme des neuen Viewers auf dem Rechner des Betrachters.
import { Governor, LADDER } from '../engine/governor.ts';
import { summarize } from '../engine/stats.ts';
import type { FrameInfo } from '../engine/engine.ts';
import { fullLight } from './full-light.ts';
import { PrototypeRig } from './prototype-rig.ts';
import { ViewerRig } from './viewer-rig.ts';

declare const __STAND__: string;
const $ = <E extends HTMLElement = HTMLElement>(id: string): E => document.getElementById(id) as E;
const num = (x: number, d = 0): string => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const el = (tag: string, cls = '', text = ''): HTMLElement => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const frame = (): Promise<number> => new Promise(r => requestAnimationFrame(r));
const wait = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

/** Welche Maßnahmen gerade gelten. */
interface Setup { parts: number; indexed: boolean; bundle: boolean; levels: boolean; hide: boolean; simple: boolean; fewer: boolean; auto: boolean; still?: boolean }
interface Result { name: string; note: string; setup: Setup; fps: number; p95: number; work: number; gpu?: number; info: FrameInfo; level?: number; group: 'steps' | 'single' | 'final' }
const BASE: Setup = { parts: 10000, indexed: false, bundle: false, levels: false, hide: false, simple: false, fewer: false, auto: false };
const NEW: Setup = { ...BASE, indexed: true, bundle: true, levels: true, hide: true, simple: true, auto: true };
const PLAN: { name: string; note: string; group: Result['group']; setup: Setup; seconds: number }[] = [
  { name: 'Wie im Prototyp', note: 'jedes Teil einzeln, volle Feinheit', group: 'steps', setup: BASE, seconds: 4 },
  { name: 'Gemeinsame Eckpunkte', note: 'jede Ecke nur einmal rechnen', group: 'steps', setup: { ...BASE, indexed: true }, seconds: 2.4 },
  { name: 'Teile bündeln', note: 'wenige große statt 10.000 kleiner Zeichenbefehle', group: 'steps', setup: { ...BASE, indexed: true, bundle: true }, seconds: 2.4 },
  { name: 'Detailstufen', note: 'höchstens 2 Bildpunkte Abweichung', group: 'steps', setup: { ...BASE, indexed: true, bundle: true, levels: true }, seconds: 2.4 },
  { name: 'Verdecktes weglassen', note: 'nur solange sich das Modell bewegt', group: 'steps', setup: { ...BASE, indexed: true, bundle: true, levels: true, hide: true }, seconds: 2.4 },
  { name: 'Einfaches Licht', note: 'vorberechnetes Studiolicht', group: 'steps', setup: { ...BASE, indexed: true, bundle: true, levels: true, hide: true, simple: true }, seconds: 2.4 },
  { name: 'Weniger Bildpunkte', note: '70 % Auflösung in Bewegung', group: 'steps', setup: { ...BASE, indexed: true, bundle: true, levels: true, hide: true, simple: true, fewer: true }, seconds: 2.4 },
  { name: 'Prototyp, nur einfaches Licht', note: '', group: 'single', setup: { ...BASE, simple: true }, seconds: 2 },
  { name: 'Prototyp, nur 70 % Auflösung', note: '', group: 'single', setup: { ...BASE, fewer: true }, seconds: 2 },
  { name: 'Neuer Viewer mit Regler', note: '10.000 Bauteile', group: 'final', setup: NEW, seconds: 5 },
  { name: 'Reserve mit 50.000 Bauteilen', note: 'neuer Viewer mit Regler', group: 'final', setup: { ...NEW, parts: 50000 }, seconds: 4 },
];
const OPTIONS: [keyof Setup, string, string][] = [
  ['indexed', 'Gemeinsame Eckpunkte', 'jede Ecke nur einmal rechnen'], ['bundle', 'Teile bündeln', 'wenige große Zeichenbefehle'], ['levels', 'Detailstufen', 'kleine Teile vereinfacht'],
  ['hide', 'Verdecktes weglassen', 'was von außen nicht zu sehen ist'], ['simple', 'Einfaches Licht', 'vorberechnetes Studiolicht'], ['fewer', 'Weniger Bildpunkte', '70 % Auflösung'], ['auto', 'Regler', 'hält 60 Bilder je Sekunde'],
];

let viewer: ViewerRig | null = null, prototype: PrototypeRig | null = null, governor = new Governor(), measuring = false, stop = false, live = 0;
let setup: Setup = { ...NEW }, turning = true;
const results: Result[] = [];

const background = (): [number, number, number] => { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(getComputedStyle($('stage')).backgroundColor); return m ? [+m[1]! / 255, +m[2]! / 255, +m[3]! / 255] : [.92, .92, .9]; };
const say = (text: string | null): void => { $('note').hidden = !text; $('note').textContent = text ?? ''; };

/** Baut auf, was ein Messschritt braucht, und zeigt den passenden Bildbereich. */
async function ready(s: Setup, complete: boolean): Promise<void> {
  viewer ??= new ViewerRig($<HTMLCanvasElement>('new'));
  if (!s.bundle || (!s.simple && !viewer.full)) {
    prototype ??= new PrototypeRig($<HTMLCanvasElement>('old'));
    viewer.full ??= fullLight(prototype.environment());
  }
  if (s.bundle) {
    await viewer.prepare(p => say(`Testteile werden aufbereitet, ${num(p * 100)} %`));
    viewer.arrange(s.parts);
    if (complete && s.hide && !s.still && !viewer.engine.occlusion!.ready) await viewer.occlude(p => say(`Verdeckte Teile werden gesucht, ${num(p * 100)} %`));
  } else await prototype!.build(s.parts, s.indexed, p => say(`Prototyp wird aufgebaut, ${num(p * 100)} %`));
  $('new').hidden = !s.bundle; $('old').hidden = s.bundle;
  say(null);
}
function draw(s: Setup, angle: number): FrameInfo {
  if (!s.bundle) return prototype!.render(angle, { indexed: s.indexed, simple: s.simple, scale: s.fewer ? .7 : 1 });
  const q = s.auto ? governor.quality : LADDER[0]!;
  return viewer!.render(angle, { scale: s.still ? 1 : s.auto ? q.scale : s.fewer ? .7 : 1, maxError: s.levels ? (s.still ? 1 : s.auto ? q.maxError : 2) : 0, minSize: s.hide && !s.still ? (s.auto ? q.minSize : 2) : 0, occlusion: s.hide && !s.still, simple: s.simple }, background());
}
const finish = (s: Setup): void => (s.bundle ? viewer!.finish() : prototype!.finish());
const SWEEP = 1.6;                                     // Kamerafahrt des Prototyps: 4 s mit 0,4 rad je Sekunde

async function measure(s: Setup, seconds: number): Promise<Omit<Result, 'name' | 'note' | 'group'> | null> {
  governor = new Governor(60); let hidden = document.hidden;
  const watch = (): void => { hidden = true; }; document.addEventListener('visibilitychange', watch, { once: true });
  let t0 = await frame(), t = t0, last = t0, info = draw(s, 0);
  while (t - t0 < 350) { t = await frame(); info = draw(s, 0); last = t; }          // einschwingen
  t0 = t;
  const deltas: number[] = []; let triangles = 0, calls = 0, vertices = 0, gpu = 0, gpuCount = 0;
  while (t - t0 < seconds * 1000 && !stop) {
    t = await frame();
    const d = t - last; deltas.push(d); last = t;
    if (s.auto) governor.frame(d, viewer!.timer.latest);
    info = draw(s, (t - t0) / (seconds * 1000) * SWEEP);
    triangles += info.triangles; calls += info.drawCalls; vertices += info.vertices;
    const g = s.bundle ? viewer!.timer.latest : undefined; if (g !== undefined) { gpu += g; gpuCount++; }
  }
  document.removeEventListener('visibilitychange', watch);
  if (hidden) return null;
  // Was noch in der Grafikkarte wartet, zählt mit: Sonst sähe ein sehr langsamer Rechner zu schnell aus.
  const waiting = performance.now(); finish(s); if (performance.now() - waiting > 100) deltas.push(performance.now() - waiting);
  // Dieselbe Fahrt ohne Bildschirmtakt: Wie lange dauert ein Bild wirklich?
  const w0 = performance.now(); let n = 0;
  while (n < 4 || (performance.now() - w0 < 450 && n < 200)) { draw(s, (n % 16) / 16 * SWEEP); finish(s); n++; }
  const work = (performance.now() - w0) / n, count = Math.max(1, deltas.length), out: Omit<Result, 'name' | 'note' | 'group'> = { setup: s, ...summarize(deltas), work, info: { ...info, triangles: Math.round(triangles / count), drawCalls: Math.round(calls / count), vertices: Math.round(vertices / count) } };
  if (gpuCount) out.gpu = gpu / gpuCount;
  if (s.auto) out.level = governor.level;
  return out;
}

let display = 0;
/** Takt des Bildschirms: leere Bilder zählen. */
async function measureDisplay(): Promise<number> {
  const d: number[] = []; let last = await frame();
  for (let i = 0; i < 40; i++) { const t = await frame(); d.push(t - last); last = t; }
  d.sort((a, b) => a - b);
  return 1000 / d[20]!;
}

async function run(): Promise<void> {
  if (measuring) { stop = true; return; }
  measuring = true; stop = false; cancelAnimationFrame(live); results.length = 0;
  $('run').textContent = 'Abbrechen'; $('run').classList.remove('pri'); $('report').hidden = true; $<HTMLFieldSetElement>('options').disabled = true; $('verdict').textContent = ''; $('progress').hidden = false;
  show();
  try {
    display = await measureDisplay();
    for (const [i, step] of PLAN.entries()) {
      $('progress').textContent = `Schritt ${i + 1} von ${PLAN.length}: ${step.name}`;
      await ready(step.setup, true); await wait(60);
      if (stop) break;
      let r = await measure(step.setup, step.seconds);
      // War das Fenster zwischendurch verdeckt, zählt der Schritt nicht.
      for (let again = 0; r === null && again < 5 && !stop; again++) { $('progress').textContent = `${step.name}: Fenster war verdeckt, der Schritt läuft noch einmal`; r = await measure(step.setup, step.seconds); }
      if (stop) break;
      if (!r) throw new Error('Das Fenster war immer wieder verdeckt.');
      results.push({ name: step.name, note: step.note, group: step.group, ...r }); show();
    }
    if (!stop) {
      const s: Setup = { ...NEW, auto: false, still: true }; await ready(s, true);
      const w0 = performance.now(); for (let k = 0; k < 6; k++) { draw(s, k * .2); finish(s); }
      const work = (performance.now() - w0) / 6; results.push({ name: 'Standbild in voller Güte', note: '', group: 'single', setup: s, fps: 0, p95: 0, work, info: draw(s, 0) });
      await conclude();
    }
  } catch (e) { say('Der Test konnte nicht laufen: ' + (e instanceof Error ? e.message : String(e))); $('verdict').textContent = 'Der Messlauf ist gescheitert.'; }
  if (stop) $('verdict').textContent = 'Abgebrochen.';
  prototype?.clear();
  measuring = false; $('progress').hidden = true; $('run').textContent = 'Noch einmal messen'; $('run').classList.add('pri'); $<HTMLFieldSetElement>('options').disabled = false;
  if (!$('note').hidden) return;
  setup = { ...NEW }; options(); void play();
}

/** Balken je Schritt, Ziel 60 als Linie. */
function show(): void {
  const list = $('steps'), top = 75;
  list.replaceChildren(...PLAN.filter(p => p.group !== 'single').map(p => {
    const r = results.find(x => x.name === p.name), row = el('li', r ? '' : 'todo'), bar = el('div', 'bar'), fill = el('i');
    fill.style.width = `${Math.min(100, (r?.fps ?? 0) / top * 100)}%`; if (r) fill.className = r.fps >= 57 ? 'good' : 'low';
    bar.append(fill, el('b'));
    row.append(el('span', 'name', p.name), el('span', 'value', r ? num(r.fps) : '–'), el('small', '', r ? `${p.note}, ${num(r.work, 1)} ms Arbeit je Bild` : p.note), bar);
    return row;
  }));
}
function environment(): Record<string, string | number> {
  const c = $<HTMLCanvasElement>('new'), n = navigator as Navigator & { deviceMemory?: number };
  return { grafik: viewer?.gpu ?? '?', browser: n.userAgent, kerne: n.hardwareConcurrency, speicher: n.deviceMemory ?? 0, breite: c.width, hoehe: c.height, faktor: devicePixelRatio, schirm: `${screen.width}×${screen.height}`, takt: Math.round(display * 10) / 10 };
}
const browserName = (ua: string): string => (/Edg\/([\d.]+)/.exec(ua) ?? /Claude\/([\d.]+)/.exec(ua) ?? /Chrome\/([\d.]+)/.exec(ua) ?? /Version\/([\d.]+).*Safari/.exec(ua) ?? /Firefox\/([\d.]+)/.exec(ua) ?? [ua])[0]!.split('.')[0]!.replace(/ .*$/, '').replace('Version', 'Safari').replace('Edg/', 'Edge/').replace('/', ' ');
function text(): string {
  const e = environment(), line = (r: Result): string => `${r.name.padEnd(30)}${r.fps ? num(r.fps, 1).padStart(6) : '     –'}${r.p95 ? num(r.p95, 1).padStart(8) : '       –'}${num(r.work, 1).padStart(8)}${(r.gpu === undefined ? '–' : num(r.gpu, 1)).padStart(8)}${num(r.info.drawCalls).padStart(9)}${num(r.info.triangles / 1e6, 1).padStart(8)}${r.level === undefined ? '' : `   Regler: ${num(LADDER[r.level]!.scale * 100)} % Auflösung, ${LADDER[r.level]!.maxError} Bildpunkte`}`;
  return [`3D-Testseite, Stand ${__STAND__}, gemessen ${new Date().toLocaleString('de-DE')}`, `Grafik: ${e.grafik}`, `Browser: ${browserName(String(e.browser))}, ${/Mac/.test(String(e.browser)) ? 'macOS' : /Windows/.test(String(e.browser)) ? 'Windows' : 'anderes System'}, ${e.kerne} Kerne`, `Bild: ${e.breite} × ${e.hoehe} Bildpunkte (Faktor ${num(Number(e.faktor), 2)}), Bildschirm ${e.schirm}, Takt ${num(display)} Hz`, '',
    `${''.padEnd(30)}${'Bild/s'.padStart(6)}${'95 % ms'.padStart(8)}${'Arbeit'.padStart(8)}${'GPU'.padStart(8)}${'Befehle'.padStart(9)}${'Mio. △'.padStart(8)}`, ...results.map(line)].join('\n');
}
async function conclude(): Promise<void> {
  const first = results[0]!, last = results.find(r => r.group === 'final')!, good = last.fps >= 57;
  $('verdict').textContent = display < 50 ? `Dein Browser begrenzt gerade auf ${num(display)} Bilder je Sekunde, vielleicht durch den Stromsparmodus. Schalte ihn aus und miss noch einmal.` : good ? `Ziel erreicht: ${num(last.fps)} statt ${num(first.fps)} Bilder je Sekunde.` : `Noch nicht am Ziel: ${num(last.fps)} statt ${num(first.fps)} Bilder je Sekunde.`;
  $('verdict').className = good && display >= 50 ? 'good' : '';
  $<HTMLTextAreaElement>('text').value = text(); $('report').hidden = false; $('verdict').scrollIntoView({ block: 'nearest' });
  $('saved').textContent = '';
  try {
    const claude = (window as unknown as { claude?: { use(name: string): Promise<{ doc(path: string): { set(value: unknown): Promise<void> } } | null> } }).claude, db = await Promise.race([claude?.use('db') ?? null, wait(8000).then(() => null)]);
    if (db) { await db.doc(`results/${new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)}`).set({ stand: __STAND__, umgebung: environment(), ergebnisse: results.map(r => ({ name: r.name, fps: r.fps, p95: r.p95, work: r.work, gpu: r.gpu ?? null, level: r.level ?? null, info: { ...r.info } })), text: text() }); $('saved').textContent = 'Der Bericht ist auch hier gespeichert. Claude kann ihn direkt lesen.'; }
  } catch { /* ohne Speicher bleibt der Knopf zum Kopieren */ }
}

// ---------- Selbst ausprobieren ----------
function options(): void {
  $('choices').replaceChildren(...OPTIONS.map(([key, name, note]) => {
    const label = el('label'), box = document.createElement('input'), body = el('span');
    box.type = 'checkbox'; box.id = `o-${key}`; box.checked = !!setup[key];
    box.disabled = (['levels', 'hide', 'auto'].includes(key) && !setup.bundle) || (key === 'fewer' && setup.auto) || (key === 'indexed' && setup.bundle);
    box.onchange = () => { setup = { ...setup, [key]: box.checked }; if (key === 'bundle' && box.checked) setup.indexed = true; if (!setup.bundle) setup = { ...setup, levels: false, hide: false, auto: false }; if (setup.auto) setup.fewer = false; options(); void play(); };
    body.append(el('b', '', name), el('small', '', note)); label.append(box, body); label.classList.toggle('off', box.disabled);
    return label;
  }));
}
let playing = 0;
async function play(): Promise<void> {
  const mine = ++playing; cancelAnimationFrame(live);
  const s: Setup = { ...setup, parts: Number($<HTMLSelectElement>('count').value) };
  try { await ready(s, false); } catch (e) { say('3D ist hier nicht verfügbar: ' + (e instanceof Error ? e.message : String(e))); return; }
  if (mine !== playing || measuring) return;
  governor = new Governor(60); let last = 0, shown = 0, angle = Number($('stage').dataset.angle ?? 0), deltas: number[] = [];
  const loop = (t: number): void => {
    if (mine !== playing || measuring) return;
    const d = last ? t - last : 0; last = t;
    if (turning) { angle += Math.min(d, 50) / 2500; if (d) deltas.push(d); if (s.auto) governor.frame(d, viewer!.timer.latest); }
    if (s.bundle && s.hide) viewer!.engine.occlusion!.step(2);                       // läuft nebenher, bis dahin wird alles gezeichnet
    const info = draw(turning ? s : { ...s, still: true }, angle); $('stage').dataset.angle = String(angle);
    if (t - shown > 500) {
      const { fps } = summarize(deltas); shown = t; deltas = [];
      $('live').textContent = turning ? `${num(fps)} Bilder/s · ${num(info.drawCalls)} Zeichenbefehle · ${num(info.triangles / 1e6, 1)} Mio. Dreiecke${s.auto ? ` · ${num(governor.quality.scale * 100)} % Auflösung` : ''}` : `Standbild in voller Güte · ${num(info.drawCalls)} Zeichenbefehle · ${num(info.triangles / 1e6, 1)} Mio. Dreiecke`;
    }
    if (turning) live = requestAnimationFrame(loop);
  };
  live = requestAnimationFrame(loop);
}

$('run').onclick = () => void run();
$('count').onchange = () => void play();
$('turn').onclick = () => { turning = !turning; $('turn').textContent = turning ? 'Anhalten' : 'Weiterdrehen'; void play(); };
$('copy').onclick = async () => { const t = $<HTMLTextAreaElement>('text'); try { await navigator.clipboard.writeText(t.value); } catch { $<HTMLDetailsElement>('details').open = true; t.select(); document.execCommand('copy'); } $('copy').textContent = 'Kopiert'; setTimeout(() => $('copy').textContent = 'Bericht kopieren', 2500); };
addEventListener('resize', () => { if (!turning && !measuring) void play(); });
options(); show(); void play();
(window as unknown as { __bench: unknown }).__bench = { run, results, get viewer() { return viewer; }, PLAN };
