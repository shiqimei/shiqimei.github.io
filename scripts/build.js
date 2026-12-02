import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { marked } from 'marked';
import { createHighlighter, bundledLanguages } from 'shiki';
import imageSize from 'image-size';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.join(__dirname, '..');

const SITE_URL = 'https://shiqimei.github.io';
const SITE_TITLE = 'Shiqi Mei';
const SITE_DESCRIPTION = 'notes on software, systems, and tools';

// Configure marked for syntax highlighting classes
marked.setOptions({
  gfm: true,
  breaks: false
});

// Syntax highlighting happens here at build time (it used to download Shiki in the
// browser on every page). The markup is what js/highlight.js produced at runtime:
// Shiki's <pre class="shiki"> plus the copy button, inside div.code-block.
// js/copy-code.js wires up the button.
const SHIKI_THEME = 'github-light';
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
const highlighter = await createHighlighter({ themes: [SHIKI_THEME], langs: fenceLanguages() });

const COPY_BUTTON = `
        <button type="button" class="copy-btn" aria-label="Copy code">
          <svg class="copy-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
          <span class="copy-text">Copy</span>
        </button>
      `;

const renderer = {
  code({ text, lang }) {
    const language = lang || 'text';
    if (language in bundledLanguages || PLAIN_LANGS.has(language)) {
      const html = highlighter.codeToHtml(text, { lang: language, theme: SHIKI_THEME });
      return `<div class="code-block">${html}${COPY_BUTTON}</div>`;
    }
    // Unknown language: plain block, as before
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
    return `<pre tabindex="0"><code class="language-${language}">${escaped}</code></pre>`;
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
  return html.replace(/<img\b[^>]*>/g, tag => {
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

// Date formatting: "Mon D, YYYY"
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function formatDate(date) {
  const d = new Date(date);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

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

// Share-card metadata (Open Graph + Twitter + meta description) for one page.
// Crawlers do not run JS and GitHub Pages ignores ?lang=, so every URL of a page gets
// this one English set; bilingual pages also announce zh_CN as an alternate locale.
function socialMetaTags({ title, description, url, type = 'website', publishedTime, bilingual = false, image }) {
  const t = escapeAttribute(title);
  const d = escapeAttribute(description);
  const tags = [
    `<meta name="description" content="${d}">`,
    `<meta property="og:type" content="${type}">`,
    `<meta property="og:site_name" content="${SITE_TITLE}">`,
    `<meta property="og:title" content="${t}">`,
    `<meta property="og:description" content="${d}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:locale" content="en_US">`,
  ];
  if (bilingual) tags.push(`<meta property="og:locale:alternate" content="zh_CN">`);
  if (publishedTime) tags.push(`<meta property="article:published_time" content="${publishedTime}">`);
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
// post fields come from the front matter (title, excerpt, date, ogImage, and `updated` when a post has it);
// the author is the site owner as named on every page, with the GitHub profile and photo from About.
// Crawlers see the default (English) rendering, so posts are inLanguage "en"; a bilingual post points
// to its Chinese version at ?lang=zh via workTranslation.
const PERSON_ID = `${SITE_URL}/#person`;
const WEBSITE_ID = `${SITE_URL}/#website`;
const AUTHOR = { '@type': 'Person', '@id': PERSON_ID, name: SITE_TITLE, url: `${SITE_URL}/` };

function jsonLdTag(data) {
  // "<" escaped so text can never close the <script> element early
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `  <script type="application/ld+json">${json}</script>\n`;
}

function postJsonLd(post, url) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    '@id': `${url}#article`,
    mainEntityOfPage: url,
    url,
    headline: post.title,
  };
  if (post.excerpt) data.description = post.excerpt;
  data.datePublished = isoDate(post.date);
  if (post.updated) data.dateModified = isoDate(post.updated);
  data.inLanguage = 'en';
  data.author = AUTHOR;
  if (post.ogImage) data.image = new URL(post.ogImage, SITE_URL).href;
  data.isPartOf = { '@id': WEBSITE_ID };
  if (isBilingual(post)) {
    data.workTranslation = { '@type': 'BlogPosting', inLanguage: 'zh-CN', url: postLangUrl(post, 'zh') };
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
function processMarkdown(body) {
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

  return result || marked(body);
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

    files.push({
      slug,
      title: data.title,
      date: data.date,
      excerpt: data.excerpt || '',
      ogImage: data.ogImage || '',
      updated: data.updated || '',
      content: body,
      html: processMarkdown(body)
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

// Generate post HTML files
// Creates both /posts/slug.html AND /posts/slug/index.html for extensionless URL support
function generatePosts(posts) {
  const template = readTemplate('post.html');
  const postsDir = path.join(ROOT, 'posts');

  if (!fs.existsSync(postsDir)) {
    fs.mkdirSync(postsDir, { recursive: true });
  }

  for (const post of posts) {
    const postUrl = `${SITE_URL}/posts/${post.slug}`;
    const title = escapeAttribute(post.title);
    const description = escapeAttribute(post.excerpt);
    const socialMeta = (post.ogImage ? `  <link rel="canonical" href="${postUrl}">\n` : '') + socialMetaTags({
      title: post.title,
      description: post.excerpt,
      url: postUrl,
      type: 'article',
      publishedTime: isoDate(post.date),
      bilingual: isBilingual(post),
      image: post.ogImage,
    }) + postJsonLd(post, postUrl);
    const html = template
      .replace(/\{\{TITLE\}\}/g, () => title)
      .replace(/\{\{DESCRIPTION\}\}/g, () => description)
      .replace(/\{\{URL\}\}/g, postUrl)
      .replace(/\{\{SOCIAL_META\}\}/g, () => socialMeta)
      .replace(/\{\{DATE\}\}/g, formatDate(post.date))
      // The toggle is in place from the first paint when the post has language blocks
      .replace(/\{\{TOGGLE_CLASS\}\}/g, /<div class="lang-(en|zh)">/.test(post.content) ? ' visible' : '')
      .replace(/\{\{CONTENT\}\}/g, () => optimizeImages(post.html));

    // Generate /posts/slug.html (traditional)
    fs.writeFileSync(path.join(postsDir, `${post.slug}.html`), html);

    // Generate /posts/slug/index.html (extensionless URL support)
    const slugDir = path.join(postsDir, post.slug);
    if (!fs.existsSync(slugDir)) {
      fs.mkdirSync(slugDir, { recursive: true });
    }
    fs.writeFileSync(path.join(slugDir, 'index.html'), html);
  }

  console.log(`Generated ${posts.length} posts`);
}

// Sketchbook card art: soft tints and hand-drawn doodles, cycled per post
const CARD_TINTS = [
  { bg: '#f6e3d8', accent: '#d0704a' },
  { bg: '#e5eadf', accent: '#7d8c6b' },
  { bg: '#e1e8ee', accent: '#6f8fa8' },
  { bg: '#f1e6cf', accent: '#b8893a' },
];
const CARD_DOODLES = [
  '<path stroke="ACCENT" d="M14.4 78.9l1.1-2.1 1.1-2 1.1-1.7 1.2-1.8 1.3-1.9 1.3-1.9 1.3-2.1 1.4-2.2 1.5-2.1 1.5-2.1 1.6-2.1 1.7-2.1 1.7-2 1.9-2 1.9-1.9 1.8-1.6 1.8-1.4 1.8-1.2 2-1.1 2.1-1 2.1-.9 2.4-.8 2.4-.7 2.5-.5 2.5-.1 2.4 .3 2.2 .8 2.3 1.2 2.3 1.3 2.3 1.5 2.2 1.6 1.9 1.7 1.7 1.9 1.5 2.1 1.3 2.2 1.1 2.3 .9 2.3 .7 2.3 .6 2.2 .9 2.1 1.1 2 1.5 1.9 1.6 1.8 1.9 1.7 2 1.7 2.2 1.6 2.2 1.3 2.4 1 2.5 .5 2.6 .1 2.6-.2 2.6-.5 2.6-.7 2.5-.8 2.3-.9 2.2-1.1 2-1.2 2-1.3 1.9-1.6 1.6-1.8 1.5-2.1 1.3-2.1 1.2-2 1.3-1.9 1.4-1.8 1.4-2 1.3-2.1 1.2-2.1 1.1-2.2 1.1-2.2 1-2.2 1.1-2.2 .9-2.3 .9-2.3 .8-2.4 .7-2.6 .8-2.6 .9-2.6 .9-2.6 .9-2.7 .7-2.6"/><path d="M152 21.6l-.1 1.2 -.3 1.2 -.7 1.1 -.8 1 -1.1 .7 -1.2 .6 -1.2 .3 -1.1 .1 -1.2-.2 -1.1-.5 -1-.7 -.8-1 -.5-1.3 -.3-1.3 0-1.3 .1-1.3 .3-1.3 .6-1.2 .7-1 1-.8 1-.6 1.1-.2 1.1 0 1.2 .3 1.1 .6 1.2 .8 .9 1.1 .6 1.3 .4 1.2z"/>',
  '<path stroke="ACCENT" d="M32.3 26.2l2.8 .1 2.7 .1 2.6-.1 2.4-.1 2.4 0 2.3 0 2.3 0 2.3 0 2.4 0 2.4-.2 2.4-.3 2.3 .1 2.4 .9 2.1 1.4 1.7 1.9 1.1 2.2 .5 2.6 .1 2.7 .2 2.7 .1 2.6 .1 2.5 .1 2.5 .1 2.4 .1 2.5 .2 2.6 .2 2.6 .2 2.6 .1 2.6 -.1 2.4 -.6 2.2 -1.2 1.9 -1.8 1.6 -2.1 1.3 -2.4 .9 -2.5 .5 -2.6 .1 -2.6 .2 -2.6 .2 -2.6 .2 -2.7 0 -2.7-.1 -2.7 0 -2.6-.1 -2.7-.1 -2.4-.1 -2.4 0 -2.2-.1 -2.2-.8 -1.9-1.3 -1.5-1.8 -1.1-2.1 -.6-2.5 0-2.6 .2-2.7 .2-2.8 .2-2.7 .1-2.6 0-2.5 -.2-2.3 -.3-2.3 -.3-2.4 -.2-2.3 -.2-2.4 -.1-2.4 .5-2.5 1.1-2.4 1.7-1.9 2.2-1.5 2.6-.8z"/><path d="M74.4 50.4l.8 0 .9-.1 .8 0 .8 0 .8 0 .9 0 .8 0 .8-.1 .8 0 .8 0 .8-.1 .8 0 .8-.1 .7-.1 .8 0 .8-.1 .8-.1 .8 0 .8-.1 .7 0 .8-.1 .7 0 .8 .1 .7 0 .7 0 .7 .1 .8 .1 .7 0 .7 .1 .7 .1"/><path d="M144 50.1l-.1 2.3 -.4 2.5 -.8 2.5 -1 2.3 -1.3 2.3 -1.5 2.1 -1.8 1.8 -2.1 1.5 -2.1 1.4 -2.1 1.2 -2.2 1 -2.1 .7 -2.3 .4 -2.2 0 -2.3-.3 -2.4-.5 -2.4-.8 -2.2-1 -2.1-1.3 -2.2-1.5 -2-1.7 -1.9-2 -1.7-2.2 -1.3-2.3 -1-2.4 -.6-2.4 -.3-2.4 0-2.3 .2-2.5 .4-2.5 .6-2.5 1.1-2.1 1.4-2 1.8-1.8 2.1-1.7 2.2-1.7 2.3-1.4 2.4-1.2 2.6-.9 2.6-.4 2.5-.2 2.6 .1 2.5 .3 2.6 .6 2.3 .8 2 1.3 1.8 1.6 1.7 1.9 1.7 2.1 1.5 2.1 1.2 2.2 1 2.3 .8 2.3 .3 2.2z"/><path stroke="ACCENT" d="M113.8 49.9l.6 .6 .5 .7 .6 .7 .6 .7 .5 .6 .6 .7 .5 .7 .6 .6 .5 .7 .6 .6 .5 .1 .5-.7 .6-.7 .5-.7 .6-.7 .6-.6 .5-.7 .6-.7 .6-.6 .6-.6 .6-.6 .6-.6 .6-.6 .6-.6 .6-.6 .6-.6 .6-.6 .6-.6 .7-.5 .6-.6"/>',
  '<path d="M63.4 38.1l-.2 2.6 -.8 2.7 -1 2.3 -1.5 2.2 -1.8 1.8 -2.1 1.3 -2.4 .9 -2.5 .4 -2.4-.1 -2.3-.5 -2.2-.9 -2-1.3 -1.8-1.8 -1.5-2.1 -1.2-2.3 -.9-2.4 -.4-2.4 .1-2.2 .5-2.2 1.1-2.1 1.4-2 1.7-1.9 2-1.6 2.1-1.2 2.2-.7 2.2-.3 2.2 .1 2.4 .5 2.3 .7 2 1.2 1.8 1.7 1.4 2.1 1 2.3 .5 2.6z"/><path d="M28 85.9l.2-2 .3-2 .5-1.9 .7-1.9 .8-1.8 1-1.7 1.2-1.6 1.4-1.3 1.7-1.2 1.8-.9 2.1-.9 2.1-.7 2.1-.5 2.3-.4 2.2-.3 2.2-.2 2.3 0 2.1 .3 2.2 .5 2.1 .6 2 .9 2 1.1 1.7 1.2 1.5 1.4 1.3 1.5 1.1 1.6 1 1.8 .9 1.9 .7 2 .5 1.9 .3 2"/><path stroke="ACCENT" d="M105.4 34.4l2.8 .2 2.7 0 2.7 0 2.6 0 2.6-.1 2.6-.1 2.6-.1 2.6-.1 2.6-.1 2.4 .5 2.1 1.2 1.7 1.8 1.4 2.1 .9 2.4 .2 2.4 0 2.3 -.1 2.3 -.1 2.3 .1 2.4 -.1 2.5 0 2.4 -.5 2.5 -1 2.2 -1.7 1.8 -2.1 1.4 -2.2 .9 -2.2 .4 -2.2 0 -2.3 .2 -2.3 .1 -2.5 0 -2.4-.1 -2.3 0 -2.5-.1 -2.5 0 -2.7 0 -2.7-.3 -2.5-1 -2.1-1.7 -1.7-2.2 -1-2.6 -.5-2.5 0-2.4 0-2.4 .1-2.3 0-2.4 0-2.5 -.2-2.5 .2-2.5 .9-2.3 1.6-1.9 2-1.3 2.4-.7z"/><path stroke-dasharray="4 5" d="M74.5 56.7l.6-.5 .6-.5 .7-.4 .6-.4 .7-.5 .7-.4 .7-.4 .8-.3 .7-.4 .7-.3 .8-.3 .7-.3 .8-.3 .7-.3 .8-.2 .7-.2 .8-.2 .7-.1 .8-.2 .7 0 .8-.1 .7 0 .8 0 .7 .1 .7 .1 .7 .1 .7 .2 .6 .3 .7 .2 .7 .3"/>',
  '<path d="M34.3 18.1l2.8 .2 2.6 .2 2.5 0 2.3 0 2.3 0 2.2 0 2.4 0 2.5 0 2.6-.1 2.5-.2 2.6-.1 2.6 0 2.5-.1 2.5 0 2.6 0 2.5 0 2.5 0 2.6-.1 2.5-.1 2.6-.1 2.5-.1 2.5 0 2.3 0 2.3 0 2.2-.1 2.3-.1 2.5-.2 2.4-.1 2.5-.1 2.6 0 2.7 0 2.7 0 2.6 0 2.6 0 2.6 .1 2.5 0 2.6 0 2.5 .6 2.2 1.4 1.7 2.1 .9 2.6 .2 2.6 0 2.6 0 2.6 0 2.7 0 2.7 -.1 2.7 -.1 2.6 -.1 2.5 -.1 2.4 0 2.4 -.1 2.4 0 2.4 -.1 2.3 -.1 2.4 -.1 2.4 0 2.4 0 2.5 0 2.5 -.1 2.6 -.1 2.6 -.5 2.6 -1.1 2.3 -1.7 1.8 -2.1 1 -2.4 .2 -2.3-.2 -2.2-.2 -2.3 0 -2.4 0 -2.6 0 -2.6-.1 -2.6 0 -2.6 .2 -2.5 .2 -2.4 .3 -2.5 .2 -2.5 .2 -2.5 0 -2.5-.1 -2.6-.2 -2.5-.1 -2.5-.2 -2.6-.1 -2.5-.2 -2.5-.1 -2.3-.1 -2.4 0 -2.3 0 -2.4 .1 -2.5 0 -2.7 .1 -2.7 .2 -2.8 .2 -2.7 .2 -2.8 .1 -2.6 0 -2.5 .1 -2.4 .1 -2.4 0 -2.3 .1 -2.3 0 -2.4-.2 -2.5-.8 -2.3-1.4 -1.7-2 -.9-2.2 -.3-2.3 0-2.5 0-2.4 0-2.4 .1-2.6 .1-2.6 .2-2.8 .2-2.7 .2-2.8 .1-2.7 0-2.5 -.2-2.4 -.2-2.4 -.2-2.3 -.1-2.4 -.1-2.5 0-2.5 0-2.4 -.1-2.3 -.1-2.4 .4-2.3 1.3-2.2 2-2 2.4-1.3z"/><path stroke="ACCENT" d="M38.3 39.3l.6 .6 .6 .6 .6 .6 .6 .7 .6 .6 .7 .6 .6 .6 .6 .6 .6 .6 .6 .6 .7 .6 .6 .6 .6 .6 .6 .5 .6 .6 -.6 .5 -.6 .4 -.6 .5 -.7 .4 -.6 .5 -.7 .5 -.6 .5 -.7 .5 -.7 .5 -.6 .5 -.7 .6 -.7 .5 -.7 .6 -.6 .5 -.7 .6"/><path d="M55.9 57.9l.9 0 .9 0 .9 .1 .8 0 .9 .1 .9 0 .9 .1 .8 0 .9 .1 .8 0 .8 .1 .9 .1 .8 0 .8 .1 .8 0 .7 .1 .8 0 .8 0 .8 0 .8 .1 .8 0 .8 0 .8 0 .7 0 .8 0 .7 0 .8-.1 .7 0 .8 0 .7-.1"/>',
  '<path stroke="ACCENT" d="M49.3 50.4l-.2 1.8 -.6 1.8 -1 1.7 -1.4 1.6 -1.6 1.3 -1.8 .9 -1.9 .5 -1.9 .2 -2-.3 -1.8-.7 -1.6-1.1 -1.3-1.6 -.9-1.8 -.6-2.2 -.2-2.2 .1-2 .4-2 .8-1.9 1.1-1.7 1.4-1.5 1.7-1 1.8-.6 1.9-.1 1.8 .4 1.9 .7 1.7 1.1 1.5 1.4 1.2 1.6 .9 1.8 .5 2z"/><path d="M97.3 25.4l-.1 1.7 -.5 1.7 -.8 1.4 -1.1 1.3 -1.3 1.1 -1.6 .8 -1.6 .5 -1.6 .2 -1.5-.1 -1.4-.7 -1.2-.9 -1-1.4 -.6-1.5 -.4-1.7 -.1-1.8 .2-1.8 .5-1.7 .8-1.6 1.1-1.3 1.4-1 1.6-.7 1.6-.3 1.5 0 1.5 .3 1.2 .6 1.1 .9 1 1.2 .7 1.4 .4 1.7z"/><path d="M104.2 75.6l-.2 1.7 -.6 1.7 -.9 1.6 -1.1 1.5 -1.3 1.2 -1.5 .8 -1.7 .5 -1.5 0 -1.7-.3 -1.6-.8 -1.4-1.1 -1.1-1.4 -.9-1.5 -.7-1.8 -.3-1.7 0-1.7 .4-1.6 .8-1.5 1.1-1.2 1.4-1 1.7-.6 1.8-.3 1.7 .1 1.8 .3 1.6 .7 1.5 .9 1.2 1.2 .9 1.3 .5 1.5z"/><path d="M141.8 50.1l-.2 1.9 -.6 2.1 -1.1 1.8 -1.5 1.6 -1.7 1.3 -2 .8 -2 .4 -2-.1 -2.1-.5 -1.9-.9 -1.8-1.3 -1.4-1.5 -1.1-1.8 -.7-2.1 -.3-2.1 .2-2.1 .6-2 1.2-1.7 1.6-1.3 2-1 2.1-.6 2.2-.3 2 .1 2 .5 1.7 .8 1.6 1.2 1.4 1.5 1 1.6 .6 1.8z"/><path d="M49.4 46.5l2.2-1.1 2.2-1.2 2.3-1.2 2.3-1.3 2.2-1.1 2.1-1.1 2.2-1.1 2.2-1.1 2.4-1.1 2.4-1.2 2.4-1.1 2.5-1 2.4-1 2.2-1.1m-30.8 23.9l2.5 1 2.5 1 2.5 1.1 2.5 1.1 2.5 1.1 2.4 1.3 2.4 1.4 2.3 1.3 2.1 1.1 2 1 1.7 1 1.8 .9 1.9 .9 2.2 .8 2.3 .9 2.3 .9m12.2 -40.9l2 1.5 2.1 1.5 2.2 1.5 2.3 1.5 2.4 1.4 2.1 1.2 2 1.1 2 1.1 2 1 2 1.1 2.1 1.3m-16.8 26.5l2.2-1.5 2.1-1.4 1.9-1.5 1.8-1.5 1.7-1.5 1.6-1.6 1.7-1.7 1.7-1.6 1.9-1.6 1.9-1.6"/>',
  '<path d="M29.3 70.3l2.1 .6 2.2 .6 2.3 .8 2.5 .8 2.6 .7 2.6 .7 2.6 .7 2.5 .7 2.5 .6 2.5 .5 2.5 .5 2.5 .4 2.6 .5 2.5 .5 2.4 .7 2.3 .6 2.2 .7 2.3 .6 2.2 .7 2.3 .7 2.4 .8 2.5-.4 2.4-.6 2.4-.5 2.4-.5 2.4-.6 2.3-.6 2.3-.8 2.3-.9 2.5-.9 2.5-.9 2.7-.9 2.6-.7 2.5-.6 2.3-.6 2.4-.5 2.3-.5 2.4-.5 2.3-.5 2.2-.7 2.1-.8 2.1-.7 -2.1-.7 -2.1-.6 -2.2-.6 -2.3-.6 -2.4-.7 -2.4-.6 -2.3-.7 -2.4-.7 -2.4-.7 -2.6-.6 -2.5-.7 -2.6-.8 -2.5-.9 -2.4-.9 -2.5-.8 -2.4-.7 -2.4-.5 -2.3-.4 -2.2-.4 -2.2-.3 -2.3-.5 -2.3 .8 -2.2 .7 -2.3 .7 -2.3 .6 -2.4 .6 -2.3 .5 -2.5 .3 -2.6 .4 -2.7 .5 -2.6 .6 -2.6 .7 -2.6 .9 -2.5 .9 -2.5 .9 -2.5 .7 -2.6 .8 -2.5 .6 -2.4 .6 -2.4 .5 -2.1 .7z"/><path stroke="ACCENT" d="M30.2 53.7l2.1 .8 2.3 .7 2.2 .7 2.3 .7 2.2 .7 2.3 .7 2.3 .7 2.4 .6 2.6 .5 2.6 .5 2.7 .7 2.5 .7 2.6 .8 2.7 .9 2.6 1 2.4 1 2.3 .7 2.1 .7 2 .6 1.9 .6 2 .5 2.3-.8 2.3-.8 2.4-.9 2.5-.8 2.6-.8 2.6-.7 2.6-.6 2.5-.6 2.4-.5 2.4-.6 2.4-.6 2.4-.7 2.4-.7 2.3-.7 2.3-.7 2.2-.7 2.2-.8 2.3-.7 2.5-.6 2.5-.5 2.5-.4 -2.5-.9 -2.5-.8 -2.5-.8 -2.4-.7 -2.3-.7 -2.3-.6 -2.3-.6 -2.4-.5 -2.5-.4 -2.5-.6 -2.5-.7 -2.4-.8 -2.2-.9 -2.2-.8 -2.2-.7 -2.3-.6 -2.4-.5 -2.4-.4 -2.5-.5 -2.3-.6 -2.3-.6 -2.2 .6 -2.3 .6 -2.5 .8 -2.6 .7 -2.7 .7 -2.5 .6 -2.5 .6 -2.4 .7 -2.4 .7 -2.4 .6 -2.5 .7 -2.3 .6 -2.2 .5 -2.2 .5 -2.2 .4 -2.3 .5 -2.3 .6 -2.3 .6 -2.3 .6 -2.4 .8z"/><path d="M30.2 37.5l2.5 .5 2.5 .6 2.3 .7 2.2 .9 2.2 .9 2.2 1 2.3 .9 2.2 .8 2.2 .7 2.3 .6 2.4 .7 2.4 .8 2.4 .7 2.5 .7 2.6 .7 2.6 .5 2.6 .6 2.6 .6 2.5 .6 2.4 .7 2.5 .7 2.4-.9 2.3-.9 2.3-.8 2.4-.8 2.2-.7 2.2-.6 2.1-.5 2.1-.5 2.2-.5 2.3-.6 2.5-.5 2.5-.7 2.5-.8 2.3-.7 2.4-.8 2.3-.8 2.4-.7 2.6-.6 2.7-.5 2.6-.5 2.6-.6 -2.4-.8 -2.5-.8 -2.4-.6 -2.4-.5 -2.4-.5 -2.5-.6 -2.4-.7 -2.6-.7 -2.7-.8 -2.6-.8 -2.5-.8 -2.4-.9 -2.3-.9 -2.3-.9 -2.3-.8 -2.3-.6 -2.2-.6 -2.2-.5 -2.1-.5 -2.1-.6 -2.3-.6 -2.3 .8 -2.5 .6 -2.6 .7 -2.7 .6 -2.6 .6 -2.5 .6 -2.4 .6 -2.2 .7 -2.3 .8 -2.2 .9 -2.3 .9 -2.4 .6 -2.4 .6 -2.4 .6 -2.4 .6 -2.3 .5 -2.3 .5 -2.3 .5 -2.3 .5 -2.5 .7z"/>',
];

// Generate index.html with timeline
function generateIndex(posts) {
  const template = readTemplate('index.html');

  const timelineHtml = posts.map((post, i) => {
    const tint = CARD_TINTS[i % CARD_TINTS.length];
    const doodle = CARD_DOODLES[i % CARD_DOODLES.length].replace(/ACCENT/g, tint.accent);
    return `      <a class="post-card${i === 0 ? ' featured' : ''}" href="posts/${post.slug}">
        <div class="post-card-thumb" style="background:${tint.bg}" aria-hidden="true">
          <svg class="sketch" viewBox="0 0 160 100">${doodle}</svg>
        </div>
        <div class="post-card-body">
          <time class="post-card-date">${formatDate(post.date)}</time>
          <h2 class="post-card-title">${post.title}</h2>
          <p class="post-card-excerpt">${post.excerpt}</p>
        </div>
      </a>`;
  }).join('\n');

  const homeDescription = 'I build Runta and Fennec, and write down what I learn about giving work to machines and keeping people in charge.';
  const socialMeta = socialMetaTags({
    title: SITE_TITLE,
    description: homeDescription,
    url: `${SITE_URL}/`,
  }) + homeJsonLd(homeDescription);
  const html = template.replace('{{SOCIAL_META}}', () => socialMeta).replace('{{TIMELINE}}', () => timelineHtml);
  fs.writeFileSync(path.join(ROOT, 'index.html'), html);
  console.log('Generated index.html');
}

// Generate gists.html
function generateGists(gists) {
  const template = readTemplate('gists.html');

  const gistsHtml = gists.map(gist => `      <article class="gist" id="${gist.slug}">
        <header class="gist-header">
          <h2 class="gist-title">${gist.title}</h2>
          <time class="gist-date">${formatDate(gist.date)}</time>
        </header>
        <div class="gist-content">
          ${gist.html}
        </div>
      </article>`).join('\n\n');

  const socialMeta = socialMetaTags({
    title: `Gists - ${SITE_TITLE}`,
    description: 'Short tips and snippets by Shiqi Mei.',
    url: `${SITE_URL}/gists.html`,
  });
  const html = template.replace('{{SOCIAL_META}}', () => socialMeta).replace('{{GISTS}}', () => gistsHtml);
  fs.writeFileSync(path.join(ROOT, 'gists.html'), html);
  console.log(`Generated gists.html with ${gists.length} gists`);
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
      date: formatDate(new Date()), // Use current date for projects
      url: `projects.html#${match[1]}`
    });
  }

  const index = [
    ...projects,
    ...posts.map(p => ({
      type: 'post',
      title: p.title,
      excerpt: p.excerpt,
      date: formatDate(p.date),
      url: `posts/${p.slug}`
    })),
    ...gists.map(g => ({
      type: 'gist',
      title: g.title,
      excerpt: g.excerpt || g.title,
      date: formatDate(g.date),
      url: `gists.html#${g.slug}`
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

// Bilingual posts are one page; ?lang=en / ?lang=zh picks the language (js/lang-toggle.js).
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

function postLangUrl(post, lang) {
  return `${SITE_URL}/posts/${post.slug}?lang=${lang}`;
}

// Generate one RSS 2.0 feed per language
function generateFeeds(posts) {
  for (const lang of LANGS) {
    const feedUrl = SITE_URL + lang.feedPath;
    const items = posts.map(post => {
      const link = isBilingual(post) ? postLangUrl(post, lang.code) : `${SITE_URL}/posts/${post.slug}`;
      const summary = lang.code === 'zh' ? (chineseExcerpt(post) || post.excerpt) : post.excerpt;
      return `    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <pubDate>${rfc822(post.date)}</pubDate>
      <description>${escapeXml(summary)}</description>
    </item>`;
    }).join('\n');

    // Newest post date, not the build time: the committed feed must match a fresh build (CI).
    const updated = posts.length ? rfc822(posts[0].date) : rfc822(0);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(lang.feedTitle)}</title>
    <link>${SITE_URL}/</link>
    <description>${escapeXml(SITE_DESCRIPTION)}</description>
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
// Each bilingual post is listed as the English and Chinese versions plus the
// language-neutral URL (x-default), all linked to each other with hreflang.
function generateSitemap(posts) {
  const entry = (loc, extra = '') => `  <url>
    <loc>${escapeXml(loc)}</loc>
${extra}  </url>`;

  const pages = ['/', '/about.html', '/gists.html', '/projects.html'].map(p => entry(SITE_URL + p));

  const postEntries = posts.flatMap(post => {
    const lastmod = `    <lastmod>${isoDate(post.date)}</lastmod>\n`;
    const neutral = `${SITE_URL}/posts/${post.slug}`;
    if (!isBilingual(post)) return [entry(neutral, lastmod)];
    const alternates = [
      ...LANGS.map(lang => `    <xhtml:link rel="alternate" hreflang="${lang.hreflang}" href="${escapeXml(postLangUrl(post, lang.code))}"/>\n`),
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${escapeXml(neutral)}"/>\n`,
    ].join('');
    return [
      ...LANGS.map(lang => entry(postLangUrl(post, lang.code), lastmod + alternates)),
      entry(neutral, lastmod + alternates),
    ];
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

// Main build function
function build() {
  console.log('Building site...\n');

  const posts = readMarkdownFiles('src/posts');
  const gists = readMarkdownFiles('src/gists');

  generatePosts(posts);
  generateIndex(posts);
  generateGists(gists);
  generateSearchIndex(posts, gists);
  generateSitemap(posts);
  generateFeeds(posts);
  generateRobots();
  generateLlmsTxt(posts, gists);

  console.log('\nBuild complete!');
}

build();
