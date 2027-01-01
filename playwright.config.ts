import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// Beide Fassungen im echten Browser. Vorher bauen: npm run build && npm run build:preview && npm run build:demo
const installed = '/opt/pw-browsers/chromium', previewUrl = 'http://127.0.0.1:4174/vorschau/', serverUrl = 'http://127.0.0.1:4175/', demoUrl = 'http://127.0.0.1:4176/', reuseExistingServer = !process.env.CI;
export default defineConfig({
  testDir: 'e2e', timeout: 60_000, fullyParallel: true, workers: 3, forbidOnly: !!process.env.CI, reporter: process.env.CI ? [['list'], ['github']] : 'list',
  // Vergleichsbilder des 3D-Viewers. Neu ablegen: npx playwright test --project viewer --update-snapshots
  snapshotPathTemplate: 'e2e/vergleich/{arg}{ext}', expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, threshold: 0.2 } },
  use: { locale: 'de-DE', viewport: { width: 1440, height: 900 }, launchOptions: existsSync(installed) ? { executablePath: installed } : {} },
  projects: [
    { name: 'vorschau', testMatch: ['preview.spec.ts', 'aenderungen.spec.ts', 'struktur.spec.ts', 'verwaltung.spec.ts', 'bausteine.spec.ts', 'tabellen.spec.ts'], use: { baseURL: previewUrl } },
    { name: 'server', testMatch: ['server.spec.ts', 'server-tabellen.spec.ts'], use: { baseURL: serverUrl } },
    { name: 'konten', testMatch: ['konten.spec.ts', 'durchlauf.spec.ts'], use: { baseURL: 'http://127.0.0.1:4177/' } },
    { name: 'viewer', testMatch: 'viewer.spec.ts', use: { baseURL: demoUrl, viewport: { width: 1100, height: 700 } } },
    { name: 'tempo', testMatch: 'tempo.spec.ts', use: { baseURL: previewUrl }, dependencies: ['vorschau', 'server', 'konten', 'viewer'] },
  ],
  webServer: [
    { command: 'node e2e/static.ts', url: previewUrl, env: { PORT: '4174' }, reuseExistingServer },
    { command: 'node apps/server/src/main.ts', url: `${serverUrl}health`, env: { PORT: '4175', PLM_DATA_DIR: mkdtempSync(join(tmpdir(), 'plm-e2e-')) }, reuseExistingServer },
    { command: 'node e2e/konten-server.ts', url: 'http://127.0.0.1:4177/health', reuseExistingServer },
    { command: 'npx vite preview --config packages/viewer/demo/vite.config.ts --host 127.0.0.1 --port 4176 --strictPort', url: demoUrl, reuseExistingServer },
  ],
});
