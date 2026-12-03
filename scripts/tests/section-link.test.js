// Tests for the section links beside post headings (scripts/toc.js addSectionLinks) and their check in
// scripts/check-links.js (BLO-49). Each broken case is a post page as the build writes it, broken one way on purpose.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { addHeadingIds, addSectionLinks } from '../toc.js';

const CHECKER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'check-links.js');
const SCRIPT = '<script src="/js/section-link.js" defer></script>';
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const SHORT = '<h2>Setup</h2><p>text</p><h3>Use <code>a &amp; b</code></h3><p>more</p><h2>Done</h2>';
const built = (html, lang = 'en') => addSectionLinks(addHeadingIds(html).html, lang);

// One post page (short: no contents list) in a temporary site; returns what the checker says about it
function check(body, { lang = 'en', script = SCRIPT } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'section-link-test-'));
  temps.push(root);
  const file = lang === 'zh' ? 'zh/posts/short.html' : 'posts/short.html';
  fs.mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
  fs.mkdirSync(path.join(root, 'js'));
  fs.writeFileSync(path.join(root, 'js/section-link.js'), '');
  fs.writeFileSync(path.join(root, file), `<!DOCTYPE html>\n<html lang="${lang}">\n<body>\n<article>\n<div class="post-content">\n${body}\n</div>\n</article>\n${script}\n</body>\n</html>\n`);
  const run = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8' });
  return run.stdout.split('\n').filter(l => l.includes('posts/short') && /section link|heading|anchor|used more than once/.test(l));
}
const expectFail = (body, pattern, opts) => {
  const out = check(body, opts);
  assert.ok(out.some(l => pattern.test(l)), `expected ${pattern}, got:\n${out.join('\n') || '(no errors)'}`);
};

test('every h2 / h3 with an id gets one link to itself, beside the heading, named in the page language', () => {
  const en = built(SHORT);
  assert.equal((en.match(/<a class="section-link"/g) || []).length, 3);
  assert.match(en, /<div class="section-heading section-h2"><h2 id="setup">Setup<\/h2><a class="section-link" href="#setup" aria-label="Link to section: Setup" title="Copy link to this section"><svg class="section-link-mark"[^>]*aria-hidden="true"/);
  assert.match(en, /<div class="section-heading section-h3"><h3 id="use-a-b">.*<\/h3><a class="section-link" href="#use-a-b" aria-label="Link to section: Use a &amp; b"/);
  const zh = built('<h2>处理流程</h2>', 'zh');
  assert.match(zh, /href="#处理流程" aria-label="本节链接：处理流程" title="复制本节链接"/);
  assert.equal(addSectionLinks('<h2>No id</h2><!-- <h2 id="x">draft</h2> --><h4 id="y">deep</h4>', 'en'),
    '<h2>No id</h2><!-- <h2 id="x">draft</h2> --><h4 id="y">deep</h4>', 'headings without an id, in comments, or below h3 are left alone');
});

test('check-links passes a post whose headings all have their own section link, in both languages', () => {
  assert.deepEqual(check(built(SHORT)), []);
  assert.deepEqual(check(built('<h2>处理流程</h2><h2>结论</h2>', 'zh'), { lang: 'zh' }), []);
});

test('check-links fails on a heading without an id or with a repeated id', () => {
  expectFail(built(SHORT).replace(' id="setup"', ''), /heading "Setup" has no id/);
  expectFail(built(SHORT).replace(/id="done"/, 'id="setup"').replace('href="#done"', 'href="#setup"'), /id="setup" is used more than once/);
});

test('check-links fails on a section link to a missing anchor or to another heading', () => {
  expectFail(built(SHORT).replace('href="#done"', 'href="#done-typo"'), /section link of heading "Done" points to #done-typo \(no such heading\)/);
  expectFail(built(SHORT).replace('href="#done"', 'href="#done-typo"'), /missing anchor #done-typo/);
  expectFail(built(SHORT).replace('href="#done"', 'href="#setup"'), /points to #setup \(another heading\), not its own id #done/);
});

test('check-links fails on a heading without its section link, a stray link, a wrong name, or no script', () => {
  expectFail(built(SHORT).replace(/<a class="section-link" href="#done"[\s\S]*?<\/a>/, ''), /heading "Done" has no section link/);
  expectFail(built(SHORT) + '<p><a class="section-link" href="#nowhere">x</a></p>', /section link points to #nowhere, which is not a heading/);
  expectFail(built(SHORT) + '<p><a class="section-link" href="#setup">x</a></p>', /1 section link\(s\) outside a div.section-heading/);
  expectFail(built(SHORT), /named "Link to section: Setup", expected "本节链接：Setup"/, { lang: 'zh' });
  expectFail(built(SHORT), /does not load \/js\/section-link.js/, { script: '' });
});
