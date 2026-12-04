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
  // BLO-76: every post is complete in both languages
  const [, done, all] = out.match(/Both languages: (\d+)\/(\d+) posts/);
  assert.equal(done, all, out);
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

// BLO-76: every post has both languages, and its Chinese page has its own Chinese card
test('a post without its Chinese or English version fails', () => {
  const root = site();
  for (const f of ZH) fs.rmSync(path.join(root, f));
  fails(root, new RegExp(`posts/${SLUG}.html: hreflang zh https://shiqimei.github.io/zh/posts/${SLUG} is not a page in the build`));
  assert.match(run(root).out, /Both languages: (\d+)\/(?!\1\b)\d+ posts/);

  const root2 = site();
  for (const f of EN) fs.rmSync(path.join(root2, f));
  fails(root2, new RegExp(`zh/posts/${SLUG}.html: hreflang en https://shiqimei.github.io/posts/${SLUG} is not a page in the build`));

  // the translation link leads to a page that is not a post (the Chinese home page)
  const root3 = site();
  edit(root3, EN, h => h.replace(`<link rel="alternate" hreflang="zh" href="https://shiqimei.github.io/zh/posts/${SLUG}">`, '<link rel="alternate" hreflang="zh" href="https://shiqimei.github.io/zh/">'));
  fails(root3, new RegExp(`posts/${SLUG}.html: hreflang zh https://shiqimei.github.io/zh/ is not a post: every post needs a Chinese version`));
});

test('a Chinese post without its own Chinese card fails', () => {
  // another post's Chinese card, or the Chinese site card
  const root = site();
  edit(root, ZH, h => h.replaceAll(`/images/og/zh/${SLUG}.png`, '/images/og/zh/the-living-kernel.png'));
  fails(root, new RegExp(`zh/posts/${SLUG}.html: Chinese post uses images/og/zh/the-living-kernel.png as og:image, expected its own Chinese card images/og/zh/${SLUG}.png`));
  const root2 = site();
  edit(root2, ZH, h => h.replaceAll(`/images/og/zh/${SLUG}.png`, '/images/og/zh/site.png'));
  fails(root2, /Chinese post uses images\/og\/zh\/site.png as og:image/);

  // the Chinese card file is the English card (copied over it), or another post's Chinese card
  const root3 = site();
  fs.copyFileSync(path.join(REPO, `images/og/${SLUG}.png`), path.join(root3, `images/og/zh/${SLUG}.png`));
  fails(root3, new RegExp(`zh/posts/${SLUG}.html: Chinese card images/og/zh/${SLUG}.png is the same image as the English page's card images/og/${SLUG}.png`));
  const root4 = site();
  fs.copyFileSync(path.join(REPO, 'images/og/zh/the-living-kernel.png'), path.join(root4, `images/og/zh/${SLUG}.png`));
  fails(root4, new RegExp(`Chinese card images/og/zh/${SLUG}.png is the same image as images/og/zh/the-living-kernel.png`));
});

// BLO-43: what platform fetchers need

test('a summary too long for a card, cut off, or out of step with og:description fails', () => {
  const root = site();
  const long = 'A summary that goes on and on about everything in the post, then keeps going past where Facebook, Slack and search results cut it, so readers see half a sentence.';
  edit(root, EN, h => h.replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*/g, `$1${long}`));
  edit(root, ZH, h => h.replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*/g, '$1用 xterm.js 做远程终端时，你会发现基本功能并不是开箱即用的。用户期望…'));
  edit(root, ['about.html'], h => h.replace(/(<meta name="description" content=")[^"]*/, '$1Something else.'));
  fails(root, /posts\/rag-architectures-overview.html: og:description is 1\d\d columns long, over 160 .*\(set description in the post's front matter\)/,
    /zh\/posts\/rag-architectures-overview.html: og:description ends with an ellipsis.*\(set description_zh/,
    /about.html: meta description "Something else." differs from og:description/);

  const root2 = site();
  edit(root2, ZH, h => h.replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*/g, '$1检索增强生成已成为默认架构，但它已经历了显著的演进'));
  fails(root2, /zh\/posts\/rag-architectures-overview.html: og:description does not end at the end of a sentence/);
});

test('share tags past the first 32 KB or outside <head> fail', () => {
  const root = site();
  // 40 KB of inline style before the share tags pushes them past what some fetchers read
  edit(root, EN, h => h.replace('<link rel="canonical"', `<style>/*${'x'.repeat(40 * 1024)}*/</style>\n  <link rel="canonical"`));
  edit(root, ['projects.html'], h => h.replace('</body>', '<meta property="og:title" content="Late">\n</body>'));
  fails(root, /posts\/rag-architectures-overview.html: share tags end at byte \d+, past the first 32 KB/,
    /projects.html: 1 share tag\(s\) outside <head>/);
});

test('missing or wrong image size, alt text, locale and site name fail', () => {
  const root = site();
  edit(root, EN, h => h.replace('<meta property="og:image:width" content="1200">', '<meta property="og:image:width" content="600">')
    .replace(/ *<meta name="twitter:image:alt"[^>]*>\n/, ''));
  edit(root, ZH, h => h.replace('<meta property="og:locale:alternate" content="en_US">', '<meta property="og:locale:alternate" content="zh_CN">'));
  edit(root, ['zh/index.html'], h => h.replace(/ *<meta property="og:site_name"[^>]*>\n/, '').replace('<meta property="og:locale" content="zh_CN">', '<meta property="og:locale" content="en_US">'));
  edit(root, ['gists.html'], h => h.replace('content="summary_large_image"', 'content="summary"'));
  fails(root, /posts\/rag-architectures-overview.html: og:image:width\/height say 600x630, the card is 1200x630/,
    /posts\/rag-architectures-overview.html: missing twitter:image:alt/,
    /zh\/posts\/rag-architectures-overview.html: og:locale:alternate is \["zh_CN"\], expected \["en_US"\]/,
    /zh\/index.html: missing og:site_name/, /zh\/index.html: og:locale en_US on a \/zh\/ page, expected zh_CN/,
    /gists.html: twitter:card is summary, expected summary_large_image/);
});

test('a post without topics as article:tag, with dates off its JSON-LD, or another <title> fails', () => {
  const root = site();
  // the English page, since the Chinese one has a real modified time (updated_zh, BLO-58)
  edit(root, EN, h => h.replace(/ *<meta property="article:tag"[^>]*>\n/g, '')
    .replace(/(<meta property="article:published_time" content=")[^"]*/, '$12020-01-01')
    .replace(/(<meta property="article:published_time"[^>]*>)/, '$1\n  <meta property="article:modified_time" content="2026-06-01">'));
  edit(root, ZH, h => h.replace(/(<meta property="article:tag" content=")[^"]*/, '$1Data')
    .replace(/<title>[^<]*<\/title>/, '<title>Shiqi Mei</title>'));
  fails(root, /^posts\/rag-architectures-overview.html: no article:tag/m,
    /^posts\/rag-architectures-overview.html: article:published_time 2020-01-01 differs from JSON-LD datePublished/m,
    /zh\/posts\/rag-architectures-overview.html: article:tag "Data" is not a site topic in Chinese/,
    /^posts\/rag-architectures-overview.html: article:modified_time 2026-06-01 differs from JSON-LD dateModified undefined/m,
    /zh\/posts\/rag-architectures-overview.html: <title> "Shiqi Mei" is not "从分块到图谱：RAG 架构概览 - Shiqi Mei" \(WeChat/);
});
