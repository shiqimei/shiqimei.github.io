// Tests for npm run precheck (scripts/precheck.js) and the Chinese punctuation rule in check-posts.
// precheck runs on a copy of the site in a temp dir (scripts included, node_modules linked); nothing is written to the repo.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { zhPunctuationProblems } from '../check-posts.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const zh = text => `<div class="lang-zh">\n\n${text}\n\n</div>\n`;

test('half-width quotes and parentheses around Chinese are reported with their line', () => {
  const p = zhPunctuationProblems(`<div class="lang-en">\n\nHe said "hi" (twice).\n\n</div>\n\n` + zh('他说"你好"。\n日期 (2025年7月)。'), 10);
  assert.equal(p.length, 2);
  assert.match(p[0], /^line 18: half-width quotes "你好".*“你好”/);
  assert.match(p[1], /^line 19: half-width parentheses \(2025年7月\).*（2025年7月）/);
});

test('English UI terms quoted in Chinese sentences need full-width quotes too', () => {
  assert.equal(zhPunctuationProblems(zh('点击 "Add rule" 按钮')).length, 1);
});

test('code, links, HTML, glosses and the kept literal formats pass', () => {
  const ok = [
    '用 `"引号"` 写代码',
    '```js\nconst s = "中文";\n```',
    '见 [Ralph as a "software engineer"](https://example.com/"x") 一文',
    '<img src="/images/x.svg" alt="中文">',
    '上下文协议 (Context Protocol) 是一种约定',
    '复杂度 O(n)，“全角”没问题（括号也没问题）',
    '- **数字**："1.8B" = "18亿" = "1.8 billion"',
  ];
  for (const t of ok) assert.deepEqual(zhPunctuationProblems(zh(t)), [], t);
});

test('English blocks are not checked', () => {
  assert.deepEqual(zhPunctuationProblems('<div class="lang-en">\n\n"中文" (中文)\n\n</div>\n'), []);
});

// A copy of the site with node_modules linked in
function siteCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'precheck-test-'));
  temps.push(dir);
  fs.cpSync(REPO, dir, { recursive: true, filter: src => !/[/\\](node_modules|\.git|\.lighthouseci)$/.test(src) });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}
const precheck = (dir, ...args) => spawnSync(process.execPath, [path.join(dir, 'scripts/precheck.js'), '--no-build', ...args], { cwd: dir, encoding: 'utf-8' });
// The lines under one ✓/✗ item
const section = (out, title) => {
  const start = out.split('\n').findIndex(l => l.slice(2).startsWith(title));
  assert.ok(start >= 0, `no item "${title}" in\n${out}`);
  const rest = out.split('\n').slice(start + 1);
  return [out.split('\n')[start], ...rest.slice(0, rest.findIndex(l => !l.startsWith('    ')))];
};

test('precheck passes an existing post and fails each broken part in its own item', () => {
  const dir = siteCopy();
  const slug = 'rag-architectures-overview';
  const good = precheck(dir, slug);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /✓ Links/);
  assert.match(good.stdout, /Ready to publish: 1 post passed/);

  // Break it: a filter in one of its figures, a half-width quote in Chinese, a dead link in the built page, no Chinese card
  const src = path.join(dir, 'src/posts', slug + '.md');
  const text = fs.readFileSync(src, 'utf-8');
  const svg = /src="(\/images\/[^"]+\.svg)"/.exec(text)[1];
  const svgFile = path.join(dir, svg);
  fs.writeFileSync(svgFile, fs.readFileSync(svgFile, 'utf-8').replace(/<svg\b[^>]*>/, m => `${m}<defs><filter id="f"><feTurbulence/></filter></defs>`));
  const zhAt = text.indexOf('<div class="lang-zh">');
  const firstZhPara = text.indexOf('\n\n', zhAt + 30) + 2;
  fs.writeFileSync(src, text.slice(0, firstZhPara) + '这是"半角"引号。\n\n' + text.slice(firstZhPara));
  for (const page of [`posts/${slug}.html`, `posts/${slug}/index.html`]) {
    const f = path.join(dir, page);
    fs.writeFileSync(f, fs.readFileSync(f, 'utf-8').replace('</article>', '<a href="/posts/no-such-post">x</a></article>'));
  }
  fs.rmSync(path.join(dir, 'images/og/zh', slug + '.png'));

  const bad = precheck(dir, slug);
  assert.equal(bad.status, 1);
  assert.match(section(bad.stdout, 'Figures').join('\n'), new RegExp(`✗[\\s\\S]*src/posts/${slug}\\.md:\\d+: ${svg.replace(/[.]/g, '\\.')} uses an SVG <filter>`));
  assert.match(section(bad.stdout, 'Chinese text').join('\n'), /✗[\s\S]*half-width quotes "半角"/);
  const links = section(bad.stdout, 'Links').join('\n');
  assert.match(links, new RegExp(`✗[\\s\\S]*posts/${slug}\\.html:\\d+: broken link /posts/no-such-post`));
  assert.equal(links.match(/no-such-post/g).length, 1, 'both served copies of the page are reported once');
  assert.match(section(bad.stdout, 'Share images').join('\n'), new RegExp(`✗[\\s\\S]*images/og/zh/${slug}\\.png is missing`));
  assert.match(section(bad.stdout, 'Both languages').join('\n'), /^✓/);

  // Another post is still fine, but the site has a problem, so it fails too (CI would)
  const other = precheck(dir, 'websocket-cold-start-react-strictmode');
  assert.equal(other.status, 1);
  assert.match(other.stdout, /elsewhere on the site: .*no-such-post/);
});

