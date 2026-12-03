// Tests for the language switch landing on the same section (BLO-54): scripts/toc.js pairSections, the data-pair it
// puts on each section link, and the check in scripts/check-links.js. Each broken case is a pair of post pages as
// the build writes them, broken one way on purpose.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { addHeadingIds, addSectionLinks, pairSections, UNPAIRED_SECTIONS } from '../toc.js';

const CHECKER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'check-links.js');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const EN = '<h2>Setup</h2><p>a</p><h3>Install</h3><p>b</p><h3>Configure</h3><p>c</p><h2>Done</h2><p>d</p>';
const ZH = '<h2>准备</h2><p>a</p><h3>安装</h3><p>b</p><h3>配置</h3><p>c</p><h2>结束</h2><p>d</p>';

// Both pages of one post, as the build makes them
function build(en, zh, slug = 'short') {
  const e = addHeadingIds(en);
  const z = addHeadingIds(zh);
  const pairs = pairSections(slug, { en: e.headings, zh: z.headings });
  const ok = !pairs.problems.length;
  return { en: addSectionLinks(e.html, 'en', ok ? pairs.en : null), zh: addSectionLinks(z.html, 'zh', ok ? pairs.zh : null), pairs };
}

// Both pages in a temporary site; returns what the checker says about them
function check({ en, zh }, slug = 'short') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'section-pairs-test-'));
  temps.push(root);
  fs.mkdirSync(path.join(root, 'js'));
  fs.writeFileSync(path.join(root, 'js/section-link.js'), '');
  for (const [lang, body] of [['en', en], ['zh', zh]]) {
    const file = lang === 'zh' ? `zh/posts/${slug}.html` : `posts/${slug}.html`;
    fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), `<!DOCTYPE html>\n<html lang="${lang}">\n<body>\n<article>\n<div class="post-content">\n${body}\n</div>\n</article>\n<script src="/js/section-link.js" defer></script>\n</body>\n</html>\n`);
  }
  const run = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8' });
  return run.stdout.split('\n').filter(l => /pair|line up|UNPAIRED/.test(l));
}
const expectFail = (pages, pattern, slug) => {
  const out = check(pages, slug);
  assert.ok(out.some(l => pattern.test(l)), `expected ${pattern}, got:\n${out.join('\n') || '(no errors)'}`);
};

test('the N-th heading of one language pairs with the N-th of the other, both ways, on the section link', () => {
  const { en, zh, pairs } = build(EN, ZH);
  assert.deepEqual(pairs.problems, []);
  assert.deepEqual([...pairs.en], [['setup', '准备'], ['install', '安装'], ['configure', '配置'], ['done', '结束']]);
  assert.deepEqual([...pairs.zh], [['准备', 'setup'], ['安装', 'install'], ['配置', 'configure'], ['结束', 'done']]);
  assert.match(en, /<a class="section-link" href="#install" aria-label="Link to section: Install" title="Copy link to this section" data-pair="安装">/);
  assert.match(zh, /<a class="section-link" href="#结束" aria-label="本节链接：结束" title="复制本节链接" data-pair="done">/);
  assert.equal(addSectionLinks(addHeadingIds(EN).html, 'en'), addSectionLinks(addHeadingIds(EN).html, 'en', null), 'no pairs: no data-pair');
  assert.doesNotMatch(addSectionLinks(addHeadingIds(EN).html, 'en'), /data-pair/);
});

test('check-links passes two pages whose sections line up and pair correctly', () => {
  assert.deepEqual(check(build(EN, ZH)), []);
});

test('sections that do not line up give no pairs and fail, naming the first difference', () => {
  const missing = build(EN, ZH.replace('<h3>配置</h3><p>c</p>', ''));
  assert.match(missing.pairs.problems[0], /English 4 \(2 h2, 2 h3\), Chinese 3 \(2 h2, 1 h3\); section 3 is h3 "Configure" in English, h2 "结束" in Chinese/);
  assert.doesNotMatch(missing.en + missing.zh, /data-pair/);
  expectFail(missing, /sections do not line up/);
  // same count, different levels
  expectFail(build(EN, ZH.replace('<h3>安装</h3>', '<h2>安装</h2>')), /section 2 is h3 "Install" in English, h2 "安装" in Chinese/);
});

test('check-links fails on a missing, wrong or dangling data-pair', () => {
  const good = build(EN, ZH);
  expectFail({ ...good, en: good.en.replace(' data-pair="安装"', '') }, /heading "Install" has no data-pair/);
  expectFail({ ...good, zh: good.zh.replace('data-pair="install"', 'data-pair="configure"') }, /heading "安装" pairs with #configure, expected #install/);
  expectFail({ ...good, en: good.en.replace('data-pair="安装"', 'data-pair="安裝"') }, /pairs with #安裝, which is not a heading on the other language page/);
});

test('a section written in one language only points at the section before it, or the top', () => {
  UNPAIRED_SECTIONS['one-sided'] = { en: ['extra', 'intro'], zh: [] };
  try {
    const en = '<h2>Intro</h2><p>x</p>' + EN.replace('<h2>Done</h2>', '<h3>Extra</h3><p>e</p><h2>Done</h2>');
    const { pairs, ...pages } = build(en, ZH, 'one-sided');
    assert.deepEqual(pairs.problems, []);
    assert.equal(pairs.en.get('extra'), '配置', 'after Configure, so Configure\'s counterpart');
    assert.equal(pairs.en.get('intro'), '', 'first heading: the top');
    assert.equal(pairs.zh.get('结束'), 'done');
    assert.match(pages.en, /href="#intro"[^>]*data-pair="">/);
    // a listed id that is not on the page is reported (a renamed heading); check-links reports pairSections' problems
    UNPAIRED_SECTIONS['one-sided'].en.push('gone');
    assert.match(build(en, ZH, 'one-sided').pairs.problems[0], /UNPAIRED_SECTIONS lists #gone for the en page, which has no such heading/);
  } finally {
    delete UNPAIRED_SECTIONS['one-sided'];
  }
});
