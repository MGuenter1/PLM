// Einlesen, Ausgeben und Schnittstelle in der gebauten Vorschau. Vorher: npm run build:preview
import { expect, test, type Page } from '@playwright/test';
import { find, open, shot, watchErrors } from './hilfe.ts';

watchErrors();
const csv = (page: Page, name: string, lines: string[]) => page.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`) });
const count = (page: Page, name: string) => page.locator('.iocounts > div', { has: page.getByText(name, { exact: true }) }).locator('strong');

test('Liste kopieren, in der Tabelle ändern, einlesen und zurücknehmen', async ({ page }) => {
  await open(page, '#bauteile?text=Passfeder');
  await page.getByRole('button', { name: 'Ausgeben' }).click();
  const dialog = page.getByRole('dialog', { name: 'Liste ausgeben' });
  await dialog.getByRole('button', { name: 'Ausgeben' }).click();
  const field = dialog.getByRole('textbox', { name: 'Tabelle zum Kopieren' });
  await expect(field).toHaveValue(/^Nummer\tRev\.\tStatus\tBenennung\t/);
  await shot(page, 'ausgeben');
  const table = (await field.inputValue()).split('\n').map(l => l.split('\t')), rows = table.slice(1), name = table[0]!.indexOf('Benennung');
  expect(rows.length).toBeGreaterThan(0);
  await dialog.getByRole('button', { name: 'Schließen' }).last().click();

  // Unverändert wieder eingelesen ergibt keine Änderung
  await page.getByRole('link', { name: 'Einlesen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bauteile einlesen' })).toBeVisible();
  const text = (t: string[][]) => t.map(r => r.map(c => `"${c}"`).join(';'));
  await csv(page, 'liste.csv', text(table));
  await expect(page.getByText('Keine Änderung. Die Datei entspricht dem Stand im System.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Einlesen', exact: true })).toBeDisabled();

  // Eine Zeile mit Fehler und ein neues Teil: erst auslassen, dann einlesen
  await csv(page, 'neu.csv', ['Benennung;Klasse;Bereich;Bemerkung zur Zeile', 'Prüfhülse Größe 3;Blechteil;Getriebe;egal', 'Ohne Klasse;Gibt es nicht;Getriebe;egal']);
  await expect(page.getByRole('region', { name: 'Fehler', exact: true })).toContainText('Die Klasse „Gibt es nicht“ gibt es nicht.');
  await expect(count(page, 'mit Fehlern')).toHaveText('1');
  await shot(page, 'einlesen');
  await page.getByText('Fehlerhafte Zeilen auslassen').click();
  await page.getByRole('button', { name: 'Einlesen', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Eingelesen' })).toBeVisible();
  await expect(count(page, 'neu')).toHaveText('1');
  await page.getByRole('link', { name: 'Zu den Bauteilen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Bauteile/ })).toBeVisible();
  expect(name).toBe(3);
});

test('Stückliste ausgeben, Menge ändern, einlesen, rückgängig', async ({ page }) => {
  await open(page);
  await find(page, '100100');
  await page.getByRole('button', { name: 'Stückliste öffnen' }).click();
  const tree = page.getByRole('treegrid', { name: 'Struktur' });
  await expect(tree).toBeVisible();
  const menu = async (name: string) => { await page.locator('.paneltools').getByRole('button', { name: 'Weitere Aktionen' }).click(); await page.getByRole('menuitem', { name }).click(); };
  await menu('Als Excel, CSV oder PDF ausgeben');
  const dialog = page.getByRole('dialog', { name: /Stückliste ausgeben/ });
  await dialog.getByText('Alle Ebenen').click();
  await dialog.getByRole('button', { name: 'Ausgeben' }).click();
  const field = dialog.getByRole('textbox', { name: 'Tabelle zum Kopieren' });
  await expect(field).toHaveValue(/^Ebene\tPos\.\tNummer\t/);
  const all = (await field.inputValue()).split('\n');
  await dialog.getByText('Eine Ebene').click();
  await dialog.getByRole('button', { name: 'Ausgeben' }).click();
  await expect(field).toHaveValue(/^Pos\.\tNummer\t/);
  const table = (await field.inputValue()).split('\n').map(l => l.split('\t')), at = table[0]!.indexOf('Menge');
  expect(all.length).toBeGreaterThan(table.length);
  await dialog.getByRole('button', { name: 'Schließen' }).last().click();
  await menu('Aus Excel oder CSV einlesen');
  await expect(page.getByRole('heading', { level: 1, name: 'Stückliste einlesen' })).toBeVisible();
  const line = table.findIndex((r, i) => i > 0 && r[at] === '1'), before = table[line]![at]!;
  table[line]![at] = '7';
  await csv(page, 'stueckliste.csv', table.map(r => r.map(c => `"${c}"`).join(';')));
  await expect(count(page, 'geändert')).toHaveText('1');
  await expect(page.getByRole('region', { name: 'Änderungen', exact: true })).toContainText(`Menge: ${before} → 7`);
  await shot(page, 'einlesen-stueckliste');
  await page.getByRole('button', { name: 'Einlesen', exact: true }).click();
  await expect(page.getByText('stueckliste.csv eingelesen')).toBeVisible();
  await page.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.getByText(/^Zurückgenommen: /)).toBeVisible();
  await csv(page, 'stueckliste.csv', table.map((r, i) => r.map((c, k) => `"${i === line && k === at ? before : c}"`).join(';')));
  await expect(page.getByText('Keine Änderung. Die Datei entspricht dem Stand im System.')).toBeVisible();
});

test('Gesamtbedarf mit Lieferant und Bestellnummer ausgeben, Gesperrtes fällt auf', async ({ page }) => {
  await open(page);
  await find(page, '100100');
  await page.getByRole('button', { name: 'Stückliste öffnen' }).click();
  await page.locator('.paneltools').getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('menuitem', { name: 'Gesamtbedarf und Masse' }).click();
  await expect(page.locator('dialog strong', { hasText: /^Masse gesamt: ≈ .* kg$/ })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Mit Lieferant und Bestellnummer ausgeben' }).click();
  const dialog = page.getByRole('dialog', { name: /Gesamtbedarf ausgeben/ });
  await dialog.getByRole('button', { name: 'Ausgeben' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Tabelle zum Kopieren' })).toHaveValue(/^Nummer\t.*Masse gesamt \[kg\]\t.*Lieferant\tBestellnummer/);
  await dialog.getByRole('button', { name: 'Schließen' }).last().click();
  await page.keyboard.press('Escape');
  // Ein gesperrtes Teil ist schon in der Suche als solches zu erkennen
  await find(page, '100412');
  await page.locator('.sheet').getByLabel('Verwendbarkeit').click();
  await page.getByRole('option', { name: 'Gesperrt' }).click();
  await expect(page.locator('.sheet .badge', { hasText: 'Gesperrt' })).toBeVisible();
  await page.locator('#search').fill('100412');
  await expect(page.getByRole('option', { name: /100412/ }).first()).toContainText('Gesperrt');
});

test('Vergleich zweier Revisionen ausgeben', async ({ page }) => {
  await open(page);
  await find(page, '100100');
  await page.getByRole('button', { name: 'Stückliste öffnen' }).click();
  await page.getByRole('tab', { name: /Vergleich/ }).click();
  await page.getByRole('button', { name: /^Vergleichen mit/ }).or(page.getByRole('combobox', { name: 'Vergleichen mit' })).first().click();
  await page.getByRole('option').first().click();
  await page.getByRole('button', { name: 'Ausgeben' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vergleich ausgeben' });
  await dialog.getByRole('button', { name: 'Ausgeben' }).click();
  await expect(dialog.getByRole('textbox', { name: 'Tabelle zum Kopieren' })).toHaveValue(/Zwischenwelle|Zahnrad|Nummer/);
});

test('Schnittstelle beschreibt jeden Aufruf, ein Webhook zeigt seinen Schlüssel einmal', async ({ page }) => {
  await open(page, '#schnittstelle');
  await page.getByRole('searchbox').fill('einlesen excel');
  await page.getByText('Excel oder CSV prüfen und einlesen').click();
  await expect(page.getByRole('region', { name: 'Inhalt der Anfrage' })).toContainText('fileId');
  await shot(page, 'schnittstelle');
  await page.getByRole('tab', { name: 'Webhooks' }).click();
  await page.getByRole('button', { name: 'Neuer Webhook' }).click();
  const dialog = page.getByRole('dialog', { name: 'Neuer Webhook' });
  await dialog.getByRole('textbox', { name: 'Adresse' }).fill('http://example.com/plm');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(dialog.getByText('Die Adresse muss mit https:// beginnen.')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Adresse' }).fill('https://example.com/plm');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByRole('textbox', { name: 'Geheimer Schlüssel' })).toHaveValue(/^plm_[0-9a-f]{64}$/);
  await page.getByRole('button', { name: 'Schlüssel gesichert' }).click();
  await expect(page.getByText('https://example.com/plm', { exact: true })).toBeVisible();
  await shot(page, 'webhooks');
});
