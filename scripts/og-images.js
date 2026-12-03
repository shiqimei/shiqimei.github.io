// Share preview images (og:image / twitter:image), 1200x630 PNG, drawn in the site's sketchbook style.
//
//   images/og/site.png          one card for the whole site (home, gists, and posts under the "site" style)
//   images/og/<slug>.png        one card per post: English title + byline (skipped when the post sets its own ogImage)
//   images/og/zh/<slug>.png     the same card with the post's title_zh, for its Chinese page under /zh/posts/
//   images/og/zh/site.png       the site card in Chinese, for /zh/, /zh/about.html, /zh/projects.html and /zh/gists.html
//
// Rendering uses the site's own fonts (fonts/*.woff2) in headless Chrome, the same browser check-a11y already uses.
// Chinese text uses LXGW WenKai from node_modules (scripts/og/zh-font.js): Chrome loads only the font chunks the
// title needs, and no font is committed. A title_zh with a character the font lacks fails the build and --check,
// instead of drawing a fallback glyph. Every post with a title_zh gets a Chinese card, including the posts with a
// hand-drawn ogImage (that image stays on their English page).
// Nothing is fetched from the network. The PNGs are committed; images/og/manifest.json stores a hash of
// each card's inputs, so a normal build renders nothing and Chrome only starts when a title, date or the
// card design changed.
//
//   node scripts/og-images.js            render missing or stale cards (part of npm run build)
//   node scripts/og-images.js --check    fail if any card is missing or stale, without rendering (CI)
//   node scripts/og-images.js --force    render every card again
//   node scripts/og-images.js --out <dir> --only <slug,...>
//                                        render samples into <dir> (manifest untouched)
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import UPNG from 'upng-js';
import { CARD_TINTS, CARD_DOODLES } from './sketch-art.js';
import { zhFont, zhFontLacks, ZH_FONT_FAMILY } from './og/zh-font.js';
import { keepWordsTogether, withoutGlue, zhWords } from './og/zh-words.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'images/og');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const ORIGIN = 'https://og.invalid'; // requests to it are answered from the repo; anything else is refused
const W = 1200, H = 630;

const args = process.argv.slice(2);
const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const CHECK = args.includes('--check');
const FORCE = args.includes('--force');
const SAMPLE_DIR = opt('--out');
const ONLY = opt('--only') ? new Set(opt('--only').split(',')) : null;

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf-8');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FRAME = read('scripts/og/frame.svg-part');
const HERO = read('templates/index.html').match(/<div class="hero-art"[^>]*>\s*(<svg[\s\S]*?<\/svg>)/)[1];
const BRAND = read('templates/post.html').match(/<svg class="brand-mark sketch"[\s\S]*?<\/svg>/)[0];

