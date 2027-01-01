// Dieselbe Oberfläche am Server. Was die Vorschau schon prüft, steht dort.
import { expect, test } from '@playwright/test';
import { join } from 'node:path';

const errors: string[] = [];
test.beforeEach(({ page }) => { errors.length = 0; page.on('pageerror', e => errors.push(String(e))); });
test.afterEach(() => expect(errors).toEqual([]));

test('Anmelden, suchen, Datenblatt über die eigene Adresse, hochladen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Kim Lang/ }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible();
  await page.locator('#search').fill('zahnrad z54');
  await page.getByRole('option', { name: '100411' }).first().click();
  await expect(page.getByRole('heading', { name: 'Zahnrad z54' })).toBeVisible();
  await expect(page).toHaveURL(/\/bauteile\/\d+/);
  await page.reload();   // die Adresse führt nach dem Neuladen wieder hierher
  await expect(page.getByText('2 Punkte sind bis zur Freigabe offen')).toBeVisible();
  await expect.poll(() => page.locator('.picture img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(320);
  await page.getByRole('link', { name: 'Start' }).click();
  await page.locator('#upload').setInputFiles({ name: 'Halter.step', mimeType: 'model/step', buffer: Buffer.alloc(9_000_000, 3) });
  await expect(page.getByText('Gespeichert: 9 MB')).toBeVisible();
});

test('Abmelden führt zur Anmeldung zurück', async ({ page }) => {
  await page.goto('/');
  await page.screenshot({ path: 'test-results/bilder/anmeldung.png' });
  await page.getByRole('button', { name: /Robin Maurer/ }).click();
  await page.getByRole('button', { name: /Person und Sprache/ }).click();
  await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
});

test('Vom STEP des SG-200 bis zur bestätigten EBOM ohne Umweg', async ({ page }) => {
  test.setTimeout(180_000);   // zeichnet das 3D-Modell ohne Grafikkarte
  test.skip(!process.env['PLM_PYTHON'], 'braucht OpenCASCADE, siehe PLM_PYTHON');
  await page.goto('/');
  await page.getByRole('button', { name: /Alex Berger/ }).click();
  await page.locator('#upload').setInputFiles(join(import.meta.dirname, '../packages/testdata/assets/sg200.step'));
  await page.getByRole('link', { name: 'Einzeln prüfen' }).click({ timeout: 45_000 });
  await expect(page.getByText(/71 wiedererkannt, 0 unsicher/)).toBeVisible();   // die Teile des Getriebes gibt es schon, neu ist nur das Produkt
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  // Der Abgleich öffnet sich von selbst: alle Vorschläge ansehen, übernehmen, fertig
  const count = page.getByRole('tab', { name: /^Abgleich/ }).locator('.count');
  await expect(count).toBeVisible({ timeout: 30_000 });
  // Auch zweistellige Zahlen sind ganz zu lesen, und alle Reiter passen nebeneinander
  expect(await count.evaluate(c => { const text = c.firstChild!, before = text.nodeValue, tabs = c.closest('.tabs')!; text.nodeValue = '29'; const over = [c.scrollWidth - c.clientWidth, tabs.scrollWidth - tabs.clientWidth]; text.nodeValue = before; return over; })).toEqual([0, 0]);
  await page.getByRole('button', { name: /^Alle \d+ prüfen/ }).click({ timeout: 30_000 });
  await page.getByRole('dialog').getByRole('button', { name: /^\d+ übernehmen/ }).click();
  await expect(page.getByText('Design-BOM und EBOM stimmen überein')).toBeVisible();
  await page.screenshot({ path: 'test-results/bilder/step-bis-ebom.png' });
  await page.getByRole('tab', { name: 'EBOM' }).click();
  // Das offene Lager aus dem 3D-Modell steht jetzt in der EBOM
  const search = page.getByRole('searchbox', { name: 'In der Struktur suchen' });
  await search.fill('kugellager 6306');
  await expect(page.getByRole('row', { name: /Rillenkugellager 6306/ }).first()).toContainText('2 Stk');
  await search.fill('zahnrad z57');
  await page.getByRole('row', { name: /Zahnrad z57/ }).click();
  await expect(page.getByRole('complementary', { name: 'Angaben' }).getByRole('heading', { name: 'Zahnrad z57' })).toBeVisible();
});

test('Zwei Personen ändern dieselbe Angabe: die zweite sieht beide Werte und entscheidet', async ({ browser }) => {
  const [first, second] = await Promise.all(['Kim Lang', 'Alex Berger'].map(async name => {
    const page = await (await browser.newContext()).newPage();
    await page.goto('/');
    await page.getByRole('button', { name: new RegExp(name) }).click();
    await page.locator('#search').fill('100411');
    await page.getByRole('option', { name: '100411' }).first().click();
    await expect(page.getByRole('heading', { name: 'Zahnrad z54' })).toBeVisible();
    return page;
  })) as [import('@playwright/test').Page, import('@playwright/test').Page];
  const a = first.getByRole('textbox', { name: 'Breite' }), b = second.getByRole('textbox', { name: 'Breite' });
  await b.fill('34');   // tippt noch, während die erste Person speichert
  await a.fill('32');
  await a.press('Enter');
  await expect(first.getByText('Breite gespeichert: 32 mm')).toBeVisible();
  await expect(second.getByText('Breite: 30 mm → 32 mm')).toBeVisible();   // kommt live an, das Getippte bleibt stehen
  await expect(b).toHaveValue('34');
  await b.press('Enter');
  const dialog = second.getByRole('dialog', { name: 'Jemand war schneller' });
  await expect(dialog.getByText('32 mm')).toBeVisible();
  await expect(dialog.getByText(/von Kim Lang/)).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) { await second.emulateMedia({ colorScheme }); await second.screenshot({ path: `test-results/bilder/konflikt-${colorScheme === 'light' ? 'hell' : 'dunkel'}.png` }); }
  await dialog.getByRole('button', { name: 'Meinen Wert speichern' }).click();
  await expect(a).toHaveValue('34');
});

test('Verwaltung: Der Entwurf übersteht das Neuladen, lässt sich prüfen und verwerfen', async ({ page }) => {
  await page.goto('/verwaltung/listen');
  await page.getByRole('button', { name: /Alex Berger/ }).click();
  await page.getByRole('textbox', { name: 'Neuer Wert' }).fill('Serverwert');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Gespeichert, gilt erst nach dem Veröffentlichen')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('gridcell', { name: /Serverwert/ })).toBeVisible();
  await page.getByRole('button', { name: 'Prüfen und veröffentlichen' }).click();
  await expect(page.getByText('Keine Bedenken')).toBeVisible();
  await page.getByRole('button', { name: 'Weiter bearbeiten' }).click();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(page.getByRole('gridcell', { name: /Serverwert/ })).toHaveCount(0);
  await page.getByRole('link', { name: 'Verlauf' }).click();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Als Datei sichern' }).click();
  expect((await file).suggestedFilename()).toMatch(/^plm-konfiguration-\d+\.json$/);
  await page.getByRole('link', { name: 'System', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'System' })).toBeVisible();
  await expect(page.getByText('nicht bekannt')).toHaveCount(0);   // der Server kennt seinen freien Platz
});
