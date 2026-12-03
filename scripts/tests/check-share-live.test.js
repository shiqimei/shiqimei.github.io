// Tests for the changed-post part of scripts/check-share-live.js (BLO-55): a local server stands in for GitHub
// Pages and serves a copy of the site (pages, feeds, sitemap, images, ~4 MB, deleted afterwards) the way Pages does
// (/posts/x serves posts/x.html). The copy passes; each way the live site can lag behind the commit (an old page, a
// 404, an old card, a feed without the new item or with the old one, a sitemap without the address) fails and names
// the post and the item; and a site that catches up while the check retries passes.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHECKER = path.join(REPO, 'scripts', 'check-share-live.js');
const SLUG = 'rag-architectures-overview';
const TYPES = { '.html': 'text/html; charset=utf-8', '.xml': 'application/xml', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

const cleanup = [];
after(() => { for (const fn of cleanup) fn(); });

async function liveSite() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-share-live-test-'));
  cleanup.push(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const f of fs.readdirSync(REPO)) if (/\.(html|xml)$/.test(f)) fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  for (const d of ['posts', 'zh', 'images']) fs.cpSync(path.join(REPO, d), path.join(root, d), { recursive: true });
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
    let file = path.join(root, p);
    if (p === '' || p.endsWith('/')) file = path.join(file, 'index.html');
    else if (fs.existsSync(`${file}.html`)) file = `${file}.html`; // as Pages does, also when a posts/x/ directory exists
    if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'content-type': 'text/html' }); res.end('Not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  cleanup.push(() => server.close());
  return { root, base: `http://127.0.0.1:${server.address().port}` };
}

function edit(root, file, fn) {
  const f = path.join(root, file);
  const before = fs.readFileSync(f, 'utf-8');
  const changed = fn(before);
  assert.notEqual(changed, before, `the test edit changed nothing in ${file}`);
  fs.writeFileSync(f, changed);
}

function run(base, ...args) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [CHECKER, base, '--posts-only', '--wait', '1', '--interval', '1', ...args], { cwd: REPO });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', status => resolve({ status, out }));
  });
}
async function fails(base, patterns, ...args) {
  const { status, out } = await run(base, '--posts', SLUG, ...args);
  assert.equal(status, 1, out);
  for (const p of patterns) assert.match(out, p);
  return out;
}

test('the site as committed passes, in both languages', async () => {
  const { base } = await liveSite();
  const { status, out } = await run(base, '--posts', SLUG);
  assert.equal(status, 0, out);
  for (const p of [`/posts/${SLUG}`, `/zh/posts/${SLUG}`]) for (const item of ['page', 'title', 'og:image', '/sitemap.xml']) assert.ok(out.includes(`✓ ${p}  ${item}`), `${p} ${item}\n${out}`);
  assert.match(out, new RegExp(`✓ /zh/posts/${SLUG}  /zh/feed\\.xml`));
  assert.match(out, /all live and current/);
});

test('an old page or a 404 fails, after the retries, naming the page', async () => {
  const { root, base } = await liveSite();
  edit(root, `zh/posts/${SLUG}.html`, h => h.replace('</body>', '<p>old</p></body>'));
  await fails(base, [new RegExp(`/zh/posts/${SLUG} page: 200 but not the version in this commit`), /still failing after \d+s \(\d+ rounds/]);

  const live2 = await liveSite();
  fs.rmSync(path.join(live2.root, `posts/${SLUG}.html`));
  await fails(live2.base, [new RegExp(`/posts/${SLUG} page: HTTP 404, expected 200`)]);
});

test('an old or missing share card fails', async () => {
  const { root, base } = await liveSite();
  fs.appendFileSync(path.join(root, `images/og/zh/${SLUG}.png`), 'x');
  await fails(base, [new RegExp(`/zh/posts/${SLUG} og:image: .*images/og/zh/${SLUG}\\.png: not the card in this commit`)]);

  const live2 = await liveSite();
  fs.rmSync(path.join(live2.root, `images/og/${SLUG}.png`));
  await fails(live2.base, [new RegExp(`/posts/${SLUG} og:image: .*images/og/${SLUG}\\.png: HTTP 404`)]);
});

test('a feed without the new post, or with its old version, fails', async () => {
  const { root, base } = await liveSite();
  edit(root, 'feed.xml', x => x.replace(new RegExp(`<item>(?:(?!</item>)[\\s\\S])*?<link>https://shiqimei.github.io/posts/${SLUG}</link>[\\s\\S]*?</item>`), ''));
  await fails(base, [new RegExp(`/posts/${SLUG} /feed\\.xml: no item links to .*not in the live feed yet`)]);

  const live2 = await liveSite();
  edit(live2.root, 'zh/feed.xml', x => x.replace(new RegExp(`(<link>https://shiqimei.github.io/zh/posts/${SLUG}</link>[\\s\\S]*?)</item>`), '$1<category>old</category></item>'));
  await fails(live2.base, [new RegExp(`/zh/posts/${SLUG} /zh/feed\\.xml: the item is not the one in this commit`)]);
});

test('a sitemap without the address fails', async () => {
  const { root, base } = await liveSite();
  edit(root, 'sitemap.xml', x => x.replaceAll(`<loc>https://shiqimei.github.io/zh/posts/${SLUG}</loc>`, ''));
  await fails(base, [new RegExp(`/zh/posts/${SLUG} /sitemap\\.xml: no <loc>`)]);
});

test('a site that catches up while the check retries passes', async () => {
  const { root, base } = await liveSite();
  const file = path.join(root, `posts/${SLUG}.html`);
  const current = fs.readFileSync(file);
  fs.rmSync(file);
  setTimeout(() => fs.writeFileSync(file, current), 1500);
  const { status, out } = await run(base, '--posts', SLUG, '--wait', '20');
  assert.equal(status, 0, out);
  assert.match(out, /Round 1 \(\d+s\): \d+ of 10 not current yet/);
  assert.match(out, /all live and current/);
});

test('a push that changed no post skips the post check; an unknown post is refused', async () => {
  const { base } = await liveSite();
  const { status, out } = await run(base, '--since', 'HEAD');
  assert.equal(status, 0, out);
  assert.match(out, /Posts changed in \w+\.\.\w+: none/);
  assert.match(out, /No post changed/);

  const r = await run(base, '--posts', 'no-such-post');
  assert.equal(r.status, 2, r.out);
  assert.match(r.out, /no src\/posts\/no-such-post\.md/);
});
