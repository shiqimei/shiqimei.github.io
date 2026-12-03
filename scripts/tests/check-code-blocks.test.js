// Tests for the static part of scripts/check-code-blocks.js (BLO-47): the committed site passes, and a code block
// without its copy button, a button in the wrong language or a page that does not load js/copy-code.js fails.
// The browser part (phone, keyboard, clipboard, desktop) runs in npm run build and CI.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { checkStatic, codeBlockProblems } from '../check-code-blocks.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => fs.readFileSync(path.join(REPO, f), 'utf-8');
const EN = read('posts/xterm-remote-terminal-clipboard-ux.html');
const ZH = read('zh/posts/xterm-remote-terminal-clipboard-ux.html');
const ZH_GISTS = read('zh/gists.html');

test('the committed site passes, with every code block counted', () => {
  const { failures, withCode } = checkStatic(REPO);
  assert.deepEqual(failures, []);
  assert.ok(withCode.some(p => p.file === 'gists.html') && withCode.some(p => p.file === 'zh/gists.html'));
  const en = withCode.find(p => p.file === 'posts/xterm-remote-terminal-clipboard-ux.html');
  assert.equal(en.blocks, (EN.match(/<div class="code-block">/g) || []).length);
});

test('buttons speak the page language, also around English code on a Chinese page', () => {
  assert.deepEqual(codeBlockProblems(EN, 'en').problems, []);
  assert.deepEqual(codeBlockProblems(ZH, 'zh').problems, []);
  assert.deepEqual(codeBlockProblems(ZH_GISTS, 'zh').problems, []);
  assert.match(ZH_GISTS, /<article class="gist"[^>]* lang="en">[\s\S]*?<button type="button" class="copy-btn" aria-label="复制代码" lang="zh-CN">/);
  assert.ok(codeBlockProblems(ZH.replace('aria-label="复制代码"', 'aria-label="Copy code"'), 'zh').problems.some(p => /aria-label is "Copy code", expected "复制代码"/.test(p)));
  assert.ok(codeBlockProblems(ZH.replace('<span class="copy-text">复制</span>', '<span class="copy-text">Copy</span>'), 'zh').problems.some(p => /says "Copy", expected "复制"/.test(p)));
  assert.ok(codeBlockProblems(ZH.replace(' lang="zh-CN">', '>'), 'zh').problems.some(p => /needs lang="zh-CN"/.test(p)));
  assert.ok(codeBlockProblems(EN.replace('<span class="copy-text">Copy</span>', '<span class="copy-text">复制</span>'), 'en').problems.some(p => /expected "Copy"/.test(p)));
});

test('a code block without its button, or a bare <pre>, fails', () => {
  const noButton = EN.replace(/(<\/pre>)\s*<button\b[\s\S]*?<\/button>/, '$1');
  assert.ok(codeBlockProblems(noButton, 'en').problems.some(p => /without its copy button/.test(p)));
  const bare = EN.replace('<p>', '<pre><code>ls -la</code></pre><p>');
  assert.ok(codeBlockProblems(bare, 'en').problems.some(p => /outside <div class="code-block">/.test(p)));
  const divButton = EN.replace('<button type="button" class="copy-btn"', '<div class="copy-btn"').replace('</button>', '</div>');
  assert.ok(codeBlockProblems(divButton, 'en').problems.length > 0);
});

test('a page with code blocks must load js/copy-code.js', () => {
  const noScript = EN.replace(/<script src="\/js\/copy-code\.js" defer><\/script>/, '');
  assert.ok(codeBlockProblems(noScript, 'en').problems.some(p => /does not load js\/copy-code\.js/.test(p)));
  const inline = EN.replace(/<script src="\/js\/copy-code\.js" defer><\/script>/, '<script>/* copy */</script>');
  assert.ok(codeBlockProblems(inline, 'en').problems.some(p => /does not load js\/copy-code\.js/.test(p)));
});

test('code in an HTML comment is ignored', () => {
  const commented = EN.replace('<p>', '<!-- <pre><code>old</code></pre> --><p>');
  assert.deepEqual(codeBlockProblems(commented, 'en').problems, []);
});
