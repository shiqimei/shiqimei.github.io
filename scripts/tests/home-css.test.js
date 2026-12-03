// Tests for scripts/home-css.js (BLO-65): which rules of css/style.css go into css/home.css, and that the
// committed css/home.css is the one the build makes from the committed pages.
// Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { pruneCss, vocabulary, homeCss, requirements } from '../home-css.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const vocab = (classes, ids = [], tags = []) => ({ classes: new Set(classes), ids: new Set(ids), tags: new Set(['html', 'body', ...tags]) });
const V = vocab(['card', 'title', 'js', 'active'], ['searchBtn'], ['a', 'h2', 'p', 'main']);
const prune = css => pruneCss(css, V).trim();

test('keeps rules whose classes, ids and elements the page has; drops the others', () => {
  assert.equal(prune('.card { color: red; }'), '.card { color: red; }');
  assert.equal(prune('.toc { color: red; }'), '');
  assert.equal(prune('#searchBtn:hover { color: red; }'), '#searchBtn:hover { color: red; }');
  assert.equal(prune('#nfSearch { color: red; }'), '');
  assert.equal(prune('main h2.title > a { color: red; }'), 'main h2.title > a { color: red; }');
  assert.equal(prune('table td { color: red; }'), '');
  assert.equal(prune(':root, * { margin: 0; }'), ':root, * { margin: 0; }');
});

test('a selector list is kept whole when one selector can match', () => {
  assert.equal(prune('.toc a, .card a { color: red; }'), '.toc a, .card a { color: red; }');
});

test('pseudo-classes, attribute selectors and the inside of :not() :is() :where() :has() are not required', () => {
  for (const css of [
    '.card:not(.featured) { color: red; }',
    ':is(.card, .toc) { color: red; }',
    '.card:where(.x) { color: red; }',
    '.card:has(img) { color: red; }',
    'html[data-topic="data"] .card[data-topics~="data"] { display: block; }',
    '.card::before { content: ""; }',
    'html.js .card:focus-visible { outline: 0; }',
  ]) assert.equal(prune(css), css);
  assert.deepEqual(requirements('.a:not(.b) > #c:hover p::after'), { classes: ['a'], ids: ['c'], tags: ['p'] });
});

test('@media keeps only rules that can match and is dropped when none can; @font-face, @keyframes, @page stay', () => {
  assert.equal(prune('@media (max-width: 600px) {\n  .card { color: red; }\n  .toc { color: blue; }\n}'),
    '@media (max-width: 600px) {\n  .card { color: red; }\n}');
  assert.equal(prune('@media print { .toc { display: none; } }'), '');
  assert.equal(prune('@media screen { @media (prefers-color-scheme: dark) { .card { color: red; } .toc { color: red; } } }'),
    '@media screen {\n  @media (prefers-color-scheme: dark) {\n  .card { color: red; }\n}\n}');
  for (const css of ["@font-face { font-family: 'X'; src: url(../fonts/x.woff2); }", '@keyframes fade { from { opacity: 0; } to { opacity: 1; } }', '@page { margin: 1cm; }']) {
    assert.equal(prune(css), css);
  }
});

test('comments go, strings with braces or comment marks stay as they are', () => {
  assert.equal(prune('/* a { */ .card { color: red; /* note */ }'), '.card { color: red;  }');
  assert.equal(prune('.card::after { content: "/* } {"; }'), '.card::after { content: "/* } {"; }');
  assert.equal(prune(".title::before { content: '\\'}'; }"), ".title::before { content: '\\'}'; }");
});

test('the vocabulary has the pages\' classes, ids and tags, and every word of the scripts they run or load later', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-css-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'js'));
    fs.writeFileSync(path.join(dir, 'js', 'later.js'), "el.className = 'palette-open';");
    fs.writeFileSync(path.join(dir, 'js', 'now.js'), "x.classList.add('is-ready');");
    fs.writeFileSync(path.join(dir, 'index.html'), `<html><body><main id="main" class="home wide"><section></section></main>
<script src="js/now.js" defer></script>
<script>var s=document.createElement('script');s.src='/js/later.js';document.documentElement.classList.add('js')</script>
<script type="application/ld+json">{"name":"ldonly"}</script></body></html>`);
    const v = vocabulary(dir, ['index.html']);
    for (const c of ['home', 'wide', 'is-ready', 'palette-open', 'js']) assert.ok(v.classes.has(c), c);
    assert.ok(v.ids.has('main'));
    assert.ok(v.tags.has('section'));
    assert.ok(!v.classes.has('ldonly'), 'JSON-LD is data, not a script');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the committed css/home.css is what the build makes from css/style.css and the home pages', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'css/home.css'), 'utf-8'), homeCss(ROOT), 'css/home.css is out of date: run npm run build');
});
