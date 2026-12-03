// Tests for the post meta line (BLO-46): reading time rules (scripts/reading-time.js), and scripts/check-post-meta.js on
// the committed site, on a copy built with an `updated:` date (and the RAG post's `updated_zh:`), and on copies broken one way each.
// Copies live in a temp dir (node_modules linked) and are deleted afterwards; nothing is written to the repo.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { readingCounts, readingMinutes, readingLabel } from '../reading-time.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const SLUG = 'rag-architectures-overview';
const EN = [`posts/${SLUG}.html`, `posts/${SLUG}/index.html`];
const ZH = [`zh/posts/${SLUG}.html`, `zh/posts/${SLUG}/index.html`];

function siteCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'post-meta-test-'));
  temps.push(dir);
  fs.cpSync(REPO, dir, { recursive: true, filter: src => !/[/\\](node_modules|\.git|\.lighthouseci)$/.test(src) });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}
const node = (dir, script, ...args) => {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts', script), ...args], { cwd: dir, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout + r.stderr };
};
const check = dir => node(dir, 'check-post-meta.js', '--root', dir);
function edit(dir, files, fn) {
  for (const f of files) {
    const file = path.join(dir, f);
    const before = fs.readFileSync(file, 'utf-8');
    const changed = fn(before);
    assert.notEqual(changed, before, `the test edit changed nothing in ${f}`);
    fs.writeFileSync(file, changed);
  }
}
function fails(dir, ...patterns) {
  const { status, out } = check(dir);
  assert.equal(status, 1, out);
  for (const p of patterns) assert.match(out, p);
}
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf-8');
const metaLine = html => html.match(/<p class="post-meta">.*?<\/p>/)[0];
function withUpdated(dir, day) {
  edit(dir, [`src/posts/${SLUG}.md`], t => t.replace(/^date: .*$/m, m => `${m}\nupdated: ${day}`));
}

// --- reading time rules ---

test('English words at 230 a minute, Chinese characters at 400, at least 1 minute', () => {
  const words = n => `<p>${'word '.repeat(n)}</p>`;
  assert.equal(readingMinutes(words(230 * 5)), 5);
  assert.equal(readingMinutes('<p>' + '字'.repeat(400 * 3) + '</p>'), 3);
  assert.equal(readingMinutes('<p>Hi.</p>'), 1);
  assert.equal(readingMinutes(''), 1);
  // Chinese with English terms: each counts at its own pace (2 min of Han + 1 min of words)
  assert.equal(readingMinutes('<p>' + '中'.repeat(800) + ' Claude Code'.repeat(115) + '</p>'), 3);
  assert.deepEqual(readingCounts('<p>用 Claude Code 写 v2.1 版，don&#39;t 停</p>'), { han: 4, words: 4 });
});

test('code blocks, figures, comments and the contents list are not counted; inline code and tables are', () => {
  const noise = '<pre class="shiki"><code>' + 'const x = 1;\n'.repeat(500) + '</code></pre>'
    + '<svg viewBox="0 0 10 10"><text>' + 'label '.repeat(500) + '</text></svg>'
    + '<img src="/images/a.svg" alt="' + 'alt '.repeat(500) + '">'
    + '<!-- ' + 'note '.repeat(500) + '-->'
    + '<nav class="toc" aria-label="Contents"><details><summary>Contents</summary><ol><li>' + 'x '.repeat(500) + '</li></ol></details></nav>';
  assert.deepEqual(readingCounts('<p>one two</p>' + noise), { han: 0, words: 2 });
  assert.deepEqual(readingCounts('<p>run <code>npm test</code></p><table><tr><td>a b</td></tr></table>'), { han: 0, words: 5 });
});

test('labels follow the page language', () => {
  assert.equal(readingLabel(5, 'en'), '5 min read');
  assert.equal(readingLabel(5, 'zh'), '约 5 分钟');
});

// --- the check on built pages ---

