// Misst den Arbeitsplatz Struktur im echten Browser am Server: Klick im Baum bis zur Markierung im 3D-Modell und umgekehrt bei 10.000 Einbauorten, dazu eine EBOM mit 50.000 Zeilen.
// Vorher: npm run build. Aufruf: node scripts/measure-structure.ts [Durchläufe] [klicks]
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import type { Viewer } from '@plm/core/runtime';
import { buildTemplates, startSystem } from '@plm/testdata/testing';
import { workbench, type Bench } from '@plm/testdata/workbench';
import { devAuth } from '../apps/server/src/auth.ts';
import { buildServer } from '../apps/server/src/server.ts';

const runs = Number(process.argv[2] ?? 20), web = fileURLToPath(new URL('../apps/web/dist', import.meta.url)), installed = '/opt/pw-browsers/chromium';
await buildTemplates();
let b: Bench | undefined;
const s = await startSystem({ checkOutput: false }, async db => {
  b = await workbench(db, w => {
    for (let i = 0; i < 1000; i++) w.part(`t${i}`);
    // 100 Baugruppen mit je 100 Einbauorten in einem Würfel, jede Zeile der EBOM mit Menge 1
    for (let g = 0; g < 100; g++) w.assembly(`g${g}`, { places: Array.from({ length: 100 }, (_, i) => ({ of: `t${(g * 37 + i) % 1000}`, at: [(i % 10) * 14, Math.floor(i / 10) * 14, 0] as [number, number, number] })), lines: Array.from({ length: 100 }, (_, i) => ({ part: `t${(g * 37 + i) % 1000}` })) });
    w.assembly('modell', { places: Array.from({ length: 100 }, (_, g) => ({ of: `g${g}`, at: [(g % 10) * 142, Math.floor(g / 10) * 142, (g % 7) * 8] as [number, number, number] })), lines: Array.from({ length: 100 }, (_, g) => ({ part: `g${g}` })) });
    w.assembly('tausend', { places: Array.from({ length: 10 }, (_, g) => ({ of: `g${g}`, at: [(g % 5) * 142, Math.floor(g / 5) * 142, 0] as [number, number, number] })), lines: Array.from({ length: 10 }, (_, g) => ({ part: `g${g}` })) });
    // 50.000 Zeilen ohne 3D-Modell: 500 Baugruppen mit je 99 Positionen
    for (let g = 0; g < 500; g++) w.assembly(`e${g}`, { model: false, lines: Array.from({ length: 99 }, (_, i) => ({ part: `t${(g * 13 + i) % 1000}` })) });
    w.assembly('liste', { model: false, lines: Array.from({ length: 500 }, (_, g) => ({ part: `e${g}` })) });
  }, 'M');
  // Echte Formen aus dem Getriebe: Schrauben, Lager, Passfedern
  const shapes = await db.query<{ id: number }>("select r.geometry_id as id from design_revision r join design d on d.id = r.design_id where d.number in ('M-100215', 'M-100212', 'M-100315', 'M-100213') and r.id = d.latest_revision_id and r.geometry_id is not null order by d.number");
  await db.query('update design_revision r set geometry_id = ($1::bigint[])[1 + r.id % $2] from design d where d.id = r.design_id and d.number like $3', [shapes.map(x => x.id), shapes.length, 'MM-t%']);
  await db.query('analyze');
});
const server = await buildServer({ app: s.app, db: s.db, files: s.files, auth: devAuth(s.db, undefined), web }), url = await server.listen({ port: 0, host: '127.0.0.1' });
const browser = await chromium.launch(existsSync(installed) ? { executablePath: installed } : {}), page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const show = (name: string, times: number[]) => { if (!times.length) return; const t = [...times].sort((x, y) => x - y), at = (p: number) => t[Math.min(t.length - 1, Math.ceil(t.length * p) - 1)]!.toFixed(0); console.log(`${name}: Mitte ${at(.5)} ms, 95 % unter ${at(.95)} ms (${t.length} Durchläufe)`); };
const rows = (p: Page) => p.getByRole('treegrid', { name: 'Struktur' });