// Fixed per slug, so adding a post does not change (and re-render) every other card
function artFor(slug) {
  const h = crypto.createHash('sha1').update(slug).digest();
  return { tint: CARD_TINTS[h[0] % CARD_TINTS.length], doodle: CARD_DOODLES[h[1] % CARD_DOODLES.length] };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateText(date) {
  const d = new Date(date);
  const [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
  return `${MONTHS[m]} ${day}, ${y}`;
}
// As the Chinese page writes it (formatDateZh in build.js): 2026 年 2 月 24 日
function dateTextZh(date) {
  const d = new Date(date);
  return `${d.getUTCFullYear()} 年 ${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日`;
}

const STYLE = `
@font-face { font-family: 'Source Serif 4'; font-weight: 400; src: url(/fonts/source-serif-4-latin.woff2) format('woff2'); }
@font-face { font-family: 'Source Serif 4'; font-weight: 400; src: url(/fonts/source-serif-4-latin-ext.woff2) format('woff2'); unicode-range: U+0100-024F, U+1E00-1EFF; }
@font-face { font-family: 'Inter'; font-weight: 400 600; src: url(/fonts/inter-latin.woff2) format('woff2'); }
* { margin: 0; padding: 0; box-sizing: border-box; }
html, body { width: ${W}px; height: ${H}px; overflow: hidden; }
body { background: #faf7f0; color: #24211d; font-family: 'Inter', sans-serif; -webkit-font-smoothing: antialiased; position: relative; }
.sketch path { fill: none; stroke: #24211d; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.sketch .clay { stroke: #d0704a; } .sketch .sage { stroke: #7d8c6b; } .sketch .sky { stroke: #6f8fa8; } .sketch .faint { stroke: #958e84; }
.sketch .frame { stroke: #cfc5b1; stroke-width: 3; }
.sketch .dash { stroke-dasharray: 6 8; }
.left { position: absolute; left: 76px; top: 64px; bottom: 60px; width: 570px; display: flex; flex-direction: column; }
.site .left { width: 640px; }
.label { display: flex; align-items: center; gap: 12px; font-weight: 600; font-size: 22px; letter-spacing: .08em; text-transform: uppercase; color: #b45a37; }
.label svg { width: 40px; height: 40px; }
.label svg path { stroke-width: 2.4; }
.titlebox { flex: 1; display: flex; flex-direction: column; justify-content: center; min-height: 0; margin: 18px 0; }
h1 { font-family: 'Source Serif 4', serif; font-weight: 400; letter-spacing: -0.02em; line-height: 1.08; overflow-wrap: break-word; text-wrap: pretty; }
.underline { width: 260px; height: 16px; margin-top: 22px; flex-shrink: 0; }
h1 { flex-shrink: 0; }
.sub { font-size: 26px; color: #5f5952; line-height: 1.4; }
.post .left { top: 56px; bottom: 86px; width: 430px; }
.post .titlebox { margin: 0; }
.art { position: absolute; left: 532px; top: 112px; width: 380px; height: 380px; }
.art .tint { position: absolute; inset: 12px; border-radius: 24px; }
.art svg { position: absolute; }
.art .frame-svg { inset: 0; width: 380px; height: 380px; }
.art .doodle { left: 14px; top: 102px; width: 352px; height: 220px; }
.art .doodle path { stroke-width: 1.7; }
.meta { position: absolute; left: 944px; right: 60px; top: 112px; display: flex; flex-direction: column; gap: 14px; }
.meta svg { width: 44px; height: 44px; }
.meta svg path { stroke-width: 2.4; }
.meta .name { font-weight: 600; font-size: 22px; letter-spacing: .08em; text-transform: uppercase; color: #b45a37; }
.meta .date, .meta .site { font-size: 21px; color: #5f5952; line-height: 1.3; }
.meta .rule { width: 60px; height: 2px; background: #cfc5b1; border-radius: 2px; }
.hero { position: absolute; right: 40px; top: 70px; width: 520px; height: 470px; }
`;

// Chinese cards only, so a font change never touches the English cards
const ZH_STYLE = `
:lang(zh) h1 { font-family: 'Source Serif 4', '${ZH_FONT_FAMILY}', serif; letter-spacing: 0; line-height: 1.3; text-wrap: balance; }
:lang(zh) h1 .w { white-space: nowrap; }
:lang(zh) .meta .date { font-family: 'Inter', '${ZH_FONT_FAMILY}', sans-serif; }
`;

const underline = `<svg class="underline sketch" viewBox="0 0 340 20" aria-hidden="true">${FRAME.match(/<path class="clay"[^>]*\/>/)[0]}</svg>`;

// Layout for where cards get cropped or covered:
// - WeChat shows a small square cut from the middle (x 285-915), so the doodle frame sits entirely inside it.
// - X lays the title over the bottom-left of the image, so nothing that matters sits in the bottom ~80px;
//   byline, date and domain live in the top-right column.
// Line breaks in a Chinese title fall between words, never inside one:
// - a short "系列：篇名" title ("新引擎：上下文协议") breaks only after the colon
// - a Latin run ("gzip --rsyncable：", "WebSocket", "「0 tokens」") stays whole
// - Chinese text is split into words with Intl.Segmenter (ICU's Chinese dictionary), so 转变 or 作为 is not cut
// - closing punctuation sticks to the word before it, an opening 「 or （ to the word after it
// - words ICU splits wrongly (剪|贴|板) and a number with its unit (23 秒) are glued with WORD JOINER in readCards
//   (scripts/og/zh-words.js), so no line ends inside them
const ZH_WORDS = zhWords;
function titleZhHtml(title) {
  const pair = title.match(/^([^\x21-\x7e：]{1,5}：)([^\x21-\x7e：]{1,6})$/);
  if (pair) return `<span class="w">${esc(pair[1])}</span><span class="w">${esc(pair[2])}</span>`;
  const units = [];
  for (const [i, part] of title.split(/(「[\x20-\x7e]+」|[\x21-\x7e]+)/).entries()) {
    if (i % 2) { units.push(part); continue; }
    for (const { segment } of ZH_WORDS.segment(part)) units.push(segment);
  }
  const merged = [];
  let open = '';
  for (const u of units) {
    if (/^[「（《“]+$/.test(u)) { open += u; continue; }
    if (/^[：，、。！？；）」》”]+$/.test(u) && merged.length && !/^\s+$/.test(merged.at(-1))) { merged[merged.length - 1] += u; continue; }
    merged.push(open + u);
    open = '';
  }
  if (open) merged.push(open);
  return merged.map(u => (/^\s+$/.test(u) || [...u].length < 2 ? esc(u) : `<span class="w">${esc(u)}</span>`)).join('');
}

function postCardHtml(card) {
  const doodle = card.doodle.replace(/ACCENT/g, card.tint.accent);
  const zh = card.lang === 'zh';
  return `<!doctype html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="utf-8"><style>${STYLE}${zh ? zhFont().css + ZH_STYLE : ''}</style></head><body class="post">
<div class="left">
  <div class="titlebox"><h1 id="t">${zh ? titleZhHtml(card.title) : esc(card.title)}</h1>${underline}</div>
</div>
<div class="art">
  <div class="tint" style="background:${card.tint.bg}"></div>
  <svg class="frame-svg sketch" viewBox="0 0 440 390" preserveAspectRatio="none">${FRAME.match(/<path class="frame"[^>]*\/>/)[0]}</svg>
  <svg class="doodle sketch" viewBox="0 0 160 100">${doodle}</svg>
</div>
<div class="meta">
  ${BRAND}
  <div class="name">Shiqi Mei</div>
  <div class="rule"></div>
  <div class="date">${esc(zh ? dateTextZh(card.date) : dateText(card.date))}</div>
  <div class="site">shiqimei.github.io</div>
</div>
</body></html>`;
}

function siteCardHtml() {
  const hero = HERO.replace('<svg class="sketch"', '<svg class="sketch hero"');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>${STYLE}</style></head><body class="site">
<div class="left">
  <div class="label">${BRAND}<span>shiqimei.github.io</span></div>
  <div class="titlebox"><h1 id="t">A sketchbook for the age of agents.</h1>${underline}</div>
  <div class="sub">Shiqi Mei writes about giving work to machines and keeping people in charge.</div>
</div>
${hero}
</body></html>`;
}

// The site card in Chinese: the Chinese home page's hero line (ZH_HOME.heroTitle in build.js, read from there so the
// two never drift) over a Chinese version of the English card's line. Its own style and markup go into this card's
// hash only, so adding it changed no other card.
const ZH_SITE = {
  title: read('scripts/build.js').match(/heroTitle: '([^']*)'/)[1],
  sub: '石琦记下把工作交给机器、同时让人始终掌控的心得。',
};
const ZH_SITE_STYLE = `
:lang(zh) .sub { font-family: 'Inter', '${ZH_FONT_FAMILY}', sans-serif; }
`;
function zhSiteCardHtml(card) {
  const hero = HERO.replace('<svg class="sketch"', '<svg class="sketch hero"');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${STYLE}${zhFont().css}${ZH_STYLE}${ZH_SITE_STYLE}</style></head><body class="site">
<div class="left">
  <div class="label">${BRAND}<span>shiqimei.github.io</span></div>
  <div class="titlebox"><h1 id="t">${titleZhHtml(card.title)}</h1>${underline}</div>
  <div class="sub">${esc(card.sub)}</div>
</div>
${hero}
</body></html>`;
}

// Largest title size (in 2px steps) that keeps the title inside its box, at most 5 lines (4 on the site card)
const FIT = `(() => {
  const t = document.getElementById('t'), box = t.parentElement, line = box.querySelector('.underline');
  const site = document.body.classList.contains('site');
  const area = box.parentElement.getBoundingClientRect();
  const top = site ? document.querySelector('.label').getBoundingClientRect().bottom + 16 : area.top;
  const bottom = site ? document.querySelector('.sub').getBoundingClientRect().top - 16 : area.bottom;
  for (let s = site ? 84 : 76; s > 36; s -= 2) {
    t.style.fontSize = s + 'px';
    const lines = Math.round(t.offsetHeight / parseFloat(getComputedStyle(t).lineHeight));
    if (lines <= (site ? 4 : 5) && t.getBoundingClientRect().top >= top && line.getBoundingClientRect().bottom <= bottom && t.scrollWidth <= t.clientWidth) return s;
  }
  t.style.fontSize = '36px';
  return 36;
})()`;

// The title's lines as drawn, to spot a break inside a word in the build output
const LINES = `(() => {
  const lines = [];
  let top = null;
  const walk = document.createTreeWalker(document.getElementById('t'), NodeFilter.SHOW_TEXT);
  for (let node; (node = walk.nextNode());) {
    for (let i = 0; i < node.data.length; i++) {
      const r = document.createRange();
      r.setStart(node, i); r.setEnd(node, i + 1);
      const box = r.getClientRects()[0];
      if (box && box.width && (top === null || box.top > top + 5)) { top = box.top; lines.push(''); }
      if (lines.length) lines[lines.length - 1] += node.data[i];
    }
  }
  return lines.map(l => l.replace(/[\u2060]/g, '').replace(/\u00a0/g, ' ').trim());
})()`;

function readCards() {
  const cards = [];
  for (const file of fs.readdirSync(path.join(ROOT, 'src/posts')).sort()) {
    if (!file.endsWith('.md')) continue;
    const slug = file.slice(0, -3);
    if (ONLY && !ONLY.has(slug)) continue;
    const { data } = matter(read(`src/posts/${file}`));
    const date = data.date instanceof Date ? data.date.toISOString().slice(0, 10) : String(data.date);
    const art = artFor(slug);
    // A post with its own ogImage (drawn by hand, in English) keeps it on its English page; its Chinese page still
    // gets a Chinese card
    if (!data.ogImage || ONLY) cards.push({ file: `${slug}.png`, slug, title: data.title, date, ...art });
    if (data.title_zh) cards.push({ file: `zh/${slug}.png`, slug, lang: 'zh', title: keepWordsTogether(data.title_zh), date, ...art });
  }
  if (!ONLY) cards.unshift({ file: 'site.png', site: true }, { file: 'zh/site.png', site: true, lang: 'zh', title: keepWordsTogether(ZH_SITE.title), sub: ZH_SITE.sub });
  return cards;
}

// A card is paper, ink and a few accent colours: a 96-colour palette PNG looks the same at about a third of the size
const PALETTE_COLORS = 96;
function shrink(png) {
  const img = UPNG.decode(png);
  return Buffer.from(UPNG.encode(UPNG.toRGBA8(img), img.width, img.height, PALETTE_COLORS));
}

// Everything that changes a card's pixels goes into its hash
const DESIGN = crypto.createHash('sha1')
  .update(STYLE).update(FRAME).update(HERO).update(BRAND).update(FIT).update(postCardHtml.toString()).update(titleZhHtml.toString()).update(siteCardHtml.toString()).update(shrink.toString()).update(String(PALETTE_COLORS))
  .digest('hex');
// Chinese cards also depend on their own style and the font (its CSS lists every chunk; VERSION pins the release)
const zhDesign = () => crypto.createHash('sha1').update(ZH_STYLE).update(dateTextZh.toString()).update(zhFont().css).update(zhFont().version).digest('hex');
const hashOf = card => crypto.createHash('sha1').update(DESIGN).update(card.lang === 'zh' ? zhDesign() : '')
  .update(card.site && card.lang === 'zh' ? zhSiteCardHtml.toString() + ZH_SITE_STYLE : '')
  .update(JSON.stringify(card)).digest('hex').slice(0, 16);

function findChrome() {
  return [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    .filter(Boolean).find(p => fs.existsSync(p));
}

async function render(cards, outDir) {
  const { default: puppeteer } = await import('puppeteer-core');
  const chrome = findChrome();
  if (!chrome) throw new Error('og-images: Chrome not found (set CHROME_PATH)');
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    let html = '';
    page.on('request', req => {
      const url = new URL(req.url());
      if (url.origin !== ORIGIN) return req.abort();
      if (url.pathname === '/') return req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      const file = path.join(ROOT, decodeURIComponent(url.pathname));
      if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return req.respond({ status: 404, body: '' });
      req.respond({ status: 200, contentType: file.endsWith('.woff2') ? 'font/woff2' : 'application/octet-stream', body: fs.readFileSync(file) });
    });
    for (const card of cards) {
      html = card.site ? (card.lang === 'zh' ? zhSiteCardHtml(card) : siteCardHtml()) : postCardHtml(card);
      await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
      // unicode-range chunks load lazily: ask for the title's characters, then wait once the size is fitted
      if (card.lang === 'zh') await page.evaluate(f => document.fonts.load(`400 76px '${f}'`, document.body.textContent), ZH_FONT_FAMILY);
      await page.evaluate(() => document.fonts.ready);
      const size = await page.evaluate(FIT);
      await page.evaluate(() => document.fonts.ready);
      const lines = card.lang === 'zh' ? await page.evaluate(LINES) : null;
      const shot = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: W, height: H } });
      fs.writeFileSync(path.join(outDir, card.file), shrink(shot));
      console.log(`  ${card.file} (title ${size}px)${lines ? ': ' + lines.join(' / ') : ''}`);
    }
  } finally {
    await browser.close();
  }
}

