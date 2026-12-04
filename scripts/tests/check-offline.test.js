// Tests for scripts/check-offline.js (BLO-64): the committed site passes, and offline reading broken on purpose
// fails. Each case serves changed files in place of the built ones (CHECK_OFFLINE_FILES, written to a temporary
// directory). Skipped when Chrome is not installed, except on CI.
// Each case is its own check-offline process with its own Chrome and server port. The committed site runs first, on
// its own; then the breaks run side by side (BLO-75: one after another they took 12 min, mostly the check waiting out
// its timeouts for what a broken worker never does). CHECK_OFFLINE_TEST_JOBS sets how many at once (default 4).
// Run: npm test
import { test, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { findChrome } from '../browser.js';
import { HOME_SAVED, HOME_SAVED_TAG, REGISTER_TAG, SW_REGISTER, isHome, serviceWorkerSource, withRegistration, wantsRegistration } from '../offline.js';
import { secureHtml } from '../security.js';

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(SCRIPTS, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-offline-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';
const EN = '/posts/rag-architectures-overview';
const ZH = '/zh/posts/ralph-wiggum-loop-claude-code';

const write = (name, text) => { const f = path.join(tmp, `${Math.random().toString(36).slice(2)}-${name}`); fs.writeFileSync(f, text); return f; };
const page = url => fs.readFileSync(path.join(ROOT, `${url}.html`), 'utf-8');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf-8');
// both home pages changed by `change` (the CSP hashes are made again, as the build would)
const homes = change => {
  const out = {};
  for (const [url, file] of [['/', 'index.html'], ['/zh/', 'zh/index.html']]) {
    const html = secureHtml(change(read(file)));
    const f = write('home.html', html);
    out[url] = f; out[`/${file}`] = f;
  }
  return out;
};
const swWith = (from, to) => {
  const sw = read('sw.js');
  const out = sw.replace(from, to);
  assert.notEqual(out, sw, `sw.js has no ${from}`);
  return { '/sw.js': write('sw.js', out) };
};
// the same changed file at /x and /x.html, the two addresses Pages answers for a post
const both = (url, file) => ({ [url]: file, [`${url}.html`]: file });

function check(t, files = {}) {
  return new Promise(resolve => {
    const env = { ...process.env, CHECK_OFFLINE_FILES: JSON.stringify(files) };
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-offline.js')], { env });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => {
      // where the time went, in the test log (BLO-75)
      const time = /^Time: .*$/m.exec(out);
      if (time) t.diagnostic(time[0]);
      resolve({ code, out });
    });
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
  // when the browser is idle after load, or a second later where there is no requestIdleCallback (Safari) (BLO-69)
  assert.match(REGISTER_TAG, /requestIdleCallback\(go,\{timeout:3000\}\);else setTimeout\(go,1000\)/);
  // the two home pages (BLO-67) also get the saved-posts script, once, before the registration
  assert.ok(isHome('index.html') && isHome('zh/index.html') && !isHome('zh/about.html') && !isHome('posts/index.html'));
  const home = withRegistration(withRegistration(html, [HOME_SAVED_TAG, REGISTER_TAG]), [HOME_SAVED_TAG, REGISTER_TAG]);
  assert.equal(home.split(HOME_SAVED_TAG).length, 2);
  assert.ok(home.indexOf(HOME_SAVED_TAG) < home.indexOf(REGISTER_TAG));
  assert.equal(withRegistration(home), once);
  // it only reads the pages cache after load: no request, nothing before the first paint
  assert.match(HOME_SAVED, /addEventListener\('load'/);
  assert.doesNotMatch(HOME_SAVED, /fetch\(|XMLHttpRequest|style\./);
  // a home page that links a stylesheet of its own (css/home.css, BLO-65) still registers
  assert.ok(wantsRegistration('index.html', html.replace('/css/style.css', 'css/home.css')));
});

test('the committed site reads offline', { skip }, async t => {
  const { code, out } = await check(t);
  assert.equal(code, 0, out);
  assert.match(out, /✓ offline \/posts\//);
  assert.match(out, /✓ offline \/zh\/posts\//);
  assert.match(out, /✓ new deploy/);
  assert.match(out, /✓ online home \/: /);
  assert.match(out, /✓ offline home \/zh\/: saved copy/);
  assert.match(out, /✓ new deploy: the home page shows the new one/);
  assert.match(out, /✓ Save-Data: home page kept with its stylesheet; no download in the background/);
  assert.match(out, /✓ Save-Data: \/posts\/rag-architectures-overview read while saving data opens without a network/);
  assert.match(out, /✓ 2g: home page kept/);
  assert.match(out, /✓ normal network: registered after load; \d+ background download\(s\), none of the/);
});

const JOBS = Number(process.env.CHECK_OFFLINE_TEST_JOBS) || 4;
describe('offline reading broken on purpose fails', { concurrency: JOBS }, () => {
  test('posts without the registration fail', { skip }, async t => {
    const strip = url => write('post.html', page(url).replace(`  ${REGISTER_TAG}\n`, ''));
    const { code, out } = await check(t, { ...both(EN, strip(EN)), ...both(ZH, strip(ZH)) });
    assert.equal(code, 1, out);
    assert.match(out, /no service worker took control/);
  });

  test('a worker that saves nothing fails offline', { skip }, async t => {
    const { code, out } = await check(t, { '/sw.js': write('sw.js', "self.addEventListener('install',function(){self.skipWaiting()});self.addEventListener('activate',function(e){e.waitUntil(self.clients.claim())});self.addEventListener('fetch',function(){});\n") });
    assert.equal(code, 1, out);
    assert.match(out, /were not all saved|offline: did not open|the browser's error page/);
  });

  test('a worker that serves saved pages first (stale after a deploy) fails', { skip }, async t => {
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf-8');
    const cacheFirst = sw.replace('const saved = caches.match(key, { cacheName: PAGES }).then(savedCopy);',
      'const saved = caches.match(key, { cacheName: PAGES }).then(savedCopy); const early = await saved; if (early) return early;');
    assert.notEqual(cacheFirst, sw);
    const { code, out } = await check(t, { '/sw.js': write('sw.js', cacheFirst) });
    assert.equal(code, 1, out);
    assert.match(out, /still shows the saved copy/);
    assert.match(out, /the home page still shows the saved copy/);
  });

  // Home pages (BLO-67)
  test('a worker that does not keep the home pages fails: they show the offline page', { skip }, async t => {
    const { code, out } = await check(t, swWith('async function savePage(key, res) {\n', 'async function savePage(key, res) {\n  if (homeKeys.has(key)) return;\n'));
    assert.equal(code, 1, out);
    assert.match(out, /\/: offline home: shows the offline page/);
    assert.match(out, /\/zh\/: offline home: shows the offline page/);
  });

  test('home pages without the saved-posts script fail: no post is tagged', { skip }, async t => {
    const { code, out } = await check(t, homes(h => h.replace(`  ${HOME_SAVED_TAG}\n`, '')));
    assert.equal(code, 1, out);
    assert.match(out, /online home: no "Saved" tag on \/posts\/rag-architectures-overview/);
    assert.match(out, /online home: no "已存" tag on \/zh\/posts\/ralph-wiggum-loop-claude-code/);
    assert.match(out, /offline home: no <html data-net="off">/);
  });

  test('a script that tags posts not read fails', { skip }, async t => {
    const broken = HOME_SAVED.replace('var s=!!have[key(a.href)]', 'var s=true');
    assert.notEqual(broken, HOME_SAVED);
    const { code, out } = await check(t, homes(h => h.replace(HOME_SAVED, broken)));
    assert.equal(code, 1, out);
    assert.match(out, /online home: tags posts not saved here/);
  });

  test('a tag that takes room in the card (cards move) fails', { skip }, async t => {
    // in every stylesheet that has the rule: the home pages link css/home.css (BLO-65), the posts css/style.css
    const served = {}, swFiles = {};
    for (const f of ['css/style.css', 'css/home.css'].filter(f => fs.existsSync(path.join(ROOT, f)))) {
      const css = read(f);
      const flow = css.replace('position: absolute; top: 8px; right: 8px; z-index: 1;', 'position: static;');
      assert.notEqual(flow, css, `${f} has no saved-tag position rule`);
      swFiles[f] = served[`/${f}`] = write(path.basename(f), flow);
    }
    const sw = write('sw.js', serviceWorkerSource(ROOT, swFiles));
    const { code, out } = await check(t, { ...served, '/sw.js': sw });
    assert.equal(code, 1, out);
    assert.match(out, /the tags move cards/);
  });

  test('a worker whose saved copy does not say so fails: the posts not saved are not set aside', { skip }, async t => {
    const { code, out } = await check(t, swWith('.then(savedCopy)', ''));
    assert.equal(code, 1, out);
    assert.match(out, /offline home: not marked as the saved copy/);
    assert.match(out, /offline home: no <html data-net="off">/);
  });

  // Data (BLO-69): no background download for a reader saving data; the HTTP cache before the network
  const LIGHT = "light=!!(c&&(c.saveData||/2g$/.test(c.effectiveType||'')))";
  const pagesWith = (from, to) => {
    assert.ok(SW_REGISTER.includes(LIGHT), 'the registration has no Save-Data test');
    return homes(h => h.replace(SW_REGISTER, SW_REGISTER.replace(from, to)));
  };

  test('pages that ignore Save-Data and 2g fail: the worker downloads in the background', { skip }, async t => {
    const { code, out } = await check(t, pagesWith(LIGHT, 'light=false'));
    assert.equal(code, 1, out);
    assert.match(out, /Save-Data, first visit: the worker downloaded \d+ file/);
    assert.match(out, /2g, first visit: the worker downloaded \d+ file/);
    assert.match(out, /left no blog-save-data mark/);
  });

  test('pages that only look at Save-Data fail on 2g', { skip }, async t => {
    const { code, out } = await check(t, pagesWith(LIGHT, 'light=!!(c&&c.saveData)'));
    assert.equal(code, 1, out);
    assert.match(out, /2g, first visit: the worker downloaded \d+ file/);
    assert.doesNotMatch(out, /Save-Data, first visit: the worker downloaded/);
  });

  test('a worker that ignores the Save-Data mark fails', { skip }, async t => {
    const sw = read('sw.js');
    const broken = sw.replace('async function savingData() {\n', 'async function savingData() {\n  return false;\n').replace('d.light === true', 'false');
    assert.equal(broken.split('return false;\n').length > sw.split('return false;\n').length && !broken.includes('d.light === true'), true, 'sw.js has no savingData() / light flag');
    const { code, out } = await check(t, { '/sw.js': write('sw.js', broken) });
    assert.equal(code, 1, out);
    assert.match(out, /Save-Data, first visit: the worker downloaded \d+ file/);
    assert.match(out, /2g, first visit: the worker downloaded \d+ file/);
  });

  test('a worker that fetches again what the page just loaded fails', { skip }, async t => {
    const { code, out } = await check(t, swWith("try { return await fetch(path, { cache: 'only-if-cached', mode: 'same-origin' }); } catch { return null; }", 'return null;'));
    assert.equal(code, 1, out);
    assert.match(out, /normal network, first visit: the worker fetched again what the page had just loaded \(not from the HTTP cache\): .*\/css\/home\.css/);
  });
});