test('the committed site passes, every post page in both languages has a reading time', () => {
  const r = check(REPO);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Post meta: \d+ post pages/);
  assert.match(metaLine(read(REPO, EN[0])), /<span class="reading-time">\d+ min read<\/span>/);
  assert.match(metaLine(read(REPO, ZH[0])), /<span class="reading-time">约 \d+ 分钟<\/span>/);
  assert.doesNotMatch(metaLine(read(REPO, EN[0])), /post-updated/);
});

// BLO-58: the RAG post has updated_zh: 2026-12-03 (four sections translated), no updated:
test('updated_zh: is shown on the Chinese page only, which goes by the later of updated / updated_zh', () => {
  for (const f of ZH) assert.match(metaLine(read(REPO, f)), /<time class="post-updated" datetime="2026-12-03">2026 年 12 月 3 日更新<\/time>/);
  for (const f of EN) {
    assert.doesNotMatch(metaLine(read(REPO, f)), /post-updated/);
    assert.doesNotMatch(read(REPO, f), /dateModified|article:modified_time/);
  }
  assert.match(read(REPO, ZH[0]), /"dateModified":"2026-12-03"/);

  const dir = siteCopy();
  withUpdated(dir, '2026-12-01'); // an older change to both: English shows it, Chinese keeps its own later date
  let b = node(dir, 'build.js');
  assert.equal(b.status, 0, b.out);
  assert.match(metaLine(read(dir, EN[0])), /datetime="2026-12-01">Updated Dec 1, 2026</);
  assert.match(metaLine(read(dir, ZH[0])), /datetime="2026-12-03">2026 年 12 月 3 日更新</);
  assert.equal(check(dir).status, 0, check(dir).out);

  edit(dir, [`src/posts/${SLUG}.md`], t => t.replace('updated: 2026-12-01', 'updated: 2026-12-05')); // a later one wins on both
  b = node(dir, 'build.js');
  assert.equal(b.status, 0, b.out);
  assert.match(metaLine(read(dir, ZH[0])), /datetime="2026-12-05">2026 年 12 月 5 日更新</);
  assert.match(read(dir, ZH[0]), /"dateModified":"2026-12-05"/);
  assert.equal(check(dir).status, 0, check(dir).out);

  // A Chinese page showing updated:'s older date instead of updated_zh's, or none, fails
  const dir2 = siteCopy();
  withUpdated(dir2, '2026-12-01');
  b = node(dir2, 'build.js');
  assert.equal(b.status, 0, b.out);
  edit(dir2, [ZH[0]], h => h.replace(/<time class="post-updated"[^>]*>[^<]*<\/time> /, ''));
  edit(dir2, [ZH[1]], h => h.replace('datetime="2026-12-03">2026 年 12 月 3 日更新', 'datetime="2026-12-01">2026 年 12 月 1 日更新'));
  fails(dir2,
    new RegExp(`${ZH[0]}: front matter has updated: 2026-12-03 but the page shows no updated date`),
    new RegExp(`${ZH[1]}: updated datetime 2026-12-01, front matter updated is 2026-12-03`));
});

test('an updated: date is shown in each language and matches JSON-LD and article:modified_time', () => {
  const dir = siteCopy();
  withUpdated(dir, '2026-12-03');
  const b = node(dir, 'build.js');
  assert.equal(b.status, 0, b.out);
  const en = read(dir, EN[0]);
  const zh = read(dir, ZH[0]);
  assert.match(metaLine(en), /<time datetime="2026-01-13">Jan 13, 2026<\/time> <time class="post-updated" datetime="2026-12-03">Updated Dec 3, 2026<\/time> <span class="reading-time">\d+ min read<\/span>/);
  assert.match(metaLine(zh), /<time class="post-updated" datetime="2026-12-03">2026 年 12 月 3 日更新<\/time> <span class="reading-time">约 \d+ 分钟<\/span>/);
  assert.match(en, /"dateModified":"2026-12-03"/);
  assert.match(zh, /<meta property="article:modified_time" content="2026-12-03">/);
  const r = check(dir);
  assert.equal(r.status, 0, r.out);

  // Now break that page: JSON-LD on another day, English wording on the Chinese page, the date dropped from the page
  edit(dir, [EN[0]], h => h.replace('"dateModified":"2026-12-03"', '"dateModified":"2026-12-02"'));
  edit(dir, [ZH[1]], h => h.replace('2026 年 12 月 3 日更新', 'Updated Dec 3, 2026'));
  edit(dir, [ZH[0]], h => h.replace(/<time class="post-updated"[^>]*>[^<]*<\/time> /, ''));
  fails(dir,
    new RegExp(`${EN[0]}: updated datetime 2026-12-03 differs from JSON-LD dateModified 2026-12-02`),
    new RegExp(`${ZH[1]}: updated date "Updated Dec 3, 2026", expected "2026 年 12 月 3 日更新" \\(Chinese\\)`),
    new RegExp(`${ZH[0]}: front matter has updated: 2026-12-03 but the page shows no updated date`));
});

