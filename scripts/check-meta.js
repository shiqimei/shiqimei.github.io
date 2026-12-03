// Share-card metadata check: what an Open Graph debugger would read, without running JS.
// Every post (both generated files: posts/slug.html and posts/slug/index.html), the home page, About, Projects and Gists must carry
// meta description, og:title/description/url/type/site_name/locale and twitter:card, with an
// absolute og:url equal to the page's own address. Posts must be og:type=article with
// article:published_time. Every page has a preview image (og:image + twitter:image, summary_large_image):
// a site image must exist in the repo as a PNG of the declared 1200x630 size and stay under 1 MB.
// Pages with a Chinese version (/zh/...) are checked in both languages: og:locale matches the page,
// the other language is og:locale:alternate, and <link rel=canonical> plus hreflang en / zh / x-default
// point to the page itself and its translation.
// Usage: node scripts/check-meta.js [--show slug ...]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import imageSize from 'image-size';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_URL = 'https://shiqimei.github.io';

const decode = s => s.replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// [key, value] pairs of <meta property|name=... content=...> in <head>, in order (keys may repeat)
export function readMeta(html) {
  const head = (html.match(/<head>([\s\S]*?)<\/head>/) || [, ''])[1];
  const out = [];
  for (const [tag] of head.matchAll(/<meta\b[^>]*>/g)) {
    const key = (tag.match(/\b(?:property|name)="([^"]*)"/) || [])[1];
    const content = (tag.match(/\bcontent="([^"]*)"/) || [])[1];
    if (key && content !== undefined) out.push([key, decode(content)]);
  }
  return out;
}

const COMMON = ['description', 'og:title', 'og:description', 'og:url', 'og:type', 'og:site_name', 'og:locale', 'twitter:card'];
const LOCALES = new Set(['en_US', 'zh_CN']);

// <link rel="canonical"> and <link rel="alternate" hreflang> (not the feeds) in <head>
export function readLanguageLinks(html) {
  const head = (html.match(/<head>([\s\S]*?)<\/head>/) || [, ''])[1];
  const canonical = [...head.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map(m => decode(m[1]));
  const hreflang = {};
  for (const m of head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]*)">/g)) {
    (hreflang[m[1]] ||= []).push(decode(m[2]));
  }
  return { canonical, hreflang };
}

// Night reading (BLO-57): the page says it has a dark look (so the browser paints a dark canvas before the CSS,
// no white flash) and gives the phone's address bar a light and a dark colour, each matching the page background.
export const THEME_COLORS = { light: '#faf7f0', dark: '#1b1916' };
export function themeErrors(html) {
  const head = (html.match(/<head>([\s\S]*?)<\/head>/) || [, ''])[1];
  const errors = [];
  const scheme = [...head.matchAll(/<meta name="color-scheme" content="([^"]*)">/g)].map(m => m[1]);
  if (scheme.length !== 1 || scheme[0] !== 'light dark') errors.push(`needs one <meta name="color-scheme" content="light dark"> (found ${scheme.length ? scheme.join(', ') : 'none'})`);
  const colors = [...head.matchAll(/<meta name="theme-color"[^>]*>/g)].map(([tag]) => ({
    content: (tag.match(/\bcontent="([^"]*)"/) || [])[1], media: (tag.match(/\bmedia="([^"]*)"/) || [])[1] }));
  for (const [mode, want] of Object.entries(THEME_COLORS)) {
    const hit = colors.filter(c => c.media === `(prefers-color-scheme: ${mode})`);
    if (hit.length !== 1 || hit[0].content !== want) errors.push(`needs one <meta name="theme-color" content="${want}" media="(prefers-color-scheme: ${mode})">`);
  }
  if (colors.length !== 2) errors.push(`has ${colors.length} theme-color metas, expected 2`);
  return errors;
}

