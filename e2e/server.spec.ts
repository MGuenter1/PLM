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
  await page.getByRole('gridcell', { name: '100411', exact: true }).click();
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
