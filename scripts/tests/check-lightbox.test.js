// Tests for the figure viewer's loader in scripts/check-lightbox.js (BLO-68): js/lightbox.js loads when the reader
// reaches for a figure, not with the page. The built posts pass, and each way of breaking the loader (scripts/build.js
// LIGHTBOX_LOADER) fails with its own message. Each case runs the check on one post in headless Chrome with a broken
// copy of its page served in place of the built one (LIGHTBOX_FILES); copies go to a temporary directory.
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
import { secureHtml } from '../security.js';

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(SCRIPTS, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-lightbox-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';

// With --only, this post (figures in both languages) is the one the loader part tests, and the run stays short
const SLUG = 'let-agents-act-humans-decide';

// Serve `html` for both languages' copies of the post, at every address the page has
function check(edit) {
  const map = {};
  for (const dir of ['posts', 'zh/posts']) {
    const html = fs.readFileSync(path.join(ROOT, dir, `${SLUG}.html`), 'utf-8');
    const out = edit ? edit(html) : html;
    const file = path.join(tmp, `${dir.replace('/', '-')}-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(file, out);
    for (const p of [`/${dir}/${SLUG}`, `/${dir}/${SLUG}.html`, `/${dir}/${SLUG}/`, `/${dir}/${SLUG}/index.html`]) map[p] = file;
  }
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-lightbox.js'), '--only', SLUG], { env: { ...process.env, LIGHTBOX_FILES: JSON.stringify(map) } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}

// The inline loader of a built page, with `from` (must be in it) replaced by `to`. The page's CSP hashes inline
// scripts, so the broken copy gets its hash too.
const breakLoader = (from, to) => html => {
  assert.ok(html.includes(from), `the lightbox loader no longer contains: ${from}`);
  return secureHtml(html.split(from).join(to));
};

const BREAKS = [
  ['js/lightbox.js loads with the page again', '</body>', '<script src="/js/lightbox.js" defer></script>\n</body>', 'loads js/lightbox.js with the page'],
  ['the loader fetches js/lightbox.js at once', "d.addEventListener('pointerover',near);", "load();d.addEventListener('pointerover',near);",
    'js/lightbox.js was downloaded with the page'],
  ['a tap before js/lightbox.js arrives is dropped', 'if(a)a.click()', 'void a', 'did not open the viewer when it arrived'],
  ['a tap before js/lightbox.js arrives opens the image file', 'e.preventDefault();pending=a;load()', 'pending=a;load()', 'the tap left the post'],
  ['a failed load leaves the tap doing nothing', 'if(a)location.href=a.href', 'void a', 'did not open the image file'],
];

test('the built posts load the figure viewer when the reader reaches for a figure', { skip }, async () => {
  const { code, out } = await check();
  assert.equal(code, 0, out);
});

test('each broken part of the lightbox loader fails the check', { skip, concurrency: 2 }, async t => {
  await Promise.all(BREAKS.map(([what, from, to, message]) => t.test(what, async () => {
    const { code, out } = await check(breakLoader(from, to));
    assert.notEqual(code, 0, `the check passed although ${what}`);
    assert.ok(out.includes(message), `expected "${message}" in:\n${out}`);
  })));
});
