// Tests for the Playwright keyboard tests (tests/keyboard, BLO-60): they pass on the committed site and each
// fails when one part of the keyboard or screen reader support is broken on purpose. A broken copy of one file
// (a script, the stylesheet or a page) is served in place of the built one (KEYBOARD_FILES, scripts/serve.js);
// the copies are written to a temporary directory (deleted afterwards).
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

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'keyboard-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';
const POST = '/posts/rag-architectures-overview';
let nextPort = 4420 + Math.floor(Math.random() * 400);

// Run the tests whose title matches `grep`, with `files` ({ site path: content }) served in place of the built ones
function run(grep, files = {}) {
  const served = {};
  for (const [site, content] of Object.entries(files)) {
    const file = path.join(tmp, Math.random().toString(36).slice(2) + path.extname(site));
    fs.writeFileSync(file, content);
    served[site] = file;
  }
  const env = { ...process.env, KEYBOARD_FILES: JSON.stringify(served), KEYBOARD_PORT: String(nextPort++) };
  const cli = path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
  return new Promise(resolve => {
    const child = spawn(process.execPath, [cli, 'test', '-g', grep, '--reporter=line', '--workers=2', '--output', path.join(tmp, `out-${env.KEYBOARD_PORT}`)],
      { cwd: ROOT, env });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}

const read = site => fs.readFileSync(path.join(ROOT, site.endsWith('/') ? site + 'index.html' : path.extname(site) ? site : site + '.html'), 'utf-8');

// [what breaks, site path, text in that file, its broken replacement, title of the test that must fail]
const BREAKS = [
  ['search lets Tab leave the palette', '/js/search.js', "if (e.key === 'Tab' && modal.classList.contains('active')) {", 'if (false) {', 'search: opens from the keyboard'],
  ['search does not give focus back on Esc', '/js/search.js', 'back.focus({ preventScroll: true });', 'void back;', 'search: opens from the keyboard'],
  ['search does not announce the result count', '/js/search.js', 'if (count.textContent !== said) count.textContent = said;', '', 'search: no results is announced'],
  ['arrow keys do not move aria-activedescendant', '/js/search.js', "input.setAttribute('aria-activedescendant', items[index].id);", '', 'search: opens from the keyboard'],
  // (Chrome's <dialog> gives focus back by itself on close, so dropping opener.focus() alone is no break)
  ['the figure viewer drops focus when it closes', '/js/lightbox.js', 'if (opener) opener.focus({ preventScroll: true });', 'document.activeElement.blur();', 'figure viewer'],
  ['Esc does not close the figure viewer', '/js/lightbox.js', "dlg.addEventListener('cancel', function (e) { e.preventDefault(); requestClose(); });",
    "dlg.addEventListener('cancel', function (e) { e.preventDefault(); });", 'figure viewer'],
  ['the figure viewer is not modal (focus can leave it)', '/js/lightbox.js', 'dlg.showModal();', 'dlg.show(); dlg.querySelector(".lightbox-close").focus();', 'figure viewer'],
  ['"Copied" is not announced', '/js/copy-code.js', "status.setAttribute('role', 'status')", '', 'code copy button'],
  ['the section link does not say it copied', '/js/section-link.js', 'setTimeout(() => { status.textContent = text }, 50)', '', 'section link'],
  ['the language switch ignores keyboard focus', '/js/section-link.js', "for (const type of ['pointerenter', 'pointerdown', 'focus', 'click', 'contextmenu']) {",
    "for (const type of ['pointerenter', 'pointerdown', 'contextmenu']) {", 'language switch'],
  ['links and buttons lose their focus ring', '/css/style.css', 'a:focus-visible, button:focus-visible {\n  outline: 2px solid var(--clay);',
    'a:focus-visible, button:focus-visible {\n  outline: none;', 'focus is always visible'],
  ['the contents list and code blocks get the browser ring', '/css/style.css', 'summary:focus-visible, [tabindex]:focus-visible, video:focus-visible {', '.no-such-thing {', 'focus is always visible'],
  ['the skip link never shows', '/css/style.css', '.skip-link:focus {', '.skip-link:not(*) {', 'skip link'],
  ['the Chinese home page has no skip link', '/zh/', '<a class="skip-link" href="#main">跳到正文</a>', '', 'zh skip link'],
  ['the contents list cannot be reached with Tab', POST, '<summary>', '<summary tabindex="-1">', 'contents list'],
  ['the topic count is not announced', '/', '<p class="topic-status" role="status">', '<p class="topic-status">', 'topic filter'],
  ['a post has a second h1', POST, '<h2 id="2-traditional-rag">', '<h1 id="2-traditional-rag">', 'landmarks, one h1'],
];

test('the committed site passes the keyboard tests', { skip }, async () => {
  const { code, out } = await run('.');
  assert.equal(code, 0, out);
});

test('each broken part fails the keyboard tests', { skip, concurrency: 3 }, async t => {
  await Promise.all(BREAKS.map(([what, site, from, to, title]) => t.test(what, async () => {
    const text = read(site);
    assert.ok(text.includes(from), `${site} no longer contains: ${from}`);
    const grep = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const { code, out } = await run(grep, { [site]: text.replace(from, to) });
    assert.notEqual(code, 0, `the keyboard tests passed although ${what}:\n${out}`);
    assert.match(out, /\d+ failed/, out);
  })));
});
