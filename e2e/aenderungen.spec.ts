// Änderungen und Freigabe in der gebauten Vorschau. Vorher: npm run build:preview
import { expect, expect as check, test, type Page } from '@playwright/test';
import type { Viewer } from '@plm/core/runtime';
import { find, open, shot, watchErrors } from './hilfe.ts';

watchErrors();
const become = async (page: Page, name: RegExp) => { await page.getByRole('button', { name: /Person und Sprache/ }).click(); await page.getByRole('button', { name }).click(); await expect(page.getByRole('dialog', { name: 'Person und Sprache' })).toHaveCount(0); };
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Bereiche' }).getByRole('link', { name }).click();

test('Jede fehlende Angabe ist von der Änderung aus mit einem Klick erreichbar', async ({ page }) => {
  await open(page);
  await nav(page, 'Änderungen');
  await expect(page.getByRole('grid', { name: 'Änderungen' })).toBeVisible();
  await shot(page, 'aenderungen');
  await page.getByRole('link', { name: 'Ä-0001' }).click();
  await expect(page.getByText('3 Punkte sind bis zur Freigabe offen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zur Prüfung geben' })).toBeDisabled();
  await expect(page.getByRole('link', { name: '100100 Stirnradgetriebe SG-200', exact: true })).toBeVisible();   // Auswirkung
  await shot(page, 'aenderung');
  // Ein Klick, und der Cursor steht im richtigen Feld. Das gilt für jeden Punkt.
  for (const [link, field] of [['Härtetiefe fehlt.', 'Härtetiefe'], ['Härte fehlt.', 'Härte von']] as const) {
    await page.getByRole('link', { name: link, exact: true }).click();
    await expect(page.locator(':focus')).toHaveAccessibleName(field);
    await page.goBack();
  }
  await page.getByRole('link', { name: 'Härte fehlt.', exact: true }).click();
  await expect(page.locator(':focus')).toHaveAccessibleName('Härte von');
  await page.keyboard.type('58');
  await page.keyboard.press('Tab');
  await page.keyboard.type('62');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Härte gespeichert/)).toBeVisible();
  await page.getByRole('link', { name: 'Änderung öffnen' }).click();
  await expect(page.getByText('2 Punkte sind bis zur Freigabe offen')).toBeVisible();
  await page.getByRole('link', { name: /Abweichungen zwischen Design-BOM und EBOM/ }).click();
  await expect(page.getByRole('tab', { name: /Abgleich/ })).toHaveAttribute('aria-selected', 'true');
});

