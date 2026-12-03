// Tests for scripts/check-alt.js (BLO-44): the committed site passes, and each way an image can leave a screen
// reader user without the figure's meaning fails with a message that names the page (and the Markdown line).
// The site tests copy the built pages, feeds and post sources to a temporary directory (deleted afterwards).
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { altProblems, altSize, checkAlt, walkImages } from '../check-alt.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const SLUG = 'the-living-kernel';
const GATE = '/images/the-living-kernel/governance-gate.svg';

function site() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-alt-test-'));
  temps.push(root);
  for (const f of fs.readdirSync(REPO)) if (/\.(html|xml)$/.test(f)) fs.copyFileSync(path.join(REPO, f), path.join(root, f));
  for (const d of ['posts', 'zh', 'src']) fs.cpSync(path.join(REPO, d), path.join(root, d), { recursive: true });
  return root;
}
// Change the alt of one figure on a built page (both copies of a post page, as the build writes both)
function setAlt(root, page, src, alt) {
  for (const f of [page, page.replace(/\.html$/, '/index.html')]) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) continue;
    const before = fs.readFileSync(p, 'utf-8');
    const after = before.replace(new RegExp(`(<img\\b[^>]*\\ssrc="${src}"[^>]*?)\\salt="[^"]*"`), (m, head) => `${head}${alt === null ? '' : ` alt="${alt}"`}`);
    assert.notEqual(after, before, `the test edit changed nothing in ${f}`);
    fs.writeFileSync(p, after);
  }
}
const errors = root => checkAlt(root).errors.join('\n');

test('the committed site passes', () => {
  const r = checkAlt(REPO);
  assert.deepEqual(r.errors, []);
  assert.ok(r.images >= 160 && r.feedImages >= 80, `checked ${r.images} images and ${r.feedImages} feed images`);
});

test('alt rules', () => {
  const en = alt => altProblems({ alt, src: '/images/x/graphrag-pipeline.svg', lang: 'en', article: true }).join(' ');
  const zh = alt => altProblems({ alt, src: '/images/x/graphrag-pipeline.svg', lang: 'zh', article: true }).join(' ');
  assert.equal(en('GraphRAG builds a graph of entities, clusters it into communities and summarizes each one.'), '');
  assert.equal(zh('GraphRAG 抽取实体和关系，聚成分层社区，再为每个社区写摘要。'), '');
  assert.match(en(null), /no alt attribute/);
  assert.match(en(''), /not marked decorative/);
  assert.equal(altProblems({ alt: '', lang: 'en', decorative: true }).join(''), '');
  assert.match(en('GraphRAG Pipeline'), /just the file name/);
  assert.match(en('graphrag-pipeline.svg'), /just the file name/);
  assert.match(en('Illustration'), /placeholder/);
  assert.match(zh('插图'), /placeholder/);
  assert.match(en('TODO describe the GraphRAG pipeline figure for screen readers'), /placeholder/);
  assert.match(en('…'), /placeholder/);
  assert.match(en('The Governance Gate'), /only names the figure/);
  assert.match(zh('治理之门'), /only names the figure/);
  assert.match(zh('Traditional RAG is a straight line from chunks to vectors to an answer.'), /has no Chinese/);
  assert.match(en('传统 RAG 是一条直线：文档切块、向量化后存进向量库，再交给 LLM。'), /is in Chinese/);
  // short alts are fine outside articles (the avatar on the about page)
  assert.equal(altProblems({ alt: 'Shiqi Mei', src: '/avatar.png', lang: 'en' }).join(''), '');
  assert.equal(altSize('Stop Hook 决策流程图', 'zh'), 7);
});

test('walkImages: language, hiding and article come from the surrounding tags', () => {
  const seen = [];
  walkImages(`<html lang="zh-CN"><body><!-- <img src="/c.png"> -->
    <p lang="en"><img src="/a.png" alt="a"></p>
    <div aria-hidden="true"><svg viewBox="0 0 1 1"><svg></svg><path/></svg></div>
    <div class="post-content"><img src="/b.png" alt="b"><svg role="img" aria-label="x"></svg></div>
    <script>const s = '<img src="/d.png">';</script></body></html>`, (kind, tag, s) => seen.push([kind, /src="([^"]+)"/.exec(tag)?.[1], s.lang, s.hidden, s.article]));
  assert.deepEqual(seen, [
    ['img', '/a.png', 'en', false, false],
    ['svg', undefined, 'zh', true, false],
    ['img', '/b.png', 'zh', false, true],
    ['svg', undefined, 'zh', false, true],
  ]);
});

test('a title-only alt fails and points to the Markdown line', () => {
  const root = site();
  setAlt(root, `posts/${SLUG}.html`, GATE, 'The Governance Gate');
  const e = errors(root);
  assert.match(e, new RegExp(`posts/${SLUG}\\.html:\\d+: ${GATE}: alt "The Governance Gate" only names the figure.*\\(src/posts/${SLUG}\\.md:\\d+\\)`));
  assert.match(e, /feed\.xml: .*differs from the page's/, 'the feed now differs from the page');
});

test('an English alt on a Chinese page fails', () => {
  const root = site();
  setAlt(root, `zh/posts/${SLUG}.html`, GATE, 'The governance gate validates every patch an agent proposes before it is committed.');
  assert.match(errors(root), new RegExp(`zh/posts/${SLUG}\\.html:\\d+: ${GATE}: alt .* on a Chinese page has no Chinese`));
});

test('a missing alt and an undeclared empty alt fail', () => {
  const root = site();
  setAlt(root, `posts/${SLUG}.html`, GATE, null);
  setAlt(root, `zh/posts/${SLUG}.html`, GATE, '');
  const e = errors(root);
  assert.match(e, new RegExp(`posts/${SLUG}\\.html:\\d+: ${GATE}: no alt attribute`));
  assert.match(e, new RegExp(`zh/posts/${SLUG}\\.html:\\d+: ${GATE}: alt="" but the image is not marked decorative`));
});

test('a figure missing from one language fails', () => {
  const root = site();
  const p = path.join(root, `zh/posts/${SLUG}.html`);
  fs.writeFileSync(p, fs.readFileSync(p, 'utf-8').replace(new RegExp(`<a class="figure-link" href="${GATE}"[^>]*><img\\b[^>]*></a>`), ''));
  assert.match(errors(root), new RegExp(`posts/${SLUG}\\.html: ${GATE} is shown 1x on the English page and 0x on the Chinese page`));
});

test('a feed alt that differs from the page fails', () => {
  const root = site();
  const p = path.join(root, 'zh/feed.xml');
  const feed = fs.readFileSync(p, 'utf-8');
  const changed = feed.replace(/(governance-gate\.png" alt=")[^"]*"/, '$1治理之门"');
  assert.notEqual(changed, feed);
  fs.writeFileSync(p, changed);
  assert.match(errors(root), /zh\/feed\.xml: .*the-living-kernel image \d+ .*only names the figure|zh\/feed\.xml: .*differs from the page's/);
});

test('an inline SVG that is neither hidden nor named fails', () => {
  const root = site();
  const p = path.join(root, 'index.html');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf-8').replace('<div class="hero-art" aria-hidden="true">', '<div class="hero-art">'));
  assert.match(errors(root), /index\.html:\d+: inline <svg> is neither hidden/);
});
