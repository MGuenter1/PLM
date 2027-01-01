// Misst im echten Browser an einem laufenden Testsystem: App öffnen, Liste filtern, Struktur öffnen und rollen. Mit Anmeldung und HTTPS, so wie ausgeliefert.
// Aufruf: PLM_DATABASE_URL=… node scripts/measure-browser.ts --adresse https://plm.test --zertifikatEgal [--bremse 2] [--netz 20] [--laeufe 10]
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Page } from '@playwright/test';
import { hashSecret, randomSecret } from '@plm/core';
import { openPg } from '@plm/db/pg';

const { values: o } = parseArgs({ options: {
  adresse: { type: 'string', default: 'http://127.0.0.1:3000' }, laeufe: { type: 'string', default: '10' },
  /** Prozessor so oft langsamer */ bremse: { type: 'string', default: '1' }, /** Verzögerung des Netzes in ms, dazu 50 Mbit/s */ netz: { type: 'string', default: '0' },
  zertifikatEgal: { type: 'boolean', default: false },
} });
const runs = Number(o.laeufe), installed = '/opt/pw-browsers/chromium', subject = 'browsermessung:1';
if (!process.env.PLM_DATABASE_URL) throw new Error('PLM_DATABASE_URL fehlt, sie wird für ein Testkonto gebraucht');
const db = openPg({ url: process.env.PLM_DATABASE_URL, max: 2 });
if (!(await db.query("select 1 from part where number = '200000'")).length) throw new Error('Das ist kein Testsystem: künstliche Teile aus scripts/seed.ts fehlen.');
const secret = randomSecret();
await db.query("insert into app_user (subject, display_name, locale, active, settings) values ($1, 'Browsermessung', 'de', true, '{}'::jsonb) on conflict do nothing", [subject]);
await db.query("insert into role_assignment (user_id, role_key, area_id) select u.id, r, null from app_user u, unnest(array['designer', 'bom']) r where u.subject = $1 and not exists (select 1 from role_assignment a where a.user_id = u.id)", [subject]);
await db.query("insert into session (token_hash, user_id, method, expires_at) select $1, id, 'password', now() + interval '1 day' from app_user where subject = $2", [await hashSecret(secret), subject]);
const [big] = await db.query<{ id: number; lines: number }>('select r.part_id as id, count(*)::int as lines from ebom_line l join part_revision r on r.id = l.revision_id group by r.part_id order by 2 desc limit 1');

const https = o.adresse.startsWith('https:');
const launch = async (): Promise<Browser> => chromium.launch({ ...existsSync(installed) ? { executablePath: installed } : {}, args: https ? [`--host-resolver-rules=MAP ${new URL(o.adresse).hostname} ${(await import('node:dns/promises').then(d => d.lookup(new URL(o.adresse).hostname))).address}`] : [] });
const browser = await launch();
const fresh = async (): Promise<Page> => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'de-DE', ignoreHTTPSErrors: o.zertifikatEgal });
  await context.addCookies([{ name: https ? '__Host-plm' : 'plm_session', value: secret, url: o.adresse, secure: https, httpOnly: true, sameSite: 'Lax' }]);
  const page = await context.newPage(), cdp = await context.newCDPSession(page);
  page.on('pageerror', e => console.log('FEHLER', String(e)));
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(o.bremse) });
  if (Number(o.netz)) { await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: Number(o.netz), downloadThroughput: 50e6 / 8, uploadThroughput: 50e6 / 8 }); }
  return page;
};
const show = (name: string, times: number[]) => { const t = [...times].sort((x, y) => x - y), at = (p: number) => t[Math.min(t.length - 1, Math.ceil(t.length * p) - 1)]!.toFixed(0); console.log(`${name}: Mitte ${at(.5)} ms, 95 % unter ${at(.95)} ms (${t.length} Durchläufe)`); };
/** Zeit seit dem Aufruf der Adresse, bis der Ausdruck in der Seite stimmt und gemalt ist */
const until = (page: Page, test: string) => page.evaluate(async test => { const ok = new Function(`return ${test}`) as () => unknown; while (!ok()) await new Promise(r => setTimeout(r, 2)); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now(); }, test);
const press = (page: Page, find: string, test: string) => page.evaluate(async ({ find, test }) => { const el = (new Function(`return ${find}`) as () => HTMLElement)(), ok = new Function('was', `return ${test}`) as (was: string) => unknown, was = document.querySelector('h1')!.textContent, t = performance.now(); el.click(); while (!ok(was)) { if (performance.now() - t > 3000) return -1; await new Promise(r => setTimeout(r, 2)); } await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - t; }, { find, test });

console.log(`Bremse ${o.bremse}, Netz ${o.netz} ms`);
try {
  // „Bedienbar“: die Übersicht steht mit ihren Zahlen aus der Datenbank da
  const usable = String.raw`[...document.querySelectorAll('main a')].some(a => /^\s*[\d.]+\s*Bauteile/.test(a.textContent))`;
  const cold: number[] = [], warm: number[] = [], filter: number[] = [], open: number[] = [], level: number[] = [];
  let page!: Page;
  for (let i = 0; i < runs; i++) {
    await page?.context().close(); page = await fresh();
    await page.goto(o.adresse, { waitUntil: 'commit' }); cold.push(await until(page, usable));
    await page.goto(o.adresse, { waitUntil: 'commit' }); warm.push(await until(page, usable));
  }
  show('App öffnen, erster Besuch ohne Zwischenspeicher', cold); show('App öffnen, danach', warm);

  await page.goto(`${o.adresse}/bauteile`); await page.locator('[role=grid] [role=row] [role=gridcell]').first().waitFor();
  const boxes = await page.locator('.facet input[type=checkbox]').count();
  for (let i = 0; i < Math.min(boxes, runs); i++) for (let twice = 0; twice < 2; twice++) { const ms = await press(page, `document.querySelectorAll('.facet input[type=checkbox]')[${i}]`, "document.querySelector('h1').textContent !== was && document.querySelector('[role=grid] [role=gridcell]')"); if (ms >= 0) filter.push(ms); }   // ein Haken, der nichts ausschließt, ändert die Zahl nicht
  show('Filter anklicken, bis Zahl und Liste stehen', filter);

  for (let i = 0; i < runs; i++) {
    await page.goto(o.adresse); await until(page, usable);
    open.push(await page.evaluate(async path => { const t = performance.now(); history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')); while (!document.querySelector('[role=treegrid] [role=row][aria-level]')) await new Promise(r => setTimeout(r, 2)); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - t; }, `/struktur/${big!.id}`));
    // Erste zugeklappte Baugruppe öffnen
    await page.waitForTimeout(150);
    const ms = await page.evaluate(async () => { const row = document.querySelector<HTMLElement>('[role=treegrid] [role=row][aria-level][aria-expanded=false]'), button = row?.querySelector('button'); if (!button) return -1; const grid = document.querySelector('[role=treegrid]')!, was = grid.scrollHeight, t = performance.now(); button.click(); while (grid.scrollHeight === was) await new Promise(r => setTimeout(r, 2)); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return performance.now() - t; });
    if (ms >= 0) level.push(ms);
  }
  show(`Struktur der größten Baugruppe öffnen (${big!.lines} Zeilen in der ersten Ebene)`, open); if (level.length) show('Ebene aufklappen', level);
} finally { await browser.close(); await db.query('delete from session where user_id in (select id from app_user where subject = $1)', [subject]); await db.close(); }
process.exit(0);
