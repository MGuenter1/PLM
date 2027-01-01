// Prüft die gebaute Vorschau im echten Browser. Vorher: npm run build:preview
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => { const url = new URL(r.url()); if (!['127.0.0.1', ''].includes(url.hostname)) errors.push(`Zugriff nach außen: ${r.url()}`); });
});
test.afterEach(() => expect(errors).toEqual([]));

const open = async (page: Page, address = '') => { await page.goto(`./${address}`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 }); };
const find = async (page: Page, text: string, number = text) => { await page.locator('#search').fill(text); await page.getByRole('option', { name: number }).first().click(); };
const audit = async (page: Page) => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()).violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 5).join(' | ')}`);
/** Bild in hell und dunkel, dazu die Prüfung auf Barrierefreiheit */
const shot = async (page: Page, name: string) => { for (const colorScheme of ['light', 'dark'] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: `test-results/bilder/${name}-${colorScheme === 'light' ? 'hell' : 'dunkel'}.png` }); expect(await audit(page), `${name} ${colorScheme}`).toEqual([]); } };

test('Übersicht und Liste zeigen Daten aus der Datenbank im Browser', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('link', { name: /2\.038 Bauteile/ })).toBeVisible();
  await shot(page, 'start');
  await page.getByRole('link', { name: 'Bauteile', exact: true }).click();
  await expect(page.getByRole('heading', { name: /2\.038 Bauteile/ })).toBeVisible();
  await shot(page, 'liste');
  // Weit nach unten blättern: Zeilen werden nachgeladen
  await page.getByRole('grid').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(page.getByRole('gridcell', { name: '201999', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '12 weitere' }).first().click();
  await page.getByRole('checkbox', { name: /Zahnrad/ }).check();
  await expect(page.getByRole('heading', { name: /^40 Bauteile/ })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Modul' })).toBeVisible();   // Spalten passen sich der Klasse an
});

test('Datenblatt zeigt Revisionen, Änderungen und fehlende Angaben', async ({ page }) => {
  await open(page);
  await find(page, 'zahnrad z54', '100411');
  await expect(page.getByRole('heading', { name: 'Zahnrad z54' })).toBeVisible();
  await expect(page.getByText('2 Punkte sind bis zur Freigabe offen')).toBeVisible();
  await expect(page.getByText('B: 28 mm')).toBeVisible();
  await expect(page.locator('.facts').getByText('· Kim Lang')).toBeVisible();   // wer die Revision angelegt hat
  await expect.poll(() => page.locator('.picture img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(320);
  await shot(page, 'datenblatt');
  await page.getByRole('link', { name: /Rev\. B Freigegeben/ }).click();
  await expect(page.getByText('Freigegeben am')).toBeVisible();
  await expect(page.getByText(/bis zur Freigabe offen/)).toHaveCount(0);
  await page.goBack();
  await expect(page.getByText('2 Punkte sind bis zur Freigabe offen')).toBeVisible();
});

test('Datenblatt: ändern, zurücknehmen, kommentieren, Dokument anhängen, vergleichen, Revision weitergeben', async ({ page }) => {
  await open(page);
  await find(page, '100411');
  const main = page.getByRole('main'), width = main.getByRole('textbox', { name: 'Breite' });
  await width.fill('31');
  await width.press('Enter');
  await expect(page.getByText('Breite gespeichert: 31 mm')).toBeVisible();
  await expect(main.getByText('Breite: 30 mm → 31 mm')).toBeVisible();   // steht sofort im Verlauf
  await page.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(width).toHaveValue('30');
  await width.fill('44');
  await width.press('Escape');
  await expect(width).toHaveValue('30');
  await width.fill('-5');   // außerhalb der Grenzen: Meldung am Feld, nichts gespeichert
  await width.press('Enter');
  await expect(main.locator('.fielderror')).toBeVisible();
  await width.press('Escape');
  await page.getByRole('button', { name: 'Härtetiefe', exact: true }).click();   // Sprung zur offenen Angabe
  await expect(main.getByRole('textbox', { name: 'Härtetiefe' })).toBeFocused();
  await page.keyboard.type('0,7');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Ein Punkt ist bis zur Freigabe offen')).toBeVisible();
  await main.getByRole('textbox', { name: 'Kommentar schreiben' }).fill('Bitte die Härte ergänzen');
  await page.getByRole('button', { name: 'Senden' }).click();
  await expect(main.getByText('Bitte die Härte ergänzen')).toBeVisible();
  await main.locator('input[type=file]').setInputFiles({ name: 'Zahnrad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Beispiel') });
  await shot(page, 'dokument');
  await page.getByRole('button', { name: 'Anhängen', exact: true }).click();
  await page.getByRole('button', { name: 'Zahnrad.pdf entfernen' }).click();
  await expect(main.getByText('Keine Dokumente.')).toBeVisible();
  await page.getByRole('button', { name: 'Rückgängig' }).last().click();
  await expect(main.getByRole('link', { name: 'Zahnrad.pdf' })).toBeVisible();
  await page.getByRole('button', { name: 'Zur Prüfung geben' }).click();   // es fehlt noch die Härte
  await page.getByRole('dialog').getByRole('button', { name: 'Zur Prüfung geben' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Härte');
  await shot(page, 'pruefung');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Vergleichen' }).click();
  await expect(page.getByRole('row', { name: /Masse 1,62 kg 1,75 kg/ })).toBeVisible();
  await shot(page, 'vergleich');
  await page.getByRole('radiogroup', { name: /Revisionen 100411/ }).first().getByRole('radio', { name: 'A' }).click();
  await expect(page.getByRole('row', { name: /Attribut 100411 A 100411 C/ })).toBeVisible();
});

test('Datenblatt: ersetzen mit Vorschau, neue Revision, Baugruppe mit Stückliste', async ({ page }) => {
  await open(page);
  await find(page, '100400');
  await expect(page.getByRole('main').getByText('Rillenkugellager 6306-2RS')).toBeVisible();
  await shot(page, 'baugruppe');
  await page.getByRole('link', { name: /Rillenkugellager 6306-2RS/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /6306-2RS/ })).toBeVisible();
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('menuitem', { name: 'In Baugruppen ersetzen' }).click();
  const dialog = page.getByRole('dialog', { name: /in Baugruppen ersetzen/ });
  await dialog.getByRole('button', { name: /Ersetzen durch/ }).click();
  await page.keyboard.type('6308');
  await page.getByRole('option', { name: /6308/ }).first().click();
  await expect(dialog.getByText(/Betroffene Baugruppen: \d+/)).toBeVisible();
  await shot(page, 'ersetzen');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Neue Revision' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Andere Dichtung');
  await page.getByRole('dialog').getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.getByRole('link', { name: /Rev\. B In Arbeit/ })).toBeVisible();
});

/** Tempo eines Menschen: 130 ms je Taste, vor jedem Schritt 0,6 s zum Hinsehen */
const pace = (page: Page) => ({ type: async (text: string) => { await page.waitForTimeout(600); await page.keyboard.type(text, { delay: 130 }); }, press: async (key: string) => { await page.waitForTimeout(600); await page.keyboard.press(key); } });

test('Neues Bauteil in unter 30 Sekunden, ein ähnliches in unter 10 Sekunden', async ({ page }, info) => {
  await open(page);
  const hand = pace(page), main = page.getByRole('main');
  let start = Date.now();
  await hand.press('ControlOrMeta+k');
  await hand.type('neues bau');
  await hand.press('Enter');
  await main.getByRole('button', { name: /^Klasse/ }).click();
  await hand.type('zahnrad');
  await hand.press('Enter');
  for (const [name, value] of [['Zähnezahl', '48'], ['Modul', '2,5'], ['Breite', '26']] as const) { await main.getByRole('textbox', { name }).click(); await hand.type(value); }
  await hand.press('ControlOrMeta+Enter');
  await expect(page.getByText(/\d+ angelegt: Zahnrad z48/)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: /Zahnrad z48/ })).toBeVisible();
  const fresh = Date.now() - start;
  start = Date.now();
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.waitForTimeout(600);
  await page.getByRole('menuitem', { name: 'Als Vorlage kopieren' }).click();
  await main.getByRole('textbox', { name: 'Zähnezahl' }).fill('');
  await hand.type('52');
  await hand.press('ControlOrMeta+Enter');
  await expect(page.getByRole('heading', { level: 1, name: /Zahnrad z52/ })).toBeVisible();
  const similar = Date.now() - start;
  info.annotations.push({ type: 'Messwert', description: `neu ${(fresh / 1000).toFixed(1)} s, ähnlich ${(similar / 1000).toFixed(1)} s` });
  console.log(`Anlegen: neu ${(fresh / 1000).toFixed(1)} s, ähnlich ${(similar / 1000).toFixed(1)} s`);
  expect(fresh).toBeLessThan(30_000);
  expect(similar).toBeLessThan(10_000);
  await page.getByRole('button', { name: 'Rückgängig' }).last().click();
  await expect(page.getByRole('heading', { name: /Bauteile/ })).toBeVisible();
});

test('Anlegen zeigt Ähnliches beim Tippen und verlangt für Doppeltes einen Grund', async ({ page }) => {
  await open(page, `#x-${Buffer.from('bauteile/neu?klasse=zahnrad').toString('hex')}`);
  const main = page.getByRole('main');
  await main.getByRole('textbox', { name: 'Zähnezahl' }).fill('54');
  await expect(main.getByRole('link', { name: /Zahnrad z54/ })).toBeVisible();
  await main.getByRole('textbox', { name: 'Modul' }).fill('2,25');
  await shot(page, 'anlegen');
  await main.getByRole('textbox', { name: 'Benennung' }).fill('Zahnrad z54');
  await page.getByRole('button', { name: 'Anlegen', exact: true }).click();
  await expect(main.getByText('Dieses Bauteil gibt es wohl schon')).toBeVisible();
  await shot(page, 'doppelt');
  await main.getByRole('textbox', { name: 'Warum trotzdem ein neues?' }).fill('Andere Lagerung');
  await page.getByRole('button', { name: 'Anlegen und weiteres' }).click();
  await expect(page.getByText(/angelegt: Zahnrad z54/)).toBeVisible();
  await expect(main.getByRole('textbox', { name: 'Zähnezahl' })).toHaveValue('54');   // das nächste Teil der Reihe
});

