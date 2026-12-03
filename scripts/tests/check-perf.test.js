// Tests for the size rules of scripts/check-perf.js (BLO-11, BLO-61): the committed site passes, and a box
// without its size, put in on purpose in a copy of one built page (PERF_FILES), fails naming it.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(SCRIPTS, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-perf-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const POST = 'posts/rag-architectures-overview.html';

function check(rel, change) {
  const env = { ...process.env };
  if (rel) {
    const html = fs.readFileSync(path.join(ROOT, rel), 'utf-8');
    const broken = change(html);
    assert.notEqual(broken, html, 'the change applies');
    const file = path.join(tmp, `${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(file, broken);
    env.PERF_FILES = JSON.stringify({ [rel]: file });
  }
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'check-perf.js')], { env, encoding: 'utf-8' });
  return { code: r.status, out: r.stdout + r.stderr };
}
const nth = (html, re, n, f) => { let i = 0; return html.replace(re, m => (i++ === n ? f(m) : m)); };

test('the committed site passes', () => {
  const { code, out } = check();
  assert.equal(code, 0, out);
});

test('a figure without width and height fails', () => {
  const { code, out } = check(POST, h => nth(h, /<img\b[^>]*>/g, 2, t => t.replace(/\s(width|height)="\d+"/g, '')));
  assert.equal(code, 1, out);
  assert.match(out, /posts\/rag-architectures-overview\.html.*<img src="\/images\/[^"]+"> has no width\/height/);
});

test('a figure with only its width fails', () => {
  const { code, out } = check(POST, h => nth(h, /<img\b[^>]*>/g, 3, t => t.replace(/\sheight="\d+"/, '')));
  assert.equal(code, 1, out);
  assert.match(out, /has no width\/height/);
});

test('a figure whose width/height have another shape than the file fails', () => {
  const { code, out } = check(POST, h => nth(h, /<img\b[^>]*>/g, 2, t => t.replace(/\sheight="(\d+)"/, (m, v) => ` height="${Math.round(v * 1.3)}"`)));
  assert.equal(code, 1, out);
  assert.match(out, /do not match the file's shape/);
});

test('the projects video without its size fails', () => {
  const { code, out } = check('projects.html', h => h.replace(/<video\b[^>]*>/, '<video controls playsinline>'));
  assert.equal(code, 1, out);
  assert.match(out, /projects\.html.*<video> has no width\/height/);
});

test('an iframe without a size, a picture source for phones without one, an svg without viewBox fail', () => {
  const { code, out } = check(POST, h => h.replace('</article>', '<iframe src="/about.html" title="x"></iframe>'
    + '<picture><source media="(max-width: 600px)" srcset="/favicon.png"><img src="/favicon.png" width="64" height="64" alt="x" loading="lazy"></picture>'
    + '<svg aria-hidden="true"><path d="M0 0h1"/></svg></article>'));
  assert.equal(code, 1, out);
  assert.match(out, /<iframe src="\/about\.html"> has no width\/height/);
  assert.match(out, /<picture> <source media="\(max-width: 600px\)"> has no width\/height/);
  assert.match(out, /inline <svg aria-hidden="true"> has no viewBox/);
});
