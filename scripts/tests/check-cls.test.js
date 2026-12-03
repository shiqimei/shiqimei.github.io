// Tests for scripts/check-cls.js (BLO-61): the committed post scrolls without a jump in both schemes, and
// what makes a page jump, put in on purpose, fails with its cause named. Each broken case serves a changed
// copy of one built page (CLS_FILES maps a site path to a file in a temporary directory) or adds a script,
// and measures that page throttled like the real check. Skipped when Chrome is not installed, except on CI.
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-cls-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';
// Ten SVG figures, tables, code and a contents list, in both languages
const SLUG = 'rag-architectures-overview';
const PAGE = `/posts/${SLUG}.html`;
const HTML = fs.readFileSync(path.join(ROOT, PAGE), 'utf-8');

function check(argv, env = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-cls.js'), ...argv], { env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}
// Serve `html` in place of the built page at `site`
function withPage(site, html) {
  const file = path.join(tmp, `page-${Math.random().toString(36).slice(2)}.html`);
  fs.writeFileSync(file, html);
  return { CLS_FILES: JSON.stringify({ [site]: file }) };
}

test('the committed post scrolls without a jump, light and dark', { skip }, async () => {
  const { code, out } = await check(['--only', SLUG]);
  assert.equal(code, 0, out);
  assert.match(out, /4 page loads \(light \+ dark, slow 4G, 4x CPU\).*0 failing/);
});

test('a figure without width/height fails', { skip }, async () => {
  // The third figure: lazy and far below the first screen. Chrome starts loading lazy images well ahead of
  // the screen, so even on slow 4G it usually arrives before the reader gets there and the jump happens out
  // of view: the box is reported for having no size, whether or not a jump was measured this time
  const imgs = [...HTML.matchAll(/<img\b[^>]*>/g)];
  assert.ok(imgs.length >= 3, 'the post has figures');
  const tag = imgs[2][0];
  const { code, out } = await check(['--only', SLUG, '--scheme', 'light'], withPage(PAGE, HTML.replace(tag, tag.replace(/\s(width|height)="\d+"/g, ''))));
  assert.equal(code, 1, out);
  assert.match(out, /\/posts\/rag-architectures-overview\.html \(light\):\n\s+img src=\/images\/rag-figures\/[^ ]+ class="on-paper" has no width\/height or aspect-ratio/);
  // Only the broken page fails; the Chinese page is still clean
  assert.doesNotMatch(out, /\/zh\/posts\/.*\(light\):/);
});

test('a script that inserts a row above the reader while they scroll fails', { skip }, async () => {
  // Like a late banner, contents list or button row: 60px pushed in at the top of the article after 2 s
  const js = 'setTimeout(() => { const d = document.createElement("div"); d.style.height = "60px"; d.className = "late-row";'
    + ' const p = [...document.querySelectorAll(".post-content *")].find(p => { const t = p.getBoundingClientRect().top;'
    + ' return getComputedStyle(p).display === "block" && t > innerHeight * 0.2 && t < innerHeight * 0.8; });'
    + ' if (!p) return; p.before(d);'
    + ' }, 2000);';
  const { code, out } = await check(['--only', SLUG, '--scheme', 'dark'], { CLS_INJECT_JS: js });
  assert.equal(code, 1, out);
  assert.match(out, /\(dark\):\n\s+layout shift 0\.\d+ over load and scroll/);
  assert.match(out, /scrolled [1-9]\d*px/, 'the jump happened while scrolling, below the first screen');
});

test('a video without a size fails before it loads its first frame', { skip }, async () => {
  const html = fs.readFileSync(path.join(ROOT, 'projects.html'), 'utf-8');
  const broken = html.replace(/<video\b[^>]*>/, '<video controls playsinline>');
  const { code, out } = await check(['--pages', '/projects.html', '--scheme', 'light'], withPage('/projects.html', broken));
  assert.equal(code, 1, out);
  assert.match(out, /video .*has no width\/height or aspect-ratio/);
});