test('Liste: ausschließen, weitere Filter, verbaut in, Ansicht speichern', async ({ page }) => {
  await open(page);
  await page.getByRole('link', { name: 'Bauteile', exact: true }).click();
  const title = page.getByRole('heading', { level: 1 }), chips = page.locator('.chips'), total = async () => Number((await title.innerText()).match(/^([\d.]+)/)![1]!.replace('.', ''));
  await expect(title).toHaveText(/2\.038 Bauteile/);
  const box = page.locator('.facet', { has: page.getByRole('heading', { name: 'Status' }) });
  await box.getByRole('button', { name: 'Freigegeben ausschließen' }).click();
  await expect(chips.getByText('nicht Freigegeben')).toBeVisible();
  await expect.poll(total).toBeLessThan(1000);
  await chips.getByRole('button', { name: 'nicht Freigegeben entfernen' }).click();
  await expect(title).toHaveText(/2\.038 Bauteile/);
  await page.getByRole('button', { name: /^Weitere Filter/ }).click();
  await page.keyboard.type('bestell');
  await page.getByRole('option', { name: /Bestellnummer/ }).click();
  await page.getByRole('searchbox', { name: 'Bestellnummer enthält' }).fill('6306');
  await page.keyboard.press('Enter');
  await expect(chips.getByText('Bestellnummer enthält „6306“')).toBeVisible();
  await expect.poll(total).toBeLessThan(20);
  await page.getByRole('button', { name: 'Alle Filter löschen' }).click();
  await page.getByRole('button', { name: /^Verbaut in Baugruppe/ }).click();
  await page.keyboard.type('100400');
  await page.getByRole('option', { name: /100400/ }).click();
  await expect(title).toHaveText(/^[78] Bauteile/);
  await page.getByRole('checkbox', { name: 'ohne 3D-Modell' }).check();
  await expect(chips.getByText('ohne 3D-Modell')).toBeVisible();
  await shot(page, 'liste-filter');
  await page.getByRole('button', { name: 'Ansichten' }).click();
  await page.getByRole('button', { name: 'Ansicht speichern' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: /Name/ }).fill('Zwischenwelle ohne 3D');
  await shot(page, 'ansicht-speichern');
  await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Ansicht „Zwischenwelle ohne 3D“ gespeichert')).toBeVisible();
  await page.getByRole('button', { name: 'Alle Filter löschen' }).click();
  await expect(title).toHaveText(/2\.038 Bauteile/);
  await page.getByRole('button', { name: /Zwischenwelle ohne 3D/ }).click();
  await shot(page, 'ansichten');
  await page.getByRole('dialog', { name: 'Ansichten' }).getByRole('button', { name: 'Zwischenwelle ohne 3D', exact: true }).click();
  await expect(chips.getByText('ohne 3D-Modell')).toBeVisible();
});