page.setDefaultTimeout(40_000); page.on('pageerror', e => console.log('FEHLER', String(e)));
console.log('Bereit nach', Math.round(performance.now() / 1000), 's');
try {
  await page.goto(url);
  await page.getByRole('button', { name: /Alex Berger/ }).click();
  await page.getByRole('heading', { name: 'Übersicht' }).waitFor();

  // ----- 50.000 Zeilen: vom Klick auf den Verweis bis zur ersten Zeile, dann alles auf und zu -----
  const first: number[] = [], all: number[] = [], back: number[] = [];
  for (let i = 0; i < (process.argv[3] === 'klicks' ? 0 : 5); i++) {
    await page.goto(url);
    await page.getByRole('heading', { name: 'Übersicht' }).waitFor();
    first.push(await page.evaluate(async path => { const t = performance.now(); history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); while (!document.querySelector('[role=treegrid] [role=row][aria-level]')) await new Promise(r => setTimeout(r, 4)); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - t; }, `/struktur/${b!.part['liste']}`));
    const press = (name: string, more: boolean) => page.evaluate(async ({ name, more }) => { const grid = document.querySelector<HTMLElement>('[role=treegrid]')!, was = grid.scrollHeight, button = [...document.querySelectorAll<HTMLElement>('.paneltools button')].find(x => x.textContent.includes(name))!, t = performance.now(); button.click(); while (more ? grid.scrollHeight <= was : grid.scrollHeight >= was) await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - t; }, { name, more });
    all.push(await press('Alles aufklappen', true)); back.push(await press('Alles zuklappen', false));
  }
  show('EBOM mit 50.000 Zeilen öffnen, bis sie bedienbar ist', first); show('Alle 50.000 Zeilen aufklappen', all); show('Alles zuklappen', back);

  // ----- 1.000 Einbauorte: vom Aufruf der Seite bis zum ersten Bild, auf dem alle Teile zu sehen sind. Jedes Mal ein neuer Browser ohne Zwischenspeicher, der Viewer wird also mitgeladen. -----
  const image: number[] = [];
  for (let i = 0; i < (process.argv[3] === 'klicks' ? 0 : 8); i++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await page.context().storageState() }), tab = await context.newPage();
    await tab.goto(url); await tab.getByRole('heading', { name: 'Übersicht' }).waitFor();
    image.push(await tab.evaluate(async path => { const w = globalThis as { plmViewer?: Viewer }, t = performance.now(); history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); while (!w.plmViewer) await new Promise(r => setTimeout(r, 2)); const viewer = w.plmViewer; await new Promise<void>(done => { const off = viewer.on('progress', (loaded, total) => { if (total && loaded === total) { off(); done(); } }); if (viewer.stats().triangles > 20_000) done(); }); while (!viewer.stats().triangles) await new Promise(r => setTimeout(r, 2)); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - t; }, `/struktur/${b!.part['tausend']}`));
    if (!i) { await tab.screenshot({ path: 'test-results/messung-tausend.png' }); console.log('1.000 Teile', JSON.stringify(await tab.evaluate(() => (globalThis as unknown as { plmViewer: Viewer }).plmViewer.stats()))); }
    await context.close();
  }
  show('Erstes 3D-Bild bei 1.000 Teilen, Viewer mitgeladen', image);

  // ----- 10.000 Einbauorte -----
  await page.goto(`${url}/struktur/${b!.part['modell']}`);
  await rows(page).waitFor();
  await page.waitForFunction(() => ((globalThis as { plmViewer?: Viewer }).plmViewer?.stats().triangles ?? 0) > 10_000, undefined, { timeout: 60_000 });
  await page.getByRole('button', { name: 'Alles aufklappen' }).click();
  await page.waitForTimeout(3000);
  console.log('3D-Modell steht', JSON.stringify(await page.evaluate(() => (globalThis as unknown as { plmViewer: Viewer }).plmViewer.stats()))); await page.screenshot({ path: 'test-results/messung-struktur.png' });
  // Hier zeichnet der Prozessor statt einer Grafikkarte. Der zweite Lauf lässt deshalb nur das Zeichnen weg und misst alles andere: Auswahl, Baum, Angaben, Vorbereiten des Bildes.
  const hits: [number, number][] = [];
  for (const drawing of [true, false]) {
    if (!drawing) await page.evaluate(() => { const multi = document.createElement('canvas').getContext('webgl2')?.getExtension('WEBGL_multi_draw') as object | null; for (const proto of [WebGL2RenderingContext.prototype, multi && Object.getPrototypeOf(multi)] as (Record<string, () => void> | null)[]) for (const name of proto ? Object.getOwnPropertyNames(proto) : []) if (/^(draw(Arrays|Elements|Range)|multiDraw)/.test(name)) proto![name] = () => {}; });
    const there: number[] = [], painted: number[] = [], here: number[] = [];
    for (let i = 0; i < runs; i++) {
      const at = await rows(page).boundingBox();
      await page.evaluate(() => { const w = globalThis as unknown as { plmViewer: Viewer; took?: Promise<[number, number]> }; w.took = new Promise(done => { const off = w.plmViewer.on('select', () => { const end = performance.now(); off(); requestAnimationFrame(() => setTimeout(() => done([end - start, performance.now() - start]))); }); let start = 0; addEventListener('click', e => { start = e.timeStamp; }, { capture: true, once: true }); }); });
      await page.mouse.click(at!.x + 120, at!.y + 34 * (3 + i % 12) + 10);
      const [a, z] = await page.evaluate(() => (globalThis as unknown as { took: Promise<[number, number]> }).took);
      there.push(a); painted.push(z);
      await page.waitForTimeout(150);
    }
    const box = (await page.locator('.viewstage canvas').boundingBox())!;
    for (let i = 0, tries = 0; i < runs && tries < runs * 8; tries++) {
      await page.evaluate(() => { const w = globalThis as unknown as { took?: Promise<number> }; w.took = new Promise(done => { let start = 0; addEventListener('pointerup', e => { start = e.timeStamp; }, { capture: true, once: true }); const grid = document.querySelector('[role=treegrid]')!, was = grid.querySelector('.tr.active')?.textContent, stop = setTimeout(() => { watch.disconnect(); done(-1); }, 1200), watch = new MutationObserver(() => { const now = grid.querySelector('.tr.active')?.textContent; if (now && now !== was) { clearTimeout(stop); watch.disconnect(); requestAnimationFrame(() => setTimeout(() => done(performance.now() - start))); } }); watch.observe(grid, { subtree: true, childList: true, attributes: true }); }); });
      const spot: [number, number] = drawing ? [box.x + box.width * (.2 + .6 * ((tries * .618) % 1)), box.y + box.height * (.3 + .4 * ((tries * .381) % 1))] : hits[tries % hits.length]!;
      await page.mouse.click(...spot);
      const t = await page.evaluate(() => (globalThis as unknown as { took: Promise<number> }).took);
      if (t >= 0) { here.push(t); i++; if (drawing) hits.push(spot); }
    }
    console.log(drawing ? 'Mit Zeichnen in Software:' : 'Ohne das Zeichnen selbst:'); show('  Klick im Baum bis zur Markierung im Viewer', there); show('  … bis zum nächsten Bild', painted); show('  Klick im 3D-Modell bis zur markierten Zeile im Baum', here);
  }
  const stats = await page.evaluate(() => (globalThis as unknown as { plmViewer: Viewer }).plmViewer.stats());
  console.log('Viewer:', JSON.stringify(stats));
  await page.screenshot({ path: 'test-results/messung-struktur.png' });
} finally { await browser.close(); await server.close(); await s.stop(); }
process.exit(0);
