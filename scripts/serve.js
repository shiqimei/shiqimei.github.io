// Serves the built site on 127.0.0.1 like GitHub Pages (scripts/browser.js) for the Playwright keyboard tests
// (playwright.config.js starts it). KEYBOARD_PORT picks the port (default 4317); KEYBOARD_FILES='{"/site/path":"file"}'
// serves those files in place of the built ones, which is how scripts/tests/keyboard.test.js breaks a part on purpose.
import path from 'path';
import { fileURLToPath } from 'url';
import { serve } from './browser.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.KEYBOARD_PORT) || 4317;
const files = process.env.KEYBOARD_FILES ? JSON.parse(process.env.KEYBOARD_FILES) : {};
await serve(ROOT, files, port);
console.log(`serving ${ROOT} on http://127.0.0.1:${port}/`);
