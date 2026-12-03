// AVIF and WebP copies of the site's photos (BLO-62).
//
// A phone that reads AVIF downloads about half the bytes of the JPEG for the same picture, WebP about two thirds.
// So every photo the pages show (post heroes and photo figures in src/posts/*.md, the about-page portrait) gets,
// beside each of its files (the full one and every srcset copy):
//   x.avif   AVIF, quality 60          (Chrome, Firefox, Safari 16+)
//   x.webp   WebP, quality 82          (older Safari and Edge); a photo that is itself a .webp keeps its own file
//   x.jpg    only for a photo that is a .webp: the JPEG every browser and feed reader opens (quality 90)
// At these settings the difference from the full photo is no larger than that of the JPEG phone copies we had.
// Every copy is encoded from the largest file of the photo, scaled to the exact size of the file it stands for,
// so the shapes match to the pixel and srcset widths stay the same.
//
// build.js turns each photo <img> into <picture><source avif><source webp><img jpg/png></picture> (photoPicture);
// the feeds, share cards (og:image) and the hand-drawn SVGs are left alone. scripts/check-photos.js checks both.
//
// The copies are committed. images/photos.json stores a hash of the source file, the target size and these
// settings for each copy, so a normal build encodes nothing: the bytes never depend on the computer or on the
// encoder's version, and `node scripts/build.js && git diff --exit-code` stays empty. Only a new or changed photo
// is encoded (sharp, a devDependency, loaded only then).
//
//   node scripts/photos.js            encode missing or stale copies, remove copies of photos no page uses (npm run build)
//   node scripts/photos.js --check    fail if a copy is missing, stale or orphaned, without encoding (check-photos.js, CI)
//   node scripts/photos.js --force    encode every copy again
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import imageSize from 'image-size';
import { COMMENT } from './html-comments.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MANIFEST = 'images/photos.json';

export const SETTINGS = {
  avif: { quality: 60, effort: 6, chromaSubsampling: '4:4:4' },
  webp: { quality: 82, effort: 6 },
  jpeg: { quality: 90, mozjpeg: true },
};

// A photo: a JPEG, PNG or WebP file of the site. Share cards (images/og/) and feed figures (images/feed/) are not
// shown in pages as photos and stay as they are; SVG figures are drawings, never rasterised.
export const isPhoto = src => /^\/(?!images\/(?:og|feed)\/)[^?#]*\.(?:jpe?g|png|webp)$/i.test(src);
const base = src => src.replace(/\.[^./]+$/, '');

// The files a browser is offered for one photo file: avif and webp sources, and the img's own file
export function photoFormats(src) {
  const webp = /\.webp$/i.test(src);
  return { avif: `${base(src)}.avif`, webp: webp ? src : `${base(src)}.webp`, fallback: webp ? `${base(src)}.jpg` : src };
}

const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];
const absolute = src => (src.startsWith('/') ? src : `/${src}`);
export const srcsetEntries = value => (value || '').split(',').map(s => s.trim().split(/\s+/)).filter(c => c[0]);

// Pages whose photos are written by hand (not built from Markdown)
const PAGES = ['about.html', 'templates/zh/about.html'];

