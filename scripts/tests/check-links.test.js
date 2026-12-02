// Tests for scripts/check-links.js: links written inside HTML comments are not checked (BLO-28).
// Each test builds a tiny site in a temporary directory (deleted afterwards) and runs the checker on it with --root.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { blankComments } from '../html-comments.js';

const CHECKER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'check-links.js');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const BROKEN = '<img class="illustration" src="/images/no-such-post/figure.svg" alt="A figure"> <a href="/posts/no-such-post">a post</a>';

// A one-page site; returns the checker's "broken link" lines for that page (the tiny site has no home page,
// language switch and so on, so the checker's other complaints about it are ignored here)
function brokenLinks(body) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-test-'));
  temps.push(root);
  fs.mkdirSync(path.join(root, 'images'));
  fs.writeFileSync(path.join(root, 'images/real.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>');
  fs.writeFileSync(path.join(root, 'notes.html'), `<!DOCTYPE html>\n<html lang="en">\n<body>\n${body}\n</body>\n</html>\n`);
  const run = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8' });
  return run.stdout.split('\n').filter(l => /notes\.html/.test(l) && /broken link/.test(l));
}

test('a missing src or href inside an HTML comment is not reported', () => {
  assert.deepEqual(brokenLinks(`<!-- Figure note: ${BROKEN} -->\n<p><img src="/images/real.svg" alt=""></p>`), []);
  assert.deepEqual(brokenLinks(`<!--\nmulti-line note\n${BROKEN}\n-->`), []);
  assert.deepEqual(brokenLinks(`<p>Text</p>\n<!-- a comment left open runs to the end, as in a browser\n${BROKEN}`), []);
});

test('the same missing src and href in the page body are still reported, with their line', () => {
  const lines = brokenLinks(`<!-- note -->\n<p>${BROKEN}</p>`);
  assert.ok(lines.some(l => /notes\.html:5\): broken link \/images\/no-such-post\/figure\.svg/.test(l)), lines.join('\n'));
  assert.ok(lines.some(l => /notes\.html:5\): broken link \/posts\/no-such-post/.test(l)), lines.join('\n'));
  // A link right after a comment on the same line is body, not comment
  assert.equal(brokenLinks(`<!-- note --><a href="/posts/no-such-post">x</a>`).length, 2, 'reported at /notes.html and /notes');
});

test('blankComments keeps positions and line numbers', () => {
  const html = 'a<!-- x\ny -->b<!-- z -->c';
  const out = blankComments(html);
  assert.equal(out.length, html.length);
  assert.equal(out.split('\n').length, html.split('\n').length);
  assert.equal(out.replace(/\s+/g, ''), 'abc');
});
