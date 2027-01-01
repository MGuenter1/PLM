// Der ganze Weg mit echter Anmeldung: Link, Kennwort, Firmenkonto, Freigabe mit erneuter Anmeldung
import { expect, test, type Page } from '@playwright/test';
import { shot } from './hilfe.ts';

const GOOD = 'vier kleine Wörter zusammen';
const prepare = async (email: string) => await (await fetch(`http://127.0.0.1:4179/?email=${email}`)).json() as { link: string; partId: number };
const menu = (page: Page) => page.getByRole('button', { name: /^Person und Sprache/ }).click();

test('vom Link über das Kennwort bis zur Freigabe', async ({ page }) => {
  const { link, partId } = await prepare('chris@firma.example');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Willkommen, Chris Beispiel' })).toBeVisible();
  expect(page.url(), 'das Geheimnis steht nicht mehr in der Adresse').not.toContain('#');
  await page.getByLabel('Neues Kennwort').fill('passwort1234'); await page.getByLabel('Kennwort wiederholen').fill('passwort1234');
  await page.getByRole('button', { name: 'Kennwort festlegen' }).click();
  await expect(page.getByText('leicht zu erraten')).toBeVisible();
  await shot(page, 'konto-einladung');
  await page.getByLabel('Neues Kennwort').fill(GOOD); await page.getByLabel('Kennwort wiederholen').fill(GOOD); await page.keyboard.press('Enter');
  await expect(page.getByRole('navigation').first()).toBeVisible();

  await page.goto(`/bauteile/${partId}`);
  const release = page.getByRole('button', { name: 'Freigeben', exact: true });
  await release.click();
  const dialog = page.getByRole('dialog'), confirm = dialog.getByRole('button', { name: 'Freigeben', exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel('Kennwort zur Bestätigung').fill('falsch'); await confirm.click();
  await expect(dialog.getByText('Das Kennwort stimmt nicht.').first()).toBeVisible();
  await shot(page, 'konto-freigabe');
  await dialog.getByLabel('Kennwort zur Bestätigung').fill(GOOD); await confirm.click();
  await expect(dialog).toBeHidden(); await expect(release).toBeHidden();

  // Sitzung endet: dieselbe Seite fragt nach der Anmeldung und geht danach dort weiter
  await page.context().clearCookies(); await page.goto(`/bauteile/${partId}`);
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
  await shot(page, 'konto-anmelden');
  await page.getByLabel('E-Mail-Adresse').fill('chris@firma.example'); await page.getByLabel('Kennwort', { exact: true }).fill('falsch falsch'); await page.keyboard.press('Enter');
  await expect(page.getByText('E-Mail-Adresse oder Kennwort stimmt nicht.')).toBeVisible();
  await page.getByLabel('Kennwort', { exact: true }).fill(GOOD); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /Welle für chris/ })).toBeVisible();

  await menu(page); await page.getByRole('button', { name: 'Kennwort ändern' }).click();
  const change = page.getByRole('dialog', { name: 'Kennwort ändern' });
  await change.getByLabel('Bisheriges Kennwort').fill(GOOD); await change.getByLabel('Neues Kennwort').fill('noch ein langer Satz'); await change.getByLabel('Kennwort wiederholen').fill('noch ein langer Satz');
  await change.getByRole('button', { name: 'Kennwort ändern' }).click();
  await expect(page.getByText('Kennwort geändert.')).toBeVisible();
  await menu(page); await page.getByRole('button', { name: 'Abmelden', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
});

test('mit dem Firmenkonto anmelden und freigeben', async ({ page }) => {
  const { partId } = await prepare('andere@firma.example');
  await page.goto(`/bauteile/${partId}`);
  await page.getByRole('button', { name: 'Mit Musterfirma anmelden' }).click();
  await expect(page.getByRole('heading', { name: /Welle für andere/ })).toBeVisible();
  await page.getByRole('button', { name: 'Freigeben', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Mit Firmenkonto bestätigen' }).click();
  await expect(dialog.getByText('Bestätigt')).toBeVisible();
  await dialog.getByRole('button', { name: 'Freigeben', exact: true }).click();
  await expect(dialog).toBeHidden(); await expect(page.getByText('Freigegeben').first()).toBeVisible();
});

test('eine neue Person einladen, ihr Link führt zum Kennwort', async ({ page, browser }) => {
  const { link } = await prepare('leitung@firma.example');
  await page.goto(link);
  await page.getByLabel('Neues Kennwort').fill(GOOD); await page.getByLabel('Kennwort wiederholen').fill(GOOD); await page.keyboard.press('Enter');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await page.goto('/verwaltung/personen');
  await page.getByRole('button', { name: 'Person anlegen' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Robin Neu'); await dialog.getByRole('textbox', { name: 'E-Mail' }).fill('robin@firma.example');
  await dialog.getByRole('button', { name: 'Person anlegen' }).click();
  await page.getByRole('gridcell', { name: 'Robin Neu' }).click();
  await dialog.getByRole('button', { name: 'Link erstellen' }).click();
  const field = dialog.getByRole('textbox', { name: 'Link zur Anmeldung' });
  await expect(field).toHaveValue(/\/einladung#.+/);
  await shot(page, 'konto-link');
  const other = await browser.newPage();
  await other.goto(await field.inputValue());
  await expect(other.getByRole('heading', { name: 'Willkommen, Robin Neu' })).toBeVisible();
  await other.close();
});
