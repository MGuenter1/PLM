// Prüft die gebaute Vorschau im echten Browser. Vorher: npm run build:preview
import { expect, test, type Page } from '@playwright/test';

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { const url = new URL(r.url()); if (!['127.0.0.1', ''].includes(url.hostname)) errors.push(`Zugriff nach außen: ${r.url()}`); });
});
test.afterEach(() => expect(errors).toEqual([]));

const open = async (page: Page, address = '') => { await page.goto(`./${address}`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 }); };
const find = async (page: Page, text: string, number = text) => { await page.locator('#search').fill(text); await page.getByRole('gridcell', { name: number, exact: true }).click(); };
const shot = async (page: Page, name: string) => { for (const colorScheme of ['light', 'dark'] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: `test-results/bilder/${name}-${colorScheme === 'light' ? 'hell' : 'dunkel'}.png` }); } };

test('Übersicht und Liste zeigen Daten aus der Datenbank im Browser', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('link', { name: /2\.038 Bauteile/ })).toBeVisible();
  await shot(page, 'start');
  await page.getByRole('link', { name: 'Bauteile', exact: true }).click();
  await expect(page.getByRole('heading', { name: /2\.038 Bauteile/ })).toBeVisible();
  await shot(page, 'liste');
  // Weit nach unten blättern: Zeilen werden nachgeladen
  await page.getByRole('grid').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(page.getByRole('gridcell', { name: '201999', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '12 weitere' }).first().click();
  await page.getByRole('checkbox', { name: /Zahnrad/ }).check();
  await expect(page.getByRole('heading', { name: /^40 Bauteile/ })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Modul' })).toBeVisible();   // Spalten passen sich der Klasse an
});

test('Datenblatt zeigt Revisionen, Änderungen und fehlende Angaben', async ({ page }) => {
  await open(page);
  await find(page, 'zahnrad z54', '100411');
  await expect(page.getByRole('heading', { name: 'Zahnrad z54' })).toBeVisible();
  await expect(page.getByText('2 Punkte sind bis zur Freigabe offen')).toBeVisible();
  await expect(page.getByText('B: 28 mm')).toBeVisible();
  await expect(page.getByText('· Kim Lang')).toBeVisible();   // wer die Revision angelegt hat
  await expect.poll(() => page.locator('.picture img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(320);
  await shot(page, 'datenblatt');
  await page.getByRole('link', { name: /Rev\. B Freigegeben/ }).click();
  await expect(page.getByText('Freigegeben am')).toBeVisible();
  await expect(page.getByText(/bis zur Freigabe offen/)).toHaveCount(0);
  await page.goBack();
  await expect(page.getByText('2 Punkte sind bis zur Freigabe offen')).toBeVisible();
});

test('Stückliste lässt sich aufklappen, Klassen lassen sich ansehen', async ({ page }) => {
  await open(page);
  await find(page, '100100');
  await page.getByRole('button', { name: 'Stückliste öffnen' }).click();
  await page.getByRole('row', { name: /Zwischenwelle, montiert/ }).getByRole('button', { name: 'Aufklappen' }).click();
  await expect(page.getByText('Rillenkugellager 6306-2RS')).toBeVisible();
  await shot(page, 'struktur');
  await page.getByRole('link', { name: 'Verwaltung' }).click();
  await page.getByRole('link', { name: /Zahnrad/ }).click();
  await expect(page.getByRole('cell', { name: 'Zähnezahl' })).toBeVisible();
  await shot(page, 'klassen');
});

test('Hochladen, Person wechseln, Sprache, Neuladen und Zurücksetzen', async ({ page }) => {
  await open(page);
  await page.locator('#upload').setInputFiles({ name: 'Halter.step', mimeType: 'model/step', buffer: Buffer.alloc(9_000_000, 7) });
  await expect(page.getByText('Gespeichert: 9 MB')).toBeVisible();
  await page.getByRole('button', { name: /Person und Sprache/ }).click();
  await page.getByRole('button', { name: /Mika Sommer/ }).click();
  await expect(page.getByRole('link', { name: /2\.037 Bauteile/ })).toBeVisible();   // das Kundenprojekt bleibt verborgen
  await page.getByRole('button', { name: /Person und Sprache/ }).click();
  await page.getByRole('button', { name: 'English' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await page.waitForTimeout(500);   // PGlite schreibt kurz verzögert in den Browserspeicher
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Person and language/ }).click();
  await page.getByRole('button', { name: 'Reset sample data' }).click();
  await page.getByRole('button', { name: 'Yes, reset' }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible({ timeout: 30_000 });
});

test('Ein zweites Fenster arbeitet getrennt und beschädigt nichts', async ({ context, page }) => {
  await open(page);
  const second = await context.newPage();
  await open(second);
  await expect(second.getByRole('main').getByText('dieser Browser speichert hier nichts')).toBeVisible();
  await expect(second.getByRole('link', { name: /2\.038 Bauteile/ })).toBeVisible();
});
