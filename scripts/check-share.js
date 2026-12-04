// Share cards and language links, checked on the built site only (BLO-33): every page as GitHub Pages serves it,
// read the way a card fetcher or crawler reads it, with no front matter involved. So a new post is checked the
// same way as the old ones, and a page the build got wrong (a Chinese page that fell back to the English title
// or card, a translation that is missing, a feed that lost an item) fails even when the sources look fine.
// check-meta and check-jsonld compare the pages with the front matter; this check compares the pages with each other.
//
// Every HTML page (not redirect stubs, not the Google verification file):
//   - og:title, og:description, og:url, og:image and twitter:card are there once and not empty
//   - exactly one <link rel=canonical>; it is an absolute address of this site and serves this very file; og:url = canonical
//   - og:image is a file in the build, a 1200x630 PNG; /zh/ pages use a Chinese card (images/og/zh/), English pages do not
//   - <html lang> matches the address; a /zh/ page's description is Chinese, a /zh/ post's title is Chinese and
//     differs from the English one, an English post's title has no Chinese
//   - hreflang en and zh (and x-default, when present, = en) point to pages that exist, the page's own language
//     points to itself, and each target carries the same set back
// Both languages for every post (BLO-76): an English post's zh page and a Chinese post's en page are posts too, and a
//   Chinese post's card is its own (images/og/zh/<slug>.png, not another post's or the site's) and a different image
//   from its English page's card (not a copy of it); the summary counts the posts that have all of it
// Posts (og:type article): every JSON-LD block parses; one BlogPosting whose url = canonical, inLanguage matches,
//   headline = og:title = <h1>, and image (when set) = og:image
// sitemap.xml lists every page (with the same hreflang set) and nothing else; feed.xml lists every English post,
//   zh/feed.xml every Chinese post, by address and with the title the page shows.
// What platform fetchers need (BLO-43; Facebook, X, LinkedIn, Slack, Telegram, Discord, and WeChat for <title>/description):
//   - every share tag is in <head> and ends within the first 32 KB of the file (some fetchers read only the start)
//   - meta description = og:description = twitter:description, and it fits on a card: at most 160 columns (a Chinese
//     character counts 2) and ends at the end of a sentence, not with "…" (scripts/share-text.js)
//   - og:site_name; og:locale en_US / zh_CN by address, og:locale:alternate the other one; twitter:title = og:title
//   - og:image:secure_url = og:image, og:image:type image/png, og:image:width/height = the file's pixels, og:image:alt
//     and twitter:image:alt not empty, twitter:card summary_large_image
//   - posts: <title> is "<og:title> - Shiqi Mei" (WeChat's card title); article:published_time = JSON-LD datePublished,
//     article:modified_time only with and equal to JSON-LD dateModified; 1+ article:tag, each a site topic named
//     in the page's language (scripts/topics.js)
// Usage: node scripts/check-share.js [--root <dir>]
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import imageSize from 'image-size';
import { descriptionProblem } from './share-text.js';
import { TOPICS } from './topics.js';

