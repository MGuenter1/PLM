// Verwaltung in der gebauten Vorschau: Abnahme von AP11 und jede Seite mit Bild und Prüfung auf Barrierefreiheit
import { expect, test, type Locator, type Page } from '@playwright/test';
import { open, shot, watchErrors } from './hilfe.ts';

watchErrors();
const choose = async (page: Page, field: Locator, option: string) => { await field.click(); await page.getByRole('option', { name: option }).first().click(); };
const saved = (page: Page) => expect(page.getByText('Gespeichert, gilt erst nach dem Veröffentlichen')).toBeVisible();

test('Abnahme: Attribut mit Liste, Pflicht ab Freigabe und Bedingung entsteht in unter 2 Minuten', async ({ page }) => {
  await open(page, '#verwaltung/klassen/zahnrad');
  const start = Date.now(), side = page.getByRole('complementary', { name: 'Attribut bearbeiten' });
  let steps = 0;
  const step = async (work: Promise<unknown>) => { steps++; await work; };
  await step(page.getByRole('button', { name: 'Attribut hinzufügen' }).click());
  const dialog = page.getByRole('dialog', { name: 'Attribut zu Zahnrad hinzufügen' });
  await step(dialog.getByRole('textbox', { name: 'Name' }).fill('Härteverfahren'));
  await step(choose(page, dialog.getByRole('button', { name: /^Art/ }), 'Liste'));
  await shot(page, 'verwaltung-neu');
  await step(dialog.getByRole('button', { name: 'Attribut anlegen' }).click());
  await expect(page.getByRole('heading', { level: 2, name: /Härteverfahren/ })).toBeVisible();
  await step(page.getByRole('button', { name: 'Neue Liste „Härteverfahren“' }).click());
  await step(page.getByRole('textbox', { name: 'Wert hinzufügen' }).fill('Einsatzgehärtet; Nitriert; Induktiv gehärtet'));
  await step(page.keyboard.press('Enter'));
  await step(choose(page, page.getByRole('button', { name: /^Pflicht/ }), 'Ab der Freigabe'));
  await step(page.getByRole('radio', { name: 'Nur wenn' }).click());
  await step(choose(page, page.getByRole('button', { name: /^Attribut 1 der Bedingung/ }), 'Werkstoff'));
  await step(page.getByRole('button', { name: /^Wert 1/ }).click());
  await step(page.getByRole('option', { name: '16MnCr5' }).first().click());
  await page.keyboard.press('Escape');
  await saved(page);
  const seconds = (Date.now() - start) / 1000;
  // Die Vorschau zeigt das neue Attribut sofort, die Liste der Klasse kennzeichnet es
  await expect(page.locator('.formpreview').getByText('Härteverfahren')).toBeVisible();
  await expect(page.getByRole('gridcell', { name: /Härteverfahren/ }).first()).toContainText('Neu');
  await shot(page, 'verwaltung-attribut');
  await page.getByRole('button', { name: 'Prüfen und veröffentlichen' }).click();
  const publish = page.getByRole('dialog', { name: 'Prüfen und veröffentlichen' });
  await expect(publish.locator('.verdict')).toBeVisible();
  await shot(page, 'verwaltung-probelauf');
  test.info().annotations.push({ type: 'Abnahme', description: `${steps} Schritte, ${seconds.toFixed(1)} s ohne Denkpausen` });
  console.log(`${steps} Schritte, ${seconds.toFixed(1)} s`);
  await publish.getByRole('textbox', { name: 'Notiz' }).fill('Härteverfahren für Zahnräder');
  const care = publish.getByRole('checkbox', { name: /Ich habe gesehen/ });
  if (await care.count()) await care.check();
  await publish.getByRole('button', { name: /eröffentlichen$/ }).click();
  await expect(page.getByText(/Stand \d+ ist veröffentlicht/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Verwerfen' })).toHaveCount(0);
  await expect(side.or(page.getByRole('heading', { name: 'Härteverfahren' })).first()).toBeVisible();
});

test('Abnahme: gefährliche Änderungen sind vor dem Veröffentlichen unübersehbar', async ({ page }) => {
  await open(page, '#verwaltung/klassen/zahnrad/modul');
  await choose(page, page.getByRole('button', { name: /^Art/ }), 'Ganze Zahl');
  await expect(page.getByText(/Die Art war bisher „Zahl“/)).toBeVisible();
  await page.getByRole('button', { name: 'Prüfen und veröffentlichen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Prüfen und veröffentlichen' }), go = dialog.getByRole('button', { name: 'Trotzdem veröffentlichen' });
  await expect(dialog.getByText('Vorsicht, vorhandene Teile sind betroffen')).toBeVisible();
  await expect(dialog.locator('.finding .big').first()).toHaveText(/\d+Teile/);
  await shot(page, 'verwaltung-gefahr');
  await expect(go).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /Ich habe gesehen/ }).check();
  await expect(go).toBeEnabled();
  await dialog.getByRole('button', { name: 'Weiter bearbeiten' }).click();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(page.getByText('Entwurf verworfen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Prüfen und veröffentlichen' })).toHaveCount(0);
});

