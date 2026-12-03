// Printing and "Save as PDF" (BLO-59). In headless Chrome with print media and a dark system setting
// (so the dark-scheme colours can never leak onto paper), English and /zh/ pages of posts with figures,
// code, tables, external links and a contents list:
//   - hidden: site header (nav, search), language switch, contents list, section links, copy buttons,
//     Reading on (previous / next, related, RSS), footer, search palette, reading progress bar and back-to-top
//     button (BLO-63, in their on-screen state); and no other button, nav,
//     summary or input shows. Each of these must exist on at least one checked page, so a renamed class fails
//     instead of passing unnoticed
//   - kept: title, date line, text, every figure, every code block
//   - every external link in the text prints its address after it (Chinese pages in full-width brackets);
//     links within the site, anchors and figure links print nothing
//   - the text runs the full width of the page; code wraps (no line cut at the card edge) and tables fit
//   - black on white: page white, every text colour at least 4.5:1 on white, no dark background anywhere
//   - code, tables and figures keep together (break-inside: avoid), headings stay with what follows
//   - page.pdf() on A4: the page count matches the length of the printed article
//
//   node scripts/check-print.js [--only <slug>] [--pdf-dir <dir>]   (--pdf-dir keeps the PDFs)
//
// CHECK_PRINT_CSS=<file> serves that file as /css/style.css (scripts/tests/check-print.test.js breaks it on purpose).
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the check is skipped locally (warning) but fails in CI.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const ONLY = opt('--only');
const PDF_DIR = opt('--pdf-dir');

// Long posts covering figures (ralph, rag), code (ralph, rsync), tables (rag has 11, ralph 2, rsync 1),
// external links (end-of-human-bandwidth, ralph), a contents list and the series line (end-of-human-bandwidth)
export const SLUGS = ['rag-architectures-overview', 'ralph-wiggum-loop-claude-code', 'rsync-fuzzy-gzip-rsyncable', 'end-of-human-bandwidth'];
// [selector, must appear on at least one checked page]
const HIDDEN = [
  ['.site-header', true], ['.site-nav', true], ['.search-btn', true], ['.lang-toggle', true], ['.toc', true],
  ['.section-link', true], ['.copy-btn', true], ['.read-next', true], ['.read-next-pager', true],
  ['.read-next-related', true], ['.read-next-subscribe', true], ['.site-footer', true], ['.read-progress', true], ['.to-top', true],
  ['.search-modal', false], ['.topic-filter', false], ['.lightbox', false],
];
// A4 with the @page margins in css/style.css (15 mm left/right, 16 + 18 mm top/bottom), in CSS px
const MM = 96 / 25.4;
const A4_TEXT_WIDTH = Math.round((210 - 30) * MM);
const A4_TEXT_HEIGHT = Math.round((297 - 34) * MM);

const failures = [];
const { findChrome, serve } = await import('./browser.js');
const chrome = findChrome();
if (!chrome) {
  if (process.env.CI) { console.error('check-print: Chrome not found (set CHROME_PATH)'); process.exit(1); }
  console.warn('check-print: Chrome not found, skipped');
  process.exit(0);
}
const { default: puppeteer } = await import('puppeteer-core');
const files = process.env.CHECK_PRINT_CSS ? { '/css/style.css': path.resolve(process.env.CHECK_PRINT_CSS) } : {};
const server = await serve(ROOT, files);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
const slugs = SLUGS.filter(s => !ONLY || s === ONLY);
if (!slugs.length) { console.error(`check-print: --only ${ONLY} is not one of ${SLUGS.join(', ')}`); process.exit(1); }
const seen = new Set();
const report = [];

