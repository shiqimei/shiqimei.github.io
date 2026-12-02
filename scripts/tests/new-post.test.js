// Tests for npm run new-post and scripts/check-posts.js. Every sample post is written to a temporary
// directory that is deleted afterwards; nothing is written to the repository.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { newPost } from '../new-post.js';
import { checkPost, checkPosts, report, svgProblems, REQUIRED } from '../check-posts.js';
import { TOPICS } from '../topics.js';

const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

// A tiny site: one existing post and one old redirect stub
function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'new-post-test-'));
  temps.push(root);
  fs.mkdirSync(path.join(root, 'src/posts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'posts/old-slug'), { recursive: true });
  fs.writeFileSync(path.join(root, 'posts/old-slug.html'), '<meta http-equiv="refresh" content="0; url=/posts/existing-post">');
  writePost(root, 'existing-post', {});
  return root;
}

const GOOD = {
  title: '"An Existing Post"', title_zh: '"一篇文章"', date: '2026-01-05', topics: '[claude-code]', excerpt: '"Short summary."',
};
function writePost(root, slug, fields, body) {
  const fm = Object.entries({ ...GOOD, ...fields }).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\n');
  const text = `---\n${fm}\n---\n\n${body ?? '<div class="lang-en">\n\nHello.\n\n</div>\n\n<div class="lang-zh">\n\n你好。\n\n</div>\n'}`;
  const file = path.join(root, 'src/posts', slug + '.md');
  fs.writeFileSync(file, text);
  return file;
}
const run = (root, ...args) => { const out = []; const code = newPost([...args, '--root', root], { log: s => out.push(s) }); return { code, out: out.join('\n') }; };
const errorsOf = (root, file) => checkPost(file, { root }).errors.join('\n');

test('new-post writes one bilingual source with every front matter field and reports the placeholders', () => {
  const root = sandbox();
  const { code, out } = run(root, 'my-new-post', '--date', '2026-12-02');
  assert.equal(code, 0, out);
  const file = path.join(root, 'src/posts/my-new-post.md');
  const text = fs.readFileSync(file, 'utf-8');
  for (const key of REQUIRED) assert.match(text, new RegExp(`^${key}:`, 'm'), `front matter has ${key}`);
  assert.match(text, /^date: 2026-12-02$/m);
  assert.match(text, /<div class="lang-en">[\s\S]*<div class="lang-zh">/);
  for (const t of TOPICS) assert.ok(text.includes(`#   ${t.id}`) && text.includes(`${t.en} / ${t.zh}`), `the topics comment lists ${t.id} with both names`);
  assert.match(text, /claude-code\s+Claude Code \/ Claude Code \(1\)/, 'with the number of posts using it');
  assert.match(text, /<!--[^]*<img class="illustration" src="\/images\/my-new-post\/<name>\.svg"[^]*-->/, 'the figure note shows the img tag (checks skip comments, BLO-28)');
  assert.ok(fs.statSync(path.join(root, 'images/my-new-post')).isDirectory());
  assert.match(out, /to fill: line 2: title:/);
  assert.match(out, /no errors; \d+ placeholders left to fill/);

  const result = checkPost(file, { root });
  assert.deepEqual(result.errors, []);
  assert.ok(result.todos.length >= 5);
  assert.equal(report([{ slug: 'my-new-post', ...result }], { log: () => {} }), false, 'CI fails while a TODO is left');
  assert.equal(report([{ slug: 'my-new-post', ...result }], { allowTodo: true, log: () => {} }), true, 'npm run build lets a draft through');
});

test('new-post fills what it is given; a finished post passes the strict check', () => {
  const root = sandbox();
  const { code } = run(root, 'filled', '--title', 'Filled: "quotes" ok', '--title-zh', '填好的文章', '--topics', 'claude-code', '--excerpt', 'One line.', '--date', '2026-12-01');
  assert.equal(code, 0);
  const file = path.join(root, 'src/posts/filled.md');
  let text = fs.readFileSync(file, 'utf-8');
  assert.match(text, /^title: "Filled: \\"quotes\\" ok"$/m);
  text = text.replace(/<!-- TODO[\s\S]*?-->\n\n/, '').replace('TODO Write the English post.', 'Body.').replace('TODO 写中文正文。', '正文。');
  fs.writeFileSync(file, text);
  const results = checkPosts({ root });
  assert.equal(report(results, { log: () => {} }), true, JSON.stringify(results));
});

test('new-post --topics lists the topics with both names and post counts', () => {
  const root = sandbox();
  const { code, out } = run(root, '--topics');
  assert.equal(code, 0, out);
  for (const t of TOPICS) assert.match(out, new RegExp(`^  ${t.id}\\s+${t.en.replace(/[&]/g, '\\$&')} / ${t.zh} \\(\\d+\\)$`, 'm'));
  assert.ok(!fs.existsSync(path.join(root, 'images')), 'writes nothing');
});

test('new-post refuses taken, malformed or old slugs and bad dates, and writes nothing', () => {
  const root = sandbox();
  const before = fs.readdirSync(path.join(root, 'src/posts'));
  const cases = [
    [['existing-post'], /already exists; pick another slug/],
    [['old-slug'], /posts\/old-slug\.html already exists \(an old address/],
    [['My_Post'], /must be lowercase.*e\.g\. my-post/],
    [[], /give a slug/],
    [['ok-slug', '--date', '2026-02-30'], /--date "2026-02-30" must be a real date/],
    [['ok-slug', '--date', '2026/12/02'], /must be a real date written YYYY-MM-DD/],
    [['ok-slug', '--topics', 'a,b,c,d'], /give 1-3, got 4/],
    [['ok-slug', '--topics', 'claude-code,cooking'], /"cooking" is not one of the site's topics; pick from:\n\s+claude-code/],
    [['ok-slug', '--topics', 'debugging'], /"debugging" is not one of the site's topics \(merged into "engineering"\)/],
    [['ok-slug', 'extra words'], /one slug only/],
  ];
  for (const [args, re] of cases) {
    const { code, out } = run(root, ...args);
    assert.equal(code, 1, args.join(' '));
    assert.match(out, re);
  }
  assert.deepEqual(fs.readdirSync(path.join(root, 'src/posts')), before);
  assert.ok(!fs.existsSync(path.join(root, 'images')));
});

test('check-posts names each missing or malformed field', () => {
  const root = sandbox();
  const cases = [
    [{ title_zh: null }, /missing front matter field "title_zh"/],
    [{ title_zh: null, titleZh: '"中文"' }, /unknown front matter field "titleZh" \(did you mean "title_zh"\?\)/],
    [{ excerpt: null, tags: '[x]' }, /missing front matter field "excerpt"[\s\S]*"tags" \(did you mean "topics"\?\)/],
    [{ date: '2026-1-5' }, /date "2026-1-5" must be a real date written YYYY-MM-DD/],
    [{ date: '2026-13-01' }, /date "2026-13-01" must be a real date/],
    [{ updated: '2025-12-31' }, /updated is earlier than date/],
    [{ topics: 'claude-code' }, /topics must be a list/],
    [{ topics: '[a, b, c, d]' }, /topics has 4 entries; give 1-3/],
    [{ topics: '[Claude_Code]' }, /topic "Claude_Code" must be lowercase-hyphenated/],
    [{ topics: '[cooking]' }, /topic "cooking" is not one of the site's topics; pick 1-3 of: claude-code, agent-context/],
    [{ topics: '[macos]' }, /topic "macos" is not one of the site's topics \(merged into "systems"\)/],
    [{ topics: '[data, data]' }, /topics lists the same topic twice/],
    [{ title_zh: '"English only"' }, /title_zh "English only" has no Chinese characters/],
    [{ title_zh: '"中文𠀀"' }, /title_zh uses 𠀀, which the Chinese share-card font \(LXGW WenKai\) lacks/],
    [{ series_part: '0' }, /series_part must be a whole number/],
  ];
  for (const [fields, re] of cases) assert.match(errorsOf(root, writePost(root, 'sample', fields)), re, JSON.stringify(fields));
  assert.match(errorsOf(root, writePost(root, 'Bad_Slug', {})), /slug "Bad_Slug" must be lowercase/);
});

test('check-posts requires both languages, paired and not empty', () => {
  const root = sandbox();
  const en = '<div class="lang-en">\n\nHello.\n\n</div>\n';
  const zh = '<div class="lang-zh">\n\n你好。\n\n</div>\n';
  assert.match(errorsOf(root, writePost(root, 's', {}, en)), /no Chinese version/);
  assert.match(errorsOf(root, writePost(root, 's', {}, zh)), /no English version/);
  assert.match(errorsOf(root, writePost(root, 's', {}, 'Just text.')), /no English version[\s\S]*no Chinese version/);
  assert.match(errorsOf(root, writePost(root, 's', {}, en + en + zh)), /2 English block\(s\) but 1 Chinese block\(s\)/);
  assert.match(errorsOf(root, writePost(root, 's', {}, en + '<div class="lang-zh">\n\n<!-- later -->\n\n</div>\n')), /line \d+: empty Chinese block/);
  assert.match(errorsOf(root, writePost(root, 's', {}, en + '<div class="lang-zh">\n\n你好\n')), /never closed/);
  assert.equal(errorsOf(root, writePost(root, 's', {}, en + '<div class="lang-zh">\n\n<div class="note">嵌套</div>\n\n</div>\n')), '');
});

test('check-posts checks images: path, existence, no filters, no black background', () => {
  const root = sandbox();
  fs.mkdirSync(path.join(root, 'images/s'), { recursive: true });
  const svg = (name, inner, rootAttrs = '') => fs.writeFileSync(path.join(root, 'images/s', name), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"${rootAttrs}>${inner}</svg>`);
  svg('ok.svg', '<rect width="800" height="400" fill="#faf7f0"/><path d="M0 0L10 10" stroke="#222"/><text>filter: none</text>');
  svg('filter.svg', '<defs><filter id="r"><feTurbulence/></filter></defs><path filter="url(#r)" d="M0 0"/>');
  svg('cssfilter.svg', '<path style="filter: blur(1px)" d="M0 0"/>');
  svg('black.svg', '<rect width="100%" height="100%" fill="#000"/><path d="M0 0" stroke="#fff"/>');
  svg('blackroot.svg', '<path d="M0 0"/>', ' style="background:#111"');
  const post = img => writePost(root, 's', {}, `<div class="lang-en">\n\n${img}\n\nHi.\n\n</div>\n\n<div class="lang-zh">\n\n你好。\n\n</div>\n`);
  assert.equal(errorsOf(root, post('<img class="illustration" src="/images/s/ok.svg" alt="ok">')), '');
  assert.equal(errorsOf(root, post('![ok](/images/s/ok.svg)')), '');
  assert.match(errorsOf(root, post('<img src="/images/s/filter.svg" alt="">')), /uses an SVG <filter>/);
  assert.match(errorsOf(root, post('<img src="/images/s/cssfilter.svg" alt="">')), /uses a CSS filter/);
  assert.match(errorsOf(root, post('<img src="/images/s/black.svg" alt="">')), /dark background \(#000\)/);
  assert.match(errorsOf(root, post('<img src="/images/s/blackroot.svg" alt="">')), /dark background \(#111\)/);
  assert.match(errorsOf(root, post('<img src="/images/s/missing.svg" alt="">')), /does not exist/);
  assert.match(errorsOf(root, post('<img src="../images/s/ok.svg" alt="">')), /must start with \/images\//);
  assert.match(errorsOf(root, post('<img src="/images/s/ok.svg" style="filter:invert(1)" alt="">')), /CSS filter on <img>/);
  assert.equal(errorsOf(root, post('<!-- <img src="/images/s/missing.svg" alt=""> -->')), '', 'commented-out examples are ignored');
});

test('svgProblems accepts paper-coloured backgrounds', () => {
  assert.deepEqual(svgProblems('<svg viewBox="0 0 10 10" style="background:#faf7f0"><rect width="10" height="10" fill="#efe8da"/></svg>'), []);
  assert.deepEqual(svgProblems('<svg viewBox="0 0 10 10"><rect width="4" height="4" fill="#000"/></svg>'), [], 'a small black shape is not a background');
});

test('every post in the repository passes the strict check', () => {
  const results = checkPosts();
  const lines = [];
  assert.equal(report(results, { log: s => lines.push(s) }), true, lines.join('\n'));
  assert.ok(results.length >= 27);
});
