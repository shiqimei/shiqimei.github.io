// Keyboard tests (BLO-60): npm run test:keyboard. Uses the installed Chrome (scripts/browser.js findChrome,
// or $CHROME_PATH), so CI downloads no browser. The site is served by scripts/serve.js.
import { defineConfig } from '@playwright/test';
import { findChrome } from './scripts/browser.js';

const port = Number(process.env.KEYBOARD_PORT) || 4317;
export default defineConfig({
  testDir: 'tests/keyboard',
  timeout: 30_000,
  expect: { timeout: 3_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  webServer: {
    command: 'node scripts/serve.js',
    url: `http://127.0.0.1:${port}/index.html`,
    reuseExistingServer: false,
    env: { KEYBOARD_PORT: String(port), KEYBOARD_FILES: process.env.KEYBOARD_FILES || '' },
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    browserName: 'chromium',
    launchOptions: { executablePath: findChrome(), args: ['--no-sandbox', '--disable-gpu'] },
    permissions: ['clipboard-read', 'clipboard-write'],
    viewport: { width: 1280, height: 900 },
  },
});
