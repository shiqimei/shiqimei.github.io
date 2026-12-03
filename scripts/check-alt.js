// Alt text (BLO-44): every figure says what it means, in the language of the page it is on, so a screen reader
// or a reader whose images did not load still gets the point. Checked on the committed site, like check-share.
//
// Every built page (all .html in git except templates/):
//   - every <img> has an alt attribute
//   - alt="" only on a decorative image: role="presentation" / "none" or aria-hidden="true" on it or around it
//   - the alt is in the language of the place it sits (nearest lang attribute, else <html lang>): Chinese text on
//     zh pages, no Chinese characters on English ones
//   - no placeholder alt: the file name, a bare "image" / "illustration" / "图片" / "插图" and the like, "TODO", "…"
//   - an inline <svg> is hidden from screen readers (aria-hidden on it or around it) or has a name
//     (role="img" with aria-label / aria-labelledby or a <title>)
// Article images (inside .post-content), on top:
//   - the alt explains the figure, not just names it: at least 8 English words, or 12 Chinese characters and words.
//     Titles such as "GraphRAG Pipeline" or "治理之门" fail; write one or two sentences on what the figure shows
//   - the English and Chinese pages of a post show the same figures, so each has an alt in both languages
// Feeds (feed.xml, zh/feed.xml): each figure in an item's content:encoded carries the same alt as the same figure
// on the page the item links to (the n-th image of each).
// The full-screen figure viewer copies the alt of the figure it opens; check-lightbox checks that in a browser.
//
// Usage: node scripts/check-alt.js [--root <dir>]
// Exit code 1 on any problem; each is printed to stderr as "<file>: <problem>" with the Markdown line when known.
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { blankComments } from './html-comments.js';

const HAN = /\p{Script=Han}/u;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] !== '#' ? (ENTITIES[e.toLowerCase()] ?? m)
  : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
const attr = (tag, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(tag); return m ? decode(m[1]) : null; };
const show = s => (s.length > 70 ? JSON.stringify(s.slice(0, 70)) + '…' : JSON.stringify(s));

// Words that say "there is a picture here" and nothing else
const GENERIC = /^(?:an? )?(?:image|img|picture|pic|photo|photograph|illustration|figure|fig|diagram|chart|graph|screenshot|icon|logo|banner|hero|cover|thumbnail|placeholder|untitled|alt|alt text|todo|图|图片|插图|配图|示意图|图示|截图|照片|图表|封面|题图|头图|待补|待定)\s*\d*[.。]?$/i;
const MIN_WORDS = { en: 8, zh: 12 };

