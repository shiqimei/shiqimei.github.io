// Page speed guard: static checks on the built site that keep the BLO-7 phone speed-ups from
// quietly coming undone. Reads files only (no network, no browser), so it never flakes.
//
//   node scripts/check-perf.js            check every page, exit 1 on any problem
//   node scripts/check-perf.js --report   also print each page's first-load requests and bytes
//
// What it enforces (rules in CLAUDE.md, "Page speed (phones)"):
//   - every <img> has width/height matching the file's aspect ratio (no layout jump)
//   - every <video>/<iframe> has width/height, a <picture> <source media> its own, an inline <svg> a viewBox (BLO-61)
//   - only the first <img> on a page may load eagerly; all others have loading="lazy"
//     (each language has its own page, so only that language's images are on it)
//   - no third-party scripts, styles, fonts or modules (Google Fonts, esm.sh, CDNs), no CSS @import,
//     no blocking <script> in <head>; every @font-face uses font-display: swap; preloaded fonts exist
//   - the Latin fonts every page needs first come as small "core" files (BLO-36, made by
//     scripts/subset-fonts.py): each @font-face of the full file is followed by one for its core
//     file, and pages preload the core files. A page using a Latin character the core files lack
//     is only warned about (it then also loads the full file): run the script again
//   - favicon is a small local file
//   - large photos (wider than 1600px or over 300 KB) have a srcset with a same-shape smaller copy
//   - per page budget: first-load requests and bytes (HTML/CSS/JS gzipped as Pages serves them,
//     preloaded fonts, favicon), the first image's bytes, and image bytes when reading one
//     language to the end. Font subsets other than the preloaded ones are not counted (the
//     browser fetches them only if the page uses those characters)
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import imageSize from 'image-size';
import { blankComments } from './html-comments.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = process.argv.includes('--report');

// Budgets: BLO-7 numbers (2026-12-02) plus headroom. Largest then: 9 first-load requests,
// 199 KB first load without images (fonts are 166 KB of it), 259 KB first image
// (tech-company-going-global hero), 259 KB of images for one language.
// Raise them on purpose, in the same commit as the change that needs it, never to silence a slip.
const BUDGET = {
  firstLoadRequests: 10,
  firstLoadBytes: 240 * 1024,      // HTML, CSS, JS (gzipped), preloaded fonts, favicon
  firstImageBytes: 300 * 1024,     // the one eager image (as a phone picks it from srcset)
  imageBytesPerLanguage: 400 * 1024,
  faviconBytes: 16 * 1024,
  // Search (BLO-22). search-index.json is fetched by every page: titles and summaries only
  // (20.9 KB, 8.7 KB gzipped when the post text was added). Post text is in search-body-en.json and
  // search-body-zh.json, fetched only when the palette opens (27 posts: 181 KB / 67 KB gzipped
  // English, 163 KB / 70 KB Chinese); the budget leaves room for about 10 more posts.
  searchIndexGzip: 10 * 1024,
  searchBodyGzip: 95 * 1024,
  searchBodyBytes: 260 * 1024,
};
const PHONE_IMAGE_WIDTH = 700;       // srcset copy a phone downloads: the smallest at least this wide
const PHOTO_MAX_WIDTH = 1600;        // 2x the 700px column, with room
const PHOTO_MAX_BYTES = 300 * 1024;  // above this a photo needs a smaller srcset copy
const RASTER = /\.(jpe?g|png|webp|gif|avif)$/i;
const THIRD_PARTY = /fonts\.googleapis|fonts\.gstatic|esm\.sh|cdn\.jsdelivr|unpkg\.com|cdnjs\.|skypack|jspm\.io|use\.typekit/i;

const errors = [];
const fail = (file, msg) => errors.push(`${file}: ${msg}`);

