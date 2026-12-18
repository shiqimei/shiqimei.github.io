// Tests for scripts/check-feeds.js (BLO-41): the committed feeds pass, and each way a feed item can read badly in a
// feed reader fails with a message that names the item. Each test copies the served site and the post sources to a
// temporary directory (deleted afterwards), breaks one thing and runs the checker with --root.
// The W3C validator part runs only where the validator is installed (CI); these tests cover the checker's own rules.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHECKER = path.join(REPO, 'scripts', 'check-feeds.js');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const SLUG = 'demand-is-not-the-bottleneck';
const FIGURE = `${SLUG}/donkey-millstone`;

function site() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-feeds-test-'));
  temps.push(root);
  for (const f of fs.readdirSync(REPO)) if (/\.(html|xml)$/.test(f)) fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  for (const d of ['posts', 'zh', 'images', 'public', 'src']) fs.cpSync(path.join(REPO, d), path.join(root, d), { recursive: true });
  return root;
}
function edit(root, file, fn) {
  const p = path.join(root, file);
  const before = fs.readFileSync(p, 'utf-8');
  const after = fn(before);
  assert.notEqual(after, before, `the test edit changed nothing in ${file}`);
  fs.writeFileSync(p, after);
}
function run(root) {
  const r = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8', env: { ...process.env, CI: '' } });
  return { status: r.status, out: r.stdout + r.stderr };
}
function fails(root, ...patterns) {
  const { status, out } = run(root);
  assert.equal(status, 1, out);
  for (const p of patterns) assert.match(out, p);
}
// Change the text of this post's item only
const inItem = (link, fn) => xml => xml.replace(new RegExp(`(<link>${link.replace(/[.?]/g, '\\$&')}</link>[\\s\\S]*?</item>)`), fn);

test('the committed feeds pass', () => {
  const { status, out } = run(site());
  assert.equal(status, 0, out);
  const postCount = fs.readdirSync(path.join(REPO, 'src/posts')).filter(file => file.endsWith('.md')).length;
  assert.match(out, new RegExp(`2 feeds, ${2 * postCount} items with full text`));
  assert.match(out, /all OK/);
});

test('an item without full text fails', () => {
  const root = site();
  edit(root, 'feed.xml', inItem(`https://shiqimei.github.io/posts/${SLUG}`, s => s.replace(/\s*<content:encoded>[\s\S]*?<\/content:encoded>/, '')));
  fails(root, new RegExp(`feed.xml: /posts/${SLUG}: 0 <content:encoded>`));
});

