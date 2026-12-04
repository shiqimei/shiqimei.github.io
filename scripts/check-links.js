// Link checker for the built site.
//
//   node scripts/check-links.js              internal links, anchors, images/assets (exit 1 on any broken one)
//   node scripts/check-links.js --external   also check external links over HTTP (report only, slow; not for CI)
//
// URLs are resolved the way GitHub Pages serves this repo: /posts/slug -> posts/slug.html,
// /posts/slug/ -> posts/slug/index.html. Pages are checked at every URL they are served at,
// so a relative path that only works without a trailing slash is reported.
// Each language has its own page (/posts/slug and /zh/posts/slug). It fails when a page carries the
// other language's blocks or when a Chinese page links to the English version of a post (and the
// other way round), except for the language switch (links with hreflang).
// It also reports posts whose English or Chinese version is missing (warnings, not failures), and
// checks the previous / next and related links at the end of every post (BLO-23), and the contents list
// of long posts against their headings (BLO-38).
// HTML comments (<!-- ... -->) are skipped: a src or href in a comment is a note, not a link (BLO-28).
//
//   --root DIR   check the site in DIR instead of this repo (used by the tests)
//   --external-posts a,b   with --external, only check external links found on these posts' pages (npm run precheck)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { blankComments } from './html-comments.js';
import { countWords, headingText, needsToc, pairSections, SECTION_LINK_COPY, TOC_COPY, TOC_MIN_SECTIONS, TOC_MIN_WORDS } from './toc.js';

const rootArg = process.argv.indexOf('--root');
const ROOT = rootArg > 0 ? path.resolve(process.argv[rootArg + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_ORIGIN = 'https://shiqimei.github.io';
const SKIP_DIRS = new Set(['.git', 'node_modules', 'src', 'templates', 'scripts', '.claude', '.github']);
const CHECK_EXTERNAL = process.argv.includes('--external');
const postsArg = process.argv.indexOf('--external-posts');
const EXTERNAL_POSTS = postsArg > 0 ? process.argv[postsArg + 1].split(',').filter(Boolean) : null;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out);
    } else out.push(path.relative(ROOT, path.join(dir, e.name)).split(path.sep).join('/'));
  }
  return out;
}

const files = new Set(walk(ROOT));

// Map a URL path ("/posts/x") to the file Pages serves for it, or null.
function resolveFile(urlPath) {
  let p = decodeURIComponent(urlPath).replace(/^\/+/, '');
  if (p === '' || p.endsWith('/')) return files.has(p + 'index.html') ? p + 'index.html' : null;
  if (files.has(p)) return p;
  if (files.has(p + '.html')) return p + '.html';
  if (files.has(p + '/index.html')) return p + '/index.html';
  return null;
}

// URLs each HTML file is served at (used as the base for its relative links).
function servedUrls(file) {
  if (file === 'index.html') return ['/'];
  // GitHub Pages serves 404.html at every missing address, so its links must work from any depth (BLO-35)
  if (file === '404.html') return ['/404.html', '/no/such/page', '/zh/posts/no-such-post/'];
  if (file.endsWith('/index.html')) return ['/' + file.slice(0, -'index.html'.length)];
  if (file.endsWith('.html')) return ['/' + file, '/' + file.slice(0, -5)];
  return ['/' + file];
}

// A page's HTML with its comments blanked out (same length and line numbers, see html-comments.js)
const readPage = file => blankComments(fs.readFileSync(path.join(ROOT, file), 'utf-8'));

const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

const idCache = new Map();
function idsOf(file) {
  if (!idCache.has(file)) {
    const html = readPage(file);
    const ids = new Set();
    for (const m of html.matchAll(/<[a-zA-Z][^>]*?\s(?:id|name)="([^"]+)"/g)) ids.add(decode(m[1]));
    idCache.set(file, ids);
  }
  return idCache.get(file);
}