// PERF_FILES='{"posts/x.html":"/tmp/x.html"}' reads a file in place of a built page (tests break a copy, BLO-61)
const OVERRIDES = process.env.PERF_FILES ? JSON.parse(process.env.PERF_FILES) : {};
const read = rel => fs.readFileSync(OVERRIDES[rel] || path.join(ROOT, rel));
const exists = rel => fs.existsSync(path.join(ROOT, rel));
const gz = buf => zlib.gzipSync(buf, { level: 9 }).length;
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
};
const isExternal = url => /^(https?:)?\/\//i.test(url);

// Site-relative path of a URL used in `page`, or null if it is not a local file
function localPath(url, page) {
  if (!url || isExternal(url) || /^(data|blob|mailto):/i.test(url)) return null;
  const clean = decodeURI(url.split(/[?#]/)[0]);
  const rel = clean.startsWith('/') ? clean.slice(1) : path.posix.join(path.posix.dirname(page), clean);
  return path.posix.normalize(rel);
}

const sizeCache = new Map();
function intrinsicSize(rel) {
  if (sizeCache.has(rel)) return sizeCache.get(rel);
  let size = null;
  if (exists(rel)) {
    if (rel.endsWith('.svg')) {
      const root = (read(rel).toString('utf-8').match(/<svg\b[^>]*>/) || [''])[0];
      let [w, h] = [attr(root, 'width'), attr(root, 'height')].map(v => v && parseFloat(v));
      const viewBox = attr(root, 'viewBox');
      if ((!w || !h) && viewBox) [, , w, h] = viewBox.trim().split(/[\s,]+/).map(Number);
      if (w && h) size = { width: w, height: h };
    } else {
      const { width, height } = imageSize(read(rel));
      size = { width, height };
    }
  }
  sizeCache.set(rel, size);
  return size;
}

// Character ranges of <div class="lang-en|lang-zh"> blocks
function langRanges(html) {
  const ranges = [];
  const stack = [];
  const re = /<div class="lang-(en|zh)">|<\/?div\b[^>]*>/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[1]) stack.push({ lang: m[1], start: m.index });
    else if (m[0].startsWith('</')) {
      const top = stack.pop();
      if (top && top.lang) ranges.push({ lang: top.lang, start: top.start, end: re.lastIndex });
    } else stack.push({});
  }
  return ranges;
}

// Latin fonts with a core copy (BLO-36), and the characters the core copies have
const CORE_FONTS = ['source-serif-4-latin', 'source-serif-4-latin-italic', 'inter-latin'];
const coreChars = new Set();
const fullLatinChars = new Set();
const latinGaps = new Map(); // character -> pages using it that the core files do not cover
function rangeChars(range, into) {
  for (const part of range.split(',')) {
    const [a, b] = part.trim().slice(2).split('-').map(h => parseInt(h, 16));
    for (let c = a; c <= (b || a); c++) into.add(c);
  }
}

function checkSiteWide() {
  const css = read('css/style.css').toString('utf-8');
  const faces = [...css.matchAll(/@font-face\s*{[^}]*}/g)].map(m => m[0]);
  for (const name of CORE_FONTS) {
    faces.forEach((face, i) => {
      if (!face.includes(`/fonts/${name}.woff2)`)) return;
      const next = faces[i + 1] || '';
      const range = (next.match(/unicode-range:\s*([^;]+);/) || [])[1];
      const same = d => (face.match(new RegExp(`${d}:\\s*([^;]+);`)) || [])[1] === (next.match(new RegExp(`${d}:\\s*([^;]+);`)) || [])[1];
      if (!next.includes(`/fonts/${name}-core.woff2)`) || !range || !['font-family', 'font-style', 'font-weight'].every(same)) {
        fail('css/style.css', `the @font-face for fonts/${name}.woff2 is not followed by the same face for fonts/${name}-core.woff2 (run python3 scripts/subset-fonts.py)`);
        return;
      }
      rangeChars(range, coreChars);
      rangeChars(face.match(/unicode-range:\s*([^;]+);/)[1], fullLatinChars);
    });
  }
  if (/@import/i.test(css)) fail('css/style.css', 'has @import (render-blocking request chain); self-host and inline instead');
  for (const [, url] of css.matchAll(/url\(\s*['"]?([^'")]+)/g)) {
    if (isExternal(url)) fail('css/style.css', `loads ${url} from another site`);
  }
  for (const [face] of css.matchAll(/@font-face\s*{[^}]*}/g)) {
    if (!/font-display:\s*swap/.test(face)) fail('css/style.css', `@font-face without font-display: swap: ${face.slice(0, 80)}`);
    for (const [, url] of face.matchAll(/url\(\s*['"]?([^'")]+)/g)) {
      const rel = localPath(url, 'css/style.css');
      if (rel && !exists(rel)) fail('css/style.css', `font file missing: ${url}`);
    }
  }
  for (const f of fs.readdirSync(path.join(ROOT, 'js'))) {
    const js = read(`js/${f}`).toString('utf-8');
    if (THIRD_PARTY.test(js) || /\bimport\s*\(\s*['"`]https?:/.test(js) || /\bfrom\s+['"]https?:/.test(js)) {
      fail(`js/${f}`, 'loads code or fonts from another site');
    }
    if (/shiki/i.test(js)) fail(`js/${f}`, 'mentions shiki: code is highlighted at build time, not in the browser');
  }
}

// Search files: the per-page index stays small; post text has its own budget and is never
// referenced by a page (it must not join the first load)
function checkSearchFiles(pageList) {
  const results = [];
  if (exists('search-index.json')) {
    const n = gz(read('search-index.json'));
    if (n > BUDGET.searchIndexGzip) fail('search-index.json', `${kb(n)} gzipped, budget ${kb(BUDGET.searchIndexGzip)} (loaded on every page: keep post text out of it)`);
    results.push(['search-index.json', read('search-index.json').length, n]);
  }
  for (const lang of ['en', 'zh']) {
    const f = `search-body-${lang}.json`;
    if (!exists(f)) { fail(f, 'missing (scripts/build.js writes it)'); continue; }
    const raw = read(f).length, n = gz(read(f));
    if (n > BUDGET.searchBodyGzip) fail(f, `${kb(n)} gzipped, budget ${kb(BUDGET.searchBodyGzip)}`);
    if (raw > BUDGET.searchBodyBytes) fail(f, `${kb(raw)}, budget ${kb(BUDGET.searchBodyBytes)}`);
    results.push([f, raw, n]);
  }
  for (const page of pageList) {
    if (/search-body/.test(read(page).toString('utf-8'))) fail(page, 'references search-body-*.json: post text loads only when the search palette opens');
  }
  return results;
}

function checkPage(page) {
  const html = blankComments(read(page).toString('utf-8')); // an <img> in a comment is never loaded (BLO-28)
  if (/http-equiv="refresh"/i.test(html)) return null; // moved-post redirect stub
  // Latin characters the core font files lack (the page then also loads a full file)
  const NAMED = { amp: 38, lt: 60, gt: 62, quot: 34, apos: 39, nbsp: 160 };
  const text = html.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    const c = e[0] === '#' ? parseInt(e[1].toLowerCase() === 'x' ? e.slice(2) : e.slice(1), e[1].toLowerCase() === 'x' ? 16 : 10) : NAMED[e.toLowerCase()];
    return c ? String.fromCodePoint(c) : m;
  });
  for (const ch of new Set(text)) {
    const c = ch.codePointAt(0);
    if (c < 0x20 || !fullLatinChars.has(c) || coreChars.has(c)) continue;
    if (!latinGaps.has(ch)) latinGaps.set(ch, []);
    latinGaps.get(ch).push(page);
  }
  const head = (html.match(/<head>([\s\S]*?)<\/head>/i) || [, ''])[1];
  const firstLoad = [{ what: page, bytes: gz(read(page)) }];
  const add = (rel, compress, image = false) => {
    if (!rel || !exists(rel)) return;
    firstLoad.push({ what: rel, bytes: compress ? gz(read(rel)) : read(rel).length, image });
  };

  // Scripts
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const tag = m[0].slice(0, m[0].indexOf('>') + 1);
    const src = attr(tag, 'src');
    if (src) {
      if (isExternal(src)) fail(page, `third-party script ${src}`);
      else add(localPath(src, page), true);
      const inHead = m.index < html.search(/<\/head>/i);
      if (inHead && !/\s(defer|async)\b/i.test(tag) && attr(tag, 'type') !== 'module') {
        fail(page, `render-blocking script in <head>: ${src} (add defer or move it to the end of <body>)`);
      }
    } else if (THIRD_PARTY.test(m[1]) || /\bimport\s*\(\s*['"`]https?:/.test(m[1]) || /\bfrom\s+['"]https?:/.test(m[1])) {
      fail(page, 'inline script loads code from another site');
    }
  }

  // <link>s
  let favicon = null;
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attr(tag, 'rel') || '').toLowerCase();
    const href = attr(tag, 'href');
    if (/alternate|canonical/.test(rel)) continue;
    if (/stylesheet|preload|modulepreload|preconnect|dns-prefetch|icon/.test(rel) && isExternal(href)) {
      fail(page, `<link rel="${rel}"> to another site: ${href}`);
      continue;
    }
    const file = localPath(href, page);
    if (/stylesheet|preload|modulepreload/.test(rel)) {
      if (file && CORE_FONTS.some(n => file === `fonts/${n}.woff2`)) fail(page, `preloads the full ${file}: preload its -core.woff2 copy (BLO-36)`);
      if (!file || !exists(file)) fail(page, `<link rel="${rel}"> to missing file ${href}`);
      else add(file, !/\.woff2?$/.test(file));
    }
    if (/\bicon\b/.test(rel) && !favicon) favicon = file;
  }
  if (THIRD_PARTY.test(head)) fail(page, 'head references a third-party font/CDN host');
  if (/<style\b[\s\S]*?@import/i.test(html)) fail(page, 'inline <style> has @import');
  if (!favicon) fail(page, 'no <link rel="icon"> (browsers then fetch /favicon.ico)');
  else if (!exists(favicon)) fail(page, `favicon ${favicon} missing`);
  else {
    const n = read(favicon).length;
    if (n > BUDGET.faviconBytes) fail(page, `favicon ${favicon} is ${kb(n)}, over ${kb(BUDGET.faviconBytes)}`);
    add(favicon, false);
  }

  // Images
  const ranges = langRanges(html);
  const imageBytes = { en: 0, zh: 0 };
  let index = 0;
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = attr(tag, 'src');
    const label = `<img src="${src}">`;
    const first = index++ === 0;
    const file = localPath(src, page);
    const w = attr(tag, 'width');
    const h = attr(tag, 'height');
    if (!/^\d+$/.test(w || '') || !/^\d+$/.test(h || '')) {
      fail(page, `${label} has no width/height (the page jumps when it loads)`);
    } else if (file) {
      const size = intrinsicSize(file);
      if (size && Math.abs(w / h - size.width / size.height) > 0.01 * (size.width / size.height)) {
        fail(page, `${label} width/height ${w}x${h} do not match the file's shape ${size.width}x${size.height}`);
      }
    }
    const lazy = (attr(tag, 'loading') || '').toLowerCase() === 'lazy';
    if (!first && !lazy) fail(page, `${label} is not the first image but has no loading="lazy"`);

    if (!file || !exists(file)) continue;
    const bytes = read(file).length;
    // In a <picture> (photos, BLO-62) a phone takes the first source it reads: the AVIF one in every current browser
    const picStart = html.lastIndexOf('<picture', m.index);
    const inPicture = picStart > html.lastIndexOf('</picture>', m.index);
    const source = inPicture ? (html.slice(picStart, m.index).match(/<source\b[^>]*>/i) || [])[0] : null;
    const sourceFile = source && (phoneCopy(source, page) || localPath(srcsetFirst(source), page));
    const fetched = (sourceFile && exists(sourceFile) && sourceFile) || phoneCopy(tag, page) || file;
    const fetchedBytes = read(fetched).length;
    if (!lazy) {
      add(fetched, false, true);
      if (fetchedBytes > BUDGET.firstImageBytes) fail(page, `first image ${fetched} is ${kb(fetchedBytes)}, budget ${kb(BUDGET.firstImageBytes)}`);
    }
    const lang = (ranges.find(r => m.index > r.start && m.index < r.end) || {}).lang;
    for (const l of ['en', 'zh']) if (!lang || lang === l) imageBytes[l] += fetchedBytes;

    if (RASTER.test(file)) {
      const size = intrinsicSize(file);
      const srcset = attr(tag, 'srcset');
      if (size && (size.width > PHOTO_MAX_WIDTH || bytes > PHOTO_MAX_BYTES)) {
        const candidates = (srcset || '').split(',').map(s => s.trim().split(/\s+/)).filter(c => c[0]);
        const small = candidates.filter(([u, d]) => /w$/.test(d || '') && parseInt(d) <= PHOTO_MAX_WIDTH && parseInt(d) < size.width);
        if (!small.length) {
          fail(page, `${label} is ${size.width}px / ${kb(bytes)}: add a smaller copy (at most ${PHOTO_MAX_WIDTH}px wide, same shape) in srcset`);
        }
        if (srcset && !attr(tag, 'sizes')) fail(page, `${label} has srcset without sizes`);
        for (const [u] of candidates) {
          const f = localPath(u, page);
          const s = f && intrinsicSize(f);
          if (!s) fail(page, `${label} srcset file missing: ${u}`);
          else if (Math.abs(s.width / s.height - size.width / size.height) > 0.002) {
            fail(page, `${label} srcset copy ${u} is ${s.width}x${s.height}, not the same shape as ${size.width}x${size.height}`);
          }
        }
      }
    }
  }

  // Other boxes the browser sizes from the file (BLO-61): until a video's first frame or a frame's
  // page arrives it is 300x150, then it jumps. A <source> for another screen size inside <picture>
  // may have another shape, so it carries its own width/height. An inline <svg> needs a viewBox or
  // width and height, or its box is a guess
  for (const m of html.matchAll(/<(video|iframe)\b[^>]*>/gi)) {
    if (!/^\d+$/.test(attr(m[0], 'width') || '') || !/^\d+$/.test(attr(m[0], 'height') || '')) {
      fail(page, `<${m[1]}${attr(m[0], 'src') ? ` src="${attr(m[0], 'src')}"` : ''}> has no width/height (the page jumps when it loads)`);
    }
  }
  for (const m of html.matchAll(/<picture\b[^>]*>([\s\S]*?)<\/picture>/gi)) {
    for (const t of m[1].matchAll(/<source\b[^>]*>/gi)) {
      if (attr(t[0], 'media') && (!attr(t[0], 'width') || !attr(t[0], 'height'))) fail(page, `<picture> <source media="${attr(t[0], 'media')}"> has no width/height`);
    }
  }
  for (const m of html.matchAll(/<svg\b[^>]*>/gi)) {
    if (!attr(m[0], 'viewBox') && !(attr(m[0], 'width') && attr(m[0], 'height'))) fail(page, `inline ${m[0].slice(0, 60)} has no viewBox or width/height`);
  }

  const firstLoadBytes = firstLoad.filter(r => !r.image).reduce((n, r) => n + r.bytes, 0);
  const perLang = Math.max(imageBytes.en, imageBytes.zh);
  if (firstLoad.length > BUDGET.firstLoadRequests) {
    fail(page, `first load is ${firstLoad.length} requests, budget ${BUDGET.firstLoadRequests}: ${firstLoad.map(r => r.what).join(', ')}`);
  }
  if (firstLoadBytes > BUDGET.firstLoadBytes) {
    fail(page, `first load without images is ${kb(firstLoadBytes)}, budget ${kb(BUDGET.firstLoadBytes)}: ${firstLoad.filter(r => !r.image).map(r => `${r.what} ${kb(r.bytes)}`).join(', ')}`);
  }
  if (perLang > BUDGET.imageBytesPerLanguage) {
    fail(page, `images for one language are ${kb(perLang)}, budget ${kb(BUDGET.imageBytesPerLanguage)}`);
  }
  const firstImage = firstLoad.filter(r => r.image).reduce((n, r) => n + r.bytes, 0);
  return { page, requests: firstLoad.length, firstLoadBytes, firstImage, perLang };
}

const srcsetFirst = tag => ((attr(tag, 'srcset') || '').split(',')[0] || '').trim().split(/\s+/)[0];

// The srcset file a phone downloads (smallest width descriptor >= PHONE_IMAGE_WIDTH), or null
function phoneCopy(tag, page) {
  const candidates = (attr(tag, 'srcset') || '').split(',').map(c => c.trim().split(/\s+/))
    .filter(([u, d]) => u && /^\d+w$/.test(d || '')).map(([u, d]) => ({ file: localPath(u, page), w: parseInt(d) }))
    .filter(c => c.file && exists(c.file)).sort((a, b) => a.w - b.w);
  if (!candidates.length) return null;
  return (candidates.find(c => c.w >= PHONE_IMAGE_WIDTH) || candidates[candidates.length - 1]).file;
}

const kb = n => `${(n / 1024).toFixed(0)} KB`;

// English pages and their Chinese versions under zh/
function pages() {
  const out = [];
  for (const prefix of ['', 'zh/']) {
    out.push(...['index.html', 'about.html', 'projects.html', 'gists.html'].map(f => prefix + f));
    const dir = path.join(ROOT, prefix, 'posts');
    if (!fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.isFile() && e.name.endsWith('.html')) out.push(`${prefix}posts/${e.name}`);
      else if (e.isDirectory() && exists(`${prefix}posts/${e.name}/index.html`)) out.push(`${prefix}posts/${e.name}/index.html`);
    }
  }
  out.push('404.html'); // served at every missing address (BLO-35)
  return out;
}

checkSiteWide();
const searchFiles = checkSearchFiles(pages());
const results = pages().map(checkPage).filter(Boolean);
if (REPORT) {
  console.log('page'.padEnd(64), 'requests', 'first load', 'first image', 'images/lang');
  for (const r of results) console.log(r.page.padEnd(64), String(r.requests).padStart(8), kb(r.firstLoadBytes).padStart(10), kb(r.firstImage).padStart(11), kb(r.perLang).padStart(11));
}
if (REPORT) for (const [f, raw, n] of searchFiles) console.log(f.padEnd(64), `${kb(raw)} (${kb(n)} gzipped)`);
for (const e of errors) console.error(e);
for (const [ch, where] of latinGaps) {
  console.warn(`warning: U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} "${ch}" is not in the core Latin font files, so ` +
    `${where.length} page(s) also load a full font file (${where.slice(0, 3).join(', ')}${where.length > 3 ? ', ...' : ''}). ` +
    'Run python3 scripts/subset-fonts.py (needs fonttools), then npm run build');
}
const max = k => Math.max(...results.map(r => r[k]));
console.log(`\nPage speed: ${results.length} pages, ${errors.length} problem(s). Largest: ${max('requests')} first-load requests ` +
  `(budget ${BUDGET.firstLoadRequests}), ${kb(max('firstLoadBytes'))} first load without images (budget ${kb(BUDGET.firstLoadBytes)}), ` +
  `${kb(max('firstImage'))} first image (budget ${kb(BUDGET.firstImageBytes)}), ` +
  `${kb(max('perLang'))} images per language (budget ${kb(BUDGET.imageBytesPerLanguage)}). ` +
  `Search: ${searchFiles.map(([f, , n]) => `${f} ${kb(n)} gzipped`).join(', ')} ` +
  `(budgets ${kb(BUDGET.searchIndexGzip)} index, ${kb(BUDGET.searchBodyGzip)} each post text file)`);
if (errors.length) process.exit(1);
