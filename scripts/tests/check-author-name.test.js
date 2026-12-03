// Tests for scripts/check-author-name.js (BLO-50): the author's Chinese name is 世祺, and the old wrong name anywhere in
// the repository fails. The committed site passes; copies broken one way each (a post's Chinese block, a template, the
// build script then a rebuild, the feed, the search index, the docs) fail and name the file and line; ordinary words
// that share one of the characters pass. The wrong name is built from code points so this file passes the check too.
// Copies live in a temp dir (node_modules linked) and are deleted afterwards; nothing is written to the repo.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { WRONG_NAME, RIGHT_NAME, findWrongName } from '../check-author-name.js';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

const [A, B] = [...WRONG_NAME].map(c => c.codePointAt(0));
const ENTITY_DEC = `&#${A};&#${B};`;
const ENTITY_HEX = `&#x${A.toString(16)};&#x${B.toString(16)};`;
const JSON_ESC = `\\u${A.toString(16)}\\u${B.toString(16)}`;

function siteCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'author-name-test-'));
  temps.push(dir);
  fs.cpSync(REPO, dir, { recursive: true, filter: src => !/[/\\](node_modules|\.git|\.lighthouseci)$/.test(src) });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}
const node = (dir, script, ...args) => {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts', script), ...args], { cwd: dir, encoding: 'utf-8' });
  return { status: r.status, out: r.stdout + r.stderr };
};
const check = dir => node(dir, 'check-author-name.js', '--root', dir);
function edit(dir, f, fn) {
  const file = path.join(dir, f);
  const before = fs.readFileSync(file, 'utf-8');
  const changed = fn(before);
  assert.notEqual(changed, before, `the test edit changed nothing in ${f}`);
  fs.writeFileSync(file, changed);
}
function fails(dir, ...patterns) {
  const { status, out } = check(dir);
  assert.equal(status, 1, out);
  for (const p of patterns) assert.match(out, p);
  return out;
}

test('the committed repository has no wrong Chinese name for the author', () => {
  const { status, out } = check(REPO);
  assert.equal(status, 0, out);
  assert.match(out, /no wrong Chinese name/);
});

test('the right name is in the Chinese footer, about page alt and the Chinese site card text', () => {
  const read = f => fs.readFileSync(path.join(REPO, f), 'utf-8');
  assert.match(read('zh/index.html'), new RegExp(`&copy; 2026 ${RIGHT_NAME}<`));
  assert.match(read('zh/about.html'), new RegExp(`alt="${RIGHT_NAME}（Shiqi Mei）"`));
  assert.match(read('scripts/og-images.js'), new RegExp(`sub: '${RIGHT_NAME}记下`));
  assert.match(read('404.html'), new RegExp(`2026 ${RIGHT_NAME}`));
});

test('finds the name as characters, entities, JSON escapes and split by a space or tag; not single characters', () => {
  for (const s of [WRONG_NAME, ENTITY_DEC, ENTITY_HEX, JSON_ESC, JSON_ESC.toUpperCase().replace(/\\U/g, '\\u'),
    `${WRONG_NAME[0]} ${WRONG_NAME[1]}`, `${WRONG_NAME[0]}<span>${WRONG_NAME[1]}`]) {
    assert.equal(findWrongName(`x ${s} y`).length, 1, s);
  }
  for (const s of [RIGHT_NAME, `${WRONG_NAME[0]}头`, `${WRONG_NAME[0]}油和玉${WRONG_NAME[1]}`, `${WRONG_NAME[0]}\n${WRONG_NAME[1]}`]) {
    assert.equal(findWrongName(s).length, 0, s);
  }
});

test('a broken copy fails for the name in a post, template, feed, search index or docs, with file and line', () => {
  const dir = siteCopy();
  edit(dir, 'src/posts/the-living-kernel.md', t => t.replace(/(<div class="lang-zh"[^>]*>\s*\n)/, `$1\n${WRONG_NAME}写下这篇。\n`));
  edit(dir, 'templates/zh/about.html', t => t.replace(`alt="${RIGHT_NAME}`, `alt="${WRONG_NAME}`));
  edit(dir, 'zh/feed.xml', t => t.replace('</channel>', `<!-- ${ENTITY_DEC} --></channel>`));
  edit(dir, 'search-index.json', t => t.replace(/^\[/, `[{"author":"${JSON_ESC}"},`));
  edit(dir, 'README.md', t => `${t}\n${ENTITY_HEX}\n`);
  fails(dir,
    /src\/posts\/the-living-kernel\.md:\d+:\d+: wrong Chinese name/,
    /templates\/zh\/about\.html:\d+:\d+: wrong Chinese name/,
    /zh\/feed\.xml:\d+:\d+: wrong Chinese name/,
    /search-index\.json:1:\d+: wrong Chinese name/,
    /README\.md:\d+:\d+: wrong Chinese name/,
    /5 place\(s\)/);
});

test('the wrong name back in the build script fails on every Chinese page the build writes', () => {
  const dir = siteCopy();
  edit(dir, 'scripts/build.js', t => t.replace(`footer: '&copy; 2026 ${RIGHT_NAME}'`, `footer: '&copy; 2026 ${WRONG_NAME}'`));
  const b = node(dir, 'build.js');
  assert.equal(b.status, 0, b.out);
  const out = fails(dir, /scripts\/build\.js:\d+/, /zh\/index\.html:\d+/, /zh\/posts\/the-living-kernel\.html:\d+/, /404\.html:\d+/);
  assert.doesNotMatch(out, /^posts\//m, 'English pages do not carry the Chinese footer');
});

test('npm run build and the precheck run the check', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf-8'));
  assert.match(pkg.scripts.build, /node scripts\/check-author-name\.js/);
  assert.equal(pkg.scripts['check-author-name'], 'node scripts/check-author-name.js');
  assert.match(fs.readFileSync(path.join(REPO, 'scripts/precheck.js'), 'utf-8'), /siteCheck\([^\n]*\[\['check-author-name\.js'\]\]/);
});
