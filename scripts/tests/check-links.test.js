// Tests for scripts/check-links.js: links written inside HTML comments are not checked (BLO-28).
// Each test builds a tiny site in a temporary directory (deleted afterwards) and runs the checker on it with --root.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { blankComments } from '../html-comments.js';

const CHECKER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'check-links.js');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const BROKEN = '<img class="illustration" src="/images/no-such-post/figure.svg" alt="A figure"> <a href="/posts/no-such-post">a post</a>';

// A one-page site; returns the checker's "broken link" lines for that page (the tiny site has no home page,
// language switch and so on, so the checker's other complaints about it are ignored here)
function brokenLinks(body) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-test-'));
  temps.push(root);
  fs.mkdirSync(path.join(root, 'images'));
  fs.writeFileSync(path.join(root, 'images/real.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>');
  fs.writeFileSync(path.join(root, 'notes.html'), `<!DOCTYPE html>\n<html lang="en">\n<body>\n${body}\n</body>\n</html>\n`);
  const run = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8' });
  return run.stdout.split('\n').filter(l => /notes\.html/.test(l) && /broken link/.test(l));
}

test('a missing src or href inside an HTML comment is not reported', () => {
  assert.deepEqual(brokenLinks(`<!-- Figure note: ${BROKEN} -->\n<p><img src="/images/real.svg" alt=""></p>`), []);
  assert.deepEqual(brokenLinks(`<!--\nmulti-line note\n${BROKEN}\n-->`), []);
  assert.deepEqual(brokenLinks(`<p>Text</p>\n<!-- a comment left open runs to the end, as in a browser\n${BROKEN}`), []);
});

test('the same missing src and href in the page body are still reported, with their line', () => {
  const lines = brokenLinks(`<!-- note -->\n<p>${BROKEN}</p>`);
  assert.ok(lines.some(l => /notes\.html:5\): broken link \/images\/no-such-post\/figure\.svg/.test(l)), lines.join('\n'));
  assert.ok(lines.some(l => /notes\.html:5\): broken link \/posts\/no-such-post/.test(l)), lines.join('\n'));
  // A link right after a comment on the same line is body, not comment
  assert.equal(brokenLinks(`<!-- note --><a href="/posts/no-such-post">x</a>`).length, 2, 'reported at /notes.html and /notes');
});

test('blankComments keeps positions and line numbers', () => {
  const html = 'a<!-- x\ny -->b<!-- z -->c';
  const out = blankComments(html);
  assert.equal(out.length, html.length);
  assert.equal(out.split('\n').length, html.split('\n').length);
  assert.equal(out.replace(/\s+/g, ''), 'abc');
});

// BLO-42: every post page ends with a subscribe link to its own language's feed, and its <head> offers that feed first.
// Runs the checker on a copy of the built site (posts, zh/posts and what they link to) with one page broken at a time.
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
function subscribeErrors(file, edit) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-subscribe-'));
  temps.push(root);
  fs.cpSync(REPO, root, { recursive: true, filter: src => !/[/\\](node_modules|\.git|src|scripts|templates)$/.test(src) });
  if (file) for (const f of [`${file}.html`, `${file}/index.html`].filter((f, i) => i === 0 || fs.existsSync(path.join(root, f)))) {
    const p = path.join(root, f);
    const html = fs.readFileSync(p, 'utf-8');
    const changed = edit(html);
    assert.notEqual(changed, html, `edit did not change ${f}`);
    fs.writeFileSync(p, changed);
  }
  const run = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8' });
  return (run.stdout + run.stderr).split('\n').filter(l => /subscribe|<head>/.test(l));
}
const ZH = 'zh/posts/rag-architectures-overview';
const EN = 'posts/rag-architectures-overview';

test('the built site passes the subscribe check', () => {
  assert.deepEqual(subscribeErrors(null), []);
});

test('a missing, wrong-language or misplaced subscribe link fails', () => {
  assert.ok(subscribeErrors(ZH, h => h.replace(/\s*<p class="read-next-subscribe">[\s\S]*?<\/p>/, '')).some(l => /0 subscribe lines/.test(l)));
  assert.ok(subscribeErrors(EN, h => h.replace('class="read-next-feed" href="/feed.xml"', 'class="read-next-feed" href="/zh/feed.xml"')).some(l => /expected the en feed \/feed\.xml/.test(l)));
  assert.ok(subscribeErrors(ZH, h => h.replace('>用 RSS 订阅</a>', '>Subscribe via RSS</a>')).some(l => /expected "用 RSS 订阅"/.test(l)));
  assert.ok(subscribeErrors(EN, h => h.replace(/(\s*<ul class="read-next-related">[\s\S]*?<\/ul>)(\s*<p class="read-next-subscribe">[\s\S]*?<\/p>)/, '$2$1')).some(l => /not the last thing/.test(l)));
});