// Chinese titles may only use characters the Chinese font has (ASCII comes from the Latin fonts)
function uncovered(cards) {
  return cards.filter(c => c.lang === 'zh')
    .map(c => [c.file, zhFontLacks(withoutGlue(c.title) + (c.sub || ''))])
    .filter(([, missing]) => missing.length);
}

async function main() {
  const started = Date.now();
  const cards = readCards();
  const missing = uncovered(cards);
  if (missing.length) {
    for (const [file, chars] of missing) console.error(`og-images: ${file}: the Chinese font (${ZH_FONT_FAMILY}) has no ${chars.join(' ')}: reword the title_zh`);
    process.exit(1);
  }

  if (SAMPLE_DIR) {
    fs.mkdirSync(path.join(SAMPLE_DIR, 'zh'), { recursive: true });
    await render(cards, SAMPLE_DIR);
    return;
  }

  const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf-8')) : {};
  const wanted = Object.fromEntries(cards.map(c => [c.file, hashOf(c)]));
  const stale = cards.filter(c => FORCE || manifest[c.file] !== wanted[c.file] || !fs.existsSync(path.join(OUT_DIR, c.file)));
  const onDisk = fs.existsSync(OUT_DIR)
    ? fs.readdirSync(OUT_DIR, { recursive: true }).filter(f => f !== 'manifest.json' && fs.statSync(path.join(OUT_DIR, f)).isFile())
    : [];
  const orphans = [...new Set([...Object.keys(manifest), ...onDisk])].filter(f => !(f in wanted));

  if (CHECK) {
    for (const c of stale) console.error(`og-images: ${c.file} is missing or out of date`);
    for (const f of orphans) console.error(`og-images: images/og/${f} belongs to no card`);
    if (stale.length || orphans.length) {
      console.error('Run `node scripts/og-images.js` and commit images/og/.');
      process.exit(1);
    }
    console.log(`Share images: ${cards.length}/${cards.length} up to date`);
    return;
  }

  fs.mkdirSync(path.join(OUT_DIR, 'zh'), { recursive: true });
  for (const f of orphans) fs.rmSync(path.join(OUT_DIR, f), { force: true });
  if (stale.length) {
    console.log(`Rendering ${stale.length} share image(s):`);
    await render(stale, OUT_DIR);
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(wanted, null, 2) + '\n');
  console.log(`Share images: ${cards.length} cards, ${stale.length} rendered, ${orphans.length} removed (${Date.now() - started} ms)`);
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