test('an updated date on a page whose front matter has none fails', () => {
  const dir = siteCopy();
  edit(dir, [EN[1]], h => h.replace('</time> <span class="reading-time">', '</time> <time class="post-updated" datetime="2026-12-03">Updated Dec 3, 2026</time> <span class="reading-time">'));
  fails(dir, new RegExp(`${EN[1]}: shows an updated date, but the front matter has no updated:`));
});

test('a missing, wrong-language or wrong reading time fails', () => {
  const dir = siteCopy();
  edit(dir, [ZH[0]], h => h.replace(/ <span class="reading-time">[^<]*<\/span>/, ''));
  edit(dir, [ZH[1]], h => h.replace(/<span class="reading-time">约 (\d+) 分钟/, '<span class="reading-time">$1 min read'));
  edit(dir, [EN[0]], h => h.replace(/<span class="reading-time">\d+ min read/, '<span class="reading-time">99 min read'));
  edit(dir, [EN[1]], h => h.replace(/<span class="reading-time">\d+ min read/, '<span class="reading-time">5 minutes'));
  fails(dir,
    new RegExp(`${ZH[0]}: expected 1 reading time, found 0`),
    new RegExp(`${ZH[1]}: reading time "\\d+ min read" is in English on a Chinese page`),
    new RegExp(`${EN[0]}: reading time says 99 min, the article reads in \\d+`),
    new RegExp(`${EN[1]}: reading time "5 minutes" is not in the form "5 min read"`));
});

test('a page built before its article changed fails (stale reading time)', () => {
  const dir = siteCopy();
  // A long section added to the built page only: the shown time no longer matches the article
  edit(dir, [EN[0]], h => h.replace('<div class="post-content">', `<div class="post-content"><p>${'more '.repeat(2000)}</p>`));
  fails(dir, new RegExp(`${EN[0]}: reading time says \\d+ min, the article reads in \\d+`));
});

test('a published date in the wrong language or without the meta line fails', () => {
  const dir = siteCopy();
  edit(dir, [ZH[0]], h => h.replace('>2026 年 1 月 13 日</time>', '>Jan 13, 2026</time>'));
  edit(dir, [EN[0]], h => h.replace(/<p class="post-meta">.*?<\/p>/, ''));
  fails(dir,
    new RegExp(`${ZH[0]}: published date "Jan 13, 2026", expected "2026 年 1 月 13 日" \\(Chinese\\)`),
    new RegExp(`${EN[0]}: expected 1 meta line`));
});

test('check-posts and precheck reject an updated date before the post date', () => {
  const dir = siteCopy();
  withUpdated(dir, '2025-12-31');
  const r = node(dir, 'precheck.js', '--no-build', SLUG);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, new RegExp(`src/posts/${SLUG}.md: updated is earlier than date`));
});

test('check-posts rejects an updated_zh date before the post date or not written YYYY-MM-DD', () => {
  const dir = siteCopy();
  edit(dir, [`src/posts/${SLUG}.md`], t => t.replace('updated_zh: 2026-12-03', 'updated_zh: 2025-12-31'));
  let r = node(dir, 'check-posts.js', SLUG);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /updated_zh is earlier than date/);
  edit(dir, [`src/posts/${SLUG}.md`], t => t.replace('updated_zh: 2025-12-31', 'updated_zh: 2026-12-3'));
  r = node(dir, 'check-posts.js', SLUG);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /updated_zh "2026-12-3" must be a real date/);
});