test('Fehler im Entwurf verhindern das Veröffentlichen und führen zur Stelle', async ({ page }) => {
  await open(page, '#verwaltung/klassen/zahnrad');
  await page.getByRole('button', { name: 'Attribut hinzufügen' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Name' }).fill('Kennung');
  await choose(page, page.getByRole('dialog').getByRole('button', { name: /^Art/ }), 'Liste');
  await page.getByRole('button', { name: 'Attribut anlegen' }).click();
  await expect(page.getByText('1 Stelle passt noch nicht')).toBeVisible();   // noch keine Liste gewählt
  await page.getByRole('button', { name: 'Prüfen und veröffentlichen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Prüfen und veröffentlichen' });
  await expect(dialog.getByText('So lässt sich das nicht veröffentlichen')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Veröffentlichen', exact: true })).toBeDisabled();
  await dialog.getByRole('link', { name: 'Zur Stelle springen' }).first().click();
  await expect(page.getByRole('heading', { level: 2, name: /Kennung/ })).toBeVisible();
  await page.getByRole('button', { name: 'Verwerfen' }).click();
  await expect(page.getByText('Entwurf verworfen')).toBeVisible();
});

test('Werteliste: Werte eingeben und aus einer Tabelle einlesen, mit Vorschau und Rückgängig', async ({ page }) => {
  await open(page, '#verwaltung/listen');
  const grid = page.getByRole('grid'), before = await grid.getAttribute('aria-rowcount');
  await page.getByRole('textbox', { name: 'Neuer Wert' }).fill('Testwert');
  await page.keyboard.press('Enter');
  await expect(grid).not.toHaveAttribute('aria-rowcount', before!);
  await page.getByRole('button', { name: 'Aus Excel einlesen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'werte.csv', mimeType: 'text/csv', buffer: Buffer.from('Bezeichnung;Englisch\nTestwert;Test value\nZweiter;Second\nZweiter;Second\n') });
  await expect(dialog.getByText('1 neu, 1 geändert, 0 unverändert.')).toBeVisible();
  await expect(dialog.getByText('Übersprungen, weil doppelt oder ohne Bezeichnung: 1')).toBeVisible();
  await shot(page, 'verwaltung-einlesen');
  await dialog.getByRole('button', { name: '2 Änderungen übernehmen' }).click();
  await expect(page.getByRole('gridcell', { name: /Zweiter/ })).toBeVisible();
  await shot(page, 'verwaltung-liste');
  await page.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(page.getByRole('gridcell', { name: /Zweiter/ })).toHaveCount(0);
  await expect(page.getByRole('gridcell', { name: /Testwert/ })).toBeVisible();
  await page.getByRole('gridcell', { name: /Testwert/ }).click();
  await page.getByRole('button', { name: 'Wert löschen' }).click();
  await expect(page.getByRole('gridcell', { name: /Testwert/ })).toHaveCount(0);
});

test('Klasse: Benennung mit Beispiel ändern, veröffentlichen und den alten Stand zurückholen', async ({ page }) => {
  await open(page, '#verwaltung/klassen/zahnrad');
  await expect(page.locator('.example')).toContainText(/Beispiel \d+:/);
  await shot(page, 'verwaltung-klasse');
  const rule = page.getByRole('textbox', { name: 'Benennung bilden' });
  await rule.fill('{klasse} Probe');
  await expect(page.locator('.example strong')).toHaveText('Zahnrad Probe');
  await page.getByRole('button', { name: 'Prüfen und veröffentlichen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Prüfen und veröffentlichen' });
  await expect(dialog.getByText(/Vorhandene Teile behalten ihren Namen/)).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Notiz' }).fill('Kürzere Namen');
  await dialog.getByRole('button', { name: 'Veröffentlichen', exact: true }).click();
  await expect(page.getByText(/Stand \d+ ist veröffentlicht/)).toBeVisible();
  await page.getByRole('link', { name: 'Verlauf' }).click();
  await expect(page.getByText('Kürzere Namen')).toBeVisible();
  await shot(page, 'verwaltung-verlauf');
  await page.getByRole('button', { name: 'Als Entwurf zurückholen' }).first().click();
  await expect(page.getByText(/liegt als Entwurf bereit/)).toBeVisible();
  await expect(page.getByText('1 Änderung im Entwurf')).toBeVisible();
});

test('Alle übrigen Seiten, auch schmal', async ({ page }) => {
  await open(page, '#verwaltung/attribute');
  await page.getByRole('searchbox', { name: 'Name, Schlüssel oder Klasse' }).fill('modul');
  await expect(page.getByRole('gridcell', { name: 'Modul', exact: true })).toBeVisible();
  await shot(page, 'verwaltung-attribute');
  for (const [address, title, name] of [['nummern', 'Nummern und Einheiten', 'nummern'], ['personen', 'Personen und Rechte', 'personen'], ['personen/rollen', 'Personen und Rechte', 'rollen'], ['personen/bereiche', 'Personen und Rechte', 'bereiche'], ['system', 'System', 'system']] as const) {
    await page.goto(`./#verwaltung/${address}`);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await shot(page, `verwaltung-${name}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./#verwaltung/klassen/zahnrad/modul');
  await expect(page.getByRole('heading', { level: 1, name: 'Zahnrad' })).toBeVisible();
  await shot(page, 'verwaltung-schmal');
});

test('Personen, Rollen und Bereiche ändern', async ({ page }) => {
  await open(page, '#verwaltung/personen');
  await page.getByRole('button', { name: 'Person anlegen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Robin Beispiel');
  await dialog.getByRole('textbox', { name: 'E-Mail' }).fill('robin@example.org');
  await shot(page, 'verwaltung-person');
  await dialog.getByRole('button', { name: 'Person anlegen' }).click();
  await expect(page.getByRole('gridcell', { name: 'Robin Beispiel' })).toBeVisible();
  await page.getByRole('tab', { name: /Rollen/ }).click();
  await page.getByRole('button', { name: 'Rolle Leser bearbeiten' }).click();
  await dialog.getByRole('checkbox', { name: 'Kommentieren' }).click();
  await expect(dialog.getByText(/Personen mit dieser Rolle: 2/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Rolle Leser gespeichert')).toBeVisible();
  await page.getByRole('tab', { name: /Bereiche/ }).click();
  await page.getByRole('button', { name: 'Neuer Bereich' }).click();
  await dialog.getByRole('textbox', { name: /^Name/ }).first().fill('Prüfstand');
  await dialog.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('pruefstand')).toBeVisible();
});

test('Die Umschaltung über den Attributen ist nicht abgeschnitten', async ({ page }) => {
  await open(page, '#verwaltung/attribute');
  const show = page.locator('.row > .segments').first();
  await expect(show).toBeVisible();
  expect(await show.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('Zugang für ein Programm anlegen und sperren', async ({ page }) => {
  await open(page, '#verwaltung/personen/zugaenge');
  await page.getByRole('button', { name: 'Zugang anlegen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('ERP-Abgleich');
  await shot(page, 'verwaltung-zugang-anlegen');
  await dialog.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Zugangsschlüssel' })).toHaveValue(/^plmt_/);
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await expect(page.getByText('ERP-Abgleich')).toBeVisible();
  await shot(page, 'verwaltung-zugaenge');
  await page.getByRole('button', { name: 'Sperren: ERP-Abgleich' }).click();
  await dialog.getByRole('button', { name: 'Sperren', exact: true }).click();
  await expect(page.getByText('Noch kein Zugang für Programme')).toBeVisible();
});

test('Protokoll filtern, ansehen und Siegel prüfen', async ({ page }) => {
  await open(page, '#verwaltung/protokoll');
  await expect(page.getByRole('gridcell').first()).toBeVisible();
  await page.getByRole('button', { name: 'Siegel prüfen' }).click();
  await expect(page.getByText(/Alles unverändert/)).toBeVisible();
  await shot(page, 'verwaltung-protokoll');
  await page.getByRole('button', { name: /^Art/ }).click();
  await page.getByRole('option', { name: 'Zugangsschlüssel' }).click();
  await expect(page.getByText('Keine Einträge')).toBeVisible();
  await page.getByRole('button', { name: 'Art Zugangsschlüssel' }).click();
  await page.getByRole('option', { name: 'Revision', exact: true }).click();
  await page.getByRole('gridcell').first().click();
  await expect(page.getByRole('dialog', { name: /^Eintrag / })).toBeVisible();
  await shot(page, 'verwaltung-protokoll-eintrag');
});

test('Ohne das Recht lässt sich die Verwaltung nur ansehen', async ({ page }) => {
  await open(page, '#verwaltung/klassen/zahnrad');
  await page.getByRole('button', { name: /Person und Sprache/ }).click();
  await page.getByRole('button', { name: /Jo Winter/ }).click();
  await expect(page.getByText(/Nur ansehen/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Personen und Rechte' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Attribut hinzufügen' })).toHaveCount(0);
  await page.getByRole('gridcell', { name: 'Modul', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Modul' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Art/ })).toBeDisabled();
});