test('Massenänderung zeigt vorher, was geschieht, und lässt sich zurücknehmen', async ({ page }) => {
  await open(page, `#x-${Buffer.from(`bauteile?filter=${encodeURIComponent(JSON.stringify([{ key: '$class', op: 'in', values: ['zahnrad'] }]))}`).toString('hex')}`);
  await expect(page.getByRole('heading', { name: /^40 Bauteile/ })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Alle auswählen' }).check();
  await expect(page.getByText('40 Bauteile ausgewählt')).toBeVisible();
  await page.getByRole('button', { name: 'Gemeinsam ändern' }).click();
  const dialog = page.getByRole('dialog', { name: '40 Bauteile ändern' });
  await dialog.getByRole('button', { name: /Angabe wählen/ }).click();
  await page.keyboard.type('qualit');
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: /^Qualität Auswählen/ }).click();
  await page.getByRole('option', { name: 'DIN 6' }).click();
  await expect(dialog.getByText('ändern sich direkt')).toBeVisible();
  await dialog.getByRole('radio', { name: 'Freigegebene bekommen eine neue Revision' }).click();
  await dialog.getByRole('textbox', { name: 'Titel der Änderung' }).fill('Verzahnung verfeinern');
  await expect(dialog.getByText(/Wert stimmt schon|bekommen eine neue Revision/).last()).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^\d+ ändern$/ })).toBeEnabled();
  await shot(page, 'massenaenderung');
  await dialog.getByRole('button', { name: /^\d+ ändern$/ }).click();
  await expect(page.getByText(/\d+ Bauteile geändert/)).toBeVisible();
  await expect(page.getByText('40 Bauteile ausgewählt')).toHaveCount(0);
  await page.getByRole('button', { name: 'Rückgängig' }).last().click();
  await expect(page.getByText(/Zurückgenommen: \d+ Bauteile geändert/)).toBeVisible();
  // Zwei auswählen und vergleichen
  const boxes = page.getByRole('grid').getByRole('checkbox', { name: 'Zeile auswählen' });
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await shot(page, 'auswahl');
  await page.getByRole('button', { name: 'Vergleichen' }).click();
  await expect(page.getByRole('heading', { name: 'Vergleich' })).toBeVisible();
});

