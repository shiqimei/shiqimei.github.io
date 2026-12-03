// Tests for scripts/check-transfer.js (BLO-65): the built home pages pass, and each way of making a first
// visit heavier, or css/home.css draw the home pages differently from css/style.css, fails with its own
// message. Each case runs the check in headless Chrome with broken copies of files served in place of the
// built ones (TRANSFER_FILES); the copies are written to a temporary directory (deleted afterwards).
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
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf-8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-transfer-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';

// files: { '/site/path': contents | { from: 'repo/file' } }
function check(only, files = {}) {
  const map = {};
  for (const [site, body] of Object.entries(files)) {
    if (body.from) { map[site] = path.join(ROOT, body.from); continue; }
    const file = path.join(tmp, `${Math.random().toString(36).slice(2)}${path.extname(site) || '.html'}`);
    fs.writeFileSync(file, body);
    map[site] = file;
  }
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-transfer.js'), `--only=${only}`], { env: { ...process.env, TRANSFER_FILES: JSON.stringify(map) } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}

// Replace `from` (must be there) with `to` in a built file
function broken(file, from, to) {
  const text = read(file);
  assert.ok(text.includes(from), `${file} no longer contains: ${from}`);
  return text.split(from).join(to);
}

const EN = 'index.html', ZH = 'zh/index.html', CSS = 'css/home.css';
// [what breaks, check part, files served in place of the built ones, a message the check must print]
const BREAKS = [
  ['the English home links the full css/style.css again', 'budget',
    () => ({ '/index.html': broken(EN, 'href="css/home.css"', 'href="css/style.css"') }), 'English home (/) downloads'],
  ['the Chinese home loads js/search.js with the page again', 'budget',
    () => ({ '/zh/index.html': broken(ZH, '</body>', '<script src="/js/search.js" defer></script>\n</body>') }), 'Chinese home (/zh/) makes 6 requests'],
  ['a title on the English home uses a Latin letter the core fonts lack (é)', 'budget',
    () => ({ '/index.html': broken(EN, '<h2 class="section-title">Writing</h2>', '<h2 class="section-title">Writing café</h2>') }), 'English home (/) downloads'],
  ['an image loads with the Chinese home', 'budget',
    () => ({ '/zh/index.html': broken(ZH, '<main id="main">', '<main id="main"><img src="/avatar.png" width="64" height="64" alt="世祺的头像，一张圆形照片">') }), 'Chinese home (/zh/) makes 6 requests'],
  ['the favicon is the large avatar photo', 'budget',
    () => ({ '/favicon.png': { from: 'avatar.png' } }), 'English home (/) downloads'],
  ['css/home.css lost the post card title rule', 'css',
    () => ({ '/css/home.css': broken(CSS, '.post-card-title {\n  font-family: var(--serif);\n  font-weight: 600;', '.post-card-title {\n') }), 'draws it differently from css/style.css'],
  ['css/home.css lost the search palette (a class only search.js names)', 'css',
    () => ({ '/css/home.css': broken(CSS, '.search-modal { display: none; position: fixed; inset: 0; z-index: 1000; }', '') }), 'search: css/home.css draws it differently'],
  ['css/home.css lost dark mode', 'css',
    () => ({ '/css/home.css': broken(CSS, '(prefers-color-scheme: dark)', '(prefers-color-scheme: no-such-scheme)') }), 'dark, page: css/home.css draws it differently'],
];

test('the built home pages pass the budget and css/home.css draws them like css/style.css', { skip }, async () => {
  const { code, out } = await check('all');
  assert.equal(code, 0, out);
});

test('each heavier first visit or different look fails the check', { skip, concurrency: 2 }, async t => {
  await Promise.all(BREAKS.map(([what, only, files, message]) => t.test(what, async () => {
    const { code, out } = await check(only, files());
    assert.notEqual(code, 0, `the check passed although ${what}`);
    assert.ok(out.includes(message), `expected "${message}" in:\n${out}`);
  })));
});
