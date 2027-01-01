// Prüft jeden Baustein der Vorschauseite: Aussehen, Barrierefreiheit, Bedienung nur mit der Tastatur. Das Tempo misst tempo.spec.ts.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./#bausteine');
  await expect(page.getByRole('heading', { name: 'Bausteine', level: 1 })).toBeVisible({ timeout: 30_000 });
});
test.afterEach(() => expect(errors).toEqual([]));

const part = (page: Page, id: string) => page.locator(`section#${id}`);
const values = async (page: Page) => JSON.parse(await page.getByTestId('werte').textContent() ?? '{}') as Record<string, unknown>;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const audit = async (page: Page, where?: string) => { const run = new AxeBuilder({ page }).withTags(TAGS); const { violations } = await (where ? run.include(where) : run).analyze(); return violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 5).join(' | ')}`); };

for (const [colorScheme, name] of [['light', 'hell'], ['dark', 'dunkel']] as const) test(`Alle Bausteine ${name}: Bilder und keine Befunde zur Barrierefreiheit`, async ({ page }) => {
  test.slow();
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  await expect(part(page, 'attribute').getByText('104512 Zylinderschraube')).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: await page.locator('.gallery').evaluate(e => e.scrollHeight) + 60 });
  for (const section of await page.locator('.gallery > section').all()) await section.screenshot({ path: `test-results/bilder/bausteine-${await section.getAttribute('id')}-${name}.png` });
  await page.setViewportSize({ width: 1280, height: 800 });
  // Alles, was erst beim Öffnen entsteht
  const open: [string, () => Promise<unknown>, Locator][] = [
    ['menue', () => part(page, 'knoepfe').getByRole('button', { name: 'Aktionen', exact: true }).click(), page.getByRole('menu', { name: 'Aktionen', exact: true })],
    ['fenster', () => part(page, 'knoepfe').getByRole('button', { name: 'Ansicht speichern' }).nth(1).click(), page.getByRole('dialog', { name: 'Ansicht speichern' })],
    ['auswahl', () => part(page, 'attribute').getByRole('button', { name: /^Fertigungsverfahren/ }).click(), page.getByRole('listbox', { name: 'Fertigungsverfahren' })],
    ['lange-auswahl', () => part(page, 'eingaben').getByRole('button', { name: /^Lieferant (?!.*leeren)/ }).click(), page.getByRole('listbox', { name: /^Lieferant/ })],
    ['spalten', () => part(page, 'tabelle').getByRole('button', { name: 'Spalten' }).click(), page.getByRole('dialog', { name: 'Spalten' })],
    ['dialog', () => part(page, 'fenster').getByRole('button', { name: 'Dialog öffnen' }).click(), page.getByRole('dialog', { name: 'Neue Revision' })],
    ['seitenblatt', () => part(page, 'fenster').getByRole('button', { name: 'Seitenblatt öffnen' }).click(), page.getByRole('dialog', { name: /Zylinderschraube/ })],
  ];
  for (const [key, run, shown] of open) {
    await run();
    await expect(shown, key).toBeVisible();
    expect(await audit(page), key).toEqual([]);
    await page.screenshot({ path: `test-results/bilder/offen-${key}-${name}.png` });
    await page.keyboard.press('Escape');
    await expect(shown, key).toBeHidden();
  }
  await part(page, 'fenster').getByRole('button', { name: 'Mit Rückgängig' }).click();
  await expect(page.getByText('Menge in Position 40 von 6 auf 8 geändert')).toBeVisible();
  expect(await audit(page)).toEqual([]);
  await page.screenshot({ path: `test-results/bilder/offen-rueckgaengig-${name}.png` });
});

test('Lostippen auf einer geschlossenen Auswahl öffnet und sucht sie', async ({ page }) => {
  const short = part(page, 'attribute').getByRole('button', { name: /^Beschichtung (?!leeren)/ }), long = part(page, 'eingaben').getByRole('button', { name: /^Lieferant (?!.*leeren)/ });
  await short.focus(); await page.keyboard.type('pho'); await page.keyboard.press('Enter');
  await expect(short).toContainText('Phosphatiert');
  await long.focus(); await page.keyboard.type('340');
  await expect(page.getByRole('combobox', { name: /suchen$/ })).toHaveValue('340');
  await page.keyboard.press('Escape'); await long.click();
  await expect(page.getByRole('combobox', { name: /suchen$/ })).toHaveValue('');
});

test('Alle zwölf Attributtypen lassen sich nur mit der Tastatur ausfüllen', async ({ page }) => {
  const box = part(page, 'attribute'), press = (...keys: string[]) => keys.reduce((before, k) => before.then(() => page.keyboard.press(k)), Promise.resolve()), type = async (text: string) => { await press('ControlOrMeta+a'); await page.keyboard.type(text); };
  await expect(box.getByText('104512 Zylinderschraube')).toBeVisible();
  await box.getByLabel('Prüfvorschrift').focus();
  await type('WN 5000'); await press('Tab');
  await type('Neue Zeile'); await press('Tab');
  await type('28,25 mm'); await press('Tab');
  await type('57'); await press('Tab', 'Tab', 'Space', 'Tab');   // Nein
  await page.keyboard.type('01022028'); await press('Tab');
  if (await page.evaluate(() => document.activeElement?.getAttribute('type') === 'date')) await press('Tab');   // Knopf des Kalenders
  await expect(box.getByRole('button', { name: /^Beschichtung (?!leeren)/ })).toBeFocused();
  await press('Enter'); await expect(page.getByRole('listbox', { name: 'Beschichtung' })).toBeFocused();
  await press('ArrowDown', 'ArrowDown', 'Enter'); await expect(box.getByRole('button', { name: /^Beschichtung (?!leeren)/ })).toBeFocused();
  await press('Tab', 'Tab', 'ArrowDown');   // am Leeren-Knopf vorbei zu den Verfahren
  await expect(page.getByRole('combobox', { name: 'In Fertigungsverfahren suchen' })).toBeFocused();
  await page.keyboard.type('fras'); await press('Enter', 'Escape');   // findet „Fräsen“ auch ohne Umlaut
  await press('Tab', 'Enter');
  await page.keyboard.type('m16 45'.split(' ')[0]!);
  await expect(page.getByRole('option').first()).toContainText('M16');
  await press('ArrowDown', 'Enter');
  await box.getByLabel('Datenblatt des Herstellers').focus();
  await type('https://example.com/neu'); await press('Tab', 'Tab');
  await type('-40'); await press('Tab'); await type('120'); await press('Tab');
  expect(await values(page)).toMatchObject({ pruefvorschrift: 'WN 5000', bemerkung: 'Neue Zeile', breite: 28.25, zaehnezahl: 57, sicherheit: false, gueltig: expect.stringMatching(/^2028-0[12]-0[12]$/), beschichtung: 'phosphatiert', verfahren: ['drehen', 'fräsen', 'schleifen'], ersatz: 104523, datenblatt: 'https://example.com/neu', temperatur: { min: -40, max: 120 }, masse: 2.26 });
});

test('Unlesbare Eingaben bleiben stehen, werden erklärt und ändern den Wert nicht', async ({ page }) => {
  const box = part(page, 'attribute'), width = box.getByLabel('Breite'), teeth = box.getByLabel('Zähnezahl');
  await width.fill('dreißig'); await width.blur();
  await expect(box.getByText('Das ist keine Zahl.')).toBeVisible();
  await expect(width).toHaveAttribute('aria-invalid', 'true');
  await teeth.fill('54,5'); await teeth.blur();
  await expect(box.getByText('Hier geht nur eine ganze Zahl.')).toBeVisible();
  expect(await values(page)).toMatchObject({ breite: 30.5, zaehnezahl: 54 });
  await width.fill('31.75'); await width.blur();
  await expect(box.getByText('Das ist keine Zahl.')).toBeHidden();
  await expect(width).toHaveValue('31,75');
  await box.getByLabel('Einsatztemperatur bis').fill('-50');
  await expect(box.getByText('„von“ ist größer als „bis“.')).toBeVisible();
  await box.getByLabel('Einsatztemperatur bis').fill('-5');
  await expect(box.getByText('„von“ ist größer als „bis“.')).toBeHidden();
});

test('Tabelle: bewegen, auswählen, öffnen, sortieren, Spalten wählen, alles per Tastatur', async ({ page }) => {
  const box = part(page, 'tabelle'), table = box.getByRole('grid', { name: 'Schrauben' }), active = () => table.evaluate(e => document.getElementById(e.getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-rowindex'));
  await table.focus();
  await page.keyboard.press('End');
  await expect(table.getByText('154511')).toBeVisible();
  expect(await active()).toBe('50001');
  await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  await expect(box.getByText('Geöffnet: 104513')).toBeVisible();
  await page.keyboard.press('Space');   // war gewählt, jetzt nicht mehr
  await expect(box.getByText('1 ausgewählt')).toBeVisible();
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowDown');
  await expect(box.getByText('5 ausgewählt')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+a');
  await expect(box.getByText('50.000 ausgewählt')).toBeVisible();
  await box.getByRole('button', { name: 'Attribut setzen' }).press('Enter');
  await expect(page.getByText('50000 Bauteile geändert')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText('Zurückgenommen: 50000 Bauteile geändert')).toBeVisible();
  await expect(box.getByText('50.000 ausgewählt')).toBeVisible();
  const length = table.getByRole('columnheader', { name: 'Länge' }), before = (await length.boundingBox())!.width;
  await length.getByRole('button').press('Shift+ArrowRight');
  await expect.poll(async () => Math.round((await length.boundingBox())!.width - before)).toBe(16);
  await length.getByRole('button').press('Enter'); await length.getByRole('button').press('Enter');
  await expect(length).toHaveAttribute('aria-sort', 'descending');
  await expect(table.getByText('99 mm').first()).toBeVisible();
  await box.getByRole('button', { name: 'Spalten' }).press('Enter');
  await page.getByRole('checkbox', { name: 'Masse' }).press('Space');
  await page.getByRole('button', { name: 'Masse nach vorn' }).press('Enter');
  await page.keyboard.press('Escape');
  await expect(box.getByRole('button', { name: 'Spalten' })).toBeFocused();
  expect(await table.getByRole('columnheader').allInnerTexts()).toEqual(['', 'Nummer', 'Benennung', 'Rev.', 'Status', 'Beschichtung', 'Masse', 'Länge']);
});

test('Baum: aufklappen, zuklappen und zur Oberzeile, alles per Tastatur', async ({ page }) => {
  const tree = part(page, 'baum').getByRole('treegrid', { name: 'Stückliste' }), row = (n: number) => tree.locator(`[aria-rowindex="${n + 1}"]`);
  await tree.focus();
  await page.keyboard.press('End');
  await expect(tree.locator('[aria-rowindex="50001"]')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(row(1)).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(row(2)).toHaveClass(/active/);
  await page.keyboard.press('ArrowLeft');   // zurück zur Oberzeile
  await expect(row(1)).toHaveClass(/active/);
  const rows = Number(await tree.getAttribute('aria-rowcount'));
  await page.keyboard.press('ArrowLeft');
  await expect(row(1)).toHaveAttribute('aria-expanded', 'false');
  expect(Number(await tree.getAttribute('aria-rowcount'))).toBeLessThan(rows);
  await page.keyboard.press('ArrowRight');
  await expect(tree).toHaveAttribute('aria-rowcount', String(rows));
});

test('Zeilen lassen sich mit der Maus und mit der Tastatur verschieben', async ({ page }) => {
  const table = part(page, 'baum').getByRole('grid', { name: 'Arbeitsschritte' }), row = (name: string) => table.getByRole('row', { name }), names = async () => (await table.getByRole('gridcell').allInnerTexts()).map(x => x.split(' ')[0]);
  await row('Gehäuse reinigen').dragTo(row('Welle einsetzen'), { targetPosition: { x: 100, y: 30 } });
  expect(await names()).toEqual(['Lager', 'Welle', 'Gehäuse', 'Deckel']);
  await row('Deckel verschrauben').click();
  await table.press('Alt+ArrowUp');
  await expect.poll(names).toEqual(['Lager', 'Welle', 'Deckel', 'Gehäuse']);
});

test('Fenster halten den Fokus, Menü, Reiter und Grenzen gehen per Tastatur', async ({ page }) => {
  const box = part(page, 'fenster'), opener = box.getByRole('button', { name: 'Dialog öffnen' });
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Neue Revision' });
  await expect(dialog.getByLabel('Grund')).toBeFocused();
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog'))).toBe(true); }
  // Esc schließt zuerst die Auswahl und erst danach den Dialog
  await dialog.getByRole('button', { name: /^Lieferant (?!.*leeren)|^Lieferant$/ }).press('Enter');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await box.getByRole('tab', { name: /Abgleich/ }).press('ArrowLeft');
  await expect(box.getByRole('tab', { name: /EBOM/ })).toBeFocused();
  await expect(box.getByText('Inhalt: ebom')).toBeVisible();
  const bar = box.getByRole('separator', { name: 'Breite von Struktur' });
  await bar.press('ArrowRight');
  await expect(bar).toHaveAttribute('aria-valuenow', '276');
  const place = (await bar.boundingBox())!;
  await page.mouse.move(place.x + 4, place.y + 40); await page.mouse.down(); await page.mouse.move(place.x + 64, place.y + 40, { steps: 4 }); await page.mouse.up();
  await expect(bar).toHaveAttribute('aria-valuenow', '336');
  const menu = part(page, 'knoepfe').getByRole('button', { name: 'Aktionen', exact: true });
  await menu.press('Enter');
  await expect(page.getByRole('menuitem', { name: /Neue Revision/ })).toBeFocused();
  await page.keyboard.press('z');
  await expect(page.getByRole('menuitem', { name: 'Zurückziehen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeFocused();
});
