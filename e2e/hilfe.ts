// Gemeinsames der Browsertests: Seite öffnen, Teil suchen, Bilder mit Prüfung auf Barrierefreiheit
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** Kein Test darf Fehler in der Konsole oder Zugriffe nach außen auslösen */
export function watchErrors(): void {
  const errors: string[] = [];
  test.beforeEach(({ page }) => {
    errors.length = 0;
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('request', r => { const url = new URL(r.url()); if (!['127.0.0.1', ''].includes(url.hostname)) errors.push(`Zugriff nach außen: ${r.url()}`); });
  });
  test.afterEach(() => expect(errors).toEqual([]));
}

export const open = async (page: Page, address = '') => { await page.goto(`./${address}`); await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 }); };
export const find = async (page: Page, text: string, number = text) => { await page.locator('#search').fill(text); await page.getByRole('option', { name: number }).first().click(); };
export const audit = async (page: Page) => (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()).violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 5).join(' | ')}`);
/** Bild in hell und dunkel, dazu die Prüfung auf Barrierefreiheit */
export const shot = async (page: Page, name: string) => { for (const colorScheme of ['light', 'dark'] as const) { await page.emulateMedia({ colorScheme }); await page.screenshot({ path: `test-results/bilder/${name}-${colorScheme === 'light' ? 'hell' : 'dunkel'}.png` }); expect(await audit(page), `${name} ${colorScheme}`).toEqual([]); } };