// Size of an alt in "words": English words, or Chinese characters plus Latin words in a Chinese alt
export function altSize(alt, lang) {
  const latin = (alt.replace(/\p{Script=Han}/gu, ' ').match(/[A-Za-z0-9][\w'’.-]*/g) || []).length;
  return lang === 'zh' ? (alt.match(/\p{Script=Han}/gu) || []).length + latin : latin;
}

// Problems with one image's alt text. lang: 'en' | 'zh'; article: inside the post body
export function altProblems({ alt, src = '', lang, article = false, decorative = false }) {
  if (alt === null) return ['no alt attribute (write one in the page\'s language, or alt="" role="presentation" if it is decoration)'];
  const text = alt.trim();
  if (!text) return decorative ? [] : ['alt="" but the image is not marked decorative (describe it, or add role="presentation" if it carries no meaning)'];
  const problems = [];
  if (lang === 'zh' && !HAN.test(text)) problems.push(`alt ${show(text)} on a Chinese page has no Chinese`);
  if (lang === 'en' && HAN.test(text)) problems.push(`alt ${show(text)} on an English page is in Chinese`);
  const file = decodeURIComponent(src.split(/[?#]/)[0].split('/').pop() || '');
  const norm = s => s.toLowerCase().replace(/\.(svg|png|jpe?g|webp|gif|avif)$/i, '').replace(/[\s_-]+/g, ' ').trim();
  if (GENERIC.test(text) || /\bTODO\b/.test(text) || /^[.…\s]*$/.test(text)) problems.push(`placeholder alt ${show(text)}`);
  else if (file && norm(text) === norm(file)) problems.push(`alt ${show(text)} is just the file name`);
  else if (/\.(svg|png|jpe?g|webp|gif|avif)\b/i.test(text)) problems.push(`alt ${show(text)} contains a file name`);
  else if (article && altSize(text, lang) < MIN_WORDS[lang]) {
    problems.push(`alt ${show(text)} only names the figure; say in a sentence or two what it shows (${lang === 'zh' ? `${MIN_WORDS.zh}+ Chinese characters` : `${MIN_WORDS.en}+ words`})`);
  }
  return problems;
}

// Walk a page's tags, keeping track of language, hiding and the article body. Calls visit(kind, tag, state, line)
// for every <img> and <svg>. Comments, scripts, styles and template literals are skipped.
export function walkImages(html, visit) {
  const page = blankComments(html);
  const htmlLang = (attr((/<html\b[^>]*>/i.exec(page) || [''])[0], 'lang') || 'en').toLowerCase();
  const stack = [{ name: '#root', lang: htmlLang, hidden: false, article: false }];
  const re = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let m;
  while ((m = re.exec(page))) {
    if (m[1]) continue;
    const [tag, , closing, rawName, rest] = m;
    const name = rawName.toLowerCase();
    if (closing) {
      const i = stack.map(s => s.name).lastIndexOf(name);
      if (i > 0) stack.length = i;
      continue;
    }
    const top = stack[stack.length - 1];
    const lang = (attr(tag, 'lang') || top.lang).toLowerCase();
    const hidden = top.hidden || attr(tag, 'aria-hidden') === 'true';
    const article = top.article || /(?:^|\s)post-content(?:\s|$)/.test(attr(tag, 'class') || '');
    const state = { lang: lang.startsWith('zh') ? 'zh' : 'en', hidden, article, inSvg: stack.some(s => s.name === 'svg') };
    if (name === 'img' || (name === 'svg' && !state.inSvg)) {
      const line = page.slice(0, m.index).split('\n').length;
      const svgBody = name === 'svg' ? page.slice(m.index, page.indexOf('</svg>', m.index) + 6) : '';
      visit(name, tag, state, line, svgBody);
    }
    if (!VOID.has(name) && !/\/\s*$/.test(rest)) stack.push({ name, lang, hidden, article });
  }
}

// The Markdown line that wrote an article image, so the author knows where to fix it
function sourceLine(root, page, src) {
  const m = /^(zh\/)?posts\/([^/]+?)(?:\.html|\/index\.html)$/.exec(page);
  const file = m && path.join(root, 'src/posts', m[2] + '.md');
  if (!file || !fs.existsSync(file)) return null;
  const want = m[1] ? 'zh' : 'en';
  let lang = null, shared = null, own = null;
  fs.readFileSync(file, 'utf-8').split('\n').forEach((l, i) => {
    const open = /<div class="lang-(en|zh)"/.exec(l);
    if (open) lang = open[1];
    if (!l.includes(`src="${src}"`)) return;
    if (/\sdata-alt-zh=/.test(l)) shared ??= i + 1;
    else if (lang === want || lang === null) own ??= i + 1;
  });
  const line = own ?? shared;
  return line && `src/posts/${m[2]}.md:${line}${line === shared && want === 'zh' ? ' data-alt-zh' : ''}`;
}

export function checkAlt(root) {
  const errors = [];
  const fail = (where, msg) => errors.push(`${where}: ${msg}`);
  // The site's pages: what git tracks or would track; outside a git checkout (tests), every .html below root
  const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '*.html'], { cwd: root, encoding: 'utf-8' });
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e => {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    return e.isDirectory() ? (/^(?:\.|node_modules$)/.test(e.name) ? [] : walk(rel)) : rel.endsWith('.html') ? [rel] : [];
  });
  const inGit = listed.status === 0 && spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf-8' }).stdout.trim() === fs.realpathSync(root);
  const pages = (inGit ? listed.stdout.split('\n') : walk(''))
    .filter(f => f && !f.startsWith('templates/') && !f.startsWith('node_modules/') && fs.existsSync(path.join(root, f)));
  const figures = new Map(); // page -> [{ src, alt }] article images in order
  let images = 0, svgs = 0;

  for (const page of pages) {
    const html = fs.readFileSync(path.join(root, page), 'utf-8');
    const list = [];
    walkImages(html, (kind, tag, s, line, svgBody) => {
      if (kind === 'svg') {
        svgs++;
        const named = attr(tag, 'role') === 'img' && (attr(tag, 'aria-label') || attr(tag, 'aria-labelledby') || /<title\b[^>]*>[^<]*\S/.test(svgBody));
        if (!s.hidden && !named) fail(`${page}:${line}`, 'inline <svg> is neither hidden (aria-hidden="true") nor named (role="img" with aria-label or <title>)');
        return;
      }
      images++;
      const src = attr(tag, 'src') || '';
      const alt = attr(tag, 'alt');
      const role = attr(tag, 'role');
      const decorative = s.hidden || role === 'presentation' || role === 'none';
      if (s.article) list.push({ src, alt: alt ?? '' });
      const problems = altProblems({ alt, src, lang: s.lang, article: s.article && !decorative, decorative });
      const where = (s.article && sourceLine(root, page, src)) || null;
      for (const p of problems) fail(`${page}:${line}`, `${src}: ${p}${where ? ` (${where})` : ''}`);
    });
    figures.set(page, list);
  }

  // Both language pages of a post show the same figures
  for (const [page, list] of figures) {
    const m = /^posts\/([^/]+)\.html$/.exec(page);
    const zh = m && figures.get(`zh/posts/${m[1]}.html`);
    if (!zh) continue;
    const count = l => l.reduce((c, f) => c.set(f.src, (c.get(f.src) || 0) + 1), new Map());
    const en = count(list), cn = count(zh);
    for (const src of new Set([...en.keys(), ...cn.keys()])) {
      if ((en.get(src) || 0) !== (cn.get(src) || 0)) {
        fail(page, `${src} is shown ${en.get(src) || 0}x on the English page and ${cn.get(src) || 0}x on the Chinese page: give each figure an alt in both languages`);
      }
    }
  }

  // Feeds: the same alt as the figure on the page
  let feedImages = 0;
  for (const feed of ['feed.xml', 'zh/feed.xml']) {
    const file = path.join(root, feed);
    if (!fs.existsSync(file)) continue;
    for (const item of fs.readFileSync(file, 'utf-8').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const link = (/<link>([^<]+)<\/link>/.exec(item[1]) || [])[1];
      const content = (/<content:encoded><!\[CDATA\[([\s\S]*?)\]\]><\/content:encoded>/.exec(item[1]) || [])[1];
      if (!link || !content) continue;
      const p = decodeURIComponent(new URL(link).pathname).replace(/^\//, '').replace(/\/$/, '');
      const page = [`${p}.html`, `${p}/index.html`, p].find(f => figures.has(f));
      const onPage = page ? figures.get(page) : null;
      const imgs = [...content.matchAll(/<img\b[^>]*>/g)].map(t => ({ src: attr(t[0], 'src') || '', alt: attr(t[0], 'alt') }));
      feedImages += imgs.length;
      if (onPage && onPage.length !== imgs.length) fail(feed, `${link}: ${imgs.length} images in the feed, ${onPage.length} on the page`);
      imgs.forEach((img, i) => {
        const lang = feed.startsWith('zh/') ? 'zh' : 'en';
        for (const pr of altProblems({ alt: img.alt, src: img.src, lang })) fail(feed, `${link} image ${i + 1} ${img.src}: ${pr}`);
        const want = onPage && onPage[i];
        if (want && img.alt !== null && img.alt !== want.alt) fail(feed, `${link} image ${i + 1}: alt ${show(img.alt)} differs from the page's ${show(want.alt)}`);
      });
    }
  }
  return { errors, pages: pages.length, images, svgs, feedImages };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rootArg = process.argv.indexOf('--root');
  const root = rootArg > 0 ? path.resolve(process.argv[rootArg + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const r = checkAlt(root);
  for (const e of r.errors) console.error(e);
  console.log(`Alt text: ${r.images} images and ${r.svgs} inline SVGs on ${r.pages} pages, ${r.feedImages} feed images: ${r.errors.length ? `${r.errors.length} problem${r.errors.length === 1 ? '' : 's'}` : 'all good'}`);
  process.exit(r.errors.length ? 1 : 0);
}
