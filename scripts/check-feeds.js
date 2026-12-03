// Feed readers (BLO-41): feed.xml and zh/feed.xml carry each post's full text, and it reads cleanly in a reader
// (Feedly, Inoreader, NetNewsWire, Reeder): no relative addresses, figures a reader can show, nothing that only
// means something on the web page. Checked on the committed files, like check-share.
//
// Each feed:
//   - is valid RSS by the W3C Feed Validator (scripts/validate-feed.py; no error or warning at the online validator's level)
//   - declares the content namespace; <language> is en / zh-cn; the Chinese feed's title and description are Chinese
// Each item:
//   - has one non-empty <content:encoded> (HTML in CDATA)
//   - its text is exactly the text of the article on the page it links to (so the Chinese feed holds only the Chinese
//     article, the English feed only the English one, and nothing is missing), minus the contents list and copy buttons
//   - only plain article tags (p, h2, a, img, pre, code, table, ...) with only href, src, alt, title, colspan, rowspan,
//     align, start: no script, style, button, nav, details, svg, form; no class, id, style, lang, aria-*, data-*, on*
//   - every href and src is an absolute http(s) or mailto address; addresses on this site exist in the build
//   - no SVG images (several readers' image proxies drop them): figures use their PNG copy under images/feed/,
//     which must be up to date with the SVG (scripts/feed-images.js)
//   - no AVIF or WebP images and no <picture> / <source> (BLO-62): photos go out as their JPEG / PNG
//   - no empty links, paragraphs, headings or list items
// Usage: node scripts/check-feeds.js [--root <dir>]
// The validator: FEEDVALIDATOR = a checkout of https://github.com/w3c/feedvalidator, FEEDVALIDATOR_PYTHON = a Python
// with html5lib and rdflib (CI installs both). Without them the validator step is skipped locally, and fails in CI.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { feedImageStatus } from './feed-images.js';