test('Übersicht zeigt eigene Arbeit und zuletzt Geöffnetes', async ({ page }) => {
  await open(page);
  const box = (name: string) => page.locator('.box', { has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) });
  await expect(box('Zuletzt geöffnet').getByText('Hier erscheinen die Bauteile')).toBeVisible();
  await find(page, '100411');
  await expect(page.getByRole('heading', { name: 'Zahnrad z54' })).toBeVisible();
  await page.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await page.getByRole('menuitem', { name: 'Als Vorlage kopieren' }).click();
  await page.getByRole('main').getByRole('textbox', { name: 'Zähnezahl' }).fill('55');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(page.getByRole('heading', { level: 1, name: /Zahnrad z55/ })).toBeVisible();
  await page.getByRole('link', { name: 'Start' }).click();
  await expect(box('Zuletzt geöffnet').getByRole('link')).toHaveText([/Zahnrad z55/, /Zahnrad z54/]);
  await expect(box('Meine Arbeit').getByRole('link', { name: /Zahnrad z55/ })).toBeVisible();
  await shot(page, 'uebersicht');
});

test('Stückliste lässt sich aufklappen, Klassen lassen sich ansehen', async ({ page }) => {
  await open(page);
  await find(page, '100100');
  await page.getByRole('button', { name: 'Stückliste öffnen' }).click();
  await page.getByRole('row', { name: /Zwischenwelle, montiert/ }).getByRole('button', { name: 'Aufklappen' }).click();
  await expect(page.getByText('Rillenkugellager 6306-2RS')).toBeVisible();
  await shot(page, 'struktur');
  await page.getByRole('link', { name: 'Verwaltung' }).click();
  await page.getByRole('link', { name: /Zahnrad/ }).click();
  await expect(page.getByRole('cell', { name: 'Zähnezahl' })).toBeVisible();
  await shot(page, 'klassen');
});

