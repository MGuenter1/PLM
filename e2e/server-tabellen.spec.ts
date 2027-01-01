// Ausgeben und Einlesen am Server: hier gibt es echte Dateien
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('Gefilterte Liste als Excel herunterladen und unverändert wieder einlesen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('/');
  await page.getByRole('button', { name: /Kim Lang/ }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible();
  await page.goto('/bauteile?text=Zahnrad');
  await page.getByRole('button', { name: 'Ausgeben' }).click();
  const dialog = page.getByRole('dialog', { name: 'Liste ausgeben' });
  for (const [format, magic] of [['PDF', '%PDF'], ['Excel', 'PK']] as const) {
    await dialog.getByText(format, { exact: true }).click();
    const waiting = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Ausgeben' }).click();
    const file = await waiting, path = await file.path();
    expect(file.suggestedFilename()).toMatch(/^Bauteile_\d{4}-\d{2}-\d{2}\.(pdf|xlsx)$/);
    expect((await readFile(path)).subarray(0, magic.length).toString('latin1')).toBe(magic);
    if (format !== 'Excel') continue;
    await dialog.getByRole('button', { name: 'Schließen' }).last().click();
    await page.getByRole('link', { name: 'Einlesen' }).click();
    await page.locator('input[type=file]').first().setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer: await readFile(path) });
    await expect(page.getByText('Keine Änderung. Die Datei entspricht dem Stand im System.')).toBeVisible();
  }
  const api = await page.request.get('/api/openapi.json');
  expect((await api.json() as { openapi: string }).openapi).toBe('3.1.0');
  expect(errors).toEqual([]);
});
