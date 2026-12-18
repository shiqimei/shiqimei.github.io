import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { marked } from 'marked';
import { createHighlighter, bundledLanguages } from 'shiki';
import imageSize from 'image-size';
import { CARD_TINTS, CARD_DOODLES } from './sketch-art.js';
import { COMMENT } from './html-comments.js';
import { isPhoto, photoFormats, srcsetEntries } from './photos.js';
import { TOPICS, TOPIC_UI, topicName } from './topics.js';
import { fitSentences } from './share-text.js';
import { secureSite } from './security.js';
import { OFFLINE_PAGE, PAGES_CACHE, offlineArt, registerOnPages, writeServiceWorker } from './offline.js';
import { writeHomeCss, writePostCss } from './home-css.js';
import { addHeadingIds, addSectionLinks, countWords, needsToc, pairSections, tocBlock } from './toc.js';
import { readingMinutes, readingLabel, updatedLabel, updatedFor } from './reading-time.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.join(__dirname, '..');

const SITE_URL = 'https://shiqimei.github.io';
const SITE_TITLE = 'Shiqi Mei';
const SITE_DESCRIPTION = 'notes on software, systems, and tools';

// Share preview image (og:image / twitter:image), drawn by scripts/og-images.js:
//   'per-post'  each post gets images/og/<slug>.png (its title + byline)
//   'site'      every post shares images/og/site.png
// The home page and gists always use site.png; a post's own `ogImage` front matter wins in both styles.
const OG_IMAGE_STYLE = 'per-post';
const SITE_OG_IMAGE = '/images/og/site.png';
// The same card in Chinese (Chinese hero line), for the /zh/ copies of home, About, Projects and Gists
const SITE_OG_IMAGE_ZH = '/images/og/zh/site.png';
// The Chinese page of a post with a title_zh always gets its own card with the Chinese title (images/og/zh/<slug>.png),
// even when the post has a hand-drawn ogImage: those are drawn in English and stay on the English page
const postOgImage = (post, lang = 'en') => {
  if (lang === 'zh' && post.titleZh && OG_IMAGE_STYLE === 'per-post') return `/images/og/zh/${post.slug}.png`;
  return post.ogImage || (OG_IMAGE_STYLE === 'per-post' ? `/images/og/${post.slug}.png` : SITE_OG_IMAGE);
};
// Title shown on a post's page, feed item and card in that language: the Chinese page uses title_zh when the post has one
const postTitle = (post, lang = 'en') => (lang === 'zh' && post.titleZh) || post.title;

// Configure marked for syntax highlighting classes
marked.setOptions({
  gfm: true,
  breaks: false
});

