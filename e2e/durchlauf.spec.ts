// Ein Auftrag von Anfang bis Ende über alle Ansichten, am Server mit echter Anmeldung und zwei Personen:
// anlegen, verbauen, im 3D-Modell ansehen, Änderung einreichen, mit Kennwort freigeben, wiederfinden, ausgeben.
import { readFile } from 'node:fs/promises';
import { expect as check, test, type Page } from '@playwright/test';
import type { Viewer } from '@plm/core/runtime';
import { audit, find } from './hilfe.ts';

test.describe.configure({ timeout: 180_000 });   // der Prozessor zeichnet das 3D-Modell
const expect = check.configure({ timeout: 15_000 }), GOOD = 'vier kleine Wörter zusammen', ASSEMBLY = 'Zwischenwelle, montiert';
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Bereiche' }).getByRole('link', { name }).click();

test('Vom neuen Bauteil bis zur freigegebenen Stückliste, mit zwei Personen', async ({ browser }) => {
  const errors: string[] = [], person = async () => { const page = await (await browser.newContext()).newPage(); page.on('pageerror', e => errors.push(String(e))); return page; };

  // ----- Kai meldet sich mit dem Firmenkonto an und legt ein Bauteil an -----
  const kai = await person(), main = kai.getByRole('main');
  await kai.goto('/');
  await kai.getByRole('button', { name: 'Mit Musterfirma anmelden' }).click();
  await expect(kai.getByRole('heading', { name: 'Übersicht' })).toBeVisible();
  await kai.getByRole('link', { name: 'Neues Bauteil' }).click();
  await main.getByRole('button', { name: /^Klasse/ }).click();
  await kai.keyboard.type('drehteil'); await kai.keyboard.press('Enter');
  for (const [name, value] of [['Benennung', 'Distanzring'], ['Durchmesser', '44'], ['Länge', '17'], ['Masse', '0,12']] as const) await main.getByRole('textbox', { name }).first().fill(value);
  await main.getByRole('button', { name: /^Werkstoff/ }).first().click(); await kai.keyboard.type('C45'); await kai.keyboard.press('Enter');
  await kai.keyboard.press('ControlOrMeta+Enter');
  await expect(kai.getByText(/\d+ angelegt: /)).toBeVisible();
  const [, number, name] = /(\d{6}) angelegt: (.+)/.exec(await kai.getByText(/\d+ angelegt: /).innerText())!;
  await kai.screenshot({ path: 'test-results/durchlauf-1.png' });

  // ----- … verbaut es im Getriebe, während das 3D-Modell daneben steht -----
  await find(kai, '100100', 'Stirnradgetriebe SG-200');
  await kai.getByRole('button', { name: 'Stückliste öffnen' }).click();
  await kai.waitForFunction(() => ((globalThis as { plmViewer?: Viewer }).plmViewer?.stats().triangles ?? 0) > 1000, undefined, { timeout: 60_000 });
  const row = (text: RegExp | string) => kai.getByRole('treegrid', { name: 'Struktur' }).getByRole('row', { name: text }).first();
  await row(ASSEMBLY).getByRole('button', { name: 'Aufklappen' }).click();
  await row('Lagerdeckel geschlossen').click();
  await expect(kai.getByText('2 Einbauorte markiert')).toBeVisible();   // Auswahl im Baum gilt auch im 3D-Modell
  await row(ASSEMBLY).click();
  await kai.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await kai.getByRole('combobox', { name: 'In Bauteil suchen' }).fill(number!);
  await kai.getByRole('option', { name: new RegExp(number!) }).first().click();
  await kai.getByRole('dialog').getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(kai.getByText(new RegExp(`${number}.* hinzugefügt`)).or(kai.getByText(/hinzugefügt/)).first()).toBeVisible();
  expect(await audit(kai)).toEqual([]);

  // ----- Zwei Fenster ändern dieselbe Menge: das zweite überschreibt nichts und sagt, was dort jetzt steht -----
  const other = await kai.context().newPage(), ring = (page: Page) => page.getByRole('treegrid', { name: 'Struktur' }).getByRole('row', { name: /Distanzring/ }).first(), quantity = (page: Page) => page.getByRole('textbox', { name: /^Menge von Distanzring/ });
  await other.goto(kai.url());
  await other.getByRole('treegrid', { name: 'Struktur' }).getByRole('row', { name: ASSEMBLY }).first().getByRole('button', { name: 'Aufklappen' }).click();
  for (const page of [kai, other]) await ring(page).getByTitle('Menge ändern (F2)').click();
  await quantity(kai).fill('3'); await quantity(other).fill('4');
  await quantity(kai).press('Enter');
  await expect(ring(kai)).toContainText('3 Stk');
  await quantity(other).press('Enter');
  await expect(other.getByText(/Deine (Änderung|Menge) wurde nicht gespeichert/).first()).toBeVisible();
  await expect(ring(other)).toContainText('3 Stk');
  await other.close();

  // ----- … und gibt es in einer Änderung zur Prüfung -----
  await nav(kai, 'Änderungen');
  await kai.screenshot({ path: 'test-results/durchlauf-2.png' });
  await kai.getByRole('button', { name: 'Neue Änderung' }).click();
  await kai.getByRole('dialog').getByRole('textbox', { name: 'Titel' }).fill('Distanzring ergänzen');
  await kai.getByRole('dialog').getByRole('button', { name: 'Anlegen' }).click();
  await kai.getByRole('button', { name: 'Bauteil aufnehmen' }).click();
  await kai.keyboard.type(number!);
  await kai.getByRole('option', { name: new RegExp(number!) }).click();
  await expect(kai.getByText('Alles ist ausgefüllt.')).toBeVisible();
  await kai.getByRole('button', { name: 'Zur Prüfung geben' }).click();
  await kai.getByRole('dialog').getByRole('button', { name: 'Zur Prüfung geben' }).click();
  await expect(kai.getByText('Freigeben muss sie eine zweite Person.')).toBeVisible();
  await expect(kai.getByRole('button', { name: 'Freigeben' })).toBeDisabled();

  // ----- Mona prüft und gibt mit Kennwort frei -----
  const { link } = await (await fetch('http://127.0.0.1:4179/?email=mona@firma.example')).json() as { link: string };
  const mona = await person();
  await mona.goto(link);
  await mona.getByLabel('Neues Kennwort').fill(GOOD); await mona.getByLabel('Kennwort wiederholen').fill(GOOD); await mona.keyboard.press('Enter');
  await mona.getByRole('link', { name: /Distanzring ergänzen/ }).first().click();
  await mona.getByRole('button', { name: 'Freigeben' }).click();
  const dialog = mona.getByRole('dialog');
  await dialog.getByLabel('Kennwort zur Bestätigung').fill(GOOD);
  await dialog.getByRole('button', { name: 'Freigeben' }).click();
  await expect(mona.getByText('Umgesetzt').first()).toBeVisible();

  // ----- Kai sieht es ohne Neuladen, findet die Verwendung und gibt die Stückliste aus -----
  await expect(kai.getByText('Umgesetzt').first()).toBeVisible({ timeout: 30_000 });
  await find(kai, number!, 'Distanzring');
  await expect(kai.getByRole('heading', { level: 1, name: name! })).toBeVisible();
  await expect(main.getByText('Freigegeben').first()).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Verwendung 1' })).toBeVisible();
  await expect(main.getByRole('link', { name: new RegExp(ASSEMBLY) }).first()).toBeVisible();
  await find(kai, '100100', 'Stirnradgetriebe SG-200');
  await kai.getByRole('button', { name: 'Stückliste öffnen' }).click();
  await kai.locator('.paneltools').getByRole('button', { name: 'Weitere Aktionen' }).click();
  await kai.getByRole('menuitem', { name: 'Als Excel, CSV oder PDF ausgeben' }).click();
  const out = kai.getByRole('dialog', { name: /Stückliste ausgeben/ });
  await out.getByText('Alle Ebenen').click(); await out.getByText('CSV', { exact: true }).click();
  const waiting = kai.waitForEvent('download');
  await out.getByRole('button', { name: 'Ausgeben' }).click();
  expect(await readFile(await (await waiting).path(), 'utf8')).toContain(number);
  expect(errors).toEqual([]);
});