test('precheck reports a missing Chinese version', () => {
  const dir = siteCopy();
  const slug = 'websocket-cold-start-react-strictmode';
  const src = path.join(dir, 'src/posts', slug + '.md');
  fs.writeFileSync(src, fs.readFileSync(src, 'utf-8').replace(/<div class="lang-zh">[\s\S]*?\n<\/div>\n/g, ''));
  fs.rmSync(path.join(dir, 'zh/posts', slug + '.html'));
  const r = precheck(dir, slug);
  assert.equal(r.status, 1);
  const lang = section(r.stdout, 'Both languages').join('\n');
  assert.match(lang, /no Chinese version/);
  assert.match(lang, new RegExp(`zh/posts/${slug}\\.html does not exist`));
});

test('precheck reports unpaired sections at the Markdown heading and a full-size photo under Page speed', () => {
  const dir = siteCopy();
  // The Chinese page turns one ### into ## (as when a heading level is mistyped in the lang-zh block)
  const slug = 'websocket-cold-start-react-strictmode';
  const h3 = '<div class="section-heading section-h3"><h3 id="第一步-后端结构化日志">第一步：后端结构化日志</h3>';
  for (const page of [`zh/posts/${slug}.html`, `zh/posts/${slug}/index.html`]) {
    const f = path.join(dir, page);
    const html = fs.readFileSync(f, 'utf-8');
    assert.ok(html.includes(h3), `${page} has the heading`);
    fs.writeFileSync(f, html.replace(h3, h3.replace(/section-h3/, 'section-h2').replace(/h3/g, 'h2')));
  }
  const line = fs.readFileSync(path.join(dir, 'src/posts', slug + '.md'), 'utf-8').split('\n').indexOf('### 第一步：后端结构化日志') + 1;
  const r = precheck(dir, slug);
  assert.equal(r.status, 1);
  const sections = section(r.stdout, 'Sections').join('\n');
  assert.match(sections, new RegExp(`✗[\\s\\S]*src/posts/${slug}\\.md:${line}: sections do not line up: .*h2 "第一步：后端结构化日志" in Chinese.*\\(English heading at src/posts/${slug}\\.md:\\d+\\)`));
  assert.match(sections, /→ give both language blocks the same ## \/ ### headings/);
  assert.match(section(r.stdout, 'Links').join('\n'), /^✓/, 'section pairing is not reported under Links');

  // A 3840px photo without its srcset copies
  const photo = 'human-ai-production-era';
  for (const page of [`posts/${photo}.html`, `posts/${photo}/index.html`, `zh/posts/${photo}.html`, `zh/posts/${photo}/index.html`]) {
    const f = path.join(dir, page);
    fs.writeFileSync(f, fs.readFileSync(f, 'utf-8').replace(/(<img src="\/images\/human-ai-production-era\.jpg") srcset="[^"]*"/, '$1'));
  }
  const p = precheck(dir, photo);
  assert.equal(p.status, 1);
  const speed = section(p.stdout, 'Page speed').join('\n');
  assert.match(speed, /✗[\s\S]*posts\/human-ai-production-era\.html: <img src="\/images\/human-ai-production-era\.jpg"> is 3840px/);
  assert.match(speed, /→ .*sips --resampleWidth 1600/);
});
