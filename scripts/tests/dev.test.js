// Tests for npm run dev (scripts/dev.js): saving a post rebuilds it, only the changed pages are told to reload,
// the reload script is added to served pages but never written to the built files, and precheck problems are
// printed without stopping the preview. Runs on a copy of the site in a temp dir; nothing is written to the repo.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { startDev, pageKey, RELOAD_SCRIPT_TAG } from '../dev.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SLUG = 'rag-architectures-overview';
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

function siteCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dev-test-'));
  temps.push(dir);
  fs.cpSync(REPO, dir, { recursive: true, filter: src => !/[/\\](node_modules|\.git|\.lighthouseci)$/.test(src) });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

// The next event of this kind from the dev server, or fail after a while
const next = (dev, kind, ms = 20000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => { off(); reject(new Error(`no ${kind} event in ${ms} ms`)); }, ms);
  const off = dev.on((event, data) => { if (event === kind) { clearTimeout(t); off(); resolve(data); } });
});

test('page keys: every address form of a page is the same page', () => {
  for (const p of ['/posts/x', '/posts/x.html', '/posts/x/', '/posts/x/index.html']) assert.equal(pageKey(p), '/posts/x');
  assert.equal(pageKey('/'), '/');
  assert.equal(pageKey('/index.html'), '/');
  assert.equal(pageKey('/zh/'), '/zh');
  assert.equal(pageKey('/zh/index.html'), '/zh');
});

test('saving a post rebuilds its page, reloads only the changed pages, and writes no dev code to the site', { timeout: 120000 }, async () => {
  const root = siteCopy();
  const lines = [];
  const dev = await startDev({ root, port: 0, host: '127.0.0.1', log: l => lines.push(l) });
  try {
    const base = dev.urls.local;
    const enFile = path.join(root, 'posts', `${SLUG}.html`);

    // Served pages carry the reload script under the page's own CSP; the files on disk do not
    const served = await (await fetch(`${base}/posts/${SLUG}`)).text();
    assert.ok(served.includes(RELOAD_SCRIPT_TAG));
    assert.equal(served.replace(`${RELOAD_SCRIPT_TAG}\n`, ''), fs.readFileSync(enFile, 'utf-8'));
    assert.match(served, /script-src 'self'/);
    assert.equal((await fetch(`${base}/zh/posts/${SLUG}`)).status, 200);
    assert.equal((await fetch(`${base}/__dev/reload.js`)).status, 200);
    assert.equal((await fetch(`${base}/no-such-page`)).status, 404);
    assert.equal((await fetch(`${base}/src/posts/${SLUG}.md`)).status, 404, 'sources are not served');

    // Edit the English text only: the English page reloads, the Chinese page does not
    const src = path.join(root, 'src/posts', `${SLUG}.md`);
    const orig = fs.readFileSync(src, 'utf-8');
    let reload = next(dev, 'reload');
    fs.writeFileSync(src, orig.replace('<div class="lang-en">', '<div class="lang-en">\n\nDev preview marker paragraph.\n'));
    let r = await reload;
    assert.ok(r.pages.includes(`/posts/${SLUG}`), JSON.stringify(r));
    assert.ok(!r.pages.includes(`/zh/posts/${SLUG}`), JSON.stringify(r));
    assert.equal(r.all, false);
    assert.match(fs.readFileSync(enFile, 'utf-8'), /Dev preview marker paragraph/);
    assert.match(await (await fetch(`${base}/posts/${SLUG}`)).text(), /Dev preview marker paragraph/);

    // A precheck problem is reported in the terminal, and the preview keeps going
    const checked = next(dev, 'precheck');
    reload = next(dev, 'reload');
    fs.writeFileSync(src, orig.replace(/^title_zh: .*$/m, 'title_zh: TODO'));
    await reload;
    const pc = await checked;
    assert.equal(pc.ok, false);
    assert.ok(lines.some(l => /still a placeholder: title_zh: TODO/.test(l)), lines.join('\n'));

    // Back to the original: the built pages are exactly what they were, with no trace of the dev server
    reload = next(dev, 'reload');
    fs.writeFileSync(src, orig);
    await reload;
    await dev.idle();
    for (const f of [`posts/${SLUG}.html`, `zh/posts/${SLUG}.html`, `posts/${SLUG}/index.html`, 'index.html', 'zh/index.html']) {
      const built = fs.readFileSync(path.join(root, f), 'utf-8');
      assert.equal(built, fs.readFileSync(path.join(REPO, f), 'utf-8'), `${f} differs from the committed page`);
      assert.ok(!built.includes('__dev'), `${f} has dev code`);
    }

    // A stylesheet change reloads every page
    reload = next(dev, 'reload');
    fs.appendFileSync(path.join(root, 'css/style.css'), '\n');
    assert.equal((await reload).all, true);
  } finally {
    await dev.close();
  }
});
