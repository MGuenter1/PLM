// Der 3D-Viewer im echten Browser: Bilder gegen abgelegte Vergleichsbilder, dazu Maus, Tastatur, Messen und Kommentarpunkte.
// Gezeichnet wird ohne Grafikkarte. Das belegt, dass die Bilder stimmen, nicht wie schnell sie entstehen. Vorher: npm run build:demo
import type { Scene } from '@plm/contracts';
import { expect, test, type Page } from '@playwright/test';
import type {} from '../packages/viewer/demo/main.ts';

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('./'); await page.addStyleTag({ content: '#status{display:none}' }); await page.waitForFunction(() => window.demo); await page.evaluate(() => window.demo.ready);
});
test.afterEach(() => expect(errors).toEqual([]));

/** Vergleicht nur die Zeichenfläche, wenn das Bild in voller Güte steht. */
const matches = async (page: Page, name: string): Promise<void> => { await page.evaluate(() => window.demo.settle()); await expect(page.locator('#view')).toHaveScreenshot(`${name}.png`); };
const node = (page: Page, name: string): Promise<number> => page.evaluate(n => window.demo.sample()!.scene.nodes.name.indexOf(n), name);
/** Fester Blick von schräg oben auf einen Punkt der Szene, der damit in der Bildmitte liegt. */
const look = async (page: Page, target: [number, number, number], from: [number, number, number]): Promise<{ x: number; y: number }> => {
  await page.evaluate(([target, from]) => window.demo.viewer.setCamera({ position: [target[0] + from[0], target[1] + from[1], target[2] + from[2]], target, up: [0, 0, 1], fov: 30 }), [target, from] as const);
  await page.evaluate(() => window.demo.settle());
  const b = (await page.locator('#view').boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const events = (page: Page, name: string): Promise<unknown[][]> => page.evaluate(n => window.demo.log.filter(e => e.event === n).map(e => e.args), name);
const selection = async (page: Page): Promise<unknown> => (await events(page, 'select')).at(-1);

test('Bilder in hell: Ansicht, Auswahl, Isolieren, Schnitt', async ({ page }) => {
  const gear = await node(page, 'Zahnrad'), shaft = await node(page, 'Antriebswelle');
  await matches(page, 'ansicht');
  await page.evaluate(n => window.demo.viewer.select([n]), gear); await matches(page, 'auswahl');
  await page.evaluate(n => { window.demo.viewer.select([]); window.demo.viewer.isolate([n]); }, shaft); await matches(page, 'isoliert');
  await page.evaluate(() => { window.demo.viewer.isolate(null); window.demo.viewer.section([{ normal: [0, -1, 0], offset: 0 }]); }); await matches(page, 'schnitt');
  await page.evaluate(() => window.demo.viewer.section([{ normal: [0, -1, 0], offset: 0 }, { normal: [1, 0, 0], offset: 20 }, { normal: [0, 0, 1], offset: 70 }])); await matches(page, 'drei-schnitte');
});
test('Bilder: Einfärben, Explosion, Vergleich', async ({ page }) => {
  const [left, shaft] = [await node(page, 'Lagerung links'), await node(page, 'Welle')];
  await page.evaluate(([a, b]) => window.demo.viewer.colorize(new Map([[a!, '#0b8f55'], [b!, '#e08a00']])), [left, shaft]); await matches(page, 'eingefaerbt');
  await page.evaluate(() => { window.demo.viewer.colorize(null); window.demo.viewer.explode(1); }); await matches(page, 'explosion');
  await page.evaluate(async () => { window.demo.viewer.explode(0); window.demo.viewer.compare(await window.demo.older()); });
  // Von hinten sind alle vier Fälle zu sehen: neu, entfallen, verschoben, geändert
  await look(page, [0, 0, 50], [180, 420, 220]); await matches(page, 'vergleich');
});
test.describe('dunkel', () => {
  test.use({ colorScheme: 'dark' });
  test('Bilder in dunkel: Auswahl und Schnitt', async ({ page }) => {
    const gear = await node(page, 'Zahnrad');
    await page.evaluate(n => window.demo.viewer.select([n]), gear); await matches(page, 'auswahl-dunkel');
    await page.evaluate(() => { window.demo.viewer.select([]); window.demo.viewer.section([{ normal: [0, -1, 0], offset: 0 }]); }); await matches(page, 'schnitt-dunkel');
  });
});

test('Klicken wählt, auch mehrere, ins Leere hebt auf, die Liste folgt', async ({ page }) => {
  const at = await look(page, [0, 0, 12], [60, -120, 380]), plate = await node(page, 'Grundplatte'), gear = await node(page, 'Zahnrad');
  await page.evaluate(() => window.demo.viewer.show([window.demo.sample()!.scene.nodes.name.indexOf('Antriebswelle'), window.demo.sample()!.scene.nodes.name.indexOf('Vorgelege')], false));
  await page.mouse.click(at.x, at.y); expect(await selection(page)).toEqual([[plate], 'click']);
  await expect(page.locator(`[data-node="${plate}"]`)).toHaveAttribute('aria-pressed', 'true');
  await page.locator(`[data-node="${gear}"]`).click(); expect(await selection(page)).toEqual([[gear], 'api']);
  await page.keyboard.down('Control'); await page.mouse.click(at.x, at.y + 1); await page.keyboard.up('Control'); expect(await selection(page)).toEqual([[gear, plate], 'click']);
  await page.locator('#view').focus(); await page.keyboard.press('Escape'); expect(await selection(page)).toEqual([[], 'click']);
});
test('Eine Auswahl von außen steht im nächsten Bild', async ({ page }) => {
  const gear = await node(page, 'Zahnrad'); await look(page, [0, 40, 70], [500, -200, 100]);
  const changed = await page.evaluate(async n => {
    const canvas = document.querySelector<HTMLCanvasElement>('#view')!, small = new OffscreenCanvas(110, 70).getContext('2d', { willReadFrequently: true })!;
    const read = (): Uint8ClampedArray => { small.drawImage(canvas, 0, 0, 110, 70); return small.getImageData(0, 0, 110, 70).data; }, frame = (): Promise<unknown> => new Promise(done => requestAnimationFrame(done));
    window.demo.viewer.select([n]); await frame(); const after = read(); let blue = 0;
    for (let i = 0; i < after.length; i += 4) if (after[i + 2]! > after[i]! + 60) blue++;
    window.demo.viewer.select([]); await window.demo.settle(); window.demo.viewer.setCamera(window.demo.viewer.camera()); await frame(); const before = read(); let own = 0;
    for (let i = 0; i < before.length; i += 4) if (before[i + 2]! > before[i]! + 60) own++;
    return blue - own;
  }, gear);
  expect(changed).toBeGreaterThan(200);                                          // so viele der 7.700 Bildpunkte sind schon im ersten Bild blau geworden
});
test('Ziehen dreht, Rad zoomt, F passt ein', async ({ page }) => {
  const at = await look(page, [0, 0, 60], [300, -400, 260]), camera = () => page.evaluate(() => window.demo.viewer.camera()), far = (c: { position: number[]; target: number[] }) => Math.hypot(...c.position.map((v, i) => v - c.target[i]!)), start = await camera();
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 120, at.y + 20, { steps: 4 }); await page.waitForTimeout(80); await page.mouse.up(); await page.evaluate(() => window.demo.settle());
  const turned = await camera(); expect(Math.hypot(...turned.position.map((v, i) => v - start.position[i]!))).toBeGreaterThan(100); expect(far(turned)).toBeCloseTo(far(start), 1);
  await page.mouse.wheel(0, -400); await page.evaluate(() => window.demo.settle()); const near = far(await camera()); expect(near).toBeLessThan(far(turned) * 0.75);
  await page.locator('#view').focus(); await page.keyboard.press('f'); await page.waitForTimeout(100); await page.evaluate(() => window.demo.settle()); expect(far(await camera())).toBeGreaterThan(near * 1.2);
  expect(await events(page, 'select')).toEqual([]);                              // Ziehen ist kein Klick
});
test('Messen mit der Maus: Durchmesser der Bohrung und Abstand zweier Bohrungen', async ({ page }) => {
  await page.evaluate(() => { const v = window.demo.viewer; v.isolate([1]); v.show('all', false); v.show([1], true); }); await page.getByRole('button', { name: 'Durchmesser' }).click();
  const hole = await look(page, [102, 0, 12], [1, -40, 220]); await page.mouse.move(hole.x, hole.y); await expect(page.locator('.plm3d output.hover')).toHaveText('Kreis Ø 12 mm');
  await page.mouse.click(hole.x, hole.y); await expect(page.locator('.plm3d output.result')).toHaveText('R 6 mm · Ø 12 mm');
  await page.getByRole('button', { name: 'Abstand' }).click(); await page.mouse.click(hole.x, hole.y);
  const other = await look(page, [-90, 0, 12], [1, -40, 220]); await page.mouse.click(other.x, other.y);
  await expect.poll(() => page.evaluate(() => window.demo.measured.map(m => [m.kind, Math.round(m.value * 1e4) / 1e4, m.exact]))).toEqual([['radius', 6, true], ['distance', 192, true]]);
  await look(page, [0, 0, 12], [1, -200, 420]); await page.locator('#stage').screenshot({ path: 'test-results/bilder/viewer-messen.png' });
});
test('Kommentarpunkte: setzen, anklicken, bleiben am Teil', async ({ page }) => {
  const at = await look(page, [0, -50, 12], [60, -220, 380]), plate = await node(page, 'Grundplatte');
  await page.evaluate(() => window.demo.viewer.placeMarker(true)); await page.mouse.click(at.x, at.y);
  const [placed] = await events(page, 'place') as [number, number[]][]; expect(placed![0]).toBe(plate); expect(Math.hypot(placed![1][0]! - 0, placed![1][1]! + 50, placed![1][2]! - 12)).toBeLessThan(0.6);
  await page.evaluate(([n, p]) => { window.demo.viewer.placeMarker(false); window.demo.viewer.markers([{ id: 7, node: n as number, point: p as [number, number, number], label: '7' }]); }, placed!);
  const pin = page.getByRole('button', { name: '7', exact: true }); await pin.click(); expect(await events(page, 'marker')).toEqual([[7]]);
  const before = (await pin.boundingBox())!; expect(Math.hypot(before.x - at.x, before.y + before.height - at.y)).toBeLessThan(3);
  await page.evaluate(() => window.demo.viewer.explode(1)); await page.evaluate(() => window.demo.settle()); expect((await pin.boundingBox())!.y).not.toBeCloseTo(before.y, 0);
});
test('Bild ausgeben in eigener Größe', async ({ page }) => {
  const size = await page.evaluate(async () => { const b = await window.demo.viewer.snapshot(1600, 900), i = await createImageBitmap(b); return [b.type, i.width, i.height, b.size]; });
  expect(size.slice(0, 3)).toEqual(['image/png', 1600, 900]); expect(size[3]).toBeGreaterThan(40_000);
});
test('Entzogene Grafikkarte: danach ist alles wieder da', async ({ page }) => {
  await page.evaluate(n => window.demo.viewer.select([n]), await node(page, 'Zahnrad')); await page.evaluate(() => window.demo.settle());
  await page.evaluate(async () => { const x = document.querySelector<HTMLCanvasElement>('#view')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!; x.loseContext(); await new Promise(r => setTimeout(r, 200)); x.restoreContext(); await new Promise(r => setTimeout(r, 200)); });
  await matches(page, 'auswahl');
});

test('Getriebe SG-200 vom Server: laden, wählen, schneiden', async ({ page, playwright }) => {
  const server = await playwright.request.newContext({ baseURL: 'http://127.0.0.1:4175' }); await server.post('/auth/login', { data: { userId: 1 } });
  let scene: Scene | null = null;
  for (let id = 1; id <= 60; id++) { const r = await server.get(`/api/design-revisions/${id}/scene`); if (r.ok()) { const s = await r.json() as Scene; if (s.nodes.name.length > (scene?.nodes.name.length ?? 0)) scene = s; } }
  expect(scene!.nodes.name.length).toBeGreaterThan(40);
  const packs = await Promise.all(scene!.packs.map(async p => [p.sha256, (await (await server.get(`/api/files/${p.sha256}`)).body()).toString('base64')] as const));
  await page.evaluate(async ([scene, packs]) => {
    const bytes = await Promise.all(packs.map(async ([k, b]) => [k, await (await fetch(`data:application/octet-stream;base64,${b}`)).arrayBuffer()] as const));
    await window.demo.show({ scene, packs: new Map(bytes), features: new Map(), built: null as never, keys: [] });
  }, [scene!, packs] as const);
  await matches(page, 'sg200');
  await page.evaluate(() => window.demo.viewer.section([{ normal: [0, 0, 1], offset: 0 }])); await matches(page, 'sg200-schnitt');
  expect((await page.evaluate(() => window.demo.viewer.stats())).drawCalls).toBeLessThanOrEqual(200);
  await server.dispose();
});