test('Hochladen, Person wechseln, Sprache, Neuladen und Zurücksetzen', async ({ page }) => {
  await open(page);
  await page.locator('#upload').setInputFiles({ name: 'Halter.step', mimeType: 'model/step', buffer: Buffer.alloc(9_000_000, 7) });
  await expect(page.getByText('Gespeichert: 9 MB')).toBeVisible();
  await page.getByRole('button', { name: /Person und Sprache/ }).click();
  await page.getByRole('button', { name: /Mika Sommer/ }).click();
  await expect(page.getByRole('link', { name: /2\.037 Bauteile/ })).toBeVisible();   // das Kundenprojekt bleibt verborgen
  await page.getByRole('button', { name: /Person und Sprache/ }).click();
  await page.getByRole('radio', { name: 'English' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await page.waitForTimeout(500);   // PGlite schreibt kurz verzögert in den Browserspeicher
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Person and language/ }).click();
  await page.getByRole('button', { name: 'Reset sample data' }).click();
  await page.getByRole('button', { name: 'Yes, reset' }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible({ timeout: 30_000 });
});

test('Ein zweites Fenster arbeitet getrennt und beschädigt nichts', async ({ context, page }) => {
  await open(page);
  const second = await context.newPage();
  await open(second);
  await expect(second.getByRole('main').getByText('dieser Browser speichert hier nichts')).toBeVisible();
  await expect(second.getByRole('link', { name: /2\.038 Bauteile/ })).toBeVisible();
});

test('Strg+K findet Teile, Baugruppen und Befehle, nur mit der Tastatur', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.locator('#search')).toBeFocused();
  await expect(page.getByRole('option', { name: 'Verwaltung' })).toBeVisible();
  await page.keyboard.type('100411');
  await page.keyboard.press('Enter');   // schneller als die Treffer
  await expect(page.getByRole('heading', { name: 'Zahnrad z54' })).toBeVisible();
  await expect(page).toHaveTitle('100411 Zahnrad z54 · PLM');
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('stirnrad');
  await expect(page.getByRole('group', { name: 'Struktur öffnen' }).getByRole('option').first()).toBeVisible();
  await shot(page, 'suche');
  await page.getByRole('group', { name: 'Struktur öffnen' }).getByRole('option', { name: /100100/ }).click();
  await expect(page.getByRole('treegrid', { name: 'Struktur' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('zahnrad');
  await page.getByRole('option', { name: /Alle Treffer/ }).click();
  await expect(page.getByRole('heading', { name: /^\d{2,3} Bauteile/ })).toBeVisible();
  await page.getByRole('button', { name: 'zahnrad entfernen' }).click();
  await expect(page.getByRole('heading', { name: /2\.038 Bauteile/ })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('farben dunkel');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('Glocke zeigt Neues, Farben bleiben nach dem Neuladen, falsche Adressen helfen weiter', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Benachrichtigungen, eine neue' }).press('Enter');
  const panel = page.getByRole('dialog', { name: 'Benachrichtigungen' });
  await expect(panel.getByRole('link')).toHaveCount(2);
  await shot(page, 'glocke');
  await panel.getByRole('link', { name: /Robin Maurer fragt/ }).click();
  await expect(page.getByRole('heading', { name: 'Zahnrad z54' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Benachrichtigungen', exact: true })).toBeVisible();   // alles gelesen
  await page.getByRole('button', { name: /Person und Sprache/ }).click();
  await shot(page, 'person');
  await page.getByRole('radio', { name: 'Dunkel' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.waitForTimeout(500);   // PGlite schreibt kurz verzögert in den Browserspeicher
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Zahnrad z54' })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: /Person und Sprache/ }).click();
  await page.getByRole('radio', { name: 'Wie im System' }).click();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#gibtesnicht'; });
  await expect(page.getByText('Diese Seite gibt es nicht')).toBeVisible();
  await shot(page, 'unbekannt');
  await page.getByRole('link', { name: 'Zur Übersicht' }).click();
  await expect(page.getByRole('heading', { name: 'Übersicht' })).toBeVisible();
});

test('3D-Dateien werden im Browser eingelesen und als Design-BOM übernommen', async ({ page }) => {
  await open(page);
  const folder = 'apps/converter/test/dateien', box = page.locator('.sent > li');
  await page.locator('#upload').setInputFiles({ name: 'kaputt.step', mimeType: 'model/step', buffer: Buffer.from('ISO-10303-21; HEADER;') });
  await expect(page.getByText('Die Datei ließ sich nicht als STEP lesen.')).toBeVisible({ timeout: 30_000 });
  for (const name of ['rolle.iges', 'halter.stl', 'rolle.glb', 'halter.3mf', 'halter.step']) {
    await page.locator('#upload').setInputFiles(`${folder}/${name}`);
    await expect(box.first().getByText(name)).toBeVisible();
    await expect(box.first().getByText(/Gefunden: \d+ neu/)).toBeVisible({ timeout: 30_000 });
  }
  await expect(box.first().getByText('Gefunden: 3 neu')).toBeVisible();
  await shot(page, 'einlesen');
  await box.first().getByRole('button', { name: 'Als Design-BOM übernehmen' }).click();
  await expect(box.first().getByText('Übernommen.')).toBeVisible();
  await find(page, 'Grundplatte', 'Grundplatte');
  await expect(page.getByRole('heading', { level: 1, name: /Grundplatte/ })).toBeVisible();
});