test('a missing or second-placed autodiscovery link fails', () => {
  assert.ok(subscribeErrors(ZH, h => h.replace(/\s*<link rel="alternate" type="application\/rss\+xml" hreflang="zh"[^>]*>/, '')).some(l => /no RSS autodiscovery link to https:\/\/shiqimei\.github\.io\/zh\/feed\.xml/.test(l)));
  assert.ok(subscribeErrors(ZH, h => h.replace(/(  <link rel="alternate" type="application\/rss\+xml" hreflang="zh"[^>]*>\n)(  <link rel="alternate" type="application\/rss\+xml" hreflang="en"[^>]*>\n)/, '$2$1')).some(l => /lists https:\/\/shiqimei\.github\.io\/feed\.xml before https:\/\/shiqimei\.github\.io\/zh\/feed\.xml/.test(l)));
});

// BLO-72: every <link hreflang> in a page's <head> has a full address; Lighthouse's hreflang audit fails a relative one
test('a relative hreflang link in <head> fails', () => {
  const relative = l => /<head> <link .*hreflang=.* has a relative or missing href/.test(l);
  const feed = subscribeErrors(ZH, h => h.replace('hreflang="zh" title="Shiqi Mei（中文）" href="https://shiqimei.github.io/zh/feed.xml"', 'hreflang="zh" title="Shiqi Mei（中文）" href="/zh/feed.xml"'));
  assert.ok(feed.some(l => l.startsWith(`error: ${ZH}.html: <head> `) && relative(l) && l.includes('href="/zh/feed.xml"')), feed.join('\n'));
  const version = subscribeErrors('about', h => h.replace('<link rel="alternate" hreflang="zh" href="https://shiqimei.github.io/zh/about.html">', '<link rel="alternate" hreflang="zh" href="/zh/about.html">'));
  assert.ok(version.some(l => l.startsWith('error: about.html: <head> ') && relative(l)), version.join('\n'));
  // the language switch in the page body carries hreflang with a relative href on purpose and is not affected
  assert.deepEqual(subscribeErrors(null).filter(relative), []);
});

// BLO-76: every post carries the language switch to its two pages, and a post with only one of them fails
function switchErrors(prep) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-links-switch-'));
  temps.push(root);
  fs.cpSync(REPO, root, { recursive: true, filter: src => !/[/\\](node_modules|\.git|src|scripts|templates)$/.test(src) });
  prep(root);
  const run = spawnSync(process.execPath, [CHECKER, '--root', root], { encoding: 'utf-8' });
  return { status: run.status, lines: (run.stdout + run.stderr).split('\n').filter(l => /page missing|language switch/.test(l)) };
}

test('a post with only one language or a wrong language switch fails', () => {
  assert.deepEqual(switchErrors(() => {}).lines, []);
  const noZh = switchErrors(root => fs.rmSync(path.join(root, `${ZH}.html`)));
  assert.equal(noZh.status, 1);
  assert.ok(noZh.lines.some(l => l.includes(`${ZH}.html: page missing`)), noZh.lines.join('\n'));
  const noEn = switchErrors(root => fs.rmSync(path.join(root, `${EN}.html`)));
  assert.equal(noEn.status, 1);
  assert.ok(noEn.lines.some(l => l.includes(`${EN}.html: page missing`)), noEn.lines.join('\n'));
  const wrong = switchErrors(root => {
    const p = path.join(root, `${ZH}.html`);
    const html = fs.readFileSync(p, 'utf-8');
    const changed = html.replace(`href="/zh/posts/rag-architectures-overview"`, 'href="/zh/posts/the-living-kernel"');
    assert.notEqual(changed, html);
    fs.writeFileSync(p, changed);
  });
  assert.equal(wrong.status, 1);
  assert.ok(wrong.lines.some(l => l.includes(`${ZH}.html: language switch is`)), wrong.lines.join('\n'));
});
