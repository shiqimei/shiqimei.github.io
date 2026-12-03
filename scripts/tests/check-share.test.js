// Tests for scripts/check-share.js (BLO-33): the committed site passes, and each way a share card or language link
// can go wrong fails with a message that names the page. Each test copies the served site (pages, feeds, sitemap,
// images, ~4 MB) to a temporary directory (deleted afterwards), breaks one thing and runs the checker with --root.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHECKER = path.join(REPO, 'scripts', 'check-share.js');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const SLUG = 'rag-architectures-overview';
const EN = [`posts/${SLUG}.html`, `posts/${SLUG}/index.html`];
const ZH = [`zh/posts/${SLUG}.html`, `zh/posts/${SLUG}/index.html`];

function site() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-share-test-'));
  temps.push(root);
  for (const f of fs.readdirSync(REPO)) if (/\.(html|xml)$/.test(f)) fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  for (const d of ['posts', 'zh', 'images']) fs.cpSync(path.join(REPO, d), path.join(root, d), { recursive: true });
  return root;
}
function edit(root, files, fn) {
  for (const f of files) {
    const file = path.join(root, f);
    const before = fs.readFileSync(file, 'utf-8');
    const after = fn(before);
    assert.notEqual(after, before, `the test edit changed nothing in ${f}`);
    fs.writeFileSync(file, after);
  }
}
function run(root) {
  const r = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8' });
  return { status: r.status, out: r.stdout + r.stderr };
}
function fails(root, ...patterns) {
  const { status, out } = run(root);
  assert.equal(status, 1, out);
  for (const p of patterns) assert.match(out, p);
}

test('the committed site passes', () => {
  const { status, out } = run(site());
  assert.equal(status, 0, out);
  assert.match(out, /all OK/);
});

test('a Chinese page with the English card or the English title fails', () => {
  const root = site();
  edit(root, ZH, h => h.replaceAll(`/images/og/zh/${SLUG}.png`, `/images/og/${SLUG}.png`));
  fails(root, new RegExp(`zh/posts/${SLUG}.html: Chinese page uses images/og/${SLUG}.png as og:image`));

  const root2 = site();
  const enTitle = fs.readFileSync(path.join(REPO, EN[0]), 'utf-8').match(/<meta property="og:title" content="([^"]*)"/)[1];
  const zhTitle = fs.readFileSync(path.join(REPO, ZH[0]), 'utf-8').match(/<meta property="og:title" content="([^"]*)"/)[1];
  edit(root2, ZH, h => h.replaceAll(zhTitle, enTitle));
  fails(root2, /Chinese page's title has no Chinese/, /Chinese page has the English page's title/);
});

test('a missing, misplaced or wrong-size share image fails', () => {
  const root = site();
  fs.rmSync(path.join(root, `images/og/zh/${SLUG}.png`));
  fails(root, new RegExp(`og:image file is not in the build: images/og/zh/${SLUG}.png`));

  const root2 = site();
  fs.copyFileSync(path.join(REPO, 'avatar.png'), path.join(root2, `images/og/${SLUG}.png`));
  fails(root2, new RegExp(`og:image images/og/${SLUG}.png is a \\d+x\\d+ png, expected a 1200x630 png`));

  const root3 = site();
  edit(root3, EN, h => h.replaceAll(`/images/og/${SLUG}.png`, `/images/og/zh/${SLUG}.png`));
  fails(root3, /English page uses the Chinese card/);
});

test('a missing tag, og:url off its canonical, or a canonical pointing elsewhere fails', () => {
  const root = site();
  edit(root, ZH, h => h.replace(/ *<meta property="og:description"[^>]*>\n/, ''));
  edit(root, EN, h => h.replace(/(<meta property="og:url" content=")[^"]*/, '$1https://shiqimei.github.io/'));
  edit(root, ['about.html'], h => h.replace('<link rel="canonical" href="https://shiqimei.github.io/about.html">', '<link rel="canonical" href="https://shiqimei.github.io/projects.html">'));
  fails(root, /zh\/posts\/rag-architectures-overview.html: missing og:description/, /og:url https:\/\/shiqimei.github.io\/ differs from canonical/,
    /about.html: canonical https:\/\/shiqimei.github.io\/projects.html does not point to this page/);
});

test('JSON-LD that does not parse or does not match the page fails', () => {
  const root = site();
  edit(root, [EN[0]], h => h.replace(/"headline":"[^"]*"/, '"headline":"Something else"'));
  edit(root, [ZH[0]], h => h.replace('"@type":"BlogPosting"', '"@type":"BlogPosting",'));
  fails(root, /posts\/rag-architectures-overview.html: JSON-LD headline "Something else" differs/, /zh\/posts\/rag-architectures-overview.html: JSON-LD does not parse/);
});

test('a translation that is missing or does not link back fails', () => {
  const root = site();
  for (const f of ZH) fs.rmSync(path.join(root, f));
  fails(root, /posts\/rag-architectures-overview.html: hreflang zh https:\/\/shiqimei.github.io\/zh\/posts\/rag-architectures-overview is not a page in the build/,
    /sitemap.xml: lists https:\/\/shiqimei.github.io\/zh\/posts\/rag-architectures-overview, which is not a page/);

  const root2 = site();
  edit(root2, ZH, h => h.replace(/<link rel="alternate" hreflang="en" href="[^"]*">/, '<link rel="alternate" hreflang="en" href="https://shiqimei.github.io/posts/the-living-kernel">'));
  fails(root2, /hreflang zh https:\/\/shiqimei.github.io\/zh\/posts\/rag-architectures-overview does not point back the same way/);
});

test('a post missing from the sitemap or a feed fails', () => {
  const root = site();
  edit(root, ['sitemap.xml'], x => x.replace(/ *<url>\s*<loc>https:\/\/shiqimei.github.io\/zh\/posts\/rag-architectures-overview<\/loc>[\s\S]*?<\/url>\n/, ''));
  edit(root, ['feed.xml'], x => x.replace(/ *<item>(?:(?!<\/item>)[\s\S])*?\/posts\/rag-architectures-overview<[\s\S]*?<\/item>\n/, ''));
  edit(root, ['zh/feed.xml'], x => x.replace('<link>https://shiqimei.github.io/zh/posts/rag-architectures-overview</link>', '<link>https://shiqimei.github.io/posts/rag-architectures-overview</link>'));
  fails(root, /sitemap.xml: missing https:\/\/shiqimei.github.io\/zh\/posts\/rag-architectures-overview/,
    /^feed.xml: missing https:\/\/shiqimei.github.io\/posts\/rag-architectures-overview/m,
    /zh\/feed.xml: missing https:\/\/shiqimei.github.io\/zh\/posts\/rag-architectures-overview/,
    /zh\/feed.xml: item https:\/\/shiqimei.github.io\/posts\/rag-architectures-overview is not a Chinese post/);
});