// Every photo the site shows: [{ files: ['/images/a-800.jpg', '/images/a.jpg'], where: 'src/posts/a.md' }]
export function sitePhotos(root = ROOT) {
  const docs = [];
  const posts = path.join(root, 'src/posts');
  for (const f of fs.readdirSync(posts).filter(f => f.endsWith('.md')).sort()) docs.push([`src/posts/${f}`, fs.readFileSync(path.join(posts, f), 'utf-8')]);
  for (const f of PAGES) if (fs.existsSync(path.join(root, f))) docs.push([f, fs.readFileSync(path.join(root, f), 'utf-8')]);
  const photos = [];
  for (const [where, text] of docs) {
    for (const m of text.replace(COMMENT, '').matchAll(/<img\b[^>]*>|!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)) {
      const urls = m[0].startsWith('<img') ? [attr(m[0], 'src'), ...srcsetEntries(attr(m[0], 'srcset')).map(c => c[0])] : [m[1]];
      const files = [...new Set(urls.filter(Boolean).filter(u => !/^[a-z]+:|^\/\//i.test(u)).map(absolute))].filter(isPhoto);
      if (files.length) photos.push({ files, where });
    }
  }
  return photos;
}

// Every copy to write: { out, from (largest file of the photo), width, height, format, hash }
export function photoCopies(root = ROOT) {
  const copies = new Map();
  const errors = [];
  const sizeOf = f => { try { return imageSize(fs.readFileSync(path.join(root, f))); } catch { return null; } };
  const hashes = new Map();
  const hashOf = f => {
    if (!hashes.has(f)) hashes.set(f, crypto.createHash('sha1').update(fs.readFileSync(path.join(root, f))).digest('hex'));
    return hashes.get(f);
  };
  const photos = sitePhotos(root);
  const sources = new Set(photos.flatMap(p => p.files));
  for (const { files, where } of photos) {
    const sized = files.map(f => ({ f, s: sizeOf(f) }));
    const missing = sized.filter(x => !x.s);
    if (missing.length) { for (const x of missing) errors.push(`${where}: ${x.f} does not exist or is not an image`); continue; }
    // Browsers turn a JPEG by its EXIF orientation, AVIF and WebP copies would not be: the file must be upright
    const turned = sized.filter(x => x.s.orientation > 1);
    if (turned.length) { for (const x of turned) errors.push(`${where}: ${x.f} is stored sideways with an EXIF rotation; save it upright (e.g. sips -r 0, or export again)`); continue; }
    const from = sized.reduce((a, b) => (b.s.width * b.s.height > a.s.width * a.s.height ? b : a)).f;
    for (const { f, s } of sized) {
      const formats = photoFormats(f);
      const wanted = [['avif', formats.avif]];
      if (formats.webp !== f) wanted.push(['webp', formats.webp]);
      if (formats.fallback !== f) wanted.push(['jpeg', formats.fallback]);
      for (const [format, out] of wanted) {
        if (sources.has(out)) errors.push(`${where}: ${out} would be written over a photo; rename the photo`);
        const hash = crypto.createHash('sha1').update(JSON.stringify([SETTINGS[format], format, s.width, s.height]))
          .update(hashOf(from)).digest('hex').slice(0, 16);
        copies.set(out, { out, from, width: s.width, height: s.height, format, hash });
      }
    }
  }
  return { copies: [...copies.values()].sort((a, b) => a.out.localeCompare(b.out)), errors };
}

// Which copies are missing or stale, and which were written for a photo no page uses any more
export function photoStatus(root = ROOT, { force = false } = {}) {
  const file = path.join(root, MANIFEST);
  const manifest = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : {};
  const { copies, errors } = photoCopies(root);
  const wanted = Object.fromEntries(copies.map(c => [c.out, c.hash]));
  const stale = copies.filter(c => force || manifest[c.out] !== c.hash || !fs.existsSync(path.join(root, c.out)));
  const orphans = Object.keys(manifest).filter(out => !(out in wanted));
  return { copies, wanted, stale, orphans, errors };
}

async function encode(copies, root) {
  const sharp = createRequire(import.meta.url)('sharp');
  for (const c of copies) {
    const started = Date.now();
    let img = sharp(path.join(root, c.from)).resize(c.width, c.height, { fit: 'fill', kernel: 'lanczos3' });
    if (c.format === 'jpeg') img = img.flatten({ background: '#ffffff' });
    const buf = await img[c.format](SETTINGS[c.format]).toBuffer();
    fs.writeFileSync(path.join(root, c.out), buf);
    console.log(`  ${c.out.slice(1)} (${c.width}x${c.height}, ${Math.round(buf.length / 1024)} KB, ${Date.now() - started} ms)`);
  }
}

export async function updatePhotos(root = ROOT, { force = false } = {}) {
  const { copies, wanted, stale, orphans, errors } = photoStatus(root, { force });
  if (errors.length) throw new Error(errors.map(e => `photos: ${e}`).join('\n'));
  for (const out of orphans) fs.rmSync(path.join(root, out), { force: true });
  if (stale.length) {
    console.log(`Encoding ${stale.length} photo cop${stale.length === 1 ? 'y' : 'ies'}:`);
    await encode(stale, root);
  }
  fs.writeFileSync(path.join(root, MANIFEST), JSON.stringify(wanted, null, 2) + '\n');
  return { copies, stale, orphans };
}

async function main() {
  const args = process.argv.slice(2);
  const started = Date.now();
  if (args.includes('--check')) {
    const { copies, stale, orphans, errors } = photoStatus(ROOT);
    for (const e of errors) console.error(`photos: ${e}`);
    for (const c of stale) console.error(`photos: ${c.out.slice(1)} is missing or older than ${c.from.slice(1)}`);
    for (const out of orphans) console.error(`photos: ${out.slice(1)} belongs to no photo`);
    if (errors.length || stale.length || orphans.length) {
      console.error('Run `node scripts/photos.js` (part of npm run build) and commit the copies and images/photos.json.');
      process.exit(1);
    }
    console.log(`Photos: ${copies.length}/${copies.length} AVIF/WebP copies up to date`);
    return;
  }
  const { copies, stale, orphans } = await updatePhotos(ROOT, { force: args.includes('--force') });
  console.log(`Photos: ${copies.length} copies, ${stale.length} encoded, ${orphans.length} removed (${Date.now() - started} ms)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err.message || err); process.exit(1); });
}