const rootArg = process.argv.indexOf('--root');
const ROOT = rootArg > 0 ? path.resolve(process.argv[rootArg + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_URL = 'https://shiqimei.github.io';
const OG_SIZE = [1200, 630];
// Folders that are sources or tools, not served pages
const NOT_SITE = new Set(['node_modules', 'src', 'templates', 'scripts', '.git', '.github', '.lighthouseci']);
const HAN = /\p{Script=Han}/u;
const HEAD_BYTES = 32 * 1024; // the share tags must end within this many bytes of the file
const SHARE_KEY = /^(description|og:.*|twitter:.*|article:.*)$/;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] !== '#' ? (ENTITIES[e] ?? m)
  : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
const attr = (tag, name) => { const m = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`)); return m ? decode(m[1]) : undefined; };

function walk(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!NOT_SITE.has(e.name)) out.push(...walk(path.join(dir, e.name), r)); }
    else if (e.name.endsWith('.html')) out.push(r);
  }
  return out;
}

// The files GitHub Pages may serve for an address of this site: /x/ -> x/index.html, /x -> x, x.html, x/index.html
function filesFor(url) {
  let u;
  try { u = new URL(url); } catch { return []; }
  if (u.origin !== SITE_URL) return [];
  const p = decodeURIComponent(u.pathname).replace(/^\//, '');
  const candidates = p === '' || p.endsWith('/') ? [`${p}index.html`] : [p, `${p}.html`, `${p}/index.html`];
  return candidates.filter(f => fs.existsSync(path.join(ROOT, f)) && fs.statSync(path.join(ROOT, f)).isFile());
}

function readPage(file) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  const headMatch = html.match(/<head>([\s\S]*?)<\/head>/);
  const head = (headMatch || [, ''])[1];
  const headStart = headMatch ? headMatch.index + '<head>'.length : 0;
  const meta = {};
  let shareTagsEnd = 0; // byte offset in the file where the last share tag ends
  for (const m of head.matchAll(/<meta\b[^>]*>/g)) {
    const tag = m[0];
    const key = attr(tag, 'property') || attr(tag, 'name');
    const content = attr(tag, 'content');
    if (key && content !== undefined) (meta[key] ||= []).push(content);
    if (key && SHARE_KEY.test(key)) shareTagsEnd = Buffer.byteLength(html.slice(0, headStart + m.index + tag.length));
  }
  // share tags outside <head> are not read as the page's card
  const strayShareTags = [...html.slice(headMatch ? headMatch.index + headMatch[0].length : 0).matchAll(/<meta\b[^>]*\b(?:property|name)="(?:og:|twitter:|article:)[^"]*"[^>]*>/g)].length;
  const canonical = [];
  const hreflang = {};
  for (const [tag] of head.matchAll(/<link\b[^>]*>/g)) {
    const rel = attr(tag, 'rel');
    if (rel === 'canonical') canonical.push(attr(tag, 'href'));
    // the feed links carry hreflang too, but have a type; only page translations count
    else if (rel === 'alternate' && attr(tag, 'hreflang') && !attr(tag, 'type')) (hreflang[attr(tag, 'hreflang')] ||= []).push(attr(tag, 'href'));
  }
  const jsonld = [];
  const jsonErrors = [];
  for (const m of html.matchAll(/<script\b[^>]*\btype="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { jsonld.push(JSON.parse(m[1])); } catch (e) { jsonErrors.push(`JSON-LD does not parse: ${e.message}`); }
  }
  const h1 = html.match(/<h1 class="post-title"[^>]*>([\s\S]*?)<\/h1>/);
  return {
    file, html, meta, canonical, hreflang, jsonld, jsonErrors, shareTagsEnd, strayShareTags,
    title: decode(((html.match(/<title>([^<]*)<\/title>/) || [, ''])[1]).trim()),
    one: k => (meta[k] || [])[0],
    htmlLang: attr((html.match(/<html\b[^>]*>/) || [''])[0], 'lang'),
    h1: h1 ? decode(h1[1].replace(/<[^>]+>/g, '')).trim() : undefined,
    redirect: /<meta http-equiv="refresh"/i.test(head),
  };
}

const show = v => JSON.stringify(v);
const errors = [];
const fail = (file, msg) => errors.push(`${file}: ${msg}`);

const allFiles = walk(ROOT).sort();
const pages = [];
let redirects = 0;
for (const file of allFiles) {
  if (/^google[0-9a-f]+\.html$/.test(file)) continue; // Search Console verification file, not a page
  const page = readPage(file);
  if (file === '404.html' || file === 'offline.html') {
    // Not pages of their own: 404.html is served at missing addresses (BLO-35), offline.html by the service worker
    // when a page is not saved and there is no network (BLO-64). noindex, no canonical, in no sitemap or feed
    if (!/<meta name="robots" content="noindex">/.test(page.html)) fail(file, 'no <meta name="robots" content="noindex">');
    if (page.canonical.length) fail(file, `has a canonical ${show(page.canonical)}`);
    for (const f of ['sitemap.xml', 'feed.xml', 'zh/feed.xml']) if (fs.readFileSync(path.join(ROOT, f), 'utf-8').includes(`/${file}`)) fail(f, `lists ${file}`);
    continue;
  }
  if (page.redirect) {
    // An old address that moved: noindex, and the page it moved to exists
    redirects++;
    if (!/<meta name="robots" content="noindex">/.test(page.html)) fail(file, 'redirect page without <meta name="robots" content="noindex">');
    if (page.canonical.length !== 1 || !filesFor(page.canonical[0]).length) fail(file, `redirect page's canonical ${show(page.canonical)} is not a page in the build`);
    continue;
  }
  pages.push(page);
}
const byFile = new Map(pages.map(p => [p.file, p]));
const pageAt = url => filesFor(url).map(f => byFile.get(f)).find(Boolean);

