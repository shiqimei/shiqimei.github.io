// Tests for scripts/check-print.js (BLO-59): the committed css/style.css prints cleanly, and each part of the
// print block, broken on purpose, fails with its own message. Each case serves a changed copy of the stylesheet
// (CHECK_PRINT_CSS, written to a temporary directory) and checks one post in both languages.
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
const CSS = fs.readFileSync(path.join(SCRIPTS, '..', 'css', 'style.css'), 'utf-8');
const PRINT = CSS.slice(CSS.lastIndexOf('/* Print and "Save as PDF"'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-print-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';
// figures, code, tables and external links in one post
const SLUG = 'ralph-wiggum-loop-claude-code';

function check(css) {
  const env = { ...process.env };
  if (css !== undefined) {
    const file = path.join(tmp, `style-${Math.random().toString(36).slice(2)}.css`);
    fs.writeFileSync(file, css);
    env.CHECK_PRINT_CSS = file;
  }
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-print.js'), '--only', SLUG], { env });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}
const without = (from, to) => { assert.ok(CSS.includes(from), `the print block has ${from}`); return CSS.replace(from, to); };

test('the print block is the last rule in css/style.css', () => {
  assert.ok(PRINT.startsWith('/* Print and'), 'print block found');
  assert.match(PRINT, /^[^]*@media print \{[^]*\}\s*$/);
});

test('the committed stylesheet prints cleanly', { skip }, async () => {
  const { code, out } = await check();
  assert.equal(code, 0, out);
  assert.match(out, /2 pages print cleanly/);
});

test('without the print block, navigation, buttons, width and link addresses fail', { skip }, async () => {
  const { code, out } = await check(CSS.replace(PRINT, ''));
  assert.equal(code, 1, out);
  for (const re of [/\.site-header prints/, /\.lang-toggle prints/, /\.toc prints/, /\.copy-btn prints/, /\.read-next prints/,
    /\.site-footer prints/, /the text is \d+px wide/, /prints without its address/, /code block prints with white-space/]) assert.match(out, re);
});

test('a dark-scheme block after the print block reaches paper and fails', { skip }, async () => {
  // BLO-57's dark palette, placed after the print block (where a later edit could put it)
  const dark = '\n@media (prefers-color-scheme: dark) { :root { --cream: #1b1916; --card: #23201c; --oat: #2e2a24; --ink: #ede6d8;'
    + ' --ink-2: #c4bbad; --ink-3-text: #a59d90; --ink-3-on-oat: #a9a194; --clay: #d97a52; --clay-dark: #e8946e; } }\n';
  const { code, out } = await check(CSS + dark);
  assert.equal(code, 1, out);
  assert.match(out, /not white|dark background|under 4\.5:1 on white/);
});

test('dark code colours without the screen limit reach paper and fail', { skip }, async () => {
  const rule = '@media screen and (prefers-color-scheme: dark) {\n  .shiki, .shiki span';
  const { code, out } = await check(without(rule, rule.replace('screen and ', '')));
  assert.equal(code, 1, out);
  assert.match(out, /under 4\.5:1 on white/);
});

test('Chinese pages put the address in full-width brackets', { skip }, async () => {
  const { code, out } = await check(without('{ content: "（" attr(href) "）"; }', '{ content: " (" attr(href) ")"; }'));
  assert.equal(code, 1, out);
  assert.match(out, /\/zh\/posts\/.*full-width brackets/);
  assert.doesNotMatch(out, /^\s*✗ \/posts\/.*full-width/m);
});

test('figures, code and tables must keep together, headings with what follows', { skip }, async () => {
  const { code, out } = await check(without('{ break-inside: avoid; }\n', '{ }\n').replace('break-after: avoid; break-inside: avoid;', ''));
  assert.equal(code, 1, out);
  assert.match(out, /may split across pages/);
  assert.match(out, /left alone at the foot of a page/);
});