// Runs in the page: every problem with the printed layout
function inspect(HIDDEN) {
  const problems = [];
  const found = [];
  const visible = el => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    return [...el.getClientRects()].some(r => r.width > 0 && r.height > 0);
  };
  const short = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  for (const [sel] of HIDDEN) {
    const els = [...document.querySelectorAll(sel)];
    if (els.length) found.push(sel);
    const shown = els.filter(visible);
    if (shown.length) problems.push(`${sel} prints (${shown.length} of ${els.length} shown)`);
  }
  for (const el of document.querySelectorAll('button, input, select, textarea, summary, nav, header.site-header, footer, kbd')) {
    if (visible(el)) problems.push(`a ${short(el)} prints; buttons, navigation and form controls belong on screen only`);
  }
  const content = document.querySelector('.post-content');
  for (const sel of ['.post-title', '.post-meta', '.post-content']) {
    const el = document.querySelector(sel);
    if (!el || !visible(el)) problems.push(`${sel} does not print`);
  }
  if (!content) return { problems, found };
  // only the language block of this page counts (the other one is hidden on screen too)
  const inPage = el => visible(el) || !el.closest('.lang-en, .lang-zh') || getComputedStyle(el.closest('.lang-en, .lang-zh')).display !== 'none';
  const imgs = [...content.querySelectorAll('img')].filter(inPage);
  for (const img of imgs) if (!visible(img) || !img.complete || !img.naturalWidth) problems.push(`figure ${img.getAttribute('src')} does not print`);
  const pres = [...content.querySelectorAll('pre')].filter(inPage);
  for (const pre of pres) if (!visible(pre)) problems.push('a code block does not print');

  // width: the text runs across the page (the screen keeps it to 700px)
  const page = document.documentElement.clientWidth;
  const cw = content.getBoundingClientRect().width;
  if (cw < page * 0.95) problems.push(`the text is ${Math.round(cw)}px wide on a ${page}px page (expected the full width)`);

  // external links print their address; others print nothing
  const links = [...content.querySelectorAll('a[href]')].filter(a => visible(a) && !a.closest('.section-heading'));
  let external = 0;
  for (const a of links) {
    const href = a.getAttribute('href');
    const after = getComputedStyle(a, '::after').content;
    const shows = after && after !== 'none' && after !== 'normal';
    const isExternal = /^https?:\/\//.test(href) && !a.classList.contains('figure-link') && !a.querySelector('img');
    if (isExternal) {
      external++;
      if (!shows || !(after.includes(href) || /attr\(href\)/.test(after))) problems.push(`external link "${a.textContent.trim().slice(0, 40)}" prints without its address (${href})`);
      else if (document.documentElement.lang.startsWith('zh') && !after.includes('（')) problems.push(`external link ${href} on a Chinese page: address not in full-width brackets （…）`);
    } else if (shows) problems.push(`link ${href} prints ${after}; only external links show their address`);
  }

  // nothing sticks out of the page: code wraps, tables fit
  for (const pre of pres.filter(visible)) {
    const ws = getComputedStyle(pre).whiteSpace;
    if (!/pre-wrap|break-spaces/.test(ws)) problems.push(`a code block prints with white-space: ${ws} (long lines would be cut)`);
    if (pre.scrollWidth > pre.clientWidth + 1) problems.push(`a code block is ${pre.scrollWidth}px wide in a ${pre.clientWidth}px card: lines are cut on paper`);
  }
  const right = content.getBoundingClientRect().right + 1;
  const tables = [...content.querySelectorAll('table')].filter(visible);
  for (const t of tables) {
    if (t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().right > right) problems.push(`a table is wider than the page (${t.scrollWidth}px)`);
  }
  for (const el of [...content.querySelectorAll('*')].filter(visible)) {
    if (el.getBoundingClientRect().right > right + 0.5 && !el.closest('pre, table')) { problems.push(`${short(el)} sticks out past the right edge of the page`); break; }
  }

  // black on white, whatever the system setting
  const rgb = c => { const m = c.match(/rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+%?))?/); if (!m) return null; let a = m[4] === undefined ? 1 : parseFloat(m[4]) / (m[4].endsWith('%') ? 100 : 1); return { r: +m[1], g: +m[2], b: +m[3], a }; };
  const lum = ({ r, g, b }) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const onWhite = c => { const m = { r: c.r * c.a + 255 * (1 - c.a), g: c.g * c.a + 255 * (1 - c.a), b: c.b * c.a + 255 * (1 - c.a) }; return 1.05 / (lum(m) + 0.05); };
  for (const el of [document.documentElement, document.body]) {
    const bg = rgb(getComputedStyle(el).backgroundColor);
    if (!bg || (bg.a > 0 && lum(bg) < 0.99)) problems.push(`${el.tagName.toLowerCase()} prints on ${getComputedStyle(el).backgroundColor}, not white`);
  }
  const lowText = new Map();
  for (const el of document.querySelector('article').querySelectorAll('*')) {
    if (!visible(el)) continue;
    const s = getComputedStyle(el);
    const bg = rgb(s.backgroundColor);
    if (bg && bg.a > 0.1 && lum(bg) < 0.6) { problems.push(`${short(el)} prints on a dark background (${s.backgroundColor})`); break; }
    const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) continue;
    const c = rgb(s.color);
    if (c && onWhite(c) < 4.5) lowText.set(s.color, (lowText.get(s.color) || 0) + 1);
  }
  for (const [color, n] of lowText) problems.push(`${n} piece(s) of text print in ${color}, under 4.5:1 on white`);

  // page breaks
  const keep = [...pres, ...tables, ...imgs.filter(visible)];
  for (const el of keep) {
    const target = el.closest('.code-block') || el;
    if (getComputedStyle(target).breakInside !== 'avoid' && getComputedStyle(el).breakInside !== 'avoid') { problems.push(`${short(el)} may split across pages (break-inside is not avoid)`); break; }
  }
  for (const h of content.querySelectorAll('h2, h3')) {
    const box = h.closest('.section-heading') || h;
    if (visible(h) && getComputedStyle(box).breakAfter !== 'avoid') { problems.push(`heading "${h.textContent.trim().slice(0, 40)}" may be left alone at the foot of a page (break-after is not avoid)`); break; }
  }
  return { problems, found, counts: { imgs: imgs.length, code: pres.length, tables: tables.length, external } };
}

