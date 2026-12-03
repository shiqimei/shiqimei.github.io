// Tests for photo AVIF / WebP copies (BLO-62): scripts/photos.js and scripts/check-photos.js.
// The committed site passes; each way a photo can lose its AVIF / WebP source, or a copy can go missing or stale,
// fails with a message naming it. Each test copies the site to a temp dir (node_modules linked), breaks one thing
// and runs the checker there; nothing is written to the repo.
// Run: npm test
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const temps = [];
after(() => { for (const t of temps) fs.rmSync(t, { recursive: true, force: true }); });

function site() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-photos-test-'));
  temps.push(dir);
  fs.cpSync(REPO, dir, { recursive: true, filter: src => !/[/\\](node_modules|\.git|\.lighthouseci)$/.test(src) });
  fs.symlinkSync(path.join(REPO, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}
const node = (dir, script, ...args) => spawnSync(process.execPath, [path.join(dir, 'scripts', script), ...args], { cwd: dir, encoding: 'utf-8' });
const check = dir => node(dir, 'check-photos.js', '--root', dir);
function edit(dir, file, fn) {
  const p = path.join(dir, file);
  const before = fs.readFileSync(p, 'utf-8');
  const after = fn(before);
  assert.notEqual(after, before, `edit of ${file} changed nothing`);
  fs.writeFileSync(p, after);
}
// a page edit lands in both copies of a post page, as the build writes them
const editPage = (dir, slug, fn) => { for (const f of [`posts/${slug}.html`, `posts/${slug}/index.html`]) edit(dir, f, fn); };
function fails(dir, pattern) {
  const r = check(dir);
  assert.equal(r.status, 1, `expected a failure, got:\n${r.stdout}${r.stderr}`);
  assert.match(r.stderr, pattern);
}

const HERO = 'tech-company-going-global-guide';
const fresh = () => site();

test('the committed site passes, and a build with no changed photo encodes nothing', () => {
  const dir = fresh();
  const r = check(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Photos: 14 photo\(s\)/);
  const manifest = fs.readFileSync(path.join(dir, 'images/photos.json'), 'utf-8');
  const g = node(dir, 'photos.js');
  assert.equal(g.status, 0, g.stderr);
  assert.match(g.stdout, /0 encoded, 0 removed/);
  assert.equal(fs.readFileSync(path.join(dir, 'images/photos.json'), 'utf-8'), manifest);
});

test('a photo without its AVIF source fails', () => {
  const dir = fresh();
  editPage(dir, HERO, h => h.replace(/<source type="image\/avif"[^>]*>/, ''));
  fails(dir, /posts\/tech-company-going-global-guide\.html:\d+: <img src="\/images\/tech-company-going-global\.jpg"> is a photo without <picture>/);
});

test('a photo with the old plain <img> (no <picture>) fails', () => {
  const dir = fresh();
  editPage(dir, HERO, h => h.replace(/<picture><source[^>]*><source[^>]*>(<img[^>]*>)<\/picture>/, '$1'));
  fails(dir, /is a photo without <picture>/);
});

test('WebP before AVIF fails', () => {
  const dir = fresh();
  editPage(dir, HERO, h => h.replace(/(<source type="image\/avif"[^>]*>)(<source type="image\/webp"[^>]*>)/, '$2$1'));
  fails(dir, /source 1 is type="image\/webp", expected image\/avif/);
});

test('a source missing the phone-sized copy fails', () => {
  const dir = fresh();
  editPage(dir, HERO, h => h.replace('srcset="/images/tech-company-going-global-802.webp 802w, ', 'srcset="'));
  fails(dir, /webp source lists "\/images\/tech-company-going-global\.webp 1200w", expected "\/images\/tech-company-going-global-802\.webp 802w, \/images\/tech-company-going-global\.webp 1200w"/);
});

test('a source with other sizes than the <img> fails', () => {
  const dir = fresh();
  editPage(dir, HERO, h => h.replace(/(<source type="image\/avif"[^>]*sizes=")[^"]*"/, '$1100vw"'));
  fails(dir, /avif source sizes="100vw", the <img> has sizes=/);
});

test('an <img> pointing at WebP or AVIF itself fails', () => {
  const dir = fresh();
  editPage(dir, 'macos-square-corners', h => h.replace('<img src="/images/macos-square-corners.jpg"', '<img src="/images/macos-square-corners.webp"'));
  fails(dir, /<img src="\/images\/macos-square-corners\.webp"> points at AVIF \/ WebP in the <img>/);
});

test('a missing AVIF copy fails', () => {
  const dir = fresh();
  fs.rmSync(path.join(dir, 'images/tech-company-going-global-802.avif'));
  fails(dir, /images\/tech-company-going-global-802\.avif is missing or older than images\/tech-company-going-global\.jpg/);
  assert.match(check(dir).stderr, /avif copy \/images\/tech-company-going-global-802\.avif is missing/);
});

test('a copy older than its photo (the photo was replaced) fails', () => {
  const dir = fresh();
  fs.appendFileSync(path.join(dir, 'images/human-ai-production-era.jpg'), Buffer.from([0]));
  fails(dir, /images\/human-ai-production-era-800\.webp is missing or older than images\/human-ai-production-era\.jpg/);
});

test('a copy of another size than its file fails', () => {
  const dir = fresh();
  fs.copyFileSync(path.join(dir, 'images/tech-company-going-global.avif'), path.join(dir, 'images/tech-company-going-global-802.avif'));
  fails(dir, /avif copy \/images\/tech-company-going-global-802\.avif is 1200x799, \/images\/tech-company-going-global-802\.jpg is 802x534/);
});

test('a copy no photo uses any more fails', () => {
  const dir = fresh();
  edit(dir, 'images/photos.json', j => j.replace('{', '{\n  "/images/gone.avif": "0000000000000000",'));
  fails(dir, /images\/gone\.avif belongs to no photo/);
});

test('a full-screen link without the full-size AVIF fails', () => {
  const dir = fresh();
  editPage(dir, HERO, h => h.replace(/ data-avif="[^"]*"/, ''));
  fails(dir, /full-screen link data-avif="", expected "\/images\/tech-company-going-global\.avif"/);
});

test('the about page portrait without <picture> fails', () => {
  const dir = fresh();
  edit(dir, 'zh/about.html', h => h.replace(/<picture><source[^>]*><source[^>]*>(<img[^>]*>)<\/picture>/, '$1'));
  fails(dir, /zh\/about\.html:\d+: <img src="\/avatar\.png"> is a photo without <picture>/);
});

test('a new photo in a post gets its copies and <picture> from the build alone', () => {
  const dir = fresh();
  // a small photo with a phone copy, written the way 写一篇新文章.md (照片) says
  const sharp = spawnSync(process.execPath, ['-e', `
    const s = require(${JSON.stringify(path.join(REPO, 'node_modules/sharp'))});
    const p = { create: { width: 1000, height: 500, channels: 3, background: '#7a9' } };
    Promise.all([s(p).jpeg().toFile(process.argv[1] + '/photo.jpg'), s({ create: { ...p.create, width: 800, height: 400 } }).jpeg().toFile(process.argv[1] + '/photo-800.jpg')]);
  `, path.join(dir, 'images')], { encoding: 'utf-8' });
  assert.equal(sharp.status, 0, sharp.stderr);
  edit(dir, 'src/posts/the-context-protocol.md', md => md.replace(/(<div class="lang-en">\n)/, `$1\n<img src="/images/photo.jpg" srcset="/images/photo-800.jpg 800w, /images/photo.jpg 1000w" sizes="(min-width: 740px) 700px, calc(100vw - 40px)" alt="A plain green test photo">\n`));
  fails(dir, /images\/photo\.avif is missing/); // before the build: copies missing, page without <picture>
  const g = node(dir, 'photos.js');
  assert.equal(g.status, 0, g.stderr);
  assert.match(g.stdout, /4 encoded/);
  const b = node(dir, 'build.js');
  assert.equal(b.status, 0, b.stderr);
  const r = check(dir);
  assert.equal(r.status, 0, r.stderr);
  const page = fs.readFileSync(path.join(dir, 'posts/the-context-protocol.html'), 'utf-8');
  assert.match(page, /<a class="figure-link" href="\/images\/photo\.jpg" data-avif="\/images\/photo\.avif" data-webp="\/images\/photo\.webp"[^>]*><picture><source type="image\/avif" srcset="\/images\/photo-800\.avif 800w, \/images\/photo\.avif 1000w" sizes="[^"]+"><source type="image\/webp" srcset="\/images\/photo-800\.webp 800w, \/images\/photo\.webp 1000w" sizes="[^"]+"><img src="\/images\/photo\.jpg" srcset="\/images\/photo-800\.jpg 800w, \/images\/photo\.jpg 1000w"[^>]* width="1000" height="500" (?:loading="lazy"|fetchpriority="high") decoding="async"><\/picture><\/a>/);
  // the feed keeps the JPEG, with no <picture>
  const feed = fs.readFileSync(path.join(dir, 'feed.xml'), 'utf-8');
  assert.match(feed, /<img src="https:\/\/shiqimei\.github\.io\/images\/photo\.jpg" alt="A plain green test photo">/);
  assert.doesNotMatch(feed, /<picture|<source|\.avif|\.webp/);
  // the photo leaves the post: its copies are removed again
  edit(dir, 'src/posts/the-context-protocol.md', md => md.replace(/\n<img src="\/images\/photo\.jpg"[^\n]*\n/, ''));
  const g2 = node(dir, 'photos.js');
  assert.match(g2.stdout, /4 removed/);
  assert.ok(!fs.existsSync(path.join(dir, 'images/photo.avif')));
});

test('a photo stored sideways (EXIF rotation) is refused', () => {
  const dir = fresh();
  const r = spawnSync(process.execPath, ['-e', `
    const s = require(${JSON.stringify(path.join(REPO, 'node_modules/sharp'))});
    s({ create: { width: 40, height: 20, channels: 3, background: '#000' } }).jpeg().withMetadata({ orientation: 6 }).toFile(process.argv[1]);
  `, path.join(dir, 'images/turned.jpg')], { encoding: 'utf-8' });
  assert.equal(r.status, 0, r.stderr);
  edit(dir, 'src/posts/the-context-protocol.md', md => md.replace(/(<div class="lang-en">\n)/, '$1\n![A turned photo](/images/turned.jpg)\n'));
  fails(dir, /\/images\/turned\.jpg is stored sideways with an EXIF rotation/);
  const g = node(dir, 'photos.js');
  assert.equal(g.status, 1);
});