// 1. Card tags, canonical, image, language
for (const p of pages) {
  const zh = p.file.startsWith('zh/');
  for (const k of ['og:title', 'og:description', 'og:url', 'og:image', 'twitter:card']) {
    const v = p.meta[k] || [];
    if (!v.length || !v[0].trim()) fail(p.file, `missing ${k}`);
    else if (v.length > 1) fail(p.file, `${k} appears ${v.length} times`);
  }
  if (p.canonical.length !== 1) fail(p.file, `expected 1 <link rel="canonical">, found ${p.canonical.length}`);
  const canonical = p.canonical[0];
  if (canonical !== undefined) {
    if (!canonical.startsWith(SITE_URL + '/')) fail(p.file, `canonical ${canonical} is not an absolute ${SITE_URL}/ address`);
    else if (!filesFor(canonical).includes(p.file)) fail(p.file, `canonical ${canonical} does not point to this page (it serves ${show(filesFor(canonical))})`);
    if (p.one('og:url') && p.one('og:url') !== canonical) fail(p.file, `og:url ${p.one('og:url')} differs from canonical ${canonical}`);
  }
  if (p.htmlLang !== (zh ? 'zh-CN' : 'en')) fail(p.file, `<html lang="${p.htmlLang}"> on ${zh ? 'a /zh/' : 'an English'} page`);

  const image = p.one('og:image');
  if (image) {
    let rel;
    try { rel = new URL(image).origin === SITE_URL ? decodeURIComponent(new URL(image).pathname).slice(1) : null; } catch { rel = null; }
    if (!rel) fail(p.file, `og:image ${image} is not an absolute ${SITE_URL}/ address`);
    else if (!fs.existsSync(path.join(ROOT, rel))) fail(p.file, `og:image file is not in the build: ${rel}`);
    else {
      const { width, height, type } = imageSize(fs.readFileSync(path.join(ROOT, rel)));
      if (type !== 'png' || width !== OG_SIZE[0] || height !== OG_SIZE[1]) fail(p.file, `og:image ${rel} is a ${width}x${height} ${type}, expected a ${OG_SIZE.join('x')} png`);
    }
    if (rel && zh && !rel.startsWith('images/og/zh/')) fail(p.file, `Chinese page uses ${rel} as og:image, expected a Chinese card in images/og/zh/`);
    if (rel && !zh && /(^|\/)zh\//.test(rel)) fail(p.file, `English page uses the Chinese card ${rel} as og:image`);
    for (const t of p.meta['twitter:image'] || []) if (t !== image) fail(p.file, `twitter:image ${t} differs from og:image ${image}`);
  }
  if (zh && p.one('og:description') && !HAN.test(p.one('og:description'))) fail(p.file, `Chinese page's og:description has no Chinese: ${show(p.one('og:description'))}`);
}

// 2. Posts: language title and JSON-LD
const isPost = p => p.one('og:type') === 'article';
for (const p of pages.filter(isPost)) {
  const zh = p.file.startsWith('zh/');
  const title = p.one('og:title');
  if (p.h1 === undefined) fail(p.file, 'post has no <h1 class="post-title">');
  else if (title && p.h1 !== title) fail(p.file, `<h1> ${show(p.h1)} differs from og:title ${show(title)}`);
  if (title && zh && !HAN.test(title)) fail(p.file, `Chinese page's title has no Chinese: ${show(title)} (is title_zh missing?)`);
  if (title && !zh && HAN.test(title)) fail(p.file, `English page's title has Chinese in it: ${show(title)}`);
  if (zh && title) {
    const en = (p.hreflang.en || [])[0] && pageAt(p.hreflang.en[0]);
    if (en && en.one('og:title') === title) fail(p.file, `Chinese page has the English page's title ${show(title)}`);
  }
  for (const e of p.jsonErrors) fail(p.file, e);
  const posts = p.jsonld.filter(b => b['@type'] === 'BlogPosting');
  if (posts.length !== 1) { fail(p.file, `expected 1 BlogPosting in JSON-LD, found ${posts.length}`); continue; }
  const ld = posts[0];
  if (ld.headline !== title) fail(p.file, `JSON-LD headline ${show(ld.headline)} differs from the page title ${show(title)}`);
  if (ld.url !== p.canonical[0]) fail(p.file, `JSON-LD url ${ld.url} differs from canonical ${p.canonical[0]}`);
  if (ld.inLanguage !== (zh ? 'zh-CN' : 'en')) fail(p.file, `JSON-LD inLanguage ${show(ld.inLanguage)} on ${zh ? 'a /zh/' : 'an English'} page`);
  const ldImage = typeof ld.image === 'object' && ld.image ? ld.image.url : ld.image;
  if (ldImage !== undefined && ldImage !== p.one('og:image')) fail(p.file, `JSON-LD image ${ldImage} differs from og:image ${p.one('og:image')}`);
}

// 2b. What platform fetchers need (BLO-43)
const TOPIC_NAMES = { en: new Set(TOPICS.map(t => t.en)), zh: new Set(TOPICS.map(t => t.zh)) };
for (const p of pages) {
  const zh = p.file.startsWith('zh/');
  const one = k => {
    const v = p.meta[k] || [];
    if (!v.length || !v[0].trim()) { fail(p.file, `missing ${k}`); return undefined; }
    if (v.length > 1) fail(p.file, `${k} appears ${v.length} times`);
    return v[0];
  };
  if (p.shareTagsEnd > HEAD_BYTES) fail(p.file, `share tags end at byte ${p.shareTagsEnd}, past the first ${HEAD_BYTES / 1024} KB that some fetchers read: move them up in <head>`);
  if (p.strayShareTags) fail(p.file, `${p.strayShareTags} share tag(s) outside <head>, which fetchers ignore`);

  const description = one('description');
  const ogDescription = p.one('og:description');
  if (description !== undefined && ogDescription !== undefined && description !== ogDescription) fail(p.file, `meta description ${show(description)} differs from og:description ${show(ogDescription)}`);
  if (ogDescription !== undefined && one('twitter:description') !== ogDescription) fail(p.file, `twitter:description differs from og:description`);
  if (ogDescription) {
    const problem = descriptionProblem(ogDescription);
    if (problem) fail(p.file, `og:description ${problem}: ${show(ogDescription)}${isPost(p) ? ` (set description${zh ? '_zh' : ''} in the post's front matter)` : ''}`);
  }

  one('og:site_name');
  const locale = one('og:locale');
  const [own, other] = zh ? ['zh_CN', 'en_US'] : ['en_US', 'zh_CN'];
  if (locale && locale !== own) fail(p.file, `og:locale ${locale} on ${zh ? 'a /zh/' : 'an English'} page, expected ${own}`);
  const alternates = p.meta['og:locale:alternate'] || [];
  if (show(alternates) !== show([other])) fail(p.file, `og:locale:alternate is ${show(alternates)}, expected ${show([other])} (the page has a translation)`);
  if (p.one('og:title') !== undefined && one('twitter:title') !== p.one('og:title')) fail(p.file, 'twitter:title differs from og:title');

  const image = p.one('og:image');
  if (image) {
    if (one('og:image:secure_url') !== undefined && p.one('og:image:secure_url') !== image) fail(p.file, `og:image:secure_url ${p.one('og:image:secure_url')} differs from og:image ${image}`);
    const type = one('og:image:type');
    if (type !== undefined && type !== 'image/png') fail(p.file, `og:image:type is ${type}, the card is image/png`);
    const w = one('og:image:width');
    const h = one('og:image:height');
    if (w !== undefined && h !== undefined && (w !== String(OG_SIZE[0]) || h !== String(OG_SIZE[1]))) fail(p.file, `og:image:width/height say ${w}x${h}, the card is ${OG_SIZE.join('x')}`);
    one('og:image:alt');
    one('twitter:image:alt');
    if (p.one('twitter:card') !== undefined && p.one('twitter:card') !== 'summary_large_image') fail(p.file, `twitter:card is ${p.one('twitter:card')}, expected summary_large_image for a page with a card image`);
  }

  if (!isPost(p)) continue;
  const title = p.one('og:title');
  if (title !== undefined && p.title !== `${title} - Shiqi Mei`) fail(p.file, `<title> ${show(p.title)} is not ${show(`${title} - Shiqi Mei`)} (WeChat shows <title> as the card title)`);
  const ld = p.jsonld.find(b => b['@type'] === 'BlogPosting') || {};
  const published = one('article:published_time');
  if (published !== undefined && published !== ld.datePublished) fail(p.file, `article:published_time ${published} differs from JSON-LD datePublished ${ld.datePublished}`);
  const modified = (p.meta['article:modified_time'] || [])[0];
  if (modified !== ld.dateModified) fail(p.file, `article:modified_time ${modified} differs from JSON-LD dateModified ${ld.dateModified}`);
  if (modified !== undefined && published !== undefined && modified < published) fail(p.file, `article:modified_time ${modified} is before article:published_time ${published}`);
  const tags = p.meta['article:tag'] || [];
  if (!tags.length) fail(p.file, 'no article:tag (the post\'s topics)');
  for (const t of tags) if (!TOPIC_NAMES[zh ? 'zh' : 'en'].has(t)) fail(p.file, `article:tag ${show(t)} is not a site topic in ${zh ? 'Chinese' : 'English'} (scripts/topics.js)`);
}

// 3. hreflang: both languages, pointing at existing pages that point back
const LANGS = { en: 'en', zh: 'zh-CN' };
for (const p of pages) {
  const own = p.file.startsWith('zh/') ? 'zh' : 'en';
  const set = p.hreflang;
  for (const h of Object.keys(set)) {
    if (!['en', 'zh', 'x-default'].includes(h)) fail(p.file, `unexpected hreflang ${h}`);
    if (set[h].length !== 1) fail(p.file, `hreflang ${h} appears ${set[h].length} times`);
  }
  if (!set.en || !set.zh) { fail(p.file, `hreflang en and zh expected, found ${show(Object.keys(set))}`); continue; }
  if (set['x-default'] && set['x-default'][0] !== set.en[0]) fail(p.file, `hreflang x-default ${set['x-default'][0]} is not the English page ${set.en[0]}`);
  if (set[own][0] !== p.canonical[0]) fail(p.file, `hreflang ${own} ${set[own][0]} is not this page (${p.canonical[0]})`);
  for (const lang of ['en', 'zh']) {
    const url = set[lang][0];
    const target = pageAt(url);
    if (!target) { fail(p.file, `hreflang ${lang} ${url} is not a page in the build`); continue; }
    if (target.htmlLang !== LANGS[lang]) fail(p.file, `hreflang ${lang} ${url} is a page in <html lang="${target.htmlLang}">`);
    if (target === p) continue;
    if (target.canonical[0] !== url) fail(p.file, `hreflang ${lang} ${url} has canonical ${target.canonical[0]}`);
    if (show(target.hreflang) !== show(set)) fail(p.file, `hreflang ${lang} ${url} does not point back the same way: it has ${show(target.hreflang)}`);
  }
}

// 3b. Every post in both languages with its own Chinese card (BLO-76)
const slugOf = url => { try { return decodeURIComponent(new URL(url).pathname).replace(/\/$/, '').split('/').pop(); } catch { return undefined; } };
const cardFile = p => { try { return decodeURIComponent(new URL(p.one('og:image')).pathname).slice(1); } catch { return undefined; } };
const cardHash = rel => rel && fs.existsSync(path.join(ROOT, rel)) ? crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex') : undefined;
const pairs = new Map(); // slug -> { en, zh, complete }
for (const p of pages.filter(isPost)) {
  const zh = p.file.startsWith('zh/');
  const slug = slugOf(p.canonical[0]);
  if (!slug) continue;
  const pair = pairs.get(slug) || { complete: true };
  pairs.set(slug, pair);
  pair[zh ? 'zh' : 'en'] = p;
  const other = zh ? 'en' : 'zh';
  const url = (p.hreflang[other] || [])[0];
  const target = url && pageAt(url);
  if (!target || !isPost(target)) {
    pair.complete = false;
    if (target) fail(p.file, `hreflang ${other} ${url} is not a post: every post needs ${zh ? 'an English' : 'a Chinese'} version`);
    continue; // a missing page is reported under hreflang above
  }
  if (!zh) continue;
  const own = `images/og/zh/${slug}.png`;
  const card = cardFile(p);
  if (card !== own) { pair.complete = false; fail(p.file, `Chinese post uses ${card} as og:image, expected its own Chinese card ${own}`); continue; }
  const hash = cardHash(card);
  if (!hash) { pair.complete = false; continue; } // reported under og:image above
  const enCard = cardFile(target);
  if (enCard && cardHash(enCard) === hash) { pair.complete = false; fail(p.file, `Chinese card ${card} is the same image as the English page's card ${enCard}: render the Chinese card (npm run build)`); }
  for (const q of pages) {
    if (q === p || slugOf(q.canonical[0]) === slug) continue;
    const qCard = cardFile(q);
    if (qCard && qCard !== card && cardHash(qCard) === hash) { pair.complete = false; fail(p.file, `Chinese card ${card} is the same image as ${qCard} (${q.file}): render the Chinese card (npm run build)`); break; }
  }
}
for (const pair of pairs.values()) if (!pair.en || !pair.zh) pair.complete = false;
const complete = [...pairs.values()].filter(pair => pair.complete).length;

// 4. Sitemap and feeds
const read = rel => fs.existsSync(path.join(ROOT, rel)) ? fs.readFileSync(path.join(ROOT, rel), 'utf-8') : null;
const urls = new Map(); // canonical -> pages
for (const p of pages) if (p.canonical[0]) urls.set(p.canonical[0], [...(urls.get(p.canonical[0]) || []), p]);
const sitemap = read('sitemap.xml');
if (sitemap === null) fail('sitemap.xml', 'missing');
else {
  const listed = new Map();
  for (const [, body] of sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = decode((body.match(/<loc>([^<]*)<\/loc>/) || [, ''])[1].trim());
    const alt = {};
    for (const [tag] of body.matchAll(/<xhtml:link\b[^>]*>/g)) (alt[attr(tag, 'hreflang')] ||= []).push(attr(tag, 'href'));
    if (listed.has(loc)) fail('sitemap.xml', `${loc} is listed twice`);
    listed.set(loc, alt);
  }
  for (const [url, ps] of urls) {
    if (!listed.has(url)) { fail('sitemap.xml', `missing ${url} (${ps[0].file})`); continue; }
    if (show(listed.get(url)) !== show(ps[0].hreflang)) fail('sitemap.xml', `${url}: hreflang ${show(listed.get(url))} differs from the page's ${show(ps[0].hreflang)}`);
  }
  for (const loc of listed.keys()) if (!urls.has(loc)) fail('sitemap.xml', `lists ${loc}, which is not a page in the build`);
}
for (const [feed, zh] of [['feed.xml', false], ['zh/feed.xml', true]]) {
  const xml = read(feed);
  if (xml === null) { fail(feed, 'missing'); continue; }
  const items = new Map();
  for (const [, body] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const text = tag => { const m = body.match(new RegExp(`<${tag}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${tag}>`)); return m ? decode(m[1].trim()) : undefined; };
    items.set(text('link'), text('title'));
  }
  const want = [...urls].filter(([, ps]) => isPost(ps[0]) && ps[0].file.startsWith('zh/') === zh);
  for (const [url, ps] of want) {
    if (!items.has(url)) fail(feed, `missing ${url} (${ps[0].file})`);
    else if (items.get(url) !== ps[0].one('og:title')) fail(feed, `${url}: item title ${show(items.get(url))} differs from the page title ${show(ps[0].one('og:title'))}`);
  }
  for (const link of items.keys()) if (!want.some(([url]) => url === link)) fail(feed, `item ${link} is not ${zh ? 'a Chinese' : 'an English'} post in the build`);
}

for (const e of errors) console.error(e);
const posts = pages.filter(isPost);
const enPosts = new Set(posts.filter(p => !p.file.startsWith('zh/')).map(p => p.canonical[0])).size;
const zhPosts = new Set(posts.filter(p => p.file.startsWith('zh/')).map(p => p.canonical[0])).size;
console.log(`\nShare cards and language links: ${pages.length} pages (${urls.size} addresses: ${enPosts} English + ${zhPosts} Chinese posts, ${urls.size - enPosts - zhPosts} other), ${redirects} redirects, sitemap and 2 feeds: ${errors.length ? `${errors.length} problem(s)` : 'all OK'}`);
console.log(`Both languages: ${complete}/${pairs.size} posts have an English and a Chinese page and their own Chinese card`);
if (errors.length) process.exit(1);
