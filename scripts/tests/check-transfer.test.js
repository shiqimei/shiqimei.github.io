// Tests for scripts/check-transfer.js (BLO-65, posts BLO-68): the built home pages and posts pass, and each way
// of making a first visit heavier, or css/home.css / css/post.css draw a page differently from css/style.css,
// fails with its own message. Each case runs the check in headless Chrome with broken copies of files served in place of the
// built ones (TRANSFER_FILES); the copies are written to a temporary directory (deleted afterwards).
// Skipped when Chrome is not installed, except on CI.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { findChrome } from '../browser.js';

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.join(SCRIPTS, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf-8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-transfer-test-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const skip = !findChrome() && !process.env.CI && 'Chrome not found (set CHROME_PATH)';

// files: { '/site/path': contents | { from: 'repo/file' } }
function check(only, files = {}, args = []) {
  const map = {};
  for (const [site, body] of Object.entries(files)) {
    if (body.from) { map[site] = path.join(ROOT, body.from); continue; }
    const file = path.join(tmp, `${Math.random().toString(36).slice(2)}${path.extname(site) || '.html'}`);
    fs.writeFileSync(file, body);
    map[site] = file;
  }
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(SCRIPTS, 'check-transfer.js'), `--only=${only}`, ...args], { env: { ...process.env, TRANSFER_FILES: JSON.stringify(map) } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ code, out }));
  });
}

// Replace `from` (must be there) with `to` in a built file
function broken(file, from, to) {
  const text = read(file);
  assert.ok(text.includes(from), `${file} no longer contains: ${from}`);
  return text.split(from).join(to);
}

const EN = 'index.html', ZH = 'zh/index.html', CSS = 'css/home.css', POST_CSS = 'css/post.css';
// A post as the check opens it (/posts/slug), from its built file
const post = (site, from, to) => ({ [site]: broken(`${site.slice(1)}.html`, from, to) });
const RAG = '/posts/rag-architectures-overview', ZH_RAG = '/zh/posts/rag-architectures-overview';
const PHOTO = '/zh/posts/tech-company-going-global-guide', SHORT = '/posts/let-agents-act-humans-decide';
// The look of posts is compared on one page only here (the full check picks eight): one with every state
const LOOK = ['--pages=/zh/posts/rag-architectures-overview'];
// A break in css/home.css is checked on the home pages only (css-home): no post links css/home.css, so comparing
// the posts as well (part css) only took about 6 more minutes per case on CI and could not catch more (BLO-70)
// [what breaks, check part, files served in place of the built ones, a message the check must print]
const BREAKS = [
  ['the English home links the full css/style.css again', 'budget',
    () => ({ '/index.html': broken(EN, 'href="css/home.css"', 'href="css/style.css"') }), 'English home (/) downloads'],
  ['the Chinese home loads js/search.js with the page again', 'budget',
    () => ({ '/zh/index.html': broken(ZH, '</body>', '<script src="/js/search.js" defer></script>\n</body>') }), 'Chinese home (/zh/) makes 6 requests'],
  ['a title on the English home uses a Latin letter the core fonts lack (é)', 'budget',
    () => ({ '/index.html': broken(EN, '<h2 class="section-title">Writing</h2>', '<h2 class="section-title">Writing café</h2>') }), 'English home (/) downloads'],
  ['an image loads with the Chinese home', 'budget',
    () => ({ '/zh/index.html': broken(ZH, '<main id="main">', '<main id="main"><img src="/avatar.png" width="64" height="64" alt="世祺的头像，一张圆形照片">') }), 'Chinese home (/zh/) makes 6 requests'],
  ['the favicon is the large avatar photo', 'budget',
    () => ({ '/favicon.png': { from: 'avatar.png' } }), 'English home (/) downloads'],
  ['css/home.css lost the post card title rule', 'css-home',
    () => ({ '/css/home.css': broken(CSS, '.post-card-title {\n  font-family: var(--serif);\n  font-weight: 600;', '.post-card-title {\n') }), 'draws it differently from css/style.css'],
  ['css/home.css lost the search palette (a class only search.js names)', 'css-home',
    () => ({ '/css/home.css': broken(CSS, '.search-modal { display: none; position: fixed; inset: 0; z-index: 1000; }', '') }), 'search: css/home.css draws it differently'],
  ['css/home.css lost dark mode', 'css-home',
    () => ({ '/css/home.css': broken(CSS, '(prefers-color-scheme: dark)', '(prefers-color-scheme: no-such-scheme)') }), 'dark, page: css/home.css draws it differently'],
  // Posts (BLO-68)
  ['the long English post links the full css/style.css again', 'budget',
    () => post(RAG, 'href="/css/post.css"', 'href="/css/style.css"'), 'English long post (/posts/rag-architectures-overview) downloads'],
  ['the long Chinese post loads js/search.js with the page again', 'budget',
    () => post(ZH_RAG, '</body>', '<script src="/js/search.js" defer></script>\n</body>'), 'Chinese long post (/zh/posts/rag-architectures-overview) makes 10 requests'],
  ['the Chinese photo post loads js/lightbox.js with the page again', 'budget',
    () => post(PHOTO, '</body>', '<script src="/js/lightbox.js" defer></script>\n</body>'), 'Chinese photo post (/zh/posts/tech-company-going-global-guide) makes 8 requests'],
  ['the short English post loads js/copy-code.js though it has no code', 'budget',
    () => post(SHORT, '</body>', '<script src="/js/copy-code.js" defer></script>\n</body>'), 'English short post (/posts/let-agents-act-humans-decide) makes 9 requests'],
  ['the short English post title uses a Latin letter the core fonts lack (é)', 'budget',
    () => post(SHORT, '<h1 class="post-title">', '<h1 class="post-title">Café: '), 'English short post (/posts/let-agents-act-humans-decide) downloads'],
  ['css/post.css lost the reading progress bar', 'css-posts',
    () => ({ '/css/post.css': broken(POST_CSS, '.read-progress {\n  position: fixed;', '.read-progress-gone {\n  position: fixed;') }), 'css/post.css draws it differently from css/style.css', LOOK],
  ['css/post.css lost the figure viewer (classes only js/lightbox.js names)', 'css-posts',
    () => ({ '/css/post.css': broken(POST_CSS, '.lightbox {\n  position: fixed;', '.lightbox-gone {\n  position: fixed;') }), 'viewer: css/post.css draws it differently', LOOK],
  ['css/post.css lost dark mode', 'css-posts',
    () => ({ '/css/post.css': broken(POST_CSS, '(prefers-color-scheme: dark)', '(prefers-color-scheme: no-such-scheme)') }), 'dark, page: css/post.css draws it differently', LOOK],
];

test('the built home pages and posts pass the budget and css/home.css / css/post.css draw them like css/style.css', { skip }, async () => {
  const { code, out } = await check('all');
  assert.equal(code, 0, out);
});

test('each heavier first visit or different look fails the check', { skip, concurrency: 2 }, async t => {
  await Promise.all(BREAKS.map(([what, only, files, message, args]) => t.test(what, async () => {
    const { code, out } = await check(only, files(), args);
    assert.notEqual(code, 0, `the check passed although ${what}`);
    assert.ok(out.includes(message), `expected "${message}" in:\n${out}`);
  })));
});
