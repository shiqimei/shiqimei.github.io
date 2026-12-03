// Tests for scripts/check-a11y.js (BLO-60): on a few pages it passes the committed site, and it fails when a page,
// script or the stylesheet is broken on purpose, in the pass where the break shows (light desktop, light phone,
// dark phone) and in the open state where it shows (search palette, figure viewer). Includes serious rules outside
// the BLOCKING list, so any serious or critical axe finding fails. Broken copies are served in place of the built
// files (CHECK_A11Y_FILES) from a temporary directory (deleted afterwards).
// Skipped when Chrome is not installed, except on CI.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { findChrome } from '../browser.js';

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(SCRIPTS, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-a11y-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';
const POST = '/posts/rag-architectures-overview.html';
const ZH_POST = '/zh/posts/rag-architectures-overview.html';

function check(pages, files = {}) {
  const served = {};
  for (const [site, content] of Object.entries(files)) {
    const file = path.join(tmp, Math.random().toString(36).slice(2) + path.extname(site));
    fs.writeFileSync(file, content);
    served[site] = file;
  }
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-a11y.js'), `--pages=${pages.join(',')}`],
      { env: { ...process.env, CHECK_A11Y_FILES: JSON.stringify(served) } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}
const read = site => fs.readFileSync(path.join(ROOT, site), 'utf-8');

// [what breaks, page checked, site path of the broken file, text, its broken replacement, rule that must fail, where it must show]
const BREAKS = [
  ['a figure loses its alt text (critical)', POST, POST, /alt="RAG architectures overview[^"]*"/, '', 'image-alt', '(light)'],
  ['a wide table cannot be reached by keyboard on phones', ZH_POST, ZH_POST, /<table tabindex="0">/g, '<table>', 'scrollable-region-focusable', '(light, phone)'],
  ['dark mode grey text too faint', '/index.html', '/css/style.css', '--ink-2: #c4bbad;', '--ink-2: #6a6359;', 'color-contrast', '(dark, phone)'],
  ['an unknown ARIA role (a critical rule not in BLOCKING)', '/about.html', '/about.html',
    '<div class="about-content">', '<div class="about-content" role="profile">', 'aria-roles', '(light)'],
  ['the search button name differs from its text', '/about.html', '/about.html', 'id="searchBtn" aria-keyshortcuts', 'id="searchBtn" aria-label="Find" aria-keyshortcuts', 'label-content-name-mismatch', '(light)'],
  ['the search box points at a missing results list', '/index.html', '/js/search.js', 'aria-controls="searchResults"', 'aria-controls="searchList"', 'aria-valid-attr-value', 'search open)'],
  ['search results are options outside a listbox', '/index.html', '/js/search.js', "results.setAttribute('role', 'listbox');", '', 'aria-required-parent', 'search open)'],
  ['the figure viewer close button has no name', POST, '/js/lightbox.js', "close.setAttribute('aria-label', T.close);", '', 'button-name', 'figure viewer open)'],
];

test('the committed pages pass', { skip }, async () => {
  const { code, out } = await check(['/index.html', '/zh/index.html', POST, ZH_POST, '/about.html', '/no-such-page']);
  assert.equal(code, 0, out);
  assert.match(out, /every axe rule but AAA, 0 failing/);
});

test('each break fails the check where it shows', { skip, concurrency: 3 }, async t => {
  await Promise.all(BREAKS.map(([what, page, site, from, to, rule, where]) => t.test(what, async () => {
    const text = read(site);
    assert.ok(typeof from === 'string' ? text.includes(from) : from.test(text), `${site} no longer contains: ${from}`);
    const { code, out } = await check([page], { [site]: text.replace(from, to) });
    assert.notEqual(code, 0, `the check passed although ${what}:\n${out}`);
    const line = out.split('\n').findIndex(l => l.startsWith(`FAIL ${rule} `));
    assert.ok(line >= 0, `expected FAIL ${rule} in:\n${out}`);
    assert.ok(out.split('\n').slice(line + 1).some(l => l.startsWith('    ') && l.includes(where)), `expected ${rule} on ${where}:\n${out}`);
  })));
});
