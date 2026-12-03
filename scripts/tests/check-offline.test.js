// Tests for scripts/check-offline.js (BLO-64): the committed site passes, and offline reading broken on purpose
// fails. Each case serves changed files in place of the built ones (CHECK_OFFLINE_FILES, written to a temporary
// directory). Skipped when Chrome is not installed, except on CI.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { findChrome } from '../browser.js';
import { REGISTER_TAG, withRegistration, wantsRegistration } from '../offline.js';

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(SCRIPTS, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-offline-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';
const EN = '/posts/rag-architectures-overview';
const ZH = '/zh/posts/ralph-wiggum-loop-claude-code';

const write = (name, text) => { const f = path.join(tmp, `${Math.random().toString(36).slice(2)}-${name}`); fs.writeFileSync(f, text); return f; };
const page = url => fs.readFileSync(path.join(ROOT, `${url}.html`), 'utf-8');
// the same changed file at /x and /x.html, the two addresses Pages answers for a post
const both = (url, file) => ({ [url]: file, [`${url}.html`]: file });

function check(files = {}) {
  return new Promise(resolve => {
    const env = { ...process.env, CHECK_OFFLINE_FILES: JSON.stringify(files) };
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-offline.js')], { env });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}

test('the registration goes before </body> once, on pages and not on the offline page or redirect stubs', () => {
  const html = '<html><head><link rel="stylesheet" href="/css/style.css"></head><body><p>x</p>\n</body></html>';
  const once = withRegistration(html);
  assert.equal(withRegistration(once), once);
  assert.equal(once.split(REGISTER_TAG).length, 2);
  assert.ok(once.indexOf(REGISTER_TAG) < once.indexOf('</body>'));
  assert.ok(wantsRegistration('posts/x.html', html));
  assert.ok(!wantsRegistration('offline.html', html));
  assert.ok(!wantsRegistration('posts/old.html', '<meta http-equiv="refresh" content="0; url=/posts/x">'));
  // registered after load, never while the dev preview runs, and the worker file is always checked with the server
  assert.match(REGISTER_TAG, /addEventListener\('load'/);
  assert.match(REGISTER_TAG, /__blogDev/);
  assert.match(REGISTER_TAG, /updateViaCache:'none'/);
});

test('the committed site reads offline', { skip }, async () => {
  const { code, out } = await check();
  assert.equal(code, 0, out);
  assert.match(out, /✓ offline \/posts\//);
  assert.match(out, /✓ offline \/zh\/posts\//);
  assert.match(out, /✓ new deploy/);
});

test('posts without the registration fail', { skip }, async () => {
  const strip = url => write('post.html', page(url).replace(`  ${REGISTER_TAG}\n`, ''));
  const { code, out } = await check({ ...both(EN, strip(EN)), ...both(ZH, strip(ZH)) });
  assert.equal(code, 1, out);
  assert.match(out, /no service worker took control/);
});

test('a worker that saves nothing fails offline', { skip }, async () => {
  const { code, out } = await check({ '/sw.js': write('sw.js', "self.addEventListener('install',function(){self.skipWaiting()});self.addEventListener('activate',function(e){e.waitUntil(self.clients.claim())});self.addEventListener('fetch',function(){});\n") });
  assert.equal(code, 1, out);
  assert.match(out, /were not all saved|offline: did not open|the browser's error page/);
});

test('a worker that serves saved pages first (stale after a deploy) fails', { skip }, async () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf-8');
  const cacheFirst = sw.replace('const saved = caches.match(key, { cacheName: PAGES });',
    'const saved = caches.match(key, { cacheName: PAGES }); const early = await saved; if (early) return early;');
  assert.notEqual(cacheFirst, sw);
  const { code, out } = await check({ '/sw.js': write('sw.js', cacheFirst) });
  assert.equal(code, 1, out);
  assert.match(out, /still shows the saved copy/);
});
