import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// Beide Fassungen im echten Browser. Vorher bauen: npm run build && npm run build:preview
const installed = '/opt/pw-browsers/chromium', previewUrl = 'http://127.0.0.1:4174/vorschau/', serverUrl = 'http://127.0.0.1:4175/', reuseExistingServer = !process.env.CI;
export default defineConfig({
  testDir: 'e2e', timeout: 60_000, fullyParallel: true, workers: 3, forbidOnly: !!process.env.CI, reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { locale: 'de-DE', viewport: { width: 1440, height: 900 }, launchOptions: existsSync(installed) ? { executablePath: installed } : {} },
  projects: [
    { name: 'vorschau', testMatch: ['preview.spec.ts', 'bausteine.spec.ts'], use: { baseURL: previewUrl } },
    { name: 'server', testMatch: 'server.spec.ts', use: { baseURL: serverUrl } },
    { name: 'tempo', testMatch: 'tempo.spec.ts', use: { baseURL: previewUrl }, dependencies: ['vorschau', 'server'] },
  ],
  webServer: [
    { command: 'node e2e/static.ts', url: previewUrl, env: { PORT: '4174' }, reuseExistingServer },
    { command: 'node apps/server/src/main.ts', url: `${serverUrl}health`, env: { PORT: '4175', PLM_DATA_DIR: mkdtempSync(join(tmpdir(), 'plm-e2e-')) }, reuseExistingServer },
  ],
});
