// Tests for scripts/check-search.js (BLO-51): the fixed queries and the phone checks pass on the committed
// js/search.js and fail, each with its own message, when one part of the search is broken on purpose.
// Each case runs the check in headless Chrome with a broken copy of js/search.js served in its place
// (CHECK_SEARCH_JS); the copies are written to a temporary directory (deleted afterwards).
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
const SEARCH_JS = fs.readFileSync(path.join(SCRIPTS, '..', 'js', 'search.js'), 'utf-8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-search-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';

function check(js, home, only = 'queries,phone') {
  const env = { ...process.env };
  if (home) {
    // the home pages with their search loader changed (BLO-65)
    const files = {};
    for (const page of ['index.html', 'zh/index.html']) {
      const html = fs.readFileSync(path.join(SCRIPTS, '..', page), 'utf-8');
      assert.ok(html.includes(home[0]), `${page} no longer contains: ${home[0]}`);
      const file = path.join(tmp, `${page.replace('/', '-')}-${Math.random().toString(36).slice(2)}.html`);
      fs.writeFileSync(file, secureHtml(html.replace(home[0], home[1]))); // new CSP hash for the changed inline script
      files['/' + page] = file;
    }
    env.CHECK_SEARCH_FILES = JSON.stringify(files);
  }
  if (js !== undefined) {
    const file = path.join(tmp, `search-${Math.random().toString(36).slice(2)}.js`);
    fs.writeFileSync(file, js);
    env.CHECK_SEARCH_JS = file;
  }
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-search.js'), `--only=${only}`], { env });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}

// [what breaks, text in js/search.js, its broken replacement, a message the check must print]
const BREAKS = [
  ['the query is not split at spaces or where Chinese meets English', 'piece.match(CJK_RUNS) || []', '[piece]',
    '"Agent架构": first result should be agent-skill-vs-mcp-context-efficiency'],
  ['a Chinese phrase only matches as a whole', 'if (hits.length || !term.grams.length) return { hits, exact: true };',
    'return { hits, exact: true };', '"智能体架构": should find onboard-agents-as-teammates'],
  ['English words match inside other words', 'const start = !term.wordStart ||', 'const start = true ||',
    '"rag": should not find end-of-human-bandwidth'],
  ['plurals are not trimmed', 'const t = trim(w);', 'const t = w;', '"kernels": first result should be the-living-kernel'],
  ['hyphens are not optional', "src += '[-‐‑]?';", '', '"subagents": first result should be claude-code-fork-agent-subagents'],
  ['hits are not marked', "html += escapeHtml(str.slice(at, from)) + `<mark>${escapeHtml(str.slice(from, j))}</mark>`;",
    'html += escapeHtml(str.slice(at, j));', '"RAG": nothing marked in the result'],
  ['the other language counts as much as the page language', '[item.otherTitle, 3, 4]', '[item.otherTitle, 0, 4]',
    '"智能体": every result should be data-match="other"'],
  ['no hint when nothing is found', '<p class="search-empty-hint">${text.hint}</p>', '',
    '"xyzzy": no-results hint missing or in the wrong language'],
  ['the close button does nothing', "modal.querySelector('#searchClose').addEventListener('click', closeModal);", '',
    '(phone): tapping 取消 did not close search'],
  ['pinyin is searched while the input method composes', "if (composing) return; // also when the index or text arrives mid-composition", '',
    '(phone): searched the pinyin while the input method was still composing'],
  ['the palette ignores the on-screen keyboard', "modal.style.height = vv.height + 'px';", '',
    '(phone): with the keyboard up the results end at'],
];

// [what breaks in the home pages' search loader (scripts/build.js SEARCH_LOADER), text, replacement, message]
const LOADER_BREAKS = [
  ['a tap before js/search.js arrives leaves no input holding the focus', "proxy.focus({preventScroll:true})", 'void 0',
    '(phone): nothing holds the focus while js/search.js loads after the tap'],
  ['a tap before js/search.js arrives does not open the palette when it does', 'if(open){b.click();', 'if(open){',
    '(phone): tapping the search button did not open search'],
  ['letters typed before js/search.js arrives are dropped', 'i.value=proxy.value;', '',
    '(phone): letters typed while js/search.js loaded were lost'],
];

test('the committed js/search.js passes the fixed queries and phone checks', { skip }, async () => {
  const { code, out } = await check();
  assert.equal(code, 0, out);
});

test('each broken part of the search fails the check', { skip, concurrency: 4 }, async t => {
  await Promise.all(BREAKS.map(([what, from, to, message]) => t.test(what, async () => {
    assert.ok(SEARCH_JS.includes(from), `js/search.js no longer contains: ${from}`);
    const { code, out } = await check(SEARCH_JS.replace(from, to));
    assert.notEqual(code, 0, `the check passed although ${what}`);
    assert.ok(out.includes(message), `expected "${message}" in:\n${out}`);
  })));
});

test('each broken part of the home pages\' search loader fails the phone check', { skip, concurrency: 2 }, async t => {
  await Promise.all(LOADER_BREAKS.map(([what, from, to, message]) => t.test(what, async () => {
    const { code, out } = await check(undefined, [from, to], 'phone');
    assert.notEqual(code, 0, `the check passed although ${what}`);
    assert.ok(out.includes(message), `expected "${message}" in:\n${out}`);
  })));
});