test('Aus der Liste in eine Änderung, prüfen lassen, mit zweiter Person gemeinsam freigeben', async ({ page }) => {
  await open(page);
  await nav(page, 'Bauteile');
  await page.locator('#search').fill('lagerdeckel');
  await page.getByRole('option', { name: /Alle Treffer/ }).click();
  const rows = page.getByRole('grid').getByRole('checkbox');
  await expect(rows.nth(2)).toBeVisible();
  await rows.nth(1).click(); await rows.nth(2).click();
  await page.getByRole('button', { name: 'In Änderung aufnehmen' }).click();
  const dialog = page.getByRole('dialog', { name: 'In Änderung aufnehmen' });
  await dialog.getByRole('radio', { name: 'Neue Änderung' }).click();
  await expect(dialog.getByText('2 freigegeben oder zurückgezogen: bekommen eine neue Revision.')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Titel' }).fill('Deckel dichter machen');
  await shot(page, 'aenderung-aufnehmen');
  await dialog.getByRole('button', { name: 'Aufnehmen' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Deckel dichter machen' })).toBeVisible();
  await expect(page.getByText('Alles ist ausgefüllt.')).toBeVisible();
  const items = page.locator('.items').first().getByRole('listitem');
  await expect(items).toHaveCount(2);

  // Ein drittes Teil dazu und wieder zurück
  await page.getByRole('button', { name: 'Bauteil aufnehmen' }).click();
  await page.keyboard.type('100310');
  await page.getByRole('option', { name: /100310/ }).click();
  await expect(items).toHaveCount(3);
  await page.getByRole('button', { name: 'Rückgängig' }).last().click();
  await expect(items).toHaveCount(2);

  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  await page.getByRole('textbox', { name: 'Beschreibung' }).fill('Der O-Ring sitzt tiefer.');
  await shot(page, 'aenderung-bearbeiten');
  await page.getByRole('dialog').getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByText('Der O-Ring sitzt tiefer.')).toBeVisible();
  // Was sich geändert hat, ist von hier aus einen Klick entfernt
  await page.getByRole('link', { name: /mit der vorigen Revision vergleichen/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Vergleich', level: 1 })).toBeVisible();
  await page.goBack();

  await page.getByRole('button', { name: 'Zur Prüfung geben' }).click();
  await shot(page, 'aenderung-einreichen');
  await page.getByRole('dialog').getByRole('button', { name: 'Zur Prüfung geben' }).click();
  // Die eigene Arbeit gibt niemand frei
  await expect(page.getByText('Freigeben muss sie eine zweite Person.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Freigeben' })).toBeDisabled();

  await become(page, /Toni Weiß/);
  await nav(page, 'Start');
  await expect(page.getByRole('heading', { name: 'Zu entscheiden 1' })).toBeVisible();
  await shot(page, 'start-entscheiden');
  await page.getByRole('link', { name: /Deckel dichter machen/ }).click();
  await page.getByRole('button', { name: 'Freigeben' }).click();
  const release = page.getByRole('dialog').getByRole('button', { name: 'Freigeben' });
  await expect(release).toBeDisabled();
  await page.getByRole('checkbox', { name: /Ich bin Toni Weiß/ }).check();
  await shot(page, 'aenderung-freigeben');
  await release.click();
  await expect(page.getByText('Umgesetzt').first()).toBeVisible();
  await expect(items.getByText('Freigegeben')).toHaveCount(2);
  await shot(page, 'aenderung-umgesetzt');
  await become(page, /Alex Berger/);
  await page.getByRole('button', { name: /Benachrichtigungen, / }).click();
  await expect(page.getByRole('dialog', { name: 'Benachrichtigungen' }).getByRole('link', { name: /Deckel dichter machen ist freigegeben/ })).toBeVisible();
});

test('Neue Änderung über die Suche, zurückziehen und ablösen, Teil beobachten', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('neue änderung');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').getByRole('textbox', { name: 'Titel' }).fill('Altes Lager ablösen');
  await shot(page, 'aenderung-neu');
  await page.getByRole('dialog').getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.getByText('Noch kein Teil.')).toBeVisible();
  await page.getByRole('button', { name: 'Bauteil aufnehmen' }).click();
  await page.keyboard.type('100413');
  await page.getByRole('option', { name: /100413/ }).click();
  await page.locator('.items').first().getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('menuitem', { name: 'Durch Nachfolger ablösen' }).click();
  await page.getByRole('link', { name: 'Der Nachfolger fehlt.' }).click();
  await expect(page.locator(':focus')).toHaveAccessibleName(/Ersetzt durch/);
  await page.keyboard.press('Enter');
  await page.keyboard.type('100416');
  await page.getByRole('option', { name: /100416/ }).click();
  await expect(page.getByText(/Ersetzt durch gespeichert/)).toBeVisible();
  await page.getByRole('button', { name: 'Beobachten' }).click();
  await expect(page.getByRole('button', { name: 'Beobachtet' })).toHaveAttribute('aria-pressed', 'true');
  await find(page, '100411');
  await expect(page.getByText('Diese Revision gehört zur Änderung Ä-0001')).toBeVisible();
});

test('Kommentar an einer Stelle im 3D-Modell setzen, vom Datenblatt aus wiederfinden, beantworten', async ({ page }) => {
  test.setTimeout(180_000);   // ohne Grafikkarte zeichnet der Prozessor
  const expect = check.configure({ timeout: 20_000 }), ready = () => page.waitForFunction(() => { const s = (globalThis as { plmViewer?: Viewer }).plmViewer?.stats(); return s && s.triangles > 1000; }, undefined, { timeout: 30_000 });
  await open(page);
  await find(page, '100100');
  await page.getByRole('button', { name: 'Stückliste öffnen' }).click();
  await ready();
  await page.getByRole('button', { name: 'Kommentieren' }).click();
  const box = (await page.locator('.viewstage canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width * .62, box.y + box.height * .45);
  const write = page.getByRole('dialog', { name: /Kommentar zu Gehäuse/ });
  await write.getByRole('textbox', { name: 'Kommentar' }).fill('Reicht hier die Wandstärke?');
  await write.getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByRole('button', { name: 'Kommentar 1' })).toBeVisible();
  await shot(page, 'kommentar-3d');
  await page.getByRole('complementary', { name: 'Angaben' }).getByRole('link', { name: 'Datenblatt' }).click();
  await expect(page.getByText('Reicht hier die Wandstärke?')).toBeVisible();
  await page.getByRole('link', { name: 'Stelle im 3D-Modell' }).click();
  const thread = page.getByRole('dialog', { name: 'Kommentar am 3D-Modell' });
  await expect(thread.getByText('Reicht hier die Wandstärke?')).toBeVisible();
  await thread.getByRole('textbox', { name: 'Antwort schreiben' }).fill('Ja, 8 mm.');
  await thread.getByRole('button', { name: 'Antworten' }).click();
  await expect(thread.getByText('Ja, 8 mm.')).toBeVisible();
  await thread.getByRole('button', { name: 'Erledigt' }).click();
  await ready();
  await expect(page.getByRole('button', { name: 'Kommentar 1' })).toHaveCount(0);
});