// Syntax highlighting happens here at build time (it used to download Shiki in the
// browser on every page). The markup is what js/highlight.js produced at runtime:
// Shiki's <pre class="shiki"> plus the copy button, inside div.code-block.
// js/copy-code.js wires up the button.
// Two colour sets in one block (BLO-57): github-light is the colour, github-dark rides along as --shiki-dark and
// css/style.css switches to it under prefers-color-scheme: dark. No script, no second request.
const SHIKI_THEMES = { light: 'github-light', dark: 'github-dark' };
// Colours that fall under WCAG AA (4.5:1) on the code background, changed just enough with the same hue.
// Light, on #fffdf8 (BLO-13); dark, on the dark card #23201c (BLO-57).
const SHIKI_COLOR_REPLACEMENTS = {
  'github-light': {
    '#d73a49': '#d73948', // keywords, red: 4.49 -> 4.52
    '#e36209': '#c25408', // parameters/variables, orange: 3.43 -> 4.52
  },
  'github-dark': {
    '#6a737d': '#8f959c', // comments, grey: 3.37 -> 5.4
  },
};
const PLAIN_LANGS = new Set(['text', 'txt', 'plain', 'plaintext']);
function fenceLanguages() {
  const langs = new Set();
  for (const dir of ['src/posts', 'src/gists']) {
    const dirPath = path.join(ROOT, dir);
    if (!fs.existsSync(dirPath)) continue;
    for (const file of fs.readdirSync(dirPath)) {
      if (!file.endsWith('.md')) continue;
      const md = fs.readFileSync(path.join(dirPath, file), 'utf-8');
      for (const m of md.matchAll(/^\s*(?:```|~~~)\s*([\w+#-]+)/gm)) langs.add(m[1]);
    }
  }
  return [...langs].filter(l => l in bundledLanguages);
}
const highlighter = await createHighlighter({ themes: Object.values(SHIKI_THEMES), langs: fenceLanguages() });

// Copy button: written in English here; Chinese pages get the Chinese wording from localizeCopyButtons (BLO-47).
const COPY_BUTTON = `
        <button type="button" class="copy-btn" aria-label="Copy code">
          <svg class="copy-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
          <span class="copy-text">Copy</span>
        </button>
      `;
// The button's words follow the page language, also where the code sits in an English block on a Chinese page
// (the gists). js/copy-code.js has the matching "Copied" / "已复制" feedback; scripts/check-code-blocks.js checks both.
const COPY_LABELS = {
  en: { label: 'Copy code', text: 'Copy' },
  zh: { label: '复制代码', text: '复制', lang: 'zh-CN' },
};
function localizeCopyButtons(html, lang) {
  if (lang !== 'zh') return html;
  const zh = COPY_LABELS.zh;
  return html
    .replaceAll(`<button type="button" class="copy-btn" aria-label="${COPY_LABELS.en.label}">`,
      `<button type="button" class="copy-btn" aria-label="${zh.label}" lang="${zh.lang}">`)
    .replaceAll(`<span class="copy-text">${COPY_LABELS.en.text}</span>`, `<span class="copy-text">${zh.text}</span>`);
}

// English titles: a command-line flag such as "--rsyncable" stays on one line, instead of breaking after its
// dashes ("gzip --" / "rsyncable") on a narrow phone (BLO-47). Takes escaped HTML text; English pages only.
function keepFlagsWhole(text) {
  return text.replace(/(^|\s)(--[A-Za-z][\w-]*[:,.;]?)/g, (m, sp, flag) => `${sp}<span class="keep-whole">${flag}</span>`);
}

const renderer = {
  code({ text, lang }) {
    const language = lang || 'text';
    if (language in bundledLanguages || PLAIN_LANGS.has(language)) {
      // tokenizeTimeLimit 0: no time limit per line. Shiki's default (500 ms) gives up on a line when the machine is
      // busy and colours it coarsely, so a loaded laptop or runner wrote different HTML (BLO-56) and failed the
      // rebuild-has-no-diff check; on an idle machine the output is the same as with the limit
      const html = highlighter.codeToHtml(text, { lang: language, themes: SHIKI_THEMES, colorReplacements: SHIKI_COLOR_REPLACEMENTS, tokenizeTimeLimit: 0 });
      return `<div class="code-block">${html}${COPY_BUTTON}</div>`;
    }
    // Unknown language: plain block, with the same copy button
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
    return `<div class="code-block"><pre tabindex="0"><code class="language-${language}">${escaped}</code></pre>${COPY_BUTTON}</div>`;
  }
};
marked.use({ renderer });

// Since marked 18, the blank lines after a raw HTML block in the Markdown (an <img> or
// <p> tag written by hand) are a separate `space` token instead of part of the html
// token, so they no longer reach the page. Give them back to the html token so the
// generated HTML stays byte-identical (whitespace only, but it keeps rebuilds diff-free).
function keepBlankLinesAfterHtml(tokens) {
  tokens.forEach((token, i) => {
    const next = tokens[i + 1];
    if (token.type === 'html' && token.block && next?.type === 'space') token.text += next.raw;
    if (token.tokens) keepBlankLinesAfterHtml(token.tokens);
    if (token.items) keepBlankLinesAfterHtml(token.items);
  });
}
marked.use({ hooks: { processAllTokens(tokens) { keepBlankLinesAfterHtml(tokens); return tokens; } } });

// Images: reserve their space before they load (width/height from the file, so the
// page does not jump), and only fetch the first one up front. The rest load as the
// reader scrolls; images in the hidden language block are never fetched.
// Every image already renders at the column width (all are >= 700px wide, the column
// is at most 700px), so these attributes do not change the layout.
const imageSizeCache = new Map();
function intrinsicSize(src) {
  if (!src.startsWith('/') || src.startsWith('//')) return null;
  const file = path.join(ROOT, decodeURI(src.split(/[?#]/)[0]));
  if (imageSizeCache.has(file)) return imageSizeCache.get(file);
  let size = null;
  if (fs.existsSync(file)) {
    if (file.endsWith('.svg')) {
      const root = (fs.readFileSync(file, 'utf-8').match(/<svg\b[^>]*>/) || [''])[0];
      const attr = name => (root.match(new RegExp(`\\s${name}="([\\d.]+)(?:px)?"`)) || [])[1];
      const viewBox = (root.match(/\sviewBox="([^"]+)"/) || [])[1];
      let [w, h] = [attr('width'), attr('height')];
      if ((!w || !h) && viewBox) [, , w, h] = viewBox.trim().split(/[\s,]+/);
      if (w && h) size = { width: Math.round(+w), height: Math.round(+h) };
    } else {
      const { width, height } = imageSize(fs.readFileSync(file));
      size = { width, height };
    }
  }
  imageSizeCache.set(file, size);
  return size;
}

function optimizeImages(html) {
  let first = true;
  // An <img> inside an HTML comment is a note (e.g. the new-post figure note), not a figure: leave it as written
  // so it does not take the first image's fetchpriority (BLO-28)
  return html.replace(new RegExp(`${COMMENT.source}|<img\\b[^>]*>`, 'g'), tag => {
    if (tag.startsWith('<!--')) return tag;
    const isFirst = first;
    first = false;
    const src = (tag.match(/\ssrc="([^"]+)"/) || [])[1];
    const extra = [];
    if (src && !/\swidth=/.test(tag) && !/\sheight=/.test(tag)) {
      const size = intrinsicSize(src);
      if (size) extra.push(`width="${size.width}"`, `height="${size.height}"`);
    }
    if (!/\sloading=/.test(tag)) extra.push(isFirst ? 'fetchpriority="high"' : 'loading="lazy"');
    if (!/\sdecoding=/.test(tag)) extra.push('decoding="async"');
    return extra.length ? tag.replace(/\s*\/?>$/, m => ` ${extra.join(' ')}${m.trim() === '/>' ? ' />' : '>'}`) : tag;
  });
}

// Photos (BLO-62): a browser that reads AVIF or WebP takes those copies (scripts/photos.js writes them), any other
// browser and every feed reader the JPEG / PNG. Same srcset widths and sizes in every format; the <img> keeps its
// size, loading, alt and the rest, so layout and lazy loading do not change (css: picture { display: contents }).
const photoAttr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];
function photoPictures(html) {
  return html.replace(new RegExp(`${COMMENT.source}|<img\\b[^>]*>`, 'g'), tag => {
    if (!tag.startsWith('<img')) return tag;
    const src = photoAttr(tag, 'src');
    if (!src || !isPhoto(src)) return tag;
    const srcset = photoAttr(tag, 'srcset');
    const sizes = photoAttr(tag, 'sizes');
    const entries = srcset ? srcsetEntries(srcset) : [[src]];
    const list = format => entries.map(([url, w]) => [photoFormats(url)[format], w].filter(Boolean).join(' ')).join(', ');
    const sizesAttr = sizes === undefined ? '' : ` sizes="${sizes}"`;
    let img = tag.replace(/(\ssrc=")[^"]*"/, (m, a) => `${a}${photoFormats(src).fallback}"`);
    if (srcset) img = img.replace(/(\ssrcset=")[^"]*"/, (m, a) => `${a}${list('fallback')}"`);
    return `<picture><source type="image/avif" srcset="${list('avif')}"${sizesAttr}>`
      + `<source type="image/webp" srcset="${list('webp')}"${sizesAttr}>${img}</picture>`;
  });
}

// Each article image becomes a link to its full file; js/lightbox.js opens it full screen in the page
// with pinch zoom (BLO-39), and without JS the link still opens the file. Images already inside a link,
// in an HTML comment, or decorative (alt="" or aria-hidden) are left alone.
const FIGURE_LINK_LABEL = { en: 'View full screen: ', zh: '全屏查看：' };
// A photo's link carries its full-size AVIF and WebP too (data-avif / data-webp): the viewer opens the full file in
// the format the page already shows, and the href stays the JPEG / PNG that opens anywhere without JS (BLO-62).
function figureLinks(html, lang) {
  return html.replace(new RegExp(`${COMMENT.source}|<a\\b[^>]*>[\\s\\S]*?<\\/a>|<picture\\b[^>]*>[\\s\\S]*?<\\/picture>|<img\\b[^>]*>`, 'g'), tag => {
    if (!tag.startsWith('<img') && !tag.startsWith('<picture')) return tag;
    const img = (tag.match(/<img\b[^>]*>/) || [''])[0];
    const src = (img.match(/\ssrc="([^"]+)"/) || [])[1];
    const alt = (img.match(/\salt="([^"]*)"/) || [])[1];
    if (!src || !alt || /\saria-hidden="true"/.test(img)) return tag;
    const full = tag.startsWith('<picture') ? ` data-avif="${photoFormats(src).avif}" data-webp="${photoFormats(src).webp}"` : '';
    if (tag === img && src.endsWith('.svg')) {
      const portrait = src.replace(/\.svg$/, '-portrait.svg');
      const size = intrinsicSize(portrait);
      if (size) {
        tag = `<picture><source media="(max-width: 519px)" type="image/svg+xml" srcset="${portrait}" width="${size.width}" height="${size.height}">${img}</picture>`;
      }
    }
    return `<a class="figure-link" href="${src}"${full} aria-label="${FIGURE_LINK_LABEL[lang]}${alt}">${tag}</a>`;
  });
}
// js/lightbox.js (3.7 KB gzipped) loads when the reader reaches for a figure, not with the page (BLO-68): pointer
// over or focus on a figure link, or a touch on one. A click or tap that comes before the file is in opens the viewer
// as soon as it is; if the file cannot load, the link opens the full image as it does without JS. The loader also
// does at once what lightbox.js does on load: names the links as opening a dialog, and forgets a viewer left open in
// the history before a reload. scripts/check-lightbox.js tests a tap that arrives before the file.
const LIGHTBOX_LOADER = `(function(){var d=document,state=0,pending=null,L=d.querySelectorAll('a.figure-link');
for(var i=0;i<L.length;i++)L[i].setAttribute('aria-haspopup','dialog');if(history.state&&history.state.lightbox)history.replaceState(null,'');
function fig(e){return e.target.closest&&e.target.closest('a.figure-link')}
function load(){if(state)return;state=1;var s=d.createElement('script');s.src='/js/lightbox.js';
s.onload=function(){off();var a=pending;pending=null;if(a)a.click()};
s.onerror=function(){state=0;s.remove();var a=pending;pending=null;if(a)location.href=a.href};d.body.appendChild(s)}
function near(e){if(fig(e))load()}
function click(e){var a=fig(e);if(!a||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();pending=a;load()}
function off(){d.removeEventListener('pointerover',near);d.removeEventListener('focusin',near);d.removeEventListener('touchstart',near);d.removeEventListener('click',click)}
d.addEventListener('pointerover',near);d.addEventListener('focusin',near);d.addEventListener('touchstart',near,{passive:true});d.addEventListener('click',click)})();`;
const LIGHTBOX_SCRIPT = `  <script>${LIGHTBOX_LOADER}</script>\n`;
// js/copy-code.js only on a page with a code block (BLO-68: it was on every post)
const COPY_CODE_SCRIPT = '  <script src="/js/copy-code.js" defer></script>\n';
// Section links beside headings (BLO-49, scripts/toc.js addSectionLinks), plus the reading progress bar and
// back-to-top button (BLO-63): every post page loads it, also one without headings
const SECTION_LINK_SCRIPT = '  <script src="/js/section-link.js" defer></script>\n';

// Date formatting: "Mon D, YYYY"
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function formatDate(date) {
  const d = new Date(date);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

// Chinese pages: 2026 年 1 月 13 日 (post date pill and home cards on /zh/ pages)
function formatDateZh(date) {
  const d = new Date(date);
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
const formatDateIn = (date, lang) => (lang === 'zh' ? formatDateZh(date) : formatDate(date));

function parseDate(dateStr) {
  return new Date(dateStr);
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Languages. English keeps the original addresses; Chinese pages live under /zh/
// (/zh/, /zh/posts/<slug>, /zh/about.html, ...). The old ?lang=zh links are sent there by a small
// script in the post's <head> (GitHub Pages cannot redirect on a query string).
const LANG_INFO = {
  en: { code: 'en', htmlLang: 'en', hreflang: 'en', ogLocale: 'en_US', prefix: '' },
  zh: { code: 'zh', htmlLang: 'zh-CN', hreflang: 'zh', ogLocale: 'zh_CN', prefix: '/zh' },
};
const otherLang = lang => (lang === 'zh' ? 'en' : 'zh');
const postPath = (slug, lang = 'en') => `${LANG_INFO[lang].prefix}/posts/${slug}`;
// Site page path ('/', '/about.html', ...) in a language
const pagePath = (p, lang = 'en') => LANG_INFO[lang].prefix + p;

// canonical + hreflang links: each version points to itself and to its translation;
// x-default is the English page.
function languageLinks(self, en, zh) {
  return [
    `<link rel="canonical" href="${self}">`,
    `<link rel="alternate" hreflang="${LANG_INFO.en.hreflang}" href="${en}">`,
    `<link rel="alternate" hreflang="${LANG_INFO.zh.hreflang}" href="${zh}">`,
    `<link rel="alternate" hreflang="x-default" href="${en}">`,
  ].map(tag => `  ${tag}\n`).join('');
}

// Share-card metadata (Open Graph + Twitter + meta description) for one page.
// Each language has its own address (/posts/slug, /zh/posts/slug), so crawlers that do not run JS
// still get the card in the page's language; a page with a translation announces the other locale.
function socialMetaTags({ title, description, url, type = 'website', publishedTime, modifiedTime, tags: articleTags = [], locale = 'en_US', alternateLocale, image }) {
  const t = escapeAttribute(title);
  const d = escapeAttribute(description);
  const tags = [
    `<meta name="description" content="${d}">`,
    `<meta property="og:type" content="${type}">`,
    `<meta property="og:site_name" content="${SITE_TITLE}">`,
    `<meta property="og:title" content="${t}">`,
    `<meta property="og:description" content="${d}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:locale" content="${locale}">`,
  ];
  if (alternateLocale) tags.push(`<meta property="og:locale:alternate" content="${alternateLocale}">`);
  if (publishedTime) tags.push(`<meta property="article:published_time" content="${publishedTime}">`);
  if (modifiedTime) tags.push(`<meta property="article:modified_time" content="${modifiedTime}">`);
  for (const tag of articleTags) tags.push(`<meta property="article:tag" content="${escapeAttribute(tag)}">`);
  if (image) {
    const imageUrl = new URL(image, SITE_URL).href;
    tags.push(
      `<meta property="og:image" content="${imageUrl}">`,
      `<meta property="og:image:secure_url" content="${imageUrl}">`,
      `<meta property="og:image:type" content="image/png">`,
      `<meta property="og:image:width" content="1200">`,
      `<meta property="og:image:height" content="630">`,
      `<meta property="og:image:alt" content="${t}">`,
    );
  }
  tags.push(
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${t}">`,
    `<meta name="twitter:description" content="${d}">`,
  );
  if (image) {
    const imageUrl = new URL(image, SITE_URL).href;
    tags.push(`<meta name="twitter:image" content="${imageUrl}">`, `<meta name="twitter:image:alt" content="${t}">`);
  }
  return tags.map(tag => `  ${tag}\n`).join('');
}

// Structured data (schema.org JSON-LD) for search engines. Only facts the site already states:
// post fields come from the front matter (title, excerpt, date, ogImage, and `updated` / `updated_zh` when a post has it);
// the author is the site owner as named on every page, with the GitHub profile and photo from About.
// The English page is inLanguage "en" and points to its Chinese page via workTranslation; the Chinese
// page is inLanguage "zh-CN" and points back via translationOfWork. The headline is the front matter
// title, title_zh on the Chinese page, and the Chinese page has no description, because the front matter
// has no Chinese summary.
const PERSON_ID = `${SITE_URL}/#person`;
const WEBSITE_ID = `${SITE_URL}/#website`;
const AUTHOR = { '@type': 'Person', '@id': PERSON_ID, name: SITE_TITLE, url: `${SITE_URL}/` };

function jsonLdTag(data) {
  // "<" escaped so text can never close the <script> element early
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `  <script type="application/ld+json">${json}</script>\n`;
}

function postJsonLd(post, url, lang = 'en') {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    '@id': `${url}#article`,
    mainEntityOfPage: url,
    url,
    headline: postTitle(post, lang),
  };
  if (post.excerpt && lang === 'en') data.description = post.excerpt;
  data.datePublished = isoDate(post.date);
  const updated = postUpdated(post, lang);
  if (updated) data.dateModified = isoDate(updated);
  data.inLanguage = LANG_INFO[lang].htmlLang;
  data.author = AUTHOR;
  // Same image as the page's og:image: the hand-drawn English card on the English page, the Chinese card on the Chinese page
  if (post.ogImage) data.image = new URL(postOgImage(post, lang), SITE_URL).href;
  data.isPartOf = { '@id': WEBSITE_ID };
  if (isBilingual(post) && lang === 'en') {
    data.workTranslation = { '@type': 'BlogPosting', '@id': `${postUrl(post, 'zh')}#article`, inLanguage: 'zh-CN', url: postUrl(post, 'zh') };
  }
  if (lang === 'zh') {
    data.translationOfWork = { '@type': 'BlogPosting', '@id': `${postUrl(post, 'en')}#article`, inLanguage: 'en', url: postUrl(post, 'en') };
  }
  return jsonLdTag(data);
}

function homeJsonLd(description) {
  return jsonLdTag({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': WEBSITE_ID,
        url: `${SITE_URL}/`,
        name: SITE_TITLE,
        description,
        inLanguage: 'en',
        author: { '@id': PERSON_ID },
        publisher: { '@id': PERSON_ID },
      },
      {
        '@type': 'Person',
        '@id': PERSON_ID,
        name: SITE_TITLE,
        url: `${SITE_URL}/`,
        image: `${SITE_URL}/avatar.png`,
        sameAs: ['https://github.com/shiqimei'],
      },
    ],
  });
}

// Fix CommonMark emphasis edge case: **text ending with punctuation**followed-by-non-whitespace
// fails because the closing ** doesn't form a valid right-flanking delimiter run.
// Pre-convert these to <strong> HTML tags so marked passes them through correctly.
function fixEmphasis(md) {
  return md.replace(/\*\*([^*\n]+[)\]}>!?.,;:'"])\*\*(?=\S)/g, '<strong>$1</strong>');
}

// Process markdown body, handling content inside HTML block elements like <div>
// marked follows CommonMark and skips markdown processing inside HTML blocks.
// This function splits on div wrappers, processes each section's markdown, and reassembles.
// keep: 'en' | 'zh' renders only that language's blocks (plus what sits outside the blocks);
// each language has its own page, so the other language's text is not sent at all.
function processMarkdown(body, keep = null) {
  body = fixEmphasis(body);
  const divRegex = /(<div\b[^>]*>)\s*\n([\s\S]*?)\n\s*(<\/div>)/g;
  let lastIndex = 0;
  let result = '';
  let match;

  while ((match = divRegex.exec(body)) !== null) {
    // Process markdown before this div block
    const before = body.slice(lastIndex, match.index);
    if (before.trim()) {
      result += marked(before);
    }

    const blockLang = (match[1].match(/^<div class="lang-(en|zh)">$/) || [])[1];
    if (keep && blockLang && blockLang !== keep) {
      lastIndex = match.index + match[0].length;
      continue;
    }

    // Process markdown inside the div block
    const openTag = match[1]
      .replace(/^<div class="lang-en">$/, '<div class="lang-en" lang="en">')
      .replace(/^<div class="lang-zh">$/, '<div class="lang-zh" lang="zh-CN">');
    const innerMarkdown = match[2];
    const closeTag = match[3];
    result += openTag + '\n' + marked(innerMarkdown.trim()) + '\n' + closeTag;

    lastIndex = match.index + match[0].length;
  }

  // Process any remaining markdown after the last div
  const remaining = body.slice(lastIndex);
  if (remaining.trim()) {
    result += marked(remaining);
  }

  // Wide tables scroll sideways on phones (css: display block, overflow-x auto); tabindex lets a keyboard
  // reader reach and scroll them, as the code blocks' <pre tabindex="0"> (axe scrollable-region-focusable, BLO-60)
  return (result || marked(body)).replace(/<table>/g, '<table tabindex="0">');
}

// Read and parse markdown files
function readMarkdownFiles(dir) {
  const files = [];
  const dirPath = path.join(ROOT, dir);

  if (!fs.existsSync(dirPath)) {
    return files;
  }

  for (const file of fs.readdirSync(dirPath)) {
    if (!file.endsWith('.md')) continue;

    const filePath = path.join(dirPath, file);
    const content = fs.readFileSync(filePath, 'utf-8');
    const { data, content: body } = matter(content);
    const slug = file.replace('.md', '');

    const bilingual = /<div class="lang-en">/.test(body) && /<div class="lang-zh">/.test(body);
    files.push({
      slug,
      title: data.title,
      titleZh: data.title_zh || '',
      date: data.date,
      excerpt: data.excerpt || '',
      // share-card summaries when the excerpt / first Chinese paragraph is too long for a card (scripts/share-text.js)
      description: data.description || '',
      descriptionZh: data.description_zh || '',
      ogImage: data.ogImage || '',
      topics: Array.isArray(data.topics) ? data.topics.map(String) : [],
      seriesPart: Number(data.series_part) || 0,
      updated: data.updated || '',
      updatedZh: data.updated_zh || '', // a later change to the Chinese page only (BLO-58)
      content: body,
      html: bilingual ? null : processMarkdown(body),
      htmlByLang: bilingual ? { en: processMarkdown(body, 'en'), zh: processMarkdown(body, 'zh') } : null,
    });
  }

  // Sort by date descending
  files.sort((a, b) => new Date(b.date) - new Date(a.date));
  return files;
}

// Read template files
function readTemplate(name) {
  return fs.readFileSync(path.join(ROOT, 'templates', name), 'utf-8');
}

// Images shown in both languages carry the English alt plus data-alt-zh in the source;
// each language page gets just its own alt.
function resolveSharedAlts(html, lang) {
  return html.replace(/<img\b[^>]*\sdata-alt-zh="[^"]*"[^>]*>/g, tag => {
    const zh = tag.match(/\sdata-alt-zh="([^"]*)"/)[1];
    const plain = tag.replace(/\sdata-alt-zh="[^"]*"/, '');
    return lang === 'zh' ? plain.replace(/\salt="[^"]*"/, () => ` alt="${zh}"`) : plain;
  });
}

