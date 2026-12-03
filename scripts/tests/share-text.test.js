// Tests for the share-card summary rules (scripts/share-text.js, BLO-43) and the front matter fields that use them.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { columns, descriptionProblem, fitSentences, MAX_DESCRIPTION_COLUMNS } from '../share-text.js';
import { checkPost } from '../check-posts.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('Chinese characters and full-width punctuation count 2 columns', () => {
  assert.equal(columns('abc'), 3);
  assert.equal(columns('中文，好。'), 10);
  assert.equal(columns('RAG 架构'), 8);
});

test('a summary must fit in 160 columns and end a sentence', () => {
  assert.equal(descriptionProblem('A short summary.'), '');
  assert.equal(descriptionProblem('一句完整的中文摘要。'), '');
  assert.equal(descriptionProblem('它说“好了。”'), '');
  assert.match(descriptionProblem('x'.repeat(MAX_DESCRIPTION_COLUMNS) + '.'), /161 columns long/);
  assert.match(descriptionProblem('中'.repeat(80) + '。'), /162 columns long/);
  assert.match(descriptionProblem('用户期望…'), /ellipsis/);
  assert.match(descriptionProblem('It goes on...'), /ellipsis/);
  assert.match(descriptionProblem('Half a sentence and'), /does not end/);
  assert.match(descriptionProblem(''), /empty/);
});

test('fitSentences keeps the whole sentences that fit, or gives up', () => {
  const s1 = 'First sentence is short. ';
  const long = 'Second one is long ' + 'and long '.repeat(20) + 'indeed.';
  assert.equal(fitSentences(s1 + long), 'First sentence is short.');
  assert.equal(fitSentences('Version 2.0 shipped. ' + long), 'Version 2.0 shipped.');
  assert.equal(fitSentences('第一句。' + '很长'.repeat(60) + '。'), '第一句。');
  assert.equal(fitSentences(long), '');
  assert.equal(fitSentences('Fine as it is.'), 'Fine as it is.');
});

test('check-posts reports a description that would be cut, or in the wrong language', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'share-text-test-'));
  try {
    fs.mkdirSync(path.join(root, 'src/posts'), { recursive: true });
    const src = fs.readFileSync(path.join(REPO, 'src/posts/rag-architectures-overview.md'), 'utf-8')
      .replace(/^description_zh: .*$/m, `description_zh: "${'很长的摘要'.repeat(20)}"`)
      .replace(/^(excerpt: .*)$/m, '$1\ndescription: "检索增强生成。"');
    const file = path.join(root, 'src/posts/rag-architectures-overview.md');
    fs.writeFileSync(file, src);
    const { errors } = checkPost(file, { root: REPO });
    assert.ok(errors.some(e => /^description_zh is 200 columns long/.test(e)), errors.join('\n'));
    assert.ok(errors.some(e => /^description \(English pages\) has Chinese/.test(e)), errors.join('\n'));
    assert.deepEqual(checkPost(path.join(REPO, 'src/posts/rag-architectures-overview.md')).errors, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