// Language blocks (<div class="lang-en|lang-zh">) with their character ranges, for posts.
function langRanges(html) {
  const ranges = [];
  const re = /<div class="lang-(en|zh)"[^>]*>|<\/?div\b[^>]*>/g;
  const stack = [];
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

function lineOf(html, idx) {
  return html.slice(0, idx).split('\n').length;
}

const errors = [];
const warnings = [];
const external = new Map(); // url -> [where]

const htmlFiles = [...files].filter(f => f.endsWith('.html'));
const cssFiles = [...files].filter(f => f.endsWith('.css'));

function checkRef(raw, baseUrl, where, langCtx) {
  const ref = decode(raw.trim());
  if (!ref || /^(mailto:|tel:|javascript:|data:|blob:)/i.test(ref)) return;
  if (ref.includes('${') || ref.includes('{{')) return; // JS / template placeholders
  let url;
  try { url = new URL(ref, SITE_ORIGIN + baseUrl); } catch { errors.push(`${where}: unparsable URL ${ref}`); return; }
  if (url.origin !== SITE_ORIGIN) {
    if (/^https?:$/.test(url.protocol)) {
      const key = url.href.replace(/#.*$/, '');
      if (!external.has(key)) external.set(key, []);
      external.get(key).push(where);
    }
    return;
  }
  const target = resolveFile(url.pathname);
  if (!target) { errors.push(`${where}: broken link ${ref} (-> ${url.pathname})`); return; }
  if (url.hash && url.hash.length > 1 && target.endsWith('.html')) {
    const id = decodeURIComponent(url.hash.slice(1));
    if (!idsOf(target).has(id)) errors.push(`${where}: missing anchor ${ref} (no id="${id}" in ${target})`);
  }
  const lang = url.searchParams.get('lang');
  if (lang && lang !== 'en' && lang !== 'zh') errors.push(`${where}: unknown ?lang=${lang} in ${ref}`);
  if (lang && langCtx && lang !== langCtx) errors.push(`${where}: link inside the ${langCtx} version switches to ?lang=${lang}: ${ref}`);
  // Old ?lang= addresses still work: the post's <head> sends ?lang=zh to /zh/posts/slug
  if (lang && target.startsWith('posts/')) {
    const langFile = lang === 'zh' ? 'zh/' + target : target;
    const html = files.has(langFile) ? readPage(langFile) : '';
    if (!html.includes(`class="lang-${lang}"`)) errors.push(`${where}: ${ref} asks for ?lang=${lang} but ${langFile} has no ${lang} version`);
  }
  return target;
}

const pageLang = file => (file.startsWith('zh/') ? 'zh' : 'en');
const isPost = file => /^(zh\/)?posts\//.test(file);

for (const file of htmlFiles) {
  const html = readPage(file);
  const ranges = isPost(file) ? langRanges(html) : [];
  const langAt = idx => (ranges.find(r => idx >= r.start && idx < r.end) || {}).lang;
  const own = pageLang(file);
  for (const r of ranges) {
    if (r.lang !== own) errors.push(`${file}:${lineOf(html, r.start)}: ${own === 'zh' ? 'Chinese' : 'English'} page carries a lang-${r.lang} block`);
  }
  for (const base of servedUrls(file)) {
    for (const tag of html.matchAll(/<(?:a|link|img|script|source|video|audio|iframe|track)\b[^>]*>/gi)) {
      for (const m of tag[0].matchAll(/\s(href|src|srcset|poster)="([^"]*)"/gi)) {
        const where = `${base} (${file}:${lineOf(html, tag.index)})`;
        const values = m[1].toLowerCase() === 'srcset' ? m[2].split(',').map(s => s.trim().split(/\s+/)[0]) : [m[2]];
        for (const v of values) {
          // A bare #fragment stays in this document wherever it is served (the 404 page's skip link to #main, BLO-60)
          if (/^#./.test(v)) {
            const id = decodeURIComponent(decode(v).slice(1));
            if (!idsOf(file).has(id)) errors.push(`${where}: missing anchor ${v} (no id="${id}" in ${file})`);
            continue;
          }
          const target = checkRef(v, base, where, langAt(tag.index) || (isPost(file) ? own : undefined));
          // A link on a page should stay in the page's language when the target has that version
          // (the language switch and <link rel=alternate> carry hreflang and are meant to cross over)
          if (!target || !/^<a\b/i.test(tag[0]) || /\shreflang=/.test(tag[0]) || m[1].toLowerCase() !== 'href') continue;
          if (own === 'zh' && /^posts\//.test(target) && files.has('zh/' + target)) errors.push(`${where}: Chinese page links to the English version: ${v}`);
          if (own === 'en' && /^zh\/posts\//.test(target)) errors.push(`${where}: English page links to the Chinese version: ${v}`);
        }
      }
    }
  }
}

// 404.html swaps its links to the Chinese ones (data-zh-href) on /zh/ addresses: those must exist too (BLO-35)
if (files.has('404.html')) {
  const html = readPage('404.html');
  for (const m of html.matchAll(/\sdata-zh-href="([^"]*)"/g)) {
    if (!m[1].startsWith('/')) errors.push(`404.html:${lineOf(html, m.index)}: data-zh-href must be root-absolute: ${m[1]}`);
    else checkRef(m[1], '/404.html', `404.html:${lineOf(html, m.index)} (Chinese link)`, 'zh');
  }
  if (!/<meta name="robots" content="noindex">/.test(html)) errors.push('404.html: no <meta name="robots" content="noindex">');
}

for (const file of cssFiles) {
  const css = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
    if (m[1].startsWith('#')) continue;
    checkRef(m[1], '/' + file, `/${file}:${lineOf(css, m.index)}`);
  }
}

// Generated indexes: search palette (root-relative), sitemap, llms.txt, RSS feeds.
if (files.has('search-index.json')) {
  for (const item of JSON.parse(fs.readFileSync(path.join(ROOT, 'search-index.json'), 'utf-8'))) {
    checkRef(item.url, '/', `search-index.json (${item.title})`);
    if (item.zhUrl) checkRef(item.zhUrl, '/', `search-index.json (${item.zhTitle || item.title}, zh)`);
  }
  // Post text for the palette (BLO-22): one entry per post and language, keyed by the index url
  const posts = JSON.parse(fs.readFileSync(path.join(ROOT, 'search-index.json'), 'utf-8')).filter(i => i.type === 'post');
  for (const lang of ['en', 'zh']) {
    const f = `search-body-${lang}.json`;
    if (!files.has(f)) { errors.push(`${f}: missing`); continue; }
    const body = JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf-8'));
    for (const key of Object.keys(body)) {
      if (!posts.some(p => p.url === key)) errors.push(`${f}: ${key} is not a post in search-index.json`);
      else if (typeof body[key] !== 'string' || body[key].length < 200) errors.push(`${f}: ${key} has (almost) no text`);
    }
    for (const p of posts) {
      if ((lang === 'en' || p.zhUrl) && !(p.url in body)) errors.push(`${f}: no text for ${p.url}`);
    }
  }
}
for (const f of ['sitemap.xml', 'llms.txt', 'feed.xml', 'zh/feed.xml']) {
  if (!files.has(f)) continue;
  const text = fs.readFileSync(path.join(ROOT, f), 'utf-8');
  for (const m of text.matchAll(/https:\/\/shiqimei\.github\.io[^\s<)"]*/g)) checkRef(m[0], '/', f);
}

// Bilingual posts: both versions present (English page + /zh/ page) and paired.
const CJK = /[一-鿿]/g;
for (const file of htmlFiles.filter(f => /^posts\/[^/]+\.html$/.test(f))) {
  const enHtml = readPage(file);
  if (/<meta http-equiv="refresh"/i.test(enHtml)) continue; // redirect stub for a moved post
  const zhFile = 'zh/' + file;
  const zhHtml = files.has(zhFile) ? readPage(zhFile) : '';
  const en = langRanges(enHtml).filter(r => r.lang === 'en').map(r => ({ ...r, html: enHtml }));
  const zh = langRanges(zhHtml).filter(r => r.lang === 'zh').map(r => ({ ...r, html: zhHtml }));
  const html = enHtml;
  const text = r => r.html.slice(r.start, r.end).replace(/<pre[\s\S]*?<\/pre>/g, '').replace(/<[^>]+>/g, '').trim();
  if (!en.length && !zh.length) { warnings.push(`${file}: no language blocks (single-language post, no toggle)`); continue; }
  if (!en.length) warnings.push(`${file}: Chinese only, no English version`);
  if (!zh.length) warnings.push(`${file}: English only, no Chinese version`);
  if (en.length && zh.length && en.length !== zh.length) warnings.push(`${file}: ${en.length} English blocks but ${zh.length} Chinese blocks`);
  for (const r of en) {
    const t = text(r);
    if (!t) warnings.push(`${file}:${lineOf(html, r.start)}: empty English block`);
    else if ((t.match(CJK) || []).length > t.length * 0.2) warnings.push(`${file}:${lineOf(html, r.start)}: English block is mostly Chinese`);
  }
  for (const r of zh) {
    const t = text(r);
    if (!t) warnings.push(`${zhFile}:${lineOf(zhHtml, r.start)}: empty Chinese block`);
    else if ((t.match(CJK) || []).length < Math.min(20, t.length * 0.05)) warnings.push(`${zhFile}:${lineOf(zhHtml, r.start)}: Chinese block has almost no Chinese`);
  }
}

// Language switch and site chrome (BLO-21). The home, About and Projects pages and every bilingual
// post carry the switch in both languages: two links, English and 中文, to the page's two addresses,
// with aria-current on the page's own language. /zh/ pages have the Chinese nav and footer and no
// English nav label, and dates in the Chinese format; English pages keep the English ones.
const SWITCH_PAGES = [['index.html', '/', '/zh/'], ['about.html', '/about.html', '/zh/about.html'], ['projects.html', '/projects.html', '/zh/projects.html']];
// Every post has both pages (BLO-76): an English post with no /zh/ page, or a /zh/ post with no English page, fails
// ("page missing") instead of being left out. Redirect stubs of moved posts (meta refresh) have no Chinese page.
const isRedirect = file => /<meta http-equiv="refresh"/i.test(readPage(file));
const postPages = htmlFiles.filter(f => /^(zh\/)?posts\/[^/]+\.html$/.test(f) && !isRedirect(f)).map(f => f.replace(/^zh\//, ''));
for (const file of [...new Set(postPages)].sort()) {
  SWITCH_PAGES.push([file, '/' + file.replace(/\.html$/, ''), '/zh/' + file.replace(/\.html$/, '')]);
}
const NAV = { en: ['Writing', 'Gists', 'Projects', 'About'], zh: ['文章', '小记', '项目', '关于'] };
const DATE = { en: /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/, zh: /^\d{4} 年 \d{1,2} 月 \d{1,2} 日$/ };
const FOOTER = { en: '&copy; 2026 Shiqi Mei', zh: '&copy; 2026 世祺' };
for (const [enFile, enHref, zhHref] of SWITCH_PAGES) {
  for (const [file, lang] of [[enFile, 'en'], ['zh/' + enFile, 'zh']]) {
    if (!files.has(file)) { errors.push(`${file}: page missing`); continue; }
    const html = readPage(file);
    const sw = html.match(/<div class="lang-toggle[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    if (!sw) { errors.push(`${file}: no language switch`); continue; }
    const links = [...sw[1].matchAll(/<a\b([^>]*)>([^<]*)<\/a>/g)].map(m => ({
      href: (m[1].match(/\shref="([^"]*)"/) || [])[1], current: /aria-current="page"/.test(m[1]), label: m[2],
    }));
    const want = [{ href: enHref, current: lang === 'en', label: 'English' }, { href: zhHref, current: lang === 'zh', label: '中文' }];
    if (JSON.stringify(links) !== JSON.stringify(want)) errors.push(`${file}: language switch is ${JSON.stringify(links)}, expected ${JSON.stringify(want)}`);
  }
}
for (const file of htmlFiles) {
  const html = readPage(file);
  const nav = html.match(/<nav class="site-nav">([\s\S]*?)<\/nav>/);
  if (!nav) continue; // redirect stubs
  const lang = pageLang(file);
  const labels = [...nav[1].matchAll(/class="nav-link[^"]*">([^<]*)</g)].map(m => m[1]);
  if (JSON.stringify(labels) !== JSON.stringify(NAV[lang])) errors.push(`${file}: nav labels ${labels.join(' / ')}, expected ${NAV[lang].join(' / ')}`);
  const footer = (html.match(/<footer class="site-footer">\s*<p>([\s\S]*?)<\/p>/) || [])[1];
  if (footer !== FOOTER[lang]) errors.push(`${file}: footer "${footer}", expected "${FOOTER[lang]}"`);
  // Dates on the post page and home cards: "Jan 13, 2026" in English, "2026 年 1 月 13 日" in Chinese
  const dates = [...html.matchAll(/<p class="post-meta"><span><span class="post-meta-items"><time datetime="[^"]*">([^<]*)<\/time>|<time class="post-card-date">([^<]*)<\/time>/g)].map(m => m[1] ?? m[2]);
  for (const d of dates) if (!DATE[lang].test(d)) errors.push(`${file}: date "${d}" is not in the ${lang === 'zh' ? 'Chinese' : 'English'} format`);
}

// Reading on (BLO-23): every post page ends with previous / next and related posts.
// Checked against the built pages only: date from the page's JSON-LD, titles from the targets' <h1>.
//  - previous / next form one chain per language through every post page of that language, oldest
//    first (no going back in date), with the right labels and each link showing the target's title
//  - 2-3 related posts, all different, none the page itself or its previous / next
//  - every link stays in the page's language (the link checks above also resolve each href)
//  - (BLO-42) the block ends with one subscribe link to the page language's feed, in that language,
//    and the page's <head> offers that feed first for feed-reader autodiscovery
const READ_NEXT = {
  en: { label: 'More posts', prev: 'Previous', next: 'Next', related: 'Related posts', prefix: '/posts/',
    feed: '/feed.xml', subscribe: 'Subscribe via RSS' },
  zh: { label: '更多文章', prev: '上一篇', next: '下一篇', related: '相关文章', prefix: '/zh/posts/',
    feed: '/zh/feed.xml', subscribe: '用 RSS 订阅' },
};
const FEED_HREFLANG = { en: 'en', zh: 'zh' };
// The <head> links carry the full address (BLO-72): Lighthouse's hreflang audit rejects a relative href
const headFeed = lang => SITE_ORIGIN + READ_NEXT[lang].feed;
function checkSubscribe(html, block, lang, where) {
  const t = READ_NEXT[lang];
  const subs = [...block.matchAll(/<p class="read-next-subscribe">([\s\S]*?)<\/p>/g)];
  if (subs.length !== 1) { errors.push(`${where}: ${subs.length} subscribe lines, expected 1 (<p class="read-next-subscribe"> linking ${t.feed})`); return; }
  if (!/<\/ul>\s*<p class="read-next-subscribe">[\s\S]*?<\/p>\s*$/.test(block)) errors.push(`${where}: subscribe line is not the last thing after the related posts`);
  const links = [...subs[0][1].matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)];
  if (links.length !== 1) { errors.push(`${where}: subscribe line has ${links.length} links, expected 1 to ${t.feed}`); return; }
  const attr = name => (links[0][1].match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1];
  if (attr('href') !== t.feed) errors.push(`${where}: subscribe link goes to "${attr('href')}", expected the ${lang} feed ${t.feed}`);
  if (attr('type') !== 'application/rss+xml') errors.push(`${where}: subscribe link has type="${attr('type')}", expected application/rss+xml`);
  if (stripTags(links[0][2]) !== t.subscribe) errors.push(`${where}: subscribe link text "${stripTags(links[0][2])}", expected "${t.subscribe}"`);
  const feeds = [...(html.match(/<head>[\s\S]*?<\/head>/) || [''])[0].matchAll(/<link rel="alternate" type="application\/rss\+xml"([^>]*)>/g)]
    .map(m => ({ href: (m[1].match(/\bhref="([^"]*)"/) || [])[1], hreflang: (m[1].match(/\bhreflang="([^"]*)"/) || [])[1] }));
  const own = feeds.find(f => f.href === headFeed(lang));
  if (!own) errors.push(`${where}: <head> has no RSS autodiscovery link to ${headFeed(lang)}`);
  else {
    if (own.hreflang !== FEED_HREFLANG[lang]) errors.push(`${where}: <head> feed ${headFeed(lang)} has hreflang="${own.hreflang}", expected "${FEED_HREFLANG[lang]}"`);
    if (feeds[0] !== own) errors.push(`${where}: <head> lists ${feeds[0].href} before ${headFeed(lang)}; feed readers offer the first, so the page's own language goes first`);
  }
}
// hreflang alternates in <head> (BLO-72): every <link hreflang> of every page (language versions and RSS feeds) gives a
// full https:// address. Lighthouse's SEO audit "Document has a valid hreflang" fails a relative href such as /feed.xml
// (all posts scored 92 for it), and search engines read these links the same way.
for (const file of htmlFiles) {
  const head = (readPage(file).match(/<head\b[^>]*>([\s\S]*?)<\/head>/i) || [])[1] || '';
  for (const m of head.matchAll(/<link\b[^>]*\bhreflang=[^>]*>/gi)) {
    const href = (m[0].match(/\bhref="([^"]*)"/i) || [])[1];
    if (!/^https:\/\/[^/]/.test(href || '')) errors.push(`${file}: <head> ${m[0]} has a relative or missing href; hreflang links need the full address (${SITE_ORIGIN}/...)`);
  }
}
const stripTags = s => s.replace(/<[^>]+>/g, '').replace(/&larr;|&rarr;|←|→/g, '').trim();
for (const lang of ['en', 'zh']) {
  const t = READ_NEXT[lang];
  const pages = new Map();
  for (const file of htmlFiles.filter(f => (lang === 'zh' ? /^zh\/posts\/[^/]+\.html$/ : /^posts\/[^/]+\.html$/).test(f))) {
    const html = readPage(file);
    if (/<meta http-equiv="refresh"/i.test(html)) continue; // redirect stub
    const slug = path.basename(file, '.html');
    const h1 = stripTags((html.match(/<h1 class="post-title">([\s\S]*?)<\/h1>/) || [, ''])[1]);
    const date = (html.match(/"datePublished":\s*"([^"]+)"/) || [])[1];
    const block = html.match(/<section class="read-next" aria-label="([^"]*)">([\s\S]*?)<\/section>/);
    const where = `${file}: reading links`;
    if (!block) { errors.push(`${where}: missing (no <section class="read-next">)`); continue; }
    if (html.indexOf(block[0]) < html.indexOf('</article>') || html.indexOf(block[0]) > html.indexOf('<footer')) errors.push(`${where}: not between the article and the footer`);
    if (block[1] !== t.label) errors.push(`${where}: labelled "${block[1]}", expected "${t.label}"`);
    const pager = {};
    for (const m of block[2].matchAll(/<a class="read-next-link (prev|next)" href="([^"]*)" rel="(\w+)">\s*<span class="read-next-label">([\s\S]*?)<\/span>\s*<span class="read-next-title">([\s\S]*?)<\/span>\s*<\/a>/g)) {
      if (m[3] !== m[1]) errors.push(`${where}: ${m[1]} link has rel="${m[3]}"`);
      if (stripTags(m[4]) !== t[m[1]]) errors.push(`${where}: ${m[1]} label "${stripTags(m[4])}", expected "${t[m[1]]}"`);
      pager[m[1]] = { href: m[2], title: stripTags(m[5]).trim() }; // English titles may hold <span class="keep-whole"> (BLO-47)
    }
    const heading = (block[2].match(/<h2 class="read-next-heading">([^<]*)<\/h2>/) || [])[1];
    if (heading !== t.related) errors.push(`${where}: related heading "${heading}", expected "${t.related}"`);
    const related = [...block[2].matchAll(/<li><a href="([^"]*)">([\s\S]*?)<\/a> <time class="read-next-date" datetime="([^"]*)">([^<]*)<\/time><\/li>/g)]
      .map(m => ({ href: m[1], title: stripTags(m[2]), datetime: m[3], shown: m[4] }));
    const liCount = (block[2].match(/<li>/g) || []).length;
    if (liCount !== related.length) errors.push(`${where}: ${liCount - related.length} related item(s) not in the expected form`);
    checkSubscribe(html, block[2], lang, where);
    pages.set(slug, { file, h1, date, pager, related });
  }
  const slugOf = href => (href.startsWith(t.prefix) ? href.slice(t.prefix.length).replace(/(\.html|\/)$/, '') : null);
  let heads = 0;
  for (const [slug, p] of pages) {
    const where = `${p.file}: reading links`;
    for (const [dir, back] of [['prev', 'next'], ['next', 'prev']]) {
      const link = p.pager[dir];
      if (!link) continue;
      const target = pages.get(slugOf(link.href));
      if (!target) { errors.push(`${where}: ${dir} ${link.href} is not a ${lang} post page`); continue; }
      if (link.title !== target.h1 && stripTags(link.title) !== target.h1) errors.push(`${where}: ${dir} shows "${link.title}", the page's title is "${target.h1}"`);
      if (slugOf(target.pager[back]?.href || '') !== slug) errors.push(`${where}: ${dir} goes to ${link.href}, whose ${back} does not come back here`);
      if (dir === 'prev' ? target.date > p.date : target.date < p.date) errors.push(`${where}: ${dir} ${link.href} (${target.date}) is out of date order (${p.date})`);
    }
    if (!p.pager.prev) heads++;
    if (p.related.length < 2 || p.related.length > 3) errors.push(`${where}: ${p.related.length} related posts, expected 2-3`);
    const seen = new Set([slug, slugOf(p.pager.prev?.href || ''), slugOf(p.pager.next?.href || '')]);
    for (const r of p.related) {
      const rs = slugOf(r.href);
      const target = pages.get(rs);
      if (!target) { errors.push(`${where}: related ${r.href} is not a ${lang} post page`); continue; }
      if (seen.has(rs)) errors.push(`${where}: related ${r.href} repeats this page, previous / next or another related post`);
      seen.add(rs);
      if (stripTags(r.title) !== target.h1) errors.push(`${where}: related shows "${r.title}", the page's title is "${target.h1}"`);
      if (!target.date?.startsWith(r.datetime)) errors.push(`${where}: related ${r.href} datetime ${r.datetime}, post date ${target.date}`);
      if (!DATE[lang].test(r.shown)) errors.push(`${where}: related date "${r.shown}" is not in the ${lang === 'zh' ? 'Chinese' : 'English'} format`);
    }
  }
  // One chain: exactly one first post, and walking "next" from it visits every page once
  if (pages.size && heads !== 1) errors.push(`${lang} reading links: ${heads} posts have no previous link, expected 1 (the oldest)`);
  const first = [...pages].find(([, p]) => !p.pager.prev);
  const visited = new Set();
  for (let s = first?.[0]; s && !visited.has(s); s = slugOf(pages.get(s)?.pager.next?.href || '')) visited.add(s);
  if (pages.size && visited.size !== pages.size) errors.push(`${lang} reading links: previous / next chain reaches ${visited.size} of ${pages.size} posts`);
}

// Contents list (BLO-38, scripts/toc.js). On every post page: each h2 / h3 in the article has an id, no id is
// used twice on the page, and a post has a list exactly when its English page reaches the threshold (then on both
// language pages). The list links every heading, in page order, with the heading's own text; each of its
// #anchors is also resolved by the link checks above, so a list entry pointing at a missing id fails twice.
const tocDecision = new Map(); // slug -> list wanted, from the English page
const sectionPages = new Map(); // slug -> { en, zh: { file, where, headings, pairsSeen } }, for the section pairs below
for (const file of htmlFiles.filter(f => /^(zh\/)?posts\/[^/]+\.html$/.test(f)).sort((a, b) => a.startsWith('zh/') - b.startsWith('zh/'))) {
  const html = readPage(file);
  if (/<meta http-equiv="refresh"/i.test(html)) continue;
  const start = html.indexOf('<div class="post-content">');
  const end = html.indexOf('</article>', start);
  if (start < 0 || end < 0) continue;
  const slug = file.replace(/^(zh\/)?posts\/|\.html$/g, '');
  const region = html.slice(start, end);
  const tocMatch = region.match(/<nav class="toc"[^>]*>[\s\S]*?<\/nav>/);
  const article = region.replace(/<nav class="toc"[^>]*>[\s\S]*?<\/nav>/, '');
  const where = `${file}:${lineOf(html, start)}`;
  const headings = [...article.matchAll(/<h([23])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g)].map(m => ({
    id: decode((m[2] || '').match(/\sid="([^"]*)"/)?.[1] || ''), text: headingText(m[3]),
  }));
  for (const h of headings) if (!h.id) errors.push(`${where}: heading "${h.text}" has no id`);
  const ids = [...html.matchAll(/<[a-zA-Z][^>]*?\sid="([^"]+)"/g)].map(m => decode(m[1]));
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) errors.push(`${file}: id="${id}" is used more than once`);
  const own = !file.startsWith('zh/');
  const pairsSeen = checkSectionLinks(file, where, html, article, headings, own ? 'en' : 'zh');
  if (!sectionPages.has(slug)) sectionPages.set(slug, {});
  const levels = [...article.matchAll(/<h([23])(\s[^>]*)?>/g)].map(m => Number(m[1]));
  sectionPages.get(slug)[own ? 'en' : 'zh'] = { file, where, headings: headings.map((h, i) => ({ ...h, level: levels[i] })), pairsSeen };
  if (own) tocDecision.set(slug, needsToc(headings, countWords(article)));
  const wanted = tocDecision.get(slug);
  if (wanted === undefined) continue;
  if (wanted && !tocMatch) errors.push(`${where}: long post (${TOC_MIN_SECTIONS}+ headings, ${TOC_MIN_WORDS}+ words on the English page) has no contents list`);
  if (!wanted && tocMatch) errors.push(`${where}: contents list on a post under the threshold (${TOC_MIN_SECTIONS}+ headings, ${TOC_MIN_WORDS}+ words on the English page)`);
  if (!tocMatch) continue;
  if (!/^<nav class="toc"/.test(region.replace(/^<div class="post-content">\s*/, ''))) errors.push(`${where}: contents list is not at the top of the article`);
  const label = TOC_COPY[own ? 'en' : 'zh'].label;
  if (!tocMatch[0].includes(`aria-label="${label}"`) || !new RegExp(`<summary><span class="toc-label">${label}</span>`).test(tocMatch[0])) {
    errors.push(`${where}: contents list is not labelled "${label}"`);
  }
  if (/<details[^>]*\sopen/.test(tocMatch[0])) errors.push(`${where}: contents list starts open`);
  const entries = [...tocMatch[0].matchAll(/<a href="#([^"]*)">([\s\S]*?)<\/a>/g)].map(m => ({ id: decode(m[1]), text: headingText(m[2]) }));
  const got = JSON.stringify(entries);
  const want = JSON.stringify(headings);
  if (got !== want) {
    const i = entries.findIndex((e, k) => JSON.stringify(e) !== JSON.stringify(headings[k]));
    const at = i < 0 ? Math.min(entries.length, headings.length) : i;
    errors.push(`${where}: contents list entry ${at + 1} is ${JSON.stringify(entries[at] || null)}, the article's heading ${at + 1} is ${JSON.stringify(headings[at] || null)}`);
  }
}

// Section links (BLO-49, scripts/toc.js addSectionLinks): every h2 / h3 of a post sits in a div.section-heading
// followed by exactly one a.section-link to its own id, named in the page's language; no section link points
// anywhere else (a missing anchor, another heading); a page with them loads js/section-link.js.
function checkSectionLinks(file, where, html, article, headings, lang) {
  const t = SECTION_LINK_COPY[lang];
  const wrapped = [...article.matchAll(/<div class="section-heading section-h([23])"><h\1(\s[^>]*)?>([\s\S]*?)<\/h\1><a class="section-link" href="#([^"]*)"([^>]*)>/g)]
    .map(m => ({ id: decode((m[2] || '').match(/\sid="([^"]*)"/)?.[1] || ''), text: headingText(m[3]), href: decode(m[4]), attrs: m[5] }));
  const byId = new Map(wrapped.map(w => [w.id, w]));
  const headingIds = new Set(headings.map(h => h.id));
  for (const h of headings) {
    if (h.id && !byId.has(h.id)) errors.push(`${where}: heading "${h.text}" has no section link (div.section-heading + a.section-link right after it)`);
  }
  const pairsSeen = new Map(); // heading id -> its link's data-pair (undefined when it has none)
  for (const w of wrapped) {
    const pair = w.attrs.match(/\sdata-pair="([^"]*)"/)?.[1];
    pairsSeen.set(w.id, pair === undefined ? undefined : decode(pair));
    if (w.href !== w.id) {
      errors.push(`${where}: section link of heading "${w.text}" points to #${w.href}${headingIds.has(w.href) ? ' (another heading)' : ' (no such heading)'}, not its own id #${w.id}`);
    }
    const label = (w.attrs.match(/\saria-label="([^"]*)"/) || [])[1];
    if (decode(label || '') !== t.label(w.text)) errors.push(`${where}: section link of heading "${w.text}" is named ${JSON.stringify(label ? decode(label) : null)}, expected ${JSON.stringify(t.label(w.text))}`);
  }
  const links = [...article.matchAll(/<a class="section-link" href="#([^"]*)"/g)].map(m => decode(m[1]));
  if (links.length !== wrapped.length) errors.push(`${where}: ${links.length - wrapped.length} section link(s) outside a div.section-heading right after their heading`);
  for (const id of links) if (!headingIds.has(id)) errors.push(`${where}: section link points to #${id}, which is not a heading on this page`);
  if (links.length && !html.includes('<script src="/js/section-link.js" defer></script>')) errors.push(`${file}: has section links but does not load /js/section-link.js`);
  return pairsSeen;
}

// Same section in the other language (BLO-54, scripts/toc.js pairSections). The two pages of a bilingual post
// must have the same h2 / h3 sequence (apart from UNPAIRED_SECTIONS), and every section link must carry
// data-pair: the counterpart's id, which must be a heading on the other page. That is what the language
// switch uses (js/section-link.js); without it the switch goes to the top of the other page.
for (const [slug, pages] of sectionPages) {
  if (!pages.en || !pages.zh) continue;
  const pairs = pairSections(slug, { en: pages.en.headings, zh: pages.zh.headings });
  for (const p of pairs.problems) errors.push(`${pages.en.file} / ${pages.zh.file}: ${p}`);
  if (pairs.problems.length) continue;
  for (const lang of ['en', 'zh']) {
    const { where, headings, pairsSeen } = pages[lang];
    const otherIds = new Set(pages[lang === 'en' ? 'zh' : 'en'].headings.map(h => h.id));
    for (const h of headings) {
      if (!pairsSeen.has(h.id)) continue; // no section link: reported above
      const got = pairsSeen.get(h.id);
      const want = pairs[lang].get(h.id);
      if (got === undefined) errors.push(`${where}: section link of heading "${h.text}" has no data-pair (its section on the other language page)`);
      else if (got && !otherIds.has(got)) errors.push(`${where}: section link of heading "${h.text}" pairs with #${got}, which is not a heading on the other language page`);
      else if (got !== want) errors.push(`${where}: section link of heading "${h.text}" pairs with ${got ? `#${got}` : 'the top'}, expected ${want ? `#${want}` : 'the top'}`);
    }
  }
}

function report() {
  for (const w of warnings) console.log(`warning: ${w}`);
  const uniq = [...new Set(errors)];
  for (const e of uniq) console.log(`error: ${e}`);
  console.log(`\nChecked ${htmlFiles.length} HTML files: ${uniq.length} broken internal link(s), ${warnings.length} warning(s).`);
  return uniq.length;
}

// --- external links (report only) ---
function curl(url, method) {
  const args = ['-s', '-o', '/dev/null', '-w', '%{http_code} %{url_effective}', '-L', '--max-redirs', '8',
    '--connect-timeout', '10', '--max-time', '25', '-A', 'Mozilla/5.0 (compatible; link-check)'];
  if (method === 'HEAD') args.push('-I');
  args.push(url);
  return new Promise(res => execFile('curl', args, (err, stdout) => {
    const [code, eff] = (stdout || '').split(' ');
    res({ code: Number(code) || 0, eff, err: err ? (err.code === 28 ? 'timeout' : `curl exit ${err.code}`) : null });
  }));
}

async function checkOne(url) {
  let r = await curl(url, 'HEAD');
  if (r.code === 0 || r.code >= 400) r = await curl(url, 'GET'); // many servers reject HEAD
  if (r.code === 0 || r.code === 429 || r.code >= 500) { // transient: retry once after a pause
    await new Promise(s => setTimeout(s, 5000));
    r = await curl(url, 'GET');
  }
  return r;
}

async function checkExternal() {
  if (EXTERNAL_POSTS) {
    // Keep only URLs linked from these posts' pages (English and Chinese, every served copy)
    const onPost = where => EXTERNAL_POSTS.some(slug => new RegExp(`\\((zh/)?posts/${slug}(\\.html|/index\\.html):`).test(where));
    for (const [url, wheres] of [...external]) if (!wheres.some(onPost)) external.delete(url);
  }
  const byHost = new Map();
  for (const u of external.keys()) {
    const h = new URL(u).host;
    if (!byHost.has(h)) byHost.set(h, []);
    byHost.get(h).push(u);
  }
  const results = [];
  const hosts = [...byHost.entries()];
  let next = 0;
  async function worker() { // one request at a time per host, 1s apart; 6 hosts in parallel
    while (next < hosts.length) {
      const [, urls] = hosts[next++];
      for (const u of urls) {
        results.push({ url: u, ...(await checkOne(u)) });
        await new Promise(s => setTimeout(s, 1000));
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  results.sort((a, b) => a.url.localeCompare(b.url));
  const bad = results.filter(r => r.code === 0 || r.code >= 400);
  console.log(`\nExternal: ${results.length} URLs, ${bad.length} failing`);
  for (const r of bad) {
    console.log(`external ${r.code || r.err}: ${r.url}`);
    for (const w of [...new Set(external.get(r.url).map(x => x.replace(/^\S+ \(|\)$/g, '').replace(/:\d+$/, '')))]) console.log(`    in ${w}`);
  }
  if (process.argv.includes('--json')) fs.writeFileSync(process.argv[process.argv.indexOf('--json') + 1], JSON.stringify({ results, where: Object.fromEntries(external) }, null, 2));
}

const broken = report();
if (CHECK_EXTERNAL) await checkExternal();
process.exit(broken ? 1 : 0);