const rootArg = process.argv.indexOf('--root');
const ROOT = rootArg > 0 ? path.resolve(process.argv[rootArg + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const SITE_URL = 'https://shiqimei.github.io';
const HAN = /\p{Script=Han}/u;
const FEEDS = [
  { file: 'feed.xml', language: 'en', zh: false },
  { file: 'zh/feed.xml', language: 'zh-cn', zh: true },
];
const TAGS = new Set(['p', 'h2', 'h3', 'h4', 'a', 'img', 'em', 'strong', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'br', 'del', 'sup', 'sub', 'kbd']);
const ATTRS = { a: ['href', 'title'], img: ['src', 'alt', 'title'], td: ['colspan', 'rowspan', 'align'],
  th: ['colspan', 'rowspan', 'align'], ol: ['start'] };

const errors = [];
const fail = (where, msg) => { errors.push(`${where}: ${msg}`); console.error(`${where}: ${msg}`); };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rarr: '→', larr: '←', mdash: '—', ndash: '–', hellip: '…' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] !== '#' ? (ENTITIES[e.toLowerCase()] ?? m)
  : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
// Text only, whitespace dropped: tags and wrappers removed for the feed may join or split lines differently
const textOf = html => decode(html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, '');
const show = s => (s.length > 60 ? JSON.stringify(s.slice(0, 60)) + '…' : JSON.stringify(s));

// The file GitHub Pages serves for an address of this site (or null)
function servedFile(url) {
  const u = new URL(url);
  const p = decodeURIComponent(u.pathname);
  for (const f of [p, p + '.html', path.join(p, 'index.html')]) {
    const file = path.join(ROOT, f);
    if (file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

// The article as the page shows it: the post body without the contents list, copy buttons and scripts
function pageArticle(file) {
  const html = fs.readFileSync(file, 'utf-8');
  const start = html.indexOf('<div class="post-content">');
  const end = html.indexOf('</article>', start);
  if (start < 0 || end < 0) return null;
  return html.slice(start, end)
    .replace(/<nav class="toc"[\s\S]*?<\/nav>/g, '')
    .replace(/<button\b[\s\S]*?<\/button>/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/g, '');
}

function checkContent(where, html, link) {
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)\b([^>]*)>/g)) {
    const [tag, close, rawName, attrs] = m;
    const name = rawName.toLowerCase();
    if (!TAGS.has(name)) { fail(where, `<${name}> does not belong in a feed (${show(tag)})`); continue; }
    if (close) continue;
    for (const [, a, v = ''] of attrs.matchAll(/\s([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)) {
      if (!(ATTRS[name] || []).includes(a.toLowerCase())) { fail(where, `<${name} ${a}> is page-only markup (${show(tag)})`); continue; }
      if (a !== 'href' && a !== 'src') continue;
      const url = decode(v);
      if (!/^(https?:\/\/|mailto:)/i.test(url)) { fail(where, `relative ${a} ${show(url)}: readers cannot resolve it, use ${SITE_URL}/...`); continue; }
      if (url.startsWith(SITE_URL + '/') || url === SITE_URL) {
        if (!servedFile(url)) fail(where, `${a} ${url} is not a file in the build`);
      }
      if (name === 'img' && /\.svg([?#]|$)/i.test(url)) fail(where, `SVG image ${url}: use its PNG copy (node scripts/feed-images.js)`);
      if (name === 'img' && /\.(avif|webp)([?#]|$)/i.test(url)) fail(where, `${/avif/i.test(url) ? 'AVIF' : 'WebP'} image ${url}: feed readers get the JPEG / PNG (photoFormats().fallback in scripts/photos.js, BLO-62)`);
    }
  }
  for (const m of html.matchAll(/<(a|p|h[1-6]|li|pre|code|strong|em)\b[^>]*>(\s*)<\/\1>/g)) fail(where, `empty <${m[1]}> (${show(m[0])})`);

  const page = link.startsWith(SITE_URL + '/') && servedFile(link);
  const article = page && pageArticle(page);
  if (!article) return fail(where, `links to ${link}, which is not a post page in the build`);
  const [feedText, pageText] = [textOf(html), textOf(article)];
  if (feedText !== pageText) {
    let i = 0;
    while (i < feedText.length && feedText[i] === pageText[i]) i++;
    fail(where, `text differs from the article on ${path.relative(ROOT, page)} at character ${i}: feed ${show(feedText.slice(i, i + 40))}, page ${show(pageText.slice(i, i + 40))}`);
  }
}

function validator() {
  const vendor = path.join(os.homedir(), '.local/share/blog-tools/vendor');
  const dir = process.env.FEEDVALIDATOR || path.join(vendor, 'feedvalidator');
  const python = process.env.FEEDVALIDATOR_PYTHON || [path.join(vendor, 'fv-venv/bin/python')].find(p => fs.existsSync(p)) || 'python3';
  return fs.existsSync(path.join(dir, 'src/feedvalidator')) ? { dir, python } : null;
}

let items = 0;
for (const feed of FEEDS) {
  const file = path.join(ROOT, feed.file);
  if (!fs.existsSync(file)) { fail(feed.file, 'missing'); continue; }
  const xml = fs.readFileSync(file, 'utf-8');
  const head = xml.slice(0, xml.indexOf('<item>') >>> 0);
  if (!/<rss\b[^>]*\sxmlns:content="http:\/\/purl\.org\/rss\/1\.0\/modules\/content\/"/.test(xml)) fail(feed.file, 'no xmlns:content on <rss>');
  const language = (head.match(/<language>([^<]*)<\/language>/) || [])[1];
  if (language !== feed.language) fail(feed.file, `<language> is ${show(String(language))}, want ${feed.language}`);
  if (feed.zh) {
    for (const t of ['title', 'description']) if (!HAN.test((head.match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1] || '')) fail(feed.file, `channel <${t}> is not Chinese`);
  }
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    items++;
    const link = decode((item.match(/<link>([^<]*)<\/link>/) || [])[1] || '');
    const where = `${feed.file}: ${link.replace(SITE_URL, '') || '(no link)'}`;
    const contents = [...item.matchAll(/<content:encoded>([\s\S]*?)<\/content:encoded>/g)];
    if (contents.length !== 1) { fail(where, `${contents.length} <content:encoded>, want 1 (full text for readers)`); continue; }
    const cdata = contents[0][1].match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
    const html = cdata ? cdata[1].replace(/\]\]\]\]><!\[CDATA\[>/g, ']]>') : decode(contents[0][1]);
    if (!html.trim()) { fail(where, 'empty <content:encoded>'); continue; }
    checkContent(where, html, link);
  }
}

// PNG copies of the SVG figures exist and match their SVG
const { rel, stale, orphans } = feedImageStatus(ROOT);
for (const s of stale) fail(`images/feed/${rel(s)}`, `missing or older than ${s}: run node scripts/feed-images.js and commit images/feed/`);
for (const f of orphans) fail(`images/feed/${f}`, 'belongs to no figure: run node scripts/feed-images.js');

// W3C Feed Validator
const fv = validator();
let validated = 'W3C validator not installed, skipped';
if (!fv) {
  if (process.env.CI) fail('feeds', 'W3C Feed Validator not found: set FEEDVALIDATOR to a checkout of w3c/feedvalidator');
} else {
  const results = FEEDS.filter(f => fs.existsSync(path.join(ROOT, f.file))).map(f => {
    const r = spawnSync(fv.python, ['-I', path.join(SCRIPTS, 'validate-feed.py'), fv.dir, path.join(ROOT, f.file), `${SITE_URL}/${f.file}`], { encoding: 'utf-8' });
    const out = (r.stdout || '').trim().split('\n').filter(Boolean);
    if (r.status !== 0) {
      const problems = out.slice(0, -1);
      if (!problems.length) fail(f.file, `W3C Feed Validator did not run: ${(r.stderr || r.error?.message || '').trim().split('\n').pop()}`);
      for (const p of problems) fail(f.file, `W3C Feed Validator: ${p.trim()}`);
    }
    return out.pop() || '';
  });
  validated = `W3C Feed Validator: ${results.join('; ')}`;
}

console.log(`Feeds: ${FEEDS.length} feeds, ${items} items with full text; ${validated}; ${errors.length ? `${errors.length} problem(s)` : 'all OK'}`);
process.exit(errors.length ? 1 : 0);
