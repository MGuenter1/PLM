// Dieselbe Oberfläche am Server. Was die Vorschau schon prüft, steht dort.
import { expect, test } from '@playwright/test';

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
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Wer bist du?' })).toBeVisible();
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