// On a Chinese page, links to other bilingual posts go to their Chinese pages.
function localizePostLinks(html, zhSlugs) {
  return html.replace(/href="\/posts\/([\w-]+)(\.html|\/)?(?:\?lang=zh)?(#[^"]*)?"/g,
    (m, slug, ext = '', hash = '') => (zhSlugs.has(slug) ? `href="/zh/posts/${slug}${ext}${hash}"` : m));
}

// Chinese wording of the site chrome (header nav, search button, footer, section titles) on /zh/ pages.
// English pages keep the English labels. Draft copy for the author to review (BLO-21).
const ZH_CHROME = {
  nav: { Writing: '文章', Gists: '小记', Projects: '项目', About: '关于' },
  siteNav: '网站', // the header nav's name on post pages, where a long post's contents list is a second <nav> (BLO-38)
  search: '搜索',
  skip: '跳到正文', // the skip link, first stop of the Tab key on every page (BLO-60)
  footer: '&copy; 2026 世祺',
};

// Header links (brand + nav) of a Chinese page lead to the Chinese pages, nav and search labels and
// the footer are in Chinese.
// Feed readers that find several <link rel="alternate"> feeds offer the first one, so a Chinese
// page lists the Chinese feed first (BLO-42); English pages keep English first.
const FEED_LINKS = /(  <link rel="alternate" type="application\/rss\+xml" hreflang="en"[^>]*>\n)(  <link rel="alternate" type="application\/rss\+xml" hreflang="zh"[^>]*>\n)/;
function localizeHeader(html, lang) {
  if (lang !== 'zh') return html;
  return html.replace(FEED_LINKS, (m, en, zh) => zh + en).replace(/<header class="site-header">[\s\S]*?<\/header>/, header => header
    .replace(/href="\/"/g, 'href="/zh/"')
    .replace(/href="\/(gists|projects|about)\.html"/g, 'href="/zh/$1.html"')
    .replace(/(class="nav-link[^"]*">)(\w+)(<\/a>)/g, (m, a, label, b) => a + (ZH_CHROME.nav[label] || label) + b)
    .replace(/(<a class="skip-link" href="#main">)Skip to content(<\/a>)/, (m, a, b) => a + ZH_CHROME.skip + b)
    .replace('<nav class="site-nav" aria-label="Site">', `<nav class="site-nav" aria-label="${ZH_CHROME.siteNav}">`)
    .replace(/(<span class="search-label">)Search(<\/span>)/, (m, a, b) => a + ZH_CHROME.search + b))
    .replace(/(<footer class="site-footer">\s*<p>)&copy; 2026 Shiqi Mei(<\/p>)/, (m, a, b) => a + ZH_CHROME.footer + b);
}

// Language switch: two links that look like the old toggle buttons. Used on posts and on the
// home, About and Projects pages (en and zh).
function langSwitch(enHref, zhHref, lang, indent = '        ') {
  const link = (l, href, label) => {
    const current = l === lang ? ' class="active" aria-current="page"' : '';
    return `${indent}  <a href="${href}" hreflang="${LANG_INFO[l].hreflang}" lang="${LANG_INFO[l].htmlLang}"${current}>${label}</a>`;
  };
  return `${indent}<div class="lang-toggle visible" role="group" aria-label="Language / 语言">
${link('en', enHref, 'English')}
${link('zh', zhHref, '中文')}
${indent}</div>
`;
}

// Language switch on a post
function langToggle(post, lang) {
  return langSwitch(postPath(post.slug, 'en'), postPath(post.slug, 'zh'), lang)
    .replace('<div class="lang-toggle visible"', '<div class="lang-toggle visible" id="langToggle"');
}

// Old shared links chose the language with ?lang=. Send ?lang=<other> to the other page before
// anything paints (location.replace keeps the old URL out of the history).
function langRedirectScript(post, lang) {
  const other = otherLang(lang);
  return `  <script>
    // Old links picked the language with ?lang=; each language now has its own address
    try {
      if (new URLSearchParams(location.search).get('lang') === '${other}') location.replace('${postPath(post.slug, other)}' + location.hash);
    } catch (e) {}
  </script>
`;
}

// Reading on (BLO-23): previous / next post by date and 2-3 related posts at the end of each post.
// Order is oldest first; posts on the same day keep their series order (series_part), then slug.
// On a Chinese page only posts with a Chinese version take part, so every link stays in /zh/.
function readingOrder(posts) {
  return [...posts].sort((a, b) => (new Date(a.date) - new Date(b.date))
    || (a.seriesPart - b.seriesPart) || a.slug.localeCompare(b.slug));
}

// Words that say nothing about the subject of a post (title + excerpt keywords)
const KEYWORD_STOPWORDS = new Set(`the and for with how why what when that this from into your our you are not its
it's isn't can all one new use using than then their them they there more most less just only also about over
without between across after before while where which who whose will would could should has have had was were
been being does did doing get gets got make makes made way ways need needs today every each other some any any
like real really even still here two three first second part guide overview deep dive practical complete
think thinking build building built work works working takes take taking say saying says time
let own main step missing removing pipe versioned limitation limitations`.split(/\s+/));

// Keywords of a post: words of its English title and excerpt, minus stopwords, crude plural folding
function postKeywords(post) {
  const words = `${post.title} ${post.excerpt}`.toLowerCase().match(/[a-z][a-z0-9+#.-]*[a-z0-9+#]|[a-z]/g) || [];
  return new Set(words
    .map(w => w.replace(/'s$/, ''))
    .filter(w => w.length >= 3 && !KEYWORD_STOPWORDS.has(w))
    .map(w => (w.length > 4 && /^[a-z]+[^s]s$/.test(w) ? w.slice(0, -1) : w)));
}

// Related posts. Score = sum over shared topics (front matter `topics`) of their rarity
// ln(N / posts with that topic) + half the same for shared title/excerpt keywords, counted only
// when two posts share at least two keywords (one shared word is too often a coincidence).
// Best score first, then the closer date. Posts with no topic or keyword in common are not
// "related"; when fewer than RELATED_COUNT are, the rest is filled with the posts closest in date.
// Self, previous and next are never listed.
const RELATED_COUNT = 3;
function readingLinks(posts) {
  const order = readingOrder(posts);
  const n = order.length;
  const df = list => list.reduce((m, set) => { for (const x of set) m.set(x, (m.get(x) || 0) + 1); return m; }, new Map());
  const topics = new Map(order.map(p => [p.slug, new Set(p.topics)]));
  const keywords = new Map(order.map(p => [p.slug, postKeywords(p)]));
  const topicDf = df([...topics.values()]);
  const keywordDf = df([...keywords.values()]);
  const idf = (dfMap, x) => Math.log(n / dfMap.get(x));
  const days = (a, b) => Math.abs(new Date(a.date) - new Date(b.date)) / 864e5;

  const links = new Map();
  order.forEach((post, i) => {
    const prev = order[i - 1] || null;
    const next = order[i + 1] || null;
    const skip = new Set([post.slug, prev?.slug, next?.slug]);
    const candidates = order.filter(p => !skip.has(p.slug)).map(p => {
      const sharedTopics = [...topics.get(post.slug)].filter(t => topics.get(p.slug).has(t));
      const sharedWords = [...keywords.get(post.slug)].filter(w => keywords.get(p.slug).has(w));
      const score = sharedTopics.reduce((s, t) => s + idf(topicDf, t), 0)
        + (sharedWords.length >= 2 ? 0.5 * sharedWords.reduce((s, w) => s + idf(keywordDf, w), 0) : 0);
      return { post: p, score, days: days(post, p) };
    });
    const byDate = (a, b) => (a.days - b.days) || (new Date(b.post.date) - new Date(a.post.date)) || a.post.slug.localeCompare(b.post.slug);
    const related = candidates.filter(c => c.score > 0).sort((a, b) => (b.score - a.score) || byDate(a, b)).slice(0, RELATED_COUNT);
    const fill = candidates.filter(c => c.score <= 0).sort(byDate).slice(0, RELATED_COUNT - related.length);
    links.set(post.slug, { prev, next, related: [...related, ...fill].map(c => c.post) });
  });
  return links;
}

const READ_NEXT_COPY = {
  en: { nav: 'More posts', prev: 'Previous', next: 'Next', related: 'Related posts',
    feed: '/feed.xml', subscribe: 'Subscribe via RSS', subscribeRest: ' to get new posts in your feed reader.' },
  zh: { nav: '更多文章', prev: '上一篇', next: '下一篇', related: '相关文章',
    feed: '/zh/feed.xml', subscribe: '用 RSS 订阅', subscribeRest: '，新文章会出现在你的阅读器里。' },
};

// A small hand-drawn feed mark (dot and two arcs) in the site's sketch style; decorative
const FEED_MARK = '<svg class="read-next-feed-mark" viewBox="0 0 20 20" aria-hidden="true"><circle cx="4.8" cy="15.4" r="1.6"/><path d="M3.6 9.4c3.9-.2 7.1 3 7 6.9"/><path d="M3.8 4.1c6.8-.3 12.4 5.2 12.2 12.1"/></svg>';

// The block after the article: previous / next, then related posts
function readNextBlock({ prev, next, related }, lang) {
  const t = READ_NEXT_COPY[lang];
  const title = p => (lang === 'en' ? keepFlagsWhole : String)(escapeAttribute(postTitle(p, lang)));
  const pager = (p, dir) => (p ? `        <a class="read-next-link ${dir}" href="${postPath(p.slug, lang)}" rel="${dir}">
          <span class="read-next-label">${dir === 'prev' ? `<span aria-hidden="true">&larr; </span>${t.prev}` : `${t.next}<span aria-hidden="true"> &rarr;</span>`}</span>
          <span class="read-next-title">${title(p)}</span>
        </a>
` : '');
  const items = related.map(p => `        <li><a href="${postPath(p.slug, lang)}">${title(p)}</a> <time class="read-next-date" datetime="${isoDate(p.date).slice(0, 10)}">${formatDateIn(p.date, lang)}</time></li>
`).join('');
  return `    <section class="read-next" aria-label="${t.nav}">
      <div class="read-next-pager">
${pager(prev, 'prev')}${pager(next, 'next')}      </div>
      <h2 class="read-next-heading">${t.related}</h2>
      <ul class="read-next-related">
${items}      </ul>
      <p class="read-next-subscribe">${FEED_MARK}<a class="read-next-feed" href="${t.feed}" type="application/rss+xml">${t.subscribe}</a>${t.subscribeRest}</p>
    </section>
`;
}

// Generate post HTML files
// The line above a post's title (BLO-46): published date, the updated date when the front matter has one
// (the same field as article:modified_time and JSON-LD dateModified), and reading time, all in the page's language.
// One oat pill; the dots between the parts are CSS (.post-meta-items), so on a narrow phone a part wraps whole to
// the next line and that line does not start with a dot.
// The updated date of a post's page in that language (scripts/reading-time.js updatedFor), or ''
const postUpdated = (post, lang) => updatedFor(post.updated, post.updatedZh, lang);

function postMeta(post, lang, articleHtml) {
  const updated = postUpdated(post, lang);
  const time = (cls, date, text) => `<time${cls ? ` class="${cls}"` : ''} datetime="${isoDate(date)}">${text}</time>`;
  return '<p class="post-meta"><span><span class="post-meta-items">'
    + [
      time('', post.date, formatDateIn(post.date, lang)),
      updated && time('post-updated', updated, updatedLabel(formatDateIn(updated, lang), lang)),
      `<span class="reading-time">${readingLabel(readingMinutes(articleHtml), lang)}</span>`,
    ].filter(Boolean).join(' ')
    + '</span></span></p>';
}

// Creates both /posts/slug.html AND /posts/slug/index.html for extensionless URL support;
// a bilingual post also gets /zh/posts/slug.html and /zh/posts/slug/index.html.
function generatePosts(posts) {
  const template = readTemplate('post.html');
  const zhSlugs = new Set(posts.filter(isBilingual).map(p => p.slug));
  const reading = { en: readingLinks(posts), zh: readingLinks(posts.filter(isBilingual)) };
  // Heading ids must not clash with the ids the page template and its scripts use (searchBtn, searchModal, ...)
  const reservedIds = new Set();
  for (const text of [template, ...fs.readdirSync(path.join(ROOT, 'js')).map(f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf-8'))]) {
    for (const m of text.matchAll(/\bid="([^"$]+)"/g)) reservedIds.add(m[1]);
  }
  const withToc = [];

  for (const post of posts) {
    const bilingual = isBilingual(post);
    // Long posts get a contents list (scripts/toc.js); the English page decides for both languages
    const enContent = addHeadingIds(bilingual ? post.htmlByLang.en : post.html, reservedIds);
    const hasToc = needsToc(enContent.headings, countWords(enContent.html));
    if (hasToc) withToc.push(post.slug);
    const zhContent = bilingual ? addHeadingIds(post.htmlByLang.zh, reservedIds) : null;
    // Each heading's counterpart on the other page, for the language switch (BLO-54, scripts/toc.js pairSections)
    const pairs = bilingual ? pairSections(post.slug, { en: enContent.headings, zh: zhContent.headings }) : null;
    for (const p of pairs?.problems || []) console.warn(`warning: ${post.slug}: ${p}`);
    for (const lang of bilingual ? ['en', 'zh'] : ['en']) {
      const url = postUrl(post, lang);
      const title = escapeAttribute(postTitle(post, lang));
      const head = bilingual
        ? languageLinks(url, postUrl(post, 'en'), postUrl(post, 'zh'))
        : (post.ogImage ? `  <link rel="canonical" href="${url}">\n` : '');
      const socialMeta = head + socialMetaTags({
        title: postTitle(post, lang),
        description: shareDescription(post, lang),
        url,
        type: 'article',
        publishedTime: isoDate(post.date),
        // only a date the author set: the page has no other record of when it last changed in a way that matters
        modifiedTime: postUpdated(post, lang) ? isoDate(postUpdated(post, lang)) : null,
        tags: post.topics.map(id => topicName(id, lang)),
        locale: LANG_INFO[lang].ogLocale,
        alternateLocale: bilingual ? LANG_INFO[otherLang(lang)].ogLocale : null,
        image: postOgImage(post, lang),
      }) + postJsonLd(post, url, lang);
      const { html: withIds, headings } = lang === 'en' ? enContent : zhContent;
      const sectionPairs = pairs && !pairs.problems.length ? pairs[lang] : null;
      let content = resolveSharedAlts(addSectionLinks(withIds, lang, sectionPairs), lang);
      if (lang === 'zh') content = localizePostLinks(content, zhSlugs);
      (post.feedHtml ||= {})[lang] = content; // the feeds' full text starts from here (feedContent)
      const toc = hasToc && headings.length ? tocBlock(headings, lang) : '';
      const figures = figureLinks(photoPictures(optimizeImages(content)), lang);
      let html = localizeHeader(template, lang)
        .replace('{{HTML_LANG}}', LANG_INFO[lang].htmlLang)
        .replace('{{DATA_LANG}}', lang)
        .replace('{{LANG_REDIRECT}}', () => (bilingual ? langRedirectScript(post, lang) : ''))
        .replace(/\{\{TITLE\}\}/g, () => title)
        .replace(/\{\{SOCIAL_META\}\}/g, () => socialMeta)
        .replace('{{POST_META}}', () => postMeta(post, lang, figures))
        .replace('{{LANG_TOGGLE}}', () => (bilingual ? langToggle(post, lang) : ''))
        // before CONTENT, so a post that mentions the placeholder is left alone
        .replace('{{READ_NEXT}}', () => readNextBlock(reading[lang].get(post.slug), lang))
        .replace('{{LIGHTBOX}}', () => (figures.includes('class="figure-link"') ? LIGHTBOX_SCRIPT : ''))
        .replace('{{SECTION_LINK}}', () => SECTION_LINK_SCRIPT)
        .replace('{{COPY_CODE}}', () => (figures.includes('class="code-block"') ? COPY_CODE_SCRIPT : ''))
        // js/search.js loads when the reader reaches for search, as on the home pages (BLO-65, BLO-68)
        .replace('{{SEARCH_LOADER}}', () => `  <script>${SEARCH_LOADER}</script>\n`)
        .replace(/\{\{CONTENT\}\}/g, () => toc + figures)
        .replace(/(<h1 class="post-title">)([^<]*)(<\/h1>)/, (m, a, t, b) => a + (lang === 'en' ? keepFlagsWhole(t) : t) + b);
      html = localizeCopyButtons(html, lang);

      const postsDir = path.join(ROOT, LANG_INFO[lang].prefix.slice(1), 'posts');
      // /posts/slug.html (traditional) and /posts/slug/index.html (extensionless URL support)
      fs.mkdirSync(path.join(postsDir, post.slug), { recursive: true });
      fs.writeFileSync(path.join(postsDir, `${post.slug}.html`), html);
      fs.writeFileSync(path.join(postsDir, post.slug, 'index.html'), html);
    }
  }

  console.log(`Generated ${posts.length} posts (${zhSlugs.size} with a Chinese page, ${withToc.length} long enough for a contents list)`);
}

// Chinese version of a top-level page, made from the English page: <html lang>, head metadata,
// header links and <main> are replaced; relative asset paths become root-absolute (the page sits in /zh/).
function writeZhPage(enHtml, { file, title, description, main, image = SITE_OG_IMAGE_ZH }) {
  const p = '/' + file.replace(/^index\.html$/, '');
  const head = languageLinks(SITE_URL + pagePath(p, 'zh'), SITE_URL + p, SITE_URL + pagePath(p, 'zh')) + socialMetaTags({
    title, description, url: SITE_URL + pagePath(p, 'zh'), locale: 'zh_CN', alternateLocale: 'en_US', image,
  });
  let html = enHtml
    .replace('<html lang="en">', '<html lang="zh-CN">')
    .replace(/<title>[^<]*<\/title>\n/, () => `<title>${escapeAttribute(title)}</title>\n`)
    // drop the English page's language links, share meta and JSON-LD, then add the Chinese ones after <title>
    .replace(/^ *<link rel="(?:canonical|alternate)" (?:href|hreflang)=(?![^>]*application\/rss)[^>]*>\n/gm, '')
    .replace(/^ *<meta (?:name="(?:description|twitter:[^"]*)"|property="(?:og|article):[^"]*")[^>]*>\n/gm, '')
    .replace(/^ *<script type="application\/ld\+json">.*<\/script>\n/gm, '')
    .replace(/(<title>[^<]*<\/title>\n)/, (m) => m + head)
    .replace(/<main id="main">[\s\S]*<\/main>/, () => main)
    .replace(/\s(href|src)="(?!\/|#|[a-z]+:)([^"]+)"/g, (m, attr, v) => ` ${attr}="/${v}"`);
  html = localizeCopyButtons(localizeHeader(html, 'zh'), 'zh');
  const out = path.join(ROOT, 'zh', file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, html);
}

// Chinese copy for the pages that have no Markdown source (drafts for the author to review)
const ZH_HOME = {
  title: `${SITE_TITLE}`,
  heroTitle: 'Agent 时代的速写本。',
  description: '我在做 <a href="https://runta.com">Runta</a> 和 Fennec，记下把工作交给机器、同时让人始终掌控的心得。',
};

function readZhTemplate(name) {
  return fs.readFileSync(path.join(ROOT, 'templates', 'zh', name), 'utf-8');
}

// Topic filter on the home pages (BLO-29). The row of links sits above the post list; each card
// carries data-topics. ?topic=<id> picks a topic: a tiny inline <head> script copies it to
// <html data-topic> before anything paints and the rules below hide the other cards, so a shared
// link opens already filtered, with no jump. The script after the row makes clicks change the
// address without a reload (back/forward work) and sets aria-current. Without JS the row is hidden
// (html.js) and every post shows.
function topicHead() {
  const ids = TOPICS.map(t => t.id);
  const hide = ids.map(id => `html[data-topic="${id}"] .post-card:not([data-topics~="${id}"])`).join(',\n');
  return `  <script>(function(d){d.classList.add('js');var t=new URLSearchParams(location.search).get('topic');if(${JSON.stringify(ids)}.indexOf(t)>-1)d.setAttribute('data-topic',t)})(document.documentElement)</script>
  <style>
${hide} { display: none; }
  </style>
`;
}

function topicFilter(posts, lang) {
  const ui = TOPIC_UI[lang];
  const home = lang === 'zh' ? '/zh/' : '/';
  const sep = lang === 'zh' ? '：' : ': ';
  const link = (id, name, n) => `      <a href="${id ? `${home}?topic=${id}` : home}" data-topic="${id}" data-status="${escapeAttribute(name + sep + ui.count(n))}"${id ? '' : ' aria-current="true"'}>${escapeAttribute(name)}</a>`;
  const count = id => posts.filter(p => p.topics.includes(id)).length;
  return `    <div class="topic-filter" role="group" aria-label="${ui.label}">
${link('', ui.all, posts.length)}
${TOPICS.map(t => link(t.id, t[lang], count(t.id))).join('\n')}
    </div>
    <p class="topic-status" role="status"></p>
    <script>${TOPIC_SCRIPT}</script>
`;
}

// Runs right after the row (so the row exists; the cards are filtered by CSS, see topicHead)
// Chip widths change when a web font swaps in (Inter, Source Serif; on /zh/ also the local ZH Punct faces), and
// the row narrows when a phone rotates. A ResizeObserver on the row and every chip re-runs reveal() after layout and
// before paint, so the chosen chip never shows clipped. document.fonts.ready alone left a gap: it waits for every
// face, and the row could already be wider while it was pending (BLO-34).
const TOPIC_SCRIPT = `(function(){var d=document.documentElement,nav=document.querySelector('.topic-filter'),status=nav.nextElementSibling,links=nav.querySelectorAll('a');
function cur(){return d.getAttribute('data-topic')||''}
function reveal(){var c=nav.querySelector('[aria-current]'),r=c.getBoundingClientRect(),n=nav.getBoundingClientRect();if(r.left<n.left||r.right>n.right)nav.scrollLeft+=r.left-n.left-(n.width-r.width)/2}
function show(t,say){if(t)d.setAttribute('data-topic',t);else d.removeAttribute('data-topic');
for(var i=0;i<links.length;i++){var a=links[i];if(a.getAttribute('data-topic')===t){a.setAttribute('aria-current','true');if(say)status.textContent=a.getAttribute('data-status')}else a.removeAttribute('aria-current')}
reveal();
var sw=document.querySelectorAll('.lang-toggle a');for(var j=0;j<sw.length;j++)sw[j].href=sw[j].getAttribute('href').split('?')[0]+(t?'?topic='+t:'')}
nav.addEventListener('click',function(e){var a=e.target.closest('a');if(!a||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();
var t=a.getAttribute('data-topic');if(t===cur()){if(!t)return;t=''}history.pushState(null,'',t?'?topic='+t:location.pathname);show(t,true)});
addEventListener('popstate',function(){var t=new URLSearchParams(location.search).get('topic')||'';show(nav.querySelector('[data-topic="'+t+'"]')?t:'',true)});
show(cur(),false);if(window.ResizeObserver){var ro=new ResizeObserver(reveal);ro.observe(nav);for(var k=0;k<links.length;k++)ro.observe(links[k])}else if(document.fonts)document.fonts.ready.then(reveal)})()`;

// Generate index.html with timeline (and zh/index.html)
// Home pages and posts: js/search.js (8 KB gzipped) loads when the reader reaches for
// search, not with the page (BLO-65; posts since BLO-68): pointer on or focus to the search button, a tap or click on it, or
// Cmd/Ctrl+K. A tap or key that comes before the file is in opens the palette as soon as it is: the click
// first focuses an invisible input inside the tap, so iPhone Safari raises the keyboard, and the palette's
// input then takes the focus over, with anything typed in the meantime. A failed load leaves the button to try again.
const SEARCH_LOADER = `(function(){var d=document,b=d.getElementById('searchBtn'),state=0,open=0,warm=0,proxy=null;if(!b)return;
function drop(){if(proxy){proxy.remove();proxy=null}}
function load(){if(state)return;state=1;var s=d.createElement('script');s.src='/js/search.js';
s.onload=function(){off();if(warm)b.dispatchEvent(new Event('pointerenter'));if(open){b.click();var i=d.getElementById('searchInput');if(proxy&&proxy.value&&i){i.value=proxy.value;i.dispatchEvent(new Event('input'))}}drop()};
s.onerror=function(){state=0;open=0;s.remove();drop()};d.body.appendChild(s)}
function hover(){warm=1;load()}
function click(e){e.preventDefault();open=1;if(!proxy){proxy=d.createElement('input');proxy.className='search-focus-proxy';proxy.tabIndex=-1;proxy.setAttribute('aria-hidden','true');d.body.appendChild(proxy);proxy.focus({preventScroll:true})}load()}
function key(e){if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();open=1;load()}}
function off(){b.removeEventListener('pointerenter',hover);b.removeEventListener('focus',hover);b.removeEventListener('click',click);d.removeEventListener('keydown',key)}
b.addEventListener('pointerenter',hover);b.addEventListener('focus',hover);b.addEventListener('click',click);d.addEventListener('keydown',key)})();`;

function generateIndex(posts) {
  const template = readTemplate('index.html');

  const timeline = lang => posts.map((post, i) => {
    const tint = CARD_TINTS[i % CARD_TINTS.length];
    const doodle = CARD_DOODLES[i % CARD_DOODLES.length].replace(/ACCENT/g, tint.accent);
    const zh = lang === 'zh' && isBilingual(post);
    // The Chinese page shows the Chinese title and summary of posts that have them
    return `      <a class="post-card${i === 0 ? ' featured' : ''}" href="${zh ? `/zh/posts/${post.slug}` : `posts/${post.slug}`}" data-topics="${post.topics.join(' ')}">
        <div class="post-card-thumb" style="--tint:${tint.bg}" aria-hidden="true">
          <svg class="sketch" viewBox="0 0 160 100">${doodle}</svg>
        </div>
        <div class="post-card-body">
          <time class="post-card-date">${formatDateIn(post.date, lang)}</time>
          <h2 class="post-card-title"${lang === 'zh' && !(zh && post.titleZh) ? ' lang="en"' : ''}>${zh ? escapeAttribute(postTitle(post, 'zh')) : lang === 'en' ? keepFlagsWhole(post.title) : post.title}</h2>
          <p class="post-card-excerpt"${lang === 'zh' && !zh ? ' lang="en"' : ''}>${zh ? escapeAttribute(chineseExcerpt(post) || post.excerpt) : post.excerpt}</p>
        </div>
      </a>`;
  }).join('\n');

  const homeDescription = 'I build Runta and Fennec, and write down what I learn about giving work to machines and keeping people in charge.';
  const socialMeta = languageLinks(`${SITE_URL}/`, `${SITE_URL}/`, `${SITE_URL}/zh/`) + socialMetaTags({
    title: SITE_TITLE,
    description: homeDescription,
    url: `${SITE_URL}/`,
    alternateLocale: 'zh_CN',
    image: SITE_OG_IMAGE,
  }) + homeJsonLd(homeDescription);
  const homeToggle = lang => langSwitch('/', '/zh/', lang);
  const html = template.replace('{{SOCIAL_META}}', () => socialMeta).replace('{{TIMELINE}}', () => timeline('en'))
    .replace('{{LANG_TOGGLE}}', () => homeToggle('en'))
    .replace('{{TOPIC_HEAD}}', () => topicHead())
    .replace('{{TOPIC_FILTER}}', () => topicFilter(posts, 'en'))
    .replace('{{SEARCH_LOADER}}', () => `<script>${SEARCH_LOADER}</script>`);
  fs.writeFileSync(path.join(ROOT, 'index.html'), html);

  // Chinese home: same page, Chinese hero line and summaries
  const enMain = html.match(/<main id="main">[\s\S]*<\/main>/)[0];
  const heroTitle = /(<h1 class="hero-title">)[^<]*(<\/h1>)/;
  const heroText = /(<p class="hero-description">)[\s\S]*?(<\/p>)/;
  if (!heroTitle.test(enMain) || !heroText.test(enMain)) throw new Error('templates/index.html: hero not found for the Chinese home page');
  const zhMain = enMain
    .replace(heroTitle, (m, a, b) => a + ZH_HOME.heroTitle + b)
    .replace(heroText, (m, a, b) => a + ZH_HOME.description + b)
    .replace(homeToggle('en'), () => homeToggle('zh'))
    .replace('<h2 class="section-title">Writing</h2>', () => `<h2 class="section-title">${ZH_CHROME.nav.Writing}</h2>`)
    .replace(topicFilter(posts, 'en'), () => topicFilter(posts, 'zh'))
    .replace(timeline('en'), () => timeline('zh'));
  writeZhPage(html, {
    file: 'index.html',
    title: ZH_HOME.title,
    description: markdownToText(ZH_HOME.description),
    main: zhMain,
  });
  console.log('Generated index.html and zh/index.html');
}

// Generate gists.html (and zh/gists.html: the gists are English only, so the Chinese page
// lists them marked lang="en")
function generateGists(gists) {
  const template = readTemplate('gists.html');

  const gistsHtml = lang => gists.map(gist => `      <article class="gist" id="${gist.slug}"${lang === 'zh' ? ' lang="en"' : ''}>
        <header class="gist-header">
          <h2 class="gist-title">${gist.title}</h2>
          <time class="gist-date">${formatDate(gist.date)}</time>
        </header>
        <div class="gist-content">
          ${gist.html}
        </div>
      </article>`).join('\n\n');

  const socialMeta = languageLinks(`${SITE_URL}/gists.html`, `${SITE_URL}/gists.html`, `${SITE_URL}/zh/gists.html`) + socialMetaTags({
    title: `Gists - ${SITE_TITLE}`,
    description: 'Short tips and snippets by Shiqi Mei.',
    url: `${SITE_URL}/gists.html`,
    alternateLocale: 'zh_CN',
    image: SITE_OG_IMAGE,
  });
  const html = template.replace('{{SOCIAL_META}}', () => socialMeta).replace('{{GISTS}}', () => gistsHtml('en'));
  fs.writeFileSync(path.join(ROOT, 'gists.html'), html);
  writeZhPage(html, {
    file: 'gists.html',
    title: `${ZH_CHROME.nav.Gists} - ${SITE_TITLE}`,
    description: '世祺（Shiqi Mei）的小技巧和代码片段（英文）。',
    main: html.match(/<main id="main">[\s\S]*<\/main>/)[0].replace(gistsHtml('en'), () => gistsHtml('zh'))
      .replace('<h1 class="page-title">Gists</h1>', () => `<h1 class="page-title">${ZH_CHROME.nav.Gists}</h1>`),
  });
  console.log(`Generated gists.html and zh/gists.html with ${gists.length} gists`);
}

// zh/about.html and zh/projects.html: the English pages are edited by hand; their Chinese <main>
// is in templates/zh/, and the rest of the page is taken from the English file.
function generateZhStaticPages() {
  const pages = [
    { file: 'about.html', title: `关于 - ${SITE_TITLE}`, description: '我是一名软件工程师，专注于构建 AI 驱动的开发者工具和基础设施，目前在 Runta 任 Technical Staff。' },
    { file: 'projects.html', title: `项目 - ${SITE_TITLE}`, description: '世祺（Shiqi Mei）的项目，包括会和你对话的交互式英语老师 LinguaCoach。' },
  ];
  for (const page of pages) {
    const enHtml = fs.readFileSync(path.join(ROOT, page.file), 'utf-8');
    writeZhPage(enHtml, { ...page, main: readZhTemplate(page.file).trim() });
  }
  console.log('Generated zh/about.html and zh/projects.html');
}

// Generate search-index.json
function generateSearchIndex(posts, gists) {
  // Read projects from projects.html (keep projects manual for now)
  const projectsHtml = fs.readFileSync(path.join(ROOT, 'projects.html'), 'utf-8');
  const projectMatches = projectsHtml.matchAll(/<article class="project" id="([^"]+)"[\s\S]*?<h2 class="project-title">([^<]+)<\/h2>[\s\S]*?<p class="project-tagline">([^<]+)<\/p>/g);

  const projects = [];
  for (const match of projectMatches) {
    projects.push({
      type: 'project',
      title: match[2],
      excerpt: match[3],
      // No date: projects have none, and the build day here made the committed index go stale
      // every midnight (CI rebuilds and diffs it). Search shows no date line for them.
      date: '',
      url: `projects.html#${match[1]}`,
      zhUrl: `zh/projects.html#${match[1]}`
    });
  }

  const index = [
    ...projects,
    ...posts.map(p => ({
      type: 'post',
      title: p.title,
      excerpt: p.excerpt,
      date: formatDate(p.date),
      url: `posts/${p.slug}`,
      ...(isBilingual(p) ? { zhUrl: `zh/posts/${p.slug}` } : {}),
      ...(isBilingual(p) && p.titleZh ? { zhTitle: p.titleZh } : {}),
      ...(isBilingual(p) && chineseExcerpt(p) ? { zhExcerpt: chineseExcerpt(p) } : {})
    })),
    ...gists.map(g => ({
      type: 'gist',
      title: g.title,
      excerpt: g.excerpt || g.title,
      date: formatDate(g.date),
      url: `gists.html#${g.slug}`,
      zhUrl: `zh/gists.html#${g.slug}`
    }))
  ];

  // Sort by date descending
  index.sort((a, b) => {
    const dateA = parseDate(a.date);
    const dateB = parseDate(b.date);
    return dateB - dateA;
  });

  fs.writeFileSync(
    path.join(ROOT, 'search-index.json'),
    JSON.stringify(index, null, 2)
  );
  console.log(`Generated search-index.json with ${index.length} entries`);
}

// Generate search-body-en.json and search-body-zh.json: the plain text of every post in that
// language, for the search palette. Kept out of search-index.json (loaded on every page):
// js/search.js fetches the file for the page's language only when the palette opens.
// Keyed by the post's English url in search-index.json. Code blocks are left out.
function generateSearchBody(posts) {
  for (const lang of ['en', 'zh']) {
    const body = {};
    for (const p of posts) {
      const html = p.htmlByLang ? p.htmlByLang[lang] : lang === 'en' ? p.html : null;
      if (html) body[`posts/${p.slug}`] = htmlToText(html);
    }
    fs.writeFileSync(path.join(ROOT, `search-body-${lang}.json`), JSON.stringify(body));
    console.log(`Generated search-body-${lang}.json with ${Object.keys(body).length} posts`);
  }
}

// Readable text of rendered post HTML: no code blocks, tags, scripts or styles; entities decoded
function htmlToText(html) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rarr: '→', larr: '←', mdash: '—', ndash: '–', hellip: '…', times: '×' };
  return html
    .replace(COMMENT, ' ') // author notes are not post text (BLO-28)
    .replace(/<(pre|script|style|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<button\b[\s\S]*?<\/button>/gi, ' ')
    .replace(/<\/?(p|div|h[1-6]|li|ul|ol|tr|td|th|table|blockquote|figure|figcaption|br|hr)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return named[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// Feeds: one per language.
const LANGS = [
  { code: 'en', hreflang: 'en', rss: 'en', feedPath: '/feed.xml', feedTitle: `${SITE_TITLE} (English)` },
  { code: 'zh', hreflang: 'zh', rss: 'zh-cn', feedPath: '/zh/feed.xml', feedTitle: `${SITE_TITLE}（中文）` },
];

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isoDate(date) {
  return new Date(date).toISOString().slice(0, 10);
}

// RFC 822 date for RSS, e.g. "Sat, 29 Nov 2026 00:00:00 GMT"
function rfc822(date) {
  return new Date(date).toUTCString();
}

function isBilingual(post) {
  return /<div class="lang-en">/.test(post.content) && /<div class="lang-zh">/.test(post.content);
}

// Plain text of a Markdown paragraph (links, emphasis, code spans and tags removed)
function markdownToText(md) {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/&rarr;/g, '→').replace(/&larr;/g, '←').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// Summary on the share card and in the meta description (BLO-43): front matter description / description_zh when
// set, else as many whole sentences of the excerpt / first Chinese paragraph as fit on a card (scripts/share-text.js).
// When not even one sentence fits, the full text goes out and check-share asks for a description.
function shareDescription(post, lang) {
  const own = lang === 'zh' ? post.descriptionZh : post.description;
  if (own) return own;
  const text = lang === 'zh' ? (chineseExcerpt(post) || post.excerpt) : post.excerpt;
  return fitSentences(text) || text;
}

// Summary of the Chinese version: its first prose paragraph, cut at a sentence end if long.
function chineseExcerpt(post) {
  const blocks = [...post.content.matchAll(/<div class="lang-zh">\s*\n([\s\S]*?)\n\s*<\/div>/g)].map(m => m[1]);
  for (const block of blocks) {
    for (const para of block.split(/\n\s*\n/)) {
      const t = para.trim();
      if (!t || /^(#|<|```|\||[-*+] |\d+\. |>|!\[)/.test(t)) continue;
      const text = markdownToText(t);
      if (!/[一-鿿]/.test(text) || text.length < 15) continue;
      if (text.length <= 160) return text.replace(/[：:]$/, '…');
      const cut = text.slice(0, 160);
      const end = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'));
      return end >= 40 ? cut.slice(0, end + 1) : cut + '…';
    }
  }
  return '';
}

function postUrl(post, lang = 'en') {
  return SITE_URL + postPath(post.slug, lang);
}

// Address the Chinese version had before it got its own page (still works: it redirects)
function oldZhUrl(post) {
  return `${SITE_URL}/posts/${post.slug}?lang=zh`;
}

// Full text for feed readers (BLO-41): the article as the page shows it in that language, minus what only means
// something on the web page, with every address absolute (readers resolve relative ones against the feed, or not at all).
//   - no contents list, figure-viewer links, copy buttons, scripts, comments, or wrapper <div>s
//   - code blocks become plain <pre><code> (the page's Shiki colours are inline styles that readers drop or that clash
//     with a dark theme)
//   - only the attributes a reader uses are kept: href, src, alt, title, colspan/rowspan, align, start (no class, id,
//     style, lang, aria-*, data-*, loading, tabindex)
//   - SVG figures become their PNG copy (scripts/feed-images.js); photos with a srcset use their largest copy up to 1600px;
//     a photo's <picture> and its AVIF / WebP sources are dropped, the <img> keeps its JPEG / PNG (BLO-62)
// scripts/check-feeds.js checks the result in CI.
const FEED_KEEP_ATTRS = { a: ['href', 'title'], img: ['src', 'alt', 'title'], td: ['colspan', 'rowspan', 'align'],
  th: ['colspan', 'rowspan', 'align'], ol: ['start'] };
const FEED_MAX_PHOTO_WIDTH = 1600;
const feedImagePath = src => src.replace(/^\/images\/(.+)\.svg$/, '/images/feed/$1.png'); // as scripts/feed-images.js

function feedPhotoSrc(tag, src) {
  const srcset = (tag.match(/\ssrcset="([^"]*)"/) || [])[1];
  if (!srcset) return src;
  const copies = srcset.split(',').map(s => s.trim().split(/\s+/)).map(([url, w]) => ({ url, w: parseInt(w, 10) || 0 }));
  const fit = copies.filter(c => c.w && c.w <= FEED_MAX_PHOTO_WIDTH).sort((a, b) => b.w - a.w)[0];
  return fit ? fit.url : src;
}

function feedContent(html, pageUrl) {
  const absolute = url => (/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : new URL(url.replace(/&amp;/g, '&'), pageUrl).href.replace(/&/g, '&amp;'));
  return html
    .replace(COMMENT, '')
    // Shiki and plain code blocks: text only (Shiki's markup is one <span> per line and token)
    .replace(/<pre\b[^>]*>\s*<code\b[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/g, (m, code) => `<pre><code>${code.replace(/<[^>]+>/g, '')}</code></pre>`)
    .replace(/<button\b[\s\S]*?<\/button>/g, '')
    // photos (BLO-62): the <img> alone, with its JPEG / PNG; feed readers do not all know <picture>, AVIF or WebP
    .replace(/<\/?picture\b[^>]*>|<source\b[^>]*>/g, '')
    // section links beside headings (BLO-49): page-only, an icon with no text
    .replace(/<a class="section-link"[\s\S]*?<\/a>/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<\/?div\b[^>]*>/g, '')
    .replace(/<(\w+)((?:\s[^>]*)?)>/g, (tag, name, attrs) => {
      const keep = FEED_KEEP_ATTRS[name.toLowerCase()] || [];
      let kept = [...attrs.matchAll(/\s([\w:-]+)(?:="([^"]*)")?/g)].filter(([, a]) => keep.includes(a.toLowerCase()));
      if (name === 'img') {
        kept = kept.map(([raw, a, v]) => {
          if (a !== 'src') return [raw, a, v];
          const photo = feedPhotoSrc(tag, v);
          // a WebP photo goes out as its JPEG copy (scripts/photos.js): not every feed reader shows WebP (BLO-62)
          const src = v.endsWith('.svg') && v.startsWith('/images/') ? feedImagePath(v) : isPhoto(photo) ? photoFormats(photo).fallback : photo;
          return [raw, a, src];
        });
      }
      const out = kept.map(([, a, v]) => ` ${a}="${a === 'href' || a === 'src' ? absolute(v) : v ?? ''}"`).join('');
      return `<${name}${out}>`;
    })
    // indentation and blank lines the removed copy buttons left behind (code blocks keep theirs)
    .split(/(<pre>[\s\S]*?<\/pre>)/)
    .map((part, i) => (i % 2 ? part : part.replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n')))
    .join('')
    .trim();
}

// HTML inside CDATA; the only sequence that would end it early is split across two sections
const cdata = s => `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

// Generate one RSS 2.0 feed per language
function generateFeeds(posts) {
  for (const lang of LANGS) {
    const feedUrl = SITE_URL + lang.feedPath;
    const items = posts.map(post => {
      // Items link to the page's own address (its canonical). The guid keeps the address the item had before
      // each language got its own page (?lang=en / ?lang=zh, both still work), so feed readers do not show
      // every post again as new.
      const zh = lang.code === 'zh' && isBilingual(post);
      const link = postUrl(post, zh ? 'zh' : 'en');
      const guid = zh ? oldZhUrl(post) : isBilingual(post) ? `${postUrl(post)}?lang=en` : link;
      const summary = lang.code === 'zh' ? (chineseExcerpt(post) || post.excerpt) : post.excerpt;
      return `    <item>
      <title>${escapeXml(postTitle(post, zh ? 'zh' : 'en'))}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(guid)}</guid>
      <pubDate>${rfc822(post.date)}</pubDate>
      <description>${escapeXml(summary)}</description>
      <content:encoded>${cdata(feedContent(post.feedHtml[zh ? 'zh' : 'en'], link))}</content:encoded>
    </item>`;
    }).join('\n');

    // Newest post date, not the build time: the committed feed must match a fresh build (CI).
    const updated = posts.length ? rfc822(posts[0].date) : rfc822(0);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>${escapeXml(lang.feedTitle)}</title>
    <link>${SITE_URL}${lang.code === 'zh' ? '/zh/' : '/'}</link>
    <description>${escapeXml(lang.code === 'zh' ? markdownToText(ZH_HOME.description) : SITE_DESCRIPTION)}</description>
    <language>${lang.rss}</language>
    <lastBuildDate>${updated}</lastBuildDate>
    <atom:link href="${feedUrl}" rel="self" type="application/rss+xml"/>
${items}
  </channel>
</rss>
`;
    const out = path.join(ROOT, lang.feedPath.slice(1));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, xml);
  }
  console.log(`Generated ${LANGS.length} feeds with ${posts.length} posts each`);
}

// Generate sitemap.xml
// Every page that has a Chinese version is listed twice (English and /zh/ address), each entry
// carrying the full hreflang set (en, zh, x-default = English).
function generateSitemap(posts) {
  const entry = (loc, extra = '') => `  <url>
    <loc>${escapeXml(loc)}</loc>
${extra}  </url>`;
  const pair = (en, zh, lastmod = '') => {
    const alternates = [
      `    <xhtml:link rel="alternate" hreflang="${LANG_INFO.en.hreflang}" href="${escapeXml(en)}"/>\n`,
      `    <xhtml:link rel="alternate" hreflang="${LANG_INFO.zh.hreflang}" href="${escapeXml(zh)}"/>\n`,
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(en)}"/>\n`,
    ].join('');
    return [entry(en, lastmod + alternates), entry(zh, lastmod + alternates)];
  };

  const pages = ['/', '/about.html', '/gists.html', '/projects.html'].flatMap(p => pair(SITE_URL + p, SITE_URL + pagePath(p, 'zh')));

  const postEntries = posts.flatMap(post => {
    const lastmod = `    <lastmod>${isoDate(post.date)}</lastmod>\n`;
    if (!isBilingual(post)) return [entry(postUrl(post), lastmod)];
    return pair(postUrl(post, 'en'), postUrl(post, 'zh'), lastmod);
  });

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${[...pages, ...postEntries].join('\n')}
</urlset>
`;

  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), xml);
  console.log('Generated sitemap.xml');
}

// Generate robots.txt
function generateRobots() {
  const robots = `User-agent: *
Allow: /

Sitemap: ${SITE_URL}/sitemap.xml
`;

  fs.writeFileSync(path.join(ROOT, 'robots.txt'), robots);
  console.log('Generated robots.txt');
}

// Generate llms.txt
function generateLlmsTxt(posts, gists) {
  const content = `# ${SITE_TITLE}

> ${SITE_DESCRIPTION}

## About

Personal blog by Shiqi Mei, a software engineer focused on AI-powered developer tools.

## Posts

${posts.map(p => `- [${p.title}](${SITE_URL}/posts/${p.slug}) - ${formatDate(p.date)}`).join('\n')}

## Gists

${gists.map(g => `- [${g.title}](${SITE_URL}/gists.html#${g.slug}) - ${formatDate(g.date)}`).join('\n')}

## Contact

- Website: ${SITE_URL}
- GitHub: https://github.com/shiqimei
- Email: shiqi.mei@outlook.com
`;

  fs.writeFileSync(path.join(ROOT, 'llms.txt'), content);
  console.log('Generated llms.txt');
}

// 404.html (BLO-35): GitHub Pages serves it for every address that does not exist, at that address,
// so every link and asset in it is root-absolute. One page for both languages: English by default
// (and without JS, with a link to the Chinese home); when the address starts with /zh/ (or carries
// ?lang=zh) an inline <head> script makes it a Chinese page before the first paint (lang, title),
// and a script at the end swaps the text and links to the data-zh* values. It also guesses the post
// an old or mistyped address meant and offers it, from the post addresses and titles written into
// the script (about 3 KB; it used to fetch search-index.json, so the line arrived late and pushed
// the buttons down, BLO-61). With JS the head script hides the page (html.nf-wait, css/style.css)
// until the end script has done both, so a reader on a slow connection never sees the English
// text, or the page without the suggestion, painted first and then move: one page view, no layout
// shift. CSS shows the page after 2 s whatever happens. noindex; not in the sitemap or the feeds.
const NOT_FOUND_RECENT = 5;
const NOT_FOUND_TITLE = { en: `Page not found - ${SITE_TITLE}`, zh: `找不到这个页面 - ${SITE_TITLE}` };
const NOT_FOUND_HEAD_SCRIPT = `(function(){document.documentElement.classList.add('nf-wait');if(/^\\/zh(\\/|$)/.test(location.pathname)||/[?&]lang=zh(&|$)/.test(location.search)){var d=document.documentElement;d.lang='zh-CN';d.setAttribute('data-lang','zh');document.title=${JSON.stringify(NOT_FOUND_TITLE.zh)}}})();`;
// Runs at the end of <body>, before js/search.js (which reads <html lang> for its own wording)
const notFoundScript = posts => `(function(){var d=document.documentElement,zh=d.getAttribute('data-lang')==='zh';
try{
function each(s,f){Array.prototype.forEach.call(document.querySelectorAll(s),f)}
if(zh){each('[data-zh]',function(e){e.textContent=e.getAttribute('data-zh')});
each('[data-zh-href]',function(e){e.setAttribute('href',e.getAttribute('data-zh-href'))});
each('[data-zh-hreflang]',function(e){e.setAttribute('hreflang',e.getAttribute('data-zh-hreflang'))});
each('[data-zh-lang]',function(e){e.setAttribute('lang',e.getAttribute('data-zh-lang'))});
each('[data-zh-label]',function(e){e.setAttribute('aria-label',e.getAttribute('data-zh-label'))});
document.querySelector('.site-footer p').textContent=${JSON.stringify(ZH_CHROME.footer.replace('&copy;', '©'))}}
document.getElementById('nfSearch').addEventListener('click',function(){document.getElementById('searchBtn').click()});
var p=location.pathname;try{p=decodeURIComponent(p)}catch(e){}
var seg=p.toLowerCase().replace(/^\\/zh(?=\\/|$)/,'').replace(/(\\/index)?(\\.html?|\\.md)?\\/*$/,'').split('/').pop().replace(/[\\s_]+/g,'-');
if(!seg)return;
function lev(a,b){var r=[],i,j,q,t;for(j=0;j<=b.length;j++)r[j]=j;for(i=1;i<=a.length;i++){q=r[0];r[0]=i;for(j=1;j<=b.length;j++){t=r[j];r[j]=Math.min(t+1,r[j-1]+1,q+(a[i-1]===b[j-1]?0:1));q=t}}return r[b.length]}
var best=null,score=1/0;
${JSON.stringify(posts.map(p => ({ type: 'post', url: `posts/${p.slug}`, title: p.title, ...(isBilingual(p) ? { zhUrl: `zh/posts/${p.slug}` } : {}), ...(isBilingual(p) && p.titleZh ? { zhTitle: p.titleZh } : {}) })))}.concat(${JSON.stringify(['gists', 'projects', 'about'].map(p => ({ type: 'page', url: `${p}.html`, zhUrl: `zh/${p}.html`, title: p[0].toUpperCase() + p.slice(1), zhTitle: ZH_CHROME.nav[p[0].toUpperCase() + p.slice(1)] })))}).forEach(function(it){var key=it.type==='post'?it.url.replace(/^posts\\//,''):it.type==='page'?it.url.replace(/\\.html$/,''):null,s;if(!key)return;
if(key===seg)s=0;else if(seg.length>=12&&key.indexOf(seg)===0)s=1;else{s=lev(seg,key);if(s>Math.max(2,Math.floor(key.length/6)))return;s+=1}
if(s<score){score=s;best=it}});
if(!best)return;
var a=document.createElement('a'),box=document.getElementById('nfSuggest');a.href='/'+(zh&&best.zhUrl?best.zhUrl:best.url);a.textContent=zh&&best.zhTitle?best.zhTitle:best.title;
if(zh&&!best.zhTitle)a.lang='en';
box.textContent=zh?'你是不是要找：':'Were you looking for ';box.appendChild(a);box.appendChild(document.createTextNode(zh?'？':'?'));box.hidden=false
}finally{d.classList.remove('nf-wait')}})();`;

// The site header (from the post template) for a page that switches language by address (404, offline): nothing
// marked current; each link and label carries its Chinese form
function bilingualHeader(label) {
  const post = readTemplate('post.html');
  const header = post.match(/    <header class="site-header">[\s\S]*?<\/header>\n/)[0]
    .replace('class="nav-link active"', 'class="nav-link"')
    .replace('<nav class="site-nav" aria-label="Site">', '<nav class="site-nav">') // the one nav on this page needs no name
    .replace('<a class="brand" href="/">', '<a class="brand" href="/" data-zh-href="/zh/">')
    .replace(/<a href="(\/(?:(gists|projects|about)\.html)?)" class="nav-link">(\w+)<\/a>/g,
      (m, href, page, label) => `<a href="${href}" data-zh-href="${pagePath(href, 'zh')}" data-zh="${ZH_CHROME.nav[label]}" class="nav-link">${label}</a>`)
    .replace('<a class="skip-link" href="#main">', `<a class="skip-link" href="#main" data-zh="${ZH_CHROME.skip}">`)
    .replace('<span class="search-label">', `<span class="search-label" data-zh="${ZH_CHROME.search}">`);
  if (!/skip-link" href="#main" data-zh=/.test(header) || (header.match(/data-zh-href/g) || []).length !== 5) throw new Error(`templates/post.html: header not as expected for ${label}`);
  return header;
}

function generate404(posts) {
  const header = bilingualHeader('404.html');
  const recent = posts.slice(0, NOT_FOUND_RECENT).map(p => {
    const zh = isBilingual(p);
    const title = escapeAttribute(postTitle(p, 'en'));
    const zhAttrs = zh ? ` data-zh-href="${postPath(p.slug, 'zh')}" data-zh="${escapeAttribute(postTitle(p, 'zh'))}"` : '';
    const day = isoDate(p.date).slice(0, 10);
    return `      <li><a href="${postPath(p.slug)}"${zhAttrs}>${title}</a> <time class="read-next-date" datetime="${day}" data-zh="${formatDateZh(p.date)}">${formatDate(p.date)}</time></li>\n`;
  }).join('');
  const html = readTemplate('404.html')
    .replace('{{NOT_FOUND_HEAD}}', () => `  <script>${NOT_FOUND_HEAD_SCRIPT}</script>\n`)
    .replace('{{HEADER}}', () => header)
    .replace('{{RECENT_POSTS}}', () => recent)
    .replace('{{NOT_FOUND_SCRIPT}}', () => notFoundScript(posts));
  fs.writeFileSync(path.join(ROOT, '404.html'), html);
  console.log('Generated 404.html');
}

// offline.html (BLO-64): what the service worker (sw.js, scripts/offline.js) shows for a page that is not saved
// when there is no network. Like 404.html it is one file for both languages, Chinese at /zh/ addresses, and lists
// the posts saved on this device. No search button: search needs the network.
const OFFLINE_TITLE = { en: `Offline - ${SITE_TITLE}`, zh: `离线 - ${SITE_TITLE}` };
const OFFLINE_HEAD_SCRIPT = NOT_FOUND_HEAD_SCRIPT.replace(JSON.stringify(NOT_FOUND_TITLE.zh), JSON.stringify(OFFLINE_TITLE.zh));
const OFFLINE_SCRIPT = `(function(){var d=document.documentElement,zh=d.getAttribute('data-lang')==='zh';
function each(s,f){Array.prototype.forEach.call(document.querySelectorAll(s),f)}
if(zh){each('[data-zh]',function(e){e.textContent=e.getAttribute('data-zh')});
each('[data-zh-href]',function(e){e.setAttribute('href',e.getAttribute('data-zh-href'))});
document.querySelector('.site-footer p').textContent=${JSON.stringify(ZH_CHROME.footer.replace('&copy;', '©'))}}
document.getElementById('offRetry').addEventListener('click',function(){location.reload()});
if(!window.caches)return;
function isZh(k){return new URL(k.url).pathname.indexOf('/zh/')===0}
caches.open(${JSON.stringify(PAGES_CACHE)}).then(function(c){return c.keys().then(function(keys){
keys=keys.filter(function(k){return /\\/posts\\/[^/]+$/.test(new URL(k.url).pathname)}).reverse();
keys=keys.filter(function(k){return isZh(k)===zh}).concat(keys.filter(function(k){return isZh(k)!==zh})).slice(0,12);
return Promise.all(keys.map(function(k){return c.match(k).then(function(r){return r.text()}).then(function(t){
var m=t.match(/<title>([^<]*)<\\/title>/),x=document.createElement('textarea');x.innerHTML=m?m[1]:'';
return{href:new URL(k.url).pathname,title:x.value.replace(/ - ${SITE_TITLE}$/,''),zh:isZh(k)}})}))})}).then(function(items){
var list=document.getElementById('offList');items.forEach(function(it){if(!it.title)return;var li=document.createElement('li'),a=document.createElement('a');
a.href=it.href;a.textContent=it.title;if(it.zh!==zh)a.lang=it.zh?'zh-CN':'en';li.appendChild(a);list.appendChild(li)});
if(list.children.length)document.getElementById('offSaved').hidden=false}).catch(function(){})})();`;

function generateOffline() {
  const header = bilingualHeader(OFFLINE_PAGE)
    .replace(/\n      <button type="button" class="search-btn"[\s\S]*?<\/button>/, '');
  if (header.includes('search-btn')) throw new Error('templates/post.html: search button not found for offline.html');
  const html = readTemplate('offline.html')
    .replace('{{OFFLINE_HEAD}}', () => `  <script>${OFFLINE_HEAD_SCRIPT}</script>\n`)
    .replace('{{HEADER}}', () => header)
    .replace('{{OFFLINE_ART}}', () => offlineArt())
    .replace('{{OFFLINE_SCRIPT}}', () => OFFLINE_SCRIPT);
  fs.writeFileSync(path.join(ROOT, OFFLINE_PAGE), html);
  console.log(`Generated ${OFFLINE_PAGE}`);
}

// Main build function
function build() {
  console.log('Building site...\n');

  const posts = readMarkdownFiles('src/posts');
  const gists = readMarkdownFiles('src/gists');

  generatePosts(posts);
  generateIndex(posts);
  generateGists(gists);
  generateZhStaticPages();
  generate404(posts);
  generateOffline();
  generateSearchIndex(posts, gists);
  generateSearchBody(posts);
  generateSitemap(posts);
  generateFeeds(posts);
  generateRobots();
  generateLlmsTxt(posts, gists);
  // Last: every served page (generated or hand-written) gets its CSP + referrer metas and noopener (BLO-37)
  // Offline reading (BLO-64): pages register the service worker (before the CSP hashes their scripts), then sw.js
  // lists every site file as it now is
  const registered = registerOnPages(ROOT);
  const secured = secureSite(ROOT);
  console.log(`Security metas: ${secured.pages} pages, ${secured.changed} updated`);
  // The home pages link css/home.css: the rules of css/style.css they can use (BLO-65, scripts/home-css.js)
  writeHomeCss(ROOT);
  console.log('Generated css/home.css');
  // Posts link css/post.css: the rules of css/style.css any post page can use (BLO-68), one file for all posts
  writePostCss(ROOT);
  console.log('Generated css/post.css');
  const sw = writeServiceWorker(ROOT);
  console.log(`Service worker: registered on ${registered} pages, sw.js lists ${sw.files} files`);

  console.log('\nBuild complete!');
}

build();
