// Photos come in AVIF and WebP with a JPEG / PNG for everyone else (BLO-62). Fails when:
//   - a copy scripts/photos.js writes is missing, older than its photo, or left over from a photo no page uses
//     (hash in images/photos.json; nothing is encoded here)
//   - a photo <img> on a built page (posts, /zh/ posts, about pages) is not inside
//     <picture><source type="image/avif" …><source type="image/webp" …><img …></picture>, in that order
//   - a source's srcset does not list the AVIF / WebP copy of every file of the <img>'s srcset (or its src), with the
//     same widths, or its sizes differ from the <img>'s
//   - a listed copy is missing or a different size from the file it stands for
//   - the <img> itself points at AVIF or WebP (browsers without them, and feed readers, would show nothing)
//   - the full-screen link of a photo does not carry its full-size copies (data-avif / data-webp) or points elsewhere
// The feeds (no <picture>, JPEG / PNG only) are checked by check-feeds.js, share cards by check-share.js.
//
//   node scripts/check-photos.js [--root DIR]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import imageSize from 'image-size';
import { blankComments } from './html-comments.js';
import { isPhoto, photoFormats, photoStatus, srcsetEntries } from './photos.js';

const args = process.argv.slice(2);
const rootArg = args.indexOf('--root');
const DEFAULT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];
const SKIP = new Set(['node_modules', 'templates', 'src', 'scripts', 'fonts', 'images', 'js', 'css', 'public']);

function htmlPages(root, dir = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (!e.name.startsWith('.') && !SKIP.has(rel)) out.push(...htmlPages(root, rel)); }
    else if (e.name.endsWith('.html')) out.push(rel);
  }
  return out;
}

export function checkPhotos(root = DEFAULT_ROOT) {
  const errors = [];
  const { stale, orphans, errors: sourceErrors } = photoStatus(root);
  errors.push(...sourceErrors);
  for (const c of stale) errors.push(`${c.out.slice(1)} is missing or older than ${c.from.slice(1)}: run node scripts/photos.js (npm run build) and commit it with images/photos.json`);
  for (const out of orphans) errors.push(`${out.slice(1)} belongs to no photo: run node scripts/photos.js (npm run build), which removes it`);

  const sizes = new Map();
  const sizeOf = rel => {
    if (!sizes.has(rel)) { let s = null; try { s = imageSize(fs.readFileSync(path.join(root, rel))); } catch { /* missing */ } sizes.set(rel, s); }
    return sizes.get(rel);
  };
  let photos = 0;
  for (const page of htmlPages(root)) {
    const html = blankComments(fs.readFileSync(path.join(root, page), 'utf-8'));
    if (/http-equiv="refresh"/i.test(html)) continue;
    const abs = url => (url.startsWith('/') ? url : '/' + path.posix.join(path.posix.dirname(page.split(path.sep).join('/')), url));
    const line = i => html.slice(0, i).split('\n').length;
    for (const m of html.matchAll(/<img\b[^>]*>/g)) {
      const img = m[0];
      const src = attr(img, 'src');
      if (!src || /^[a-z]+:|^\/\//i.test(src)) continue;
      const where = `${page}:${line(m.index)}: <img src="${src}">`;
      if (/\.(avif|webp)$/i.test(src) || /\.(avif|webp)(\s|,|$)/i.test(attr(img, 'srcset') || '')) {
        errors.push(`${where} points at AVIF / WebP in the <img>: browsers and feed readers without them show nothing; the <img> takes the JPEG / PNG (photoFormats().fallback) and the AVIF / WebP go in <source>s`);
        continue;
      }
      if (!isPhoto(abs(src))) continue;
      photos++;
      // the <picture> this img closes: <picture><source avif><source webp><img></picture>
      const before = html.slice(0, m.index);
      const open = before.lastIndexOf('<picture');
      const after = html.slice(m.index + img.length);
      const inPicture = open > before.lastIndexOf('</picture>') && /^\s*<\/picture>/.test(after);
      const inside = inPicture ? before.slice(before.indexOf('>', open) + 1) : '';
      const sources = [...inside.matchAll(/<source\b[^>]*>/g)].map(s => s[0]);
      if (!inPicture || sources.length !== 2 || inside.replace(/<source\b[^>]*>/g, '').trim()) {
        errors.push(`${where} is a photo without <picture><source type="image/avif"><source type="image/webp"><img></picture> (the build writes it for post images, photoPictures in scripts/build.js; a hand-written page needs it written out)`);
        continue;
      }
      const entries = attr(img, 'srcset') ? srcsetEntries(attr(img, 'srcset')) : [[src]];
      for (const [i, format] of [[0, 'avif'], [1, 'webp']]) {
        const tag = sources[i];
        if (attr(tag, 'type') !== `image/${format}`) { errors.push(`${where}: source ${i + 1} is type="${attr(tag, 'type')}", expected image/${format} (AVIF first: a browser takes the first it reads)`); continue; }
        const want = entries.map(([u, w]) => [photoFormats(u)[format], w].filter(Boolean).join(' ')).join(', ');
        const have = srcsetEntries(attr(tag, 'srcset')).map(c => c.join(' ')).join(', ');
        if (have !== want) errors.push(`${where}: ${format} source lists "${have}", expected "${want}"`);
        if (attr(tag, 'sizes') !== attr(img, 'sizes')) errors.push(`${where}: ${format} source sizes="${attr(tag, 'sizes') ?? ''}", the <img> has sizes="${attr(img, 'sizes') ?? ''}"`);
        for (const [u] of entries) {
          const copy = photoFormats(u)[format];
          const a = sizeOf(abs(copy).slice(1));
          const b = sizeOf(abs(u).slice(1));
          if (!a) errors.push(`${where}: ${format} copy ${copy} is missing (npm run build writes it)`);
          else if (b && (a.width !== b.width || a.height !== b.height)) errors.push(`${where}: ${format} copy ${copy} is ${a.width}x${a.height}, ${u} is ${b.width}x${b.height}`);
        }
      }
      // full-screen link: the full file in every format
      const link = (before.slice(0, open).match(/<a\b[^>]*>\s*$/) || [])[0];
      if (link && /class="figure-link"/.test(link)) {
        const href = attr(link, 'href');
        if (href !== src) errors.push(`${where}: full-screen link to ${href}, expected the photo's own file ${src}`);
        for (const format of ['avif', 'webp']) {
          const want = photoFormats(src)[format];
          const have = attr(link, `data-${format}`);
          if (have !== want) errors.push(`${where}: full-screen link data-${format}="${have ?? ''}", expected "${want}" (the viewer opens the full photo in the format the page shows)`);
          else if (!sizeOf(abs(have).slice(1))) errors.push(`${where}: full-screen ${format} copy ${have} is missing`);
        }
      }
    }
  }
  return { errors, photos };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = rootArg >= 0 ? path.resolve(args[rootArg + 1]) : DEFAULT_ROOT;
  const { errors, photos } = checkPhotos(root);
  for (const e of errors) console.error(`photos: ${e}`);
  if (errors.length) {
    console.error(`Photos: ${errors.length} problem(s)`);
    process.exit(1);
  }
  console.log(`Photos: ${photos} photo(s) on the built pages, each with AVIF and WebP sources; copies up to date`);
}