try {
  const page = await browser.newPage();
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  for (const slug of slugs) {
    for (const lang of ['en', 'zh']) {
      const url = (lang === 'zh' ? '/zh/posts/' : '/posts/') + slug;
      // 1000px wide, so a layout that keeps the screen's 700px column fails the width check
      await page.setViewport({ width: 1000, height: 1200, deviceScaleFactor: 1 });
      await page.emulateMediaType('print');
      const resp = await page.goto(base + url, { waitUntil: 'networkidle0' });
      if (!resp || resp.status() !== 200) { failures.push(`${url}: status ${resp && resp.status()}`); continue; }
      // Browsers fetch lazy figures when the reader prints; headless Chrome does not, so load them first
      await page.evaluate(async () => {
        const imgs = [...document.images];
        imgs.forEach(img => { img.loading = 'eager'; });
        await Promise.all(imgs.map(img => (img.complete && img.naturalWidth ? null : new Promise(r => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); setTimeout(r, 10000); }))));
        await document.fonts.ready;
      });
      // The reading progress bar and back-to-top button (BLO-63) as a reader mid-article has them on screen
      await page.evaluate(() => {
        document.querySelector('.to-top')?.classList.add('shown');
        const bar = document.querySelector('.read-progress');
        if (bar) bar.style.transform = 'scaleX(0.5)';
      });
      const { problems, found, counts } = await page.evaluate(inspect, HIDDEN);
      found.forEach(s => seen.add(s));
      for (const p of problems) failures.push(`${url}: ${p}`);

      // A4: the page count follows the length of the printed article
      await page.setViewport({ width: A4_TEXT_WIDTH, height: A4_TEXT_HEIGHT, deviceScaleFactor: 1 });
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true });
      const pages = (Buffer.from(pdf).toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
      const expected = height / A4_TEXT_HEIGHT;
      if (pages < Math.max(1, Math.floor(expected * 0.8)) || pages > Math.ceil(expected * 1.5) + 1) {
        failures.push(`${url}: the PDF has ${pages} pages for about ${expected.toFixed(1)} pages of article (blank or missing pages?)`);
      }
      if (PDF_DIR) { fs.mkdirSync(PDF_DIR, { recursive: true }); fs.writeFileSync(path.join(PDF_DIR, `${lang}-${slug}.pdf`), pdf); }
      report.push(`${url}: ${pages} A4 pages, ${counts?.imgs ?? 0} figures, ${counts?.code ?? 0} code blocks, ${counts?.tables ?? 0} tables, ${counts?.external ?? 0} external links`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (!ONLY) for (const [sel, required] of HIDDEN) if (required && !seen.has(sel)) failures.push(`no checked page has ${sel}: if it was renamed, update HIDDEN in scripts/check-print.js and the print block in css/style.css`);
if (failures.length) {
  console.error(`check-print: ${failures.length} problem(s) printing posts\n` + failures.map(f => `  ✗ ${f}`).join('\n'));
  process.exit(1);
}
console.log(`check-print: ${report.length} pages print cleanly (print media, dark system setting)\n` + report.map(r => `  ${r}`).join('\n'));
