// Arbeitsplatz Struktur in der gebauten Vorschau: Auswahl, Bearbeiten, Abgleich, Ansichten und der Weg vom STEP zur EBOM
import { expect as check, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import type { Viewer } from '@plm/core/runtime';
import { find, open, shot, watchErrors } from './hilfe.ts';

watchErrors();
// Ohne Grafikkarte zeichnet der Prozessor das 3D-Modell und bremst dabei alles andere. In der CI dauert ein Schritt deshalb ein Mehrfaches.
test.describe.configure({ timeout: 180_000 });
const expect = check.configure({ timeout: 15_000 });
const row = (page: Page, name: RegExp | string) => page.getByRole('row', { name }).first(), tab = (page: Page, name: RegExp) => page.getByRole('tab', { name }).click(), details = (page: Page) => page.getByRole('complementary', { name: 'Angaben' });
/** Das Getriebe SG-200 öffnen und warten, bis das 3D-Modell steht */
const gear = async (page: Page) => {
  await open(page);
  await find(page, '100100');
  await page.getByRole('button', { name: 'Stückliste öffnen' }).click();
  await expect(page.getByRole('treegrid', { name: 'Struktur' })).toBeVisible();
  await page.waitForFunction(() => { const s = (globalThis as { plmViewer?: Viewer }).plmViewer?.stats(); return s && s.triangles > 1000; }, undefined, { timeout: 30_000 });
};
const unfold = (page: Page, name: RegExp) => row(page, name).getByRole('button', { name: 'Aufklappen' }).click();

test('Eine Auswahl gilt für Baum, 3D-Modell und Angaben', async ({ page }) => {
  await gear(page);
  await unfold(page, /Zwischenwelle, montiert/);
  await row(page, /Lagerdeckel geschlossen/).click();
  await expect(page.getByText('2 Einbauorte markiert')).toBeVisible();
  await expect(details(page).getByRole('heading', { name: /Lagerdeckel geschlossen/ })).toBeVisible();
  await shot(page, 'struktur');
  // Umgekehrt: ein Klick auf das Gehäuse im 3D-Modell öffnet den Zweig im Baum
  await page.emulateMedia({ colorScheme: 'light' });
  const box = (await page.locator('.viewstage canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width * .62, box.y + box.height * .45);
  await expect(page.locator('.tr[aria-selected=true], .tr.active').first()).toContainText('Gehäuse');
  await expect(details(page).getByRole('heading', { level: 2 })).toContainText('Gehäuse');
  // Die Adresse merkt sich die Stelle
  await page.waitForTimeout(400);
  await page.reload();
  await expect(details(page).getByRole('heading', { level: 2 })).toContainText('Gehäuse', { timeout: 30_000 });
});

test('EBOM in der Zeile, mit der Maus, mit der Tastatur und aus Excel bearbeiten', async ({ page }) => {
  await gear(page);
  await unfold(page, /Zwischenwelle, montiert/);
  const table = page.getByRole('treegrid', { name: 'Struktur' }), names = async () => (await table.getByRole('row').allTextContents()).filter(x => /Zahnrad z54|Ritzel z20/.test(x)).map(x => /Zahnrad|Ritzel/.exec(x)![0]);
  await row(page, /Lagerdeckel geschlossen/).click();
  await table.press('F2');
  await page.getByRole('textbox', { name: /Menge von Lagerdeckel/ }).fill('3');
  await page.keyboard.press('Enter');
  await expect(row(page, /Lagerdeckel geschlossen/)).toContainText('3 Stk');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row(page, /Lagerdeckel geschlossen/)).toContainText('2 Stk');
  // Durch ein anderes Teil ersetzen: eigener Abschnitt mit Abbrechen, getrennt von den Alternativteilen
  const swap = details(page).getByRole('group', { name: 'Durch anderes Teil ersetzen' }), start = details(page).getByRole('button', { name: 'Durch anderes Teil ersetzen' });
  await start.click(); await swap.getByRole('button', { name: 'Abbrechen' }).click(); await expect(swap).toHaveCount(0);
  await start.click(); await swap.getByRole('button', { name: /Neues Teil suchen/ }).click();
  await page.keyboard.type('100213');
  await page.getByRole('option', { name: /Zylinderstift/ }).click();
  await expect(row(page, /Zylinderstift ISO 8734/)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row(page, /Lagerdeckel geschlossen/)).toBeVisible();
  // Reihenfolge mit der Tastatur, zurück mit der Maus
  expect(await names()).toEqual(['Zahnrad', 'Ritzel']);
  await row(page, /Ritzel z20/).click();
  await table.press('Alt+ArrowUp');
  await expect.poll(names).toEqual(['Ritzel', 'Zahnrad']);
  await row(page, /Ritzel z20/).dragTo(row(page, /Zahnrad z54/), { targetPosition: { x: 120, y: 30 } });
  await expect.poll(names).toEqual(['Zahnrad', 'Ritzel']);
  // In eine andere Baugruppe ziehen
  await row(page, /Ritzel z20/).dragTo(row(page, /Abtriebswelle, montiert/), { targetPosition: { x: 120, y: 17 } });
  await expect(page.getByText('Ritzel z20 nach Abtriebswelle, montiert verschoben')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(names).toEqual(['Zahnrad', 'Ritzel']);
  // Aus Excel, mit einer falschen Nummer
  await row(page, /Zwischenwelle, montiert/).click();
  await table.evaluate(el => { const data = new DataTransfer(); data.setData('text/plain', 'Pos.\tNummer\tMenge\n210\t100213\t4\n220\t999999\t1'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Nummer nicht gefunden')).toBeVisible();
  await shot(page, 'einfuegen');
  await dialog.getByRole('textbox').fill('210\t100213\t4\n220\t100212\t1');
  await dialog.getByRole('button', { name: '2 Positionen einfügen' }).click();
  await expect(page.getByText('2 Positionen eingefügt')).toBeVisible();
  // Einzeln hinzufügen
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'In Bauteil suchen' })).toBeFocused();   // wer gleich tippt, sucht
  await page.getByRole('combobox', { name: 'In Bauteil suchen' }).fill('Getriebeöl');
  await page.getByRole('option', { name: /Getriebeöl/ }).first().click();
  await dialog.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(page.getByText(/Getriebeöl.* hinzugefügt/)).toBeVisible();
});

test('Design-BOM von Hand bearbeiten und als Referenz kennzeichnen', async ({ page }) => {
  await gear(page);
  await tab(page, /Design-BOM/);
  await unfold(page, /Zwischenwelle, montiert/);
  await row(page, /Zahnrad z54/).click();
  await details(page).getByRole('switch', { name: /Referenz/ }).click();
  await expect(row(page, /Zahnrad z54/)).toContainText('Referenz');
  await expect(page.getByRole('tab', { name: /Abgleich 6/ })).toBeVisible();   // die EBOM hat das Teil noch
  await shot(page, 'design-bom');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(row(page, /Zahnrad z54/)).not.toContainText('Referenz');
  await page.getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await page.getByRole('textbox', { name: 'Neue leere Baugruppe' }).fill('Messaufbau');
  await page.getByRole('dialog').getByRole('button', { name: 'Hinzufügen', exact: true }).click();
  await expect(row(page, /Messaufbau/)).toContainText('ohne Bauteil');
});

test('Abgleich: übernehmen, begründen, rückgängig, alle auf einmal', async ({ page }) => {
  await gear(page);
  await tab(page, /Abgleich 5/);
  await row(page, /Zylinderschraube.*Antriebswelle/).click();
  await expect(page.getByText('8 Einbauorte markiert')).toBeVisible();
  await expect(details(page).getByText('Vorschlag: Menge auf Position 10 von 6 auf 8 ändern')).toBeVisible();
  await shot(page, 'abgleich');
  await details(page).getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByRole('tab', { name: /Abgleich 4/ })).toBeVisible();
  await row(page, /Sicherungsring/).click();
  await details(page).getByRole('button', { name: /Bewusst so lassen/ }).click();
  await details(page).getByRole('textbox').fill('Wird erst im Versuch festgelegt');
  await details(page).getByRole('button', { name: 'Begründung speichern' }).click();
  await expect(page.getByRole('tab', { name: /Abgleich 3/ })).toBeVisible();
  await page.getByRole('button', { name: 'Rückgängig', exact: true }).first().click();
  await expect(page.getByRole('tab', { name: /Abgleich 4/ })).toBeVisible();
  await page.getByRole('button', { name: 'Alle 4 prüfen' }).click();
  await shot(page, 'vorschlaege');
  await page.getByRole('dialog').getByRole('button', { name: '4 übernehmen' }).click();
  await expect(page.getByRole('tab', { name: 'Abgleich', exact: true })).toBeVisible();
});

test('Ansichtsregel, Filter, Einfärben, Schnitt und Vergleich', async ({ page }) => {
  await gear(page);
  await page.getByRole('textbox', { name: 'In der Struktur suchen' }).or(page.getByRole('searchbox', { name: 'In der Struktur suchen' })).first().fill('zylinderschraube');
  await expect(page.getByText(/^\d+ Treffer$/)).toBeVisible();
  await expect(row(page, /Zahnrad z54/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /Freigegeben/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Einfärben/ }).or(page.getByRole('combobox', { name: 'Einfärben' })).first().click();
  await page.getByRole('option', { name: 'Nach Status' }).click();
  await expect(page.getByRole('list', { name: 'Legende der Farben' })).toContainText('Freigegeben');
  await shot(page, 'filter-farben');
  await page.getByRole('button', { name: 'Aufheben' }).click();
  await page.getByRole('button', { name: 'Schnitt' }).click();
  await page.getByRole('checkbox', { name: 'Y' }).check();
  // Die Lage lässt sich eintippen, und zuerst fällt die Hälfte vor der Kamera weg
  await page.getByRole('textbox', { name: 'Schnitt in Y in mm' }).fill('-20');
  await expect(page.getByRole('slider', { name: 'Lage des Schnitts in Y' })).toHaveAttribute('aria-valuetext', /^-20(,\d)? mm$/);
  expect(await page.evaluate(() => { const c = (globalThis as { plmViewer?: Viewer }).plmViewer!.camera(); return c.position[1] < c.target[1]; })).toBe(await page.getByRole('button', { name: 'Schnitt in Y umdrehen' }).getAttribute('aria-pressed') === 'true');
  await page.keyboard.press('Escape');
  await tab(page, /Vergleich/);
  await page.getByRole('button', { name: /^Vergleichen mit/ }).or(page.getByRole('combobox', { name: 'Vergleichen mit' })).first().click();
  await page.getByRole('option', { name: 'Rev. A' }).first().click();
  await expect(page.getByRole('grid', { name: 'Vergleich' })).toBeVisible();
  await shot(page, 'vergleich');
  await page.getByLabel('Stichtag').fill('2000-01-01');
  await expect(page.getByText('An diesem Tag war noch nichts freigegeben')).toBeVisible();
  await page.getByLabel('Stichtag').fill(new Date().toISOString().slice(0, 10));
  await expect(page.getByRole('grid', { name: 'Vergleich' }).or(page.getByText('Kein Unterschied'))).toBeVisible();
  await page.getByRole('button', { name: /^Ansicht/ }).or(page.getByRole('combobox', { name: 'Ansicht' })).first().click();
  await page.getByRole('option', { name: 'Freigegeben', exact: true }).click();
  await tab(page, /EBOM/);
  await expect(page.getByText('Ändern geht nur in der Ansicht „Neuester Stand“.')).toBeVisible();
});

// Denselben Weg mit dem ganzen Getriebe SG-200 geht server.spec.ts, dort liest OpenCASCADE die Datei
test('Vom STEP bis zur bestätigten EBOM ohne Umweg', async ({ page }) => {
  await open(page);
  await page.locator('#upload').setInputFiles(join(import.meta.dirname, '../apps/converter/test/dateien/rolle.step'));
  await page.getByRole('link', { name: 'Einzeln prüfen' }).click({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: '3D-Datei einlesen' })).toBeVisible();
  await page.getByRole('row').nth(1).click();
  await expect(page.getByRole('complementary', { name: 'Entscheidung' }).getByRole('radiogroup', { name: 'Bauteil dazu' })).toBeVisible();
  await page.waitForTimeout(1000);
  await shot(page, 'einlesen');
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(page.getByRole('tab', { name: /Abgleich \d+/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Alle \d+ prüfen|^Vorschlag prüfen/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^\d+ übernehmen/ }).click();
  await expect(page.getByText('Design-BOM und EBOM stimmen überein')).toBeVisible();
  await tab(page, /EBOM/);
  await expect(page.getByRole('treegrid', { name: 'Struktur' }).getByRole('row').nth(1)).toContainText('Stk');
});

/** Kleinste GLB-Datei: ein Netz, das unter zwei Namen an zwei Orten steht */
function wheels(): Buffer {
  const points = Buffer.from(new Float32Array([0, 0, 0, .03, 0, 0, 0, .02, 0, 0, 0, .01]).buffer), corners = Buffer.from(new Uint16Array([0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3]).buffer), bin = Buffer.concat([points, corners]);
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Karren', children: [1, 2] }, { name: 'Laufrad_L', mesh: 0 }, { name: 'Laufrad_R', mesh: 0, translation: [.1, 0, 0] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: 24 }], accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [.03, .02, .01] }, { bufferView: 1, componentType: 5123, count: 12, type: 'SCALAR' }],
  }));
  const text = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, ' ')]), head = (...v: number[]) => Buffer.from(new Uint32Array(v).buffer);
  return Buffer.concat([head(0x46546c67, 2, 28 + text.length + bin.length, text.length, 0x4e4f534a), text, head(bin.length, 0x004e4942), bin]);
}
test('Gleiche Formen kommen als ein Bauteil, auf Wunsch getrennt', async ({ page }) => {
  await open(page);
  await page.locator('#upload').setInputFiles({ name: 'karren.glb', mimeType: 'model/gltf-binary', buffer: wheels() });
  await expect(page.getByText('Gleiche Formen sind zu je einem Bauteil zusammengefasst: 2 × Laufrad.')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: 'Einzeln prüfen' }).click();
  const line = page.getByRole('row', { name: /2 × Laufrad/ });
  await line.click();
  const side = page.getByRole('complementary', { name: 'Entscheidung' });
  await expect(side.getByText('Laufrad_R')).toBeVisible();
  await shot(page, 'gleiche-formen');
  await side.getByText('Getrennt lassen').click();
  await expect(line).toContainText('Getrennt in 2');
  await expect(side.getByText('Zuordnen')).toHaveCount(0);
  await side.getByText('Ein Bauteil', { exact: true }).click();
  await expect(line).toContainText('Neu anlegen');
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  // Zwei Einbauorte, ein Bauteil, ein Punkt im Abgleich
  await expect(page.getByRole('tab', { name: /Abgleich 1$/ })).toBeVisible({ timeout: 30_000 });
});
