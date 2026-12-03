// Tests for the contents list of long posts (scripts/toc.js) and its check in scripts/check-links.js (BLO-38).
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { addHeadingIds, addSectionLinks, countWords, needsToc, slugify, tocBlock, TOC_MIN_WORDS } from '../toc.js';

const CHECKER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'check-links.js');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

test('ids come from the heading text, in its own language', () => {
  assert.equal(slugify("Why `rsync -z` isn't enough"), 'why-rsync-z-isnt-enough');
  assert.equal(slugify('1. The Problem Space'), '1-the-problem-space');
  assert.equal(slugify('3. 方案一：GraphRAG'), '3-方案一-graphrag');
  assert.equal(slugify('？！'), 'section');
});

test('ids are unique on the page, avoid reserved ids, and a heading id written by hand is kept', () => {
  const { html, headings } = addHeadingIds(
    '<h2>Setup</h2><h3>Setup</h3><h2>Search Btn</h2><h2 id="mine">Own</h2><!-- <h2>Draft</h2> --><h4>Deep</h4>',
    new Set(['search-btn']));
  assert.deepEqual(headings.map(h => h.id), ['setup', 'setup-2', 'search-btn-2', 'mine']);
  assert.match(html, /<!-- <h2>Draft<\/h2> -->/, 'headings inside comments are left alone');
  assert.match(html, /<h4>Deep<\/h4>/, 'only h2 and h3');
  assert.equal(addHeadingIds(html).html, html, 'running it again changes nothing');
});

test('inline markup and entities in a heading become plain list text', () => {
  const { headings } = addHeadingIds('<h2>Use <code>a &amp; b</code> &lt;now&gt;</h2>');
  assert.deepEqual(headings[0], { level: 2, id: 'use-a-b-now', text: 'Use a & b <now>' });
  assert.match(tocBlock(headings, 'en'), /<a href="#use-a-b-now">Use a &amp; b &lt;now&gt;<\/a>/);
});

test('the list nests h3 under their h2, is closed, and is labelled in the page language', () => {
  const { headings } = addHeadingIds('<h3>Intro</h3><h2>One</h2><h3>One a</h3><h3>One b</h3><h2>Two</h2>');
  const en = tocBlock(headings, 'en');
  assert.match(en, /^<nav class="toc" aria-label="Contents">/);
  assert.match(en, /<summary><span class="toc-label">Contents<\/span> <span class="toc-count">2 sections<\/span><\/summary>/);
  assert.doesNotMatch(en, /<details[^>]*open/);
  const flat = en.replace(/\s+/g, '');
  assert.ok(flat.includes('<li><ahref="#intro">Intro</a></li><li><ahref="#one">One</a><ol><li><ahref="#one-a">Onea</a></li><li><ahref="#one-b">Oneb</a></li></ol></li><li><ahref="#two">Two</a></li>'), flat);
  assert.match(tocBlock(headings, 'zh'), /aria-label="目录"[\s\S]*<span class="toc-count">共 2 节<\/span>/);
});

test('only long posts get a list: enough headings and enough words', () => {
  const words = n => `<p>${'word '.repeat(n)}</p>`;
  const four = '<h2>a</h2><h2>b</h2><h3>c</h3><h3>d</h3>';
  assert.equal(needsToc(addHeadingIds(four).headings, countWords(four + words(TOC_MIN_WORDS))), true);
  assert.equal(needsToc(addHeadingIds(four).headings, countWords(four + words(TOC_MIN_WORDS - 100))), false);
  assert.equal(needsToc(addHeadingIds('<h2>a</h2><h2>b</h2><h2>c</h2>').headings, 5000), false);
  assert.equal(countWords('<p>机器学习很有趣</p><!-- not counted words here -->'), 4, 'Chinese characters count at 1.8 a word');
});

// A post page as the build writes it, in a temporary site; returns the checker's lines about it
function check(body) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'toc-test-'));
  temps.push(root);
  fs.mkdirSync(path.join(root, 'posts'));
  fs.writeFileSync(path.join(root, 'posts/long.html'), `<!DOCTYPE html>\n<html lang="en">\n<body>\n<article>\n<div class="post-content">\n${body}\n</div>\n</article>\n</body>\n</html>\n`);
  const run = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8' });
  return run.stdout.split('\n').filter(l => /posts\/long/.test(l) && /contents list|anchor|heading|used more than once/.test(l));
}
const LONG = '<h2>One</h2><h3>One a</h3><h2>Two</h2><h2>Three</h2>';
const text = `<p>${'word '.repeat(TOC_MIN_WORDS)}</p>`;
// as the build writes it: ids, then a section link beside each heading (BLO-49)
const article = html => addSectionLinks(addHeadingIds(html).html, 'en');
const page = (html, toc = addHeadingIds(html).headings) => tocBlock(toc, 'en') + article(html) + text;

test('check-links passes a long post whose list matches its headings', () => {
  assert.deepEqual(check(page(LONG)), []);
});

test('check-links fails on a broken list anchor, a stale entry, a missing list, a list on a short post', () => {
  const headings = addHeadingIds(LONG).headings;
  const broken = check(page(LONG, headings.map((h, i) => (i === 1 ? { ...h, id: 'one-typo' } : h))));
  assert.ok(broken.some(l => /missing anchor #one-typo/.test(l)), broken.join('\n'));
  const stale = check(page(LONG, headings.map((h, i) => (i === 2 ? { ...h, text: 'Old name' } : h))));
  assert.ok(stale.some(l => /contents list entry 3/.test(l)), stale.join('\n'));
  const missing = check(article(LONG) + text);
  assert.ok(missing.some(l => /long post .* has no contents list/.test(l)), missing.join('\n'));
  const short = check(tocBlock(headings, 'en') + article(LONG) + '<p>short</p>');
  assert.ok(short.some(l => /contents list on a post under the threshold/.test(l)), short.join('\n'));
  const noId = check('<h2>No id</h2>');
  assert.ok(noId.some(l => /heading "No id" has no id/.test(l)), noId.join('\n'));
});