test('relative image and link addresses fail', () => {
  const root = site();
  edit(root, 'feed.xml', inItem(`https://shiqimei.github.io/posts/${SLUG}`, s => s
    .replace(`src="https://shiqimei.github.io/images/feed/${FIGURE}.png"`, `src="/images/feed/${FIGURE}.png"`)
    .replace('<h2>The bottleneck moved</h2>', '<h2>The bottleneck moved</h2><p><a href="#a-donkey-at-a-millstone">jump</a></p>')));
  fails(root, /relative src "\/images\/feed\/demand/, /relative href "#a-donkey-at-a-millstone"/);
});

test('an SVG figure, a stale PNG copy or a missing image fails', () => {
  const root = site();
  edit(root, 'feed.xml', inItem(`https://shiqimei.github.io/posts/${SLUG}`, s => s.replace(`/images/feed/${FIGURE}.png`, `/images/${FIGURE}.svg`)));
  fails(root, /SVG image https:\/\/shiqimei.github.io\/images\/demand-is-not-the-bottleneck\/donkey-millstone.svg: use its PNG copy/);

  const root2 = site();
  edit(root2, `images/${FIGURE}.svg`, s => s.replace('</svg>', '<circle cx="1" cy="1" r="1"/></svg>'));
  fails(root2, new RegExp(`images/feed/${FIGURE}.png: missing or older than /images/${FIGURE}.svg`));

  const root3 = site();
  fs.rmSync(path.join(root3, `images/feed/${FIGURE}.png`));
  fails(root3, new RegExp(`src https://shiqimei.github.io/images/feed/${FIGURE}.png is not a file in the build`));
});

test('page-only markup fails: buttons, scripts, contents list, classes, styles, ids, empty links', () => {
  const root = site();
  edit(root, 'zh/feed.xml', inItem(`https://shiqimei.github.io/zh/posts/${SLUG}`, s => s
    .replace('<h2>瓶颈换地方了</h2>', '<nav class="toc"><details><summary>目录</summary></details></nav><h2 id="瓶颈换地方了">瓶颈换地方了</h2><a href="https://example.com/"></a>')
    .replace('<p>那现在卡在哪？</p>', '<p style="color:red">那现在卡在哪？</p><script>alert(1)</script><button type="button" class="copy-btn"></button>')));
  fails(root, /<nav> does not belong in a feed/, /<details> does not belong/, /<h2 id> is page-only markup/, /<p style> is page-only/,
    /<script> does not belong/, /<button> does not belong/, /empty <a>/);
});

test('a section link left in a feed item fails (BLO-49)', () => {
  const root = site();
  // what the page has after a heading; feedContent drops it, so a feed that still has it is a build bug
  edit(root, 'feed.xml', inItem(`https://shiqimei.github.io/posts/${SLUG}`, s => s.replace(/(<h2>[^<]*<\/h2>)/,
    '$1<a class="section-link" href="#x" aria-label="Link to section: x"><svg class="section-link-mark" aria-hidden="true"><path d="M0 0"/></svg></a>')));
  fails(root, /<a class> is page-only markup|<a aria-label> is page-only markup/, /<svg> does not belong/);
});

test('an item whose text is not the article of its own language fails', () => {
  const root = site();
  const en = fs.readFileSync(path.join(REPO, 'feed.xml'), 'utf-8').match(/<link>https:\/\/shiqimei.github.io\/posts\/demand-is-not-the-bottleneck<\/link>[\s\S]*?<content:encoded>([\s\S]*?)<\/content:encoded>/)[1];
  edit(root, 'zh/feed.xml', inItem(`https://shiqimei.github.io/zh/posts/${SLUG}`, s => s.replace(/<content:encoded>[\s\S]*?<\/content:encoded>/, () => `<content:encoded>${en}</content:encoded>`)));
  fails(root, new RegExp(`zh/feed.xml: /zh/posts/${SLUG}: text differs from the article on zh/posts/${SLUG}`));

  const root2 = site();
  edit(root2, 'feed.xml', inItem(`https://shiqimei.github.io/posts/${SLUG}`, s => s.replace('<p>So where are we stuck now?</p>\n', '')));
  fails(root2, /text differs from the article on posts\/demand-is-not-the-bottleneck.html .*page "Sowherearewestucknow/);
});

test('wrong language or missing content namespace fails', () => {
  const root = site();
  edit(root, 'zh/feed.xml', s => s.replace('<language>zh-cn</language>', '<language>en</language>').replace(/(<channel>\s*<title>)[^<]*/, '$1Shiqi Mei'));
  edit(root, 'feed.xml', s => s.replace(' xmlns:content="http://purl.org/rss/1.0/modules/content/"', ''));
  fails(root, /zh\/feed.xml: <language> is "en", want zh-cn/, /zh\/feed.xml: channel <title> is not Chinese/, /feed.xml: no xmlns:content/);
});

test('a photo as WebP or AVIF, or inside <picture>, fails (BLO-62)', () => {
  const MAC = 'https://shiqimei.github.io/posts/macos-square-corners';
  const root = site();
  edit(root, 'feed.xml', inItem(MAC, s => s.replace('/images/macos-square-corners.jpg"', '/images/macos-square-corners.webp"')));
  fails(root, /WebP image https:\/\/shiqimei.github.io\/images\/macos-square-corners.webp: feed readers get the JPEG \/ PNG/);

  const root2 = site();
  edit(root2, 'zh/feed.xml', inItem(`https://shiqimei.github.io/zh/posts/macos-square-corners`, s => s.replace('/images/macos-square-corners.jpg"', '/images/macos-square-corners.avif"')));
  fails(root2, /AVIF image https:\/\/shiqimei.github.io\/images\/macos-square-corners.avif/);

  const root3 = site();
  edit(root3, 'feed.xml', inItem(MAC, s => s.replace(/(<img src="https:\/\/shiqimei.github.io\/images\/macos-square-corners.jpg"[^>]*>)/,
    '<picture><source type="image/avif" srcset="https://shiqimei.github.io/images/macos-square-corners.avif">$1</picture>')));
  fails(root3, /<picture> does not belong in a feed/, /<source> does not belong in a feed/);
});