function check(file, expectedUrl, { article, lang = 'en', pair, title, image }) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  const meta = readMeta(html);
  const get = k => meta.filter(([key]) => key === k).map(([, v]) => v);
  const errors = [...themeErrors(html)];
  const required = article ? [...COMMON, 'article:published_time'] : COMMON;
  for (const k of required) {
    const v = get(k);
    if (v.length === 0 || !v[0].trim()) errors.push(`missing ${k}`);
    else if (v.length > 1) errors.push(`${k} appears ${v.length} times`);
  }
  const url = get('og:url')[0];
  if (url && !/^https:\/\/[^/]+\//.test(url)) errors.push(`og:url is not absolute: ${url}`);
  else if (url && url !== expectedUrl) errors.push(`og:url is ${url}, expected ${expectedUrl}`);
  const type = get('og:type')[0];
  if (type && type !== (article ? 'article' : 'website')) errors.push(`og:type is ${type}`);
  const published = get('article:published_time')[0];
  if (published && !/^\d{4}-\d{2}-\d{2}/.test(published)) errors.push(`article:published_time is not ISO 8601: ${published}`);
  const locale = get('og:locale')[0];
  // A post shows its title in the page's language (title_zh on the Chinese page) in <title>, <h1> and the share card
  if (title) {
    const unescape = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const shown = {
      '<title>': (html.match(/<title>([^<]*?) - Shiqi Mei<\/title>/) || [])[1],
      // English titles may wrap a --flag in <span class="keep-whole"> (BLO-47): compare the text
      '<h1>': ((html.match(/<h1 class="post-title">([\s\S]*?)<\/h1>/) || [])[1] || undefined)?.replace(/<[^>]+>/g, ''),
      'og:title': get('og:title')[0],
      'twitter:title': get('twitter:title')[0],
    };
    for (const [k, v] of Object.entries(shown)) if (v === undefined || unescape(v) !== title) errors.push(`${k} is ${JSON.stringify(v && unescape(v))}, expected ${JSON.stringify(title)}`);
  }
  if (image && get('og:image')[0] !== SITE_URL + image) errors.push(`og:image is ${get('og:image')[0]}, expected ${SITE_URL + image}`);
  const wantLocale = lang === 'zh' ? 'zh_CN' : 'en_US';
  if (locale && !LOCALES.has(locale)) errors.push(`og:locale is ${locale}`);
  else if (locale && locale !== wantLocale) errors.push(`og:locale is ${locale}, expected ${wantLocale}`);
  const alternates = get('og:locale:alternate');
  if (pair && JSON.stringify(alternates) !== JSON.stringify([lang === 'zh' ? 'en_US' : 'zh_CN'])) errors.push(`og:locale:alternate is ${JSON.stringify(alternates)}`);
  if (!pair && alternates.length) errors.push(`page without a translation claims og:locale:alternate ${alternates}`);
  const htmlLang = (html.match(/<html lang="([^"]+)"/) || [])[1];
  if (htmlLang !== (lang === 'zh' ? 'zh-CN' : 'en')) errors.push(`<html lang="${htmlLang}"> on a ${lang} page`);
  if (pair) {
    const { canonical, hreflang } = readLanguageLinks(html);
    if (canonical.length !== 1 || canonical[0] !== expectedUrl) errors.push(`canonical is ${JSON.stringify(canonical)}, expected ${expectedUrl}`);
    for (const [h, want] of [['en', pair.en], ['zh', pair.zh], ['x-default', pair.en]]) {
      if (JSON.stringify(hreflang[h] || []) !== JSON.stringify([want])) errors.push(`hreflang ${h} is ${JSON.stringify(hreflang[h] || [])}, expected ${want}`);
    }
    const extra = Object.keys(hreflang).filter(h => !['en', 'zh', 'x-default'].includes(h));
    if (extra.length) errors.push(`unexpected hreflang ${extra}`);
  }
  if (!['summary', 'summary_large_image'].includes(get('twitter:card')[0] || 'summary')) errors.push(`twitter:card is ${get('twitter:card')[0]}`);
  for (const k of ['og:image', 'twitter:image']) for (const v of get(k)) if (!/^https:\/\//.test(v)) errors.push(`${k} is not absolute: ${v}`);
  errors.push(...checkImage(get));
  return { file, meta, errors };
}

const MAX_IMAGE_BYTES = 1024 * 1024;
function checkImage(get) {
  const errors = [];
  const image = get('og:image')[0];
  if (!image) return ['missing og:image'];
  if (get('twitter:image')[0] !== image) errors.push('twitter:image differs from og:image');
  if (get('twitter:card')[0] !== 'summary_large_image') errors.push('page with an image should use twitter:card summary_large_image');
  if (!get('og:image:alt')[0]) errors.push('missing og:image:alt');
  if (!image.startsWith(SITE_URL + '/')) return errors;
  const file = path.join(ROOT, decodeURIComponent(new URL(image).pathname));
  if (!fs.existsSync(file)) return [...errors, `og:image file missing: ${path.relative(ROOT, file)}`];
  const { width, height, type } = imageSize(fs.readFileSync(file));
  if (type !== 'png' || get('og:image:type')[0] !== 'image/png') errors.push(`og:image is ${type}, declared ${get('og:image:type')[0]}`);
  if (String(width) !== get('og:image:width')[0] || String(height) !== get('og:image:height')[0]) {
    errors.push(`og:image is ${width}x${height}, declared ${get('og:image:width')[0]}x${get('og:image:height')[0]}`);
  }
  if (fs.statSync(file).size > MAX_IMAGE_BYTES) errors.push(`og:image is over 1 MB: ${path.relative(ROOT, file)}`);
  return errors;
}

function main() {
  const results = [];
  const pages = [['index.html', '/'], ['about.html', '/about.html'], ['projects.html', '/projects.html'], ['gists.html', '/gists.html']];
  for (const [file, p] of pages) {
    const pair = { en: SITE_URL + p, zh: `${SITE_URL}/zh${p}` };
    results.push(check(file, pair.en, { pair }));
    results.push(check(`zh/${file}`, pair.zh, { lang: 'zh', pair }));
  }

  const postsDir = path.join(ROOT, 'src/posts');
  const slugs = fs.readdirSync(postsDir).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).sort();
  for (const slug of slugs) {
    const { data: fm, content } = matter(fs.readFileSync(path.join(postsDir, `${slug}.md`), 'utf-8'));
    const bilingual = content.includes('<div class="lang-en">') && content.includes('<div class="lang-zh">');
    const pair = bilingual ? { en: `${SITE_URL}/posts/${slug}`, zh: `${SITE_URL}/zh/posts/${slug}` } : null;
    for (const file of [`posts/${slug}.html`, `posts/${slug}/index.html`]) {
      results.push(check(file, `${SITE_URL}/posts/${slug}`, { article: true, pair, title: fm.title }));
    }
    if (!bilingual) continue;
    for (const file of [`zh/posts/${slug}.html`, `zh/posts/${slug}/index.html`]) {
      if (!fs.existsSync(path.join(ROOT, file))) { results.push({ file, meta: [], errors: ['Chinese page missing'] }); continue; }
      results.push(check(file, pair.zh, {
        article: true, lang: 'zh', pair,
        title: fm.title_zh || fm.title,
        // the Chinese card (images/og/zh/) goes with the Chinese title, also on posts with a hand-drawn ogImage
        image: fm.title_zh ? `/images/og/zh/${slug}.png` : fm.ogImage,
      }));
    }
  }

  // The 404 and offline pages (BLO-35, BLO-64) have no share tags, but readers land on them too
  for (const file of ['404.html', 'offline.html']) results.push({ file, meta: [], errors: themeErrors(fs.readFileSync(path.join(ROOT, file), 'utf-8')) });

  const show = process.argv.includes('--show') ? process.argv.slice(process.argv.indexOf('--show') + 1) : [];
  for (const r of results) {
    if (show.some(s => r.file === s || r.file === `posts/${s}.html` || r.file === `zh/posts/${s}.html`)) {
      console.log(`\n${r.file}`);
      for (const [k, v] of r.meta) console.log(`  ${k.padEnd(24)} ${v}`);
    }
  }

  const bad = results.filter(r => r.errors.length);
  for (const r of bad) for (const e of r.errors) console.error(`${r.file}: ${e}`);
  console.log(`\nShare meta: ${results.length - bad.length}/${results.length} pages OK (${slugs.length} posts x 2 files x 2 languages + 4 pages x 2 languages)`);
  if (bad.length) process.exit(1);
}

main();
