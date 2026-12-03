// Accessibility check: runs axe-core in headless Chrome on every built page, English and Chinese
// (/zh/...). It also opens the old ?lang= addresses and checks that they land on the right page.
// Then every page again in dark mode on a phone (BLO-57): text contrast, the copy button and section link note
// once used, the search palette, and post figures kept on light paper with no filter.
//
//   node scripts/check-a11y.js            fail on the rules in BLOCKING (build + CI)
//   node scripts/check-a11y.js --all      report every axe violation, fail on BLOCKING only
//   node scripts/check-a11y.js --json f   also write all violations to f
//
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the check is
// skipped locally (warning) but fails in CI.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import puppeteer from 'puppeteer-core';
import { findChrome, serve } from './browser.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf-8');

// Rules the site passes today; any new violation of these fails the build.
// Other rules that need a visual change are reported (--all) but not enforced.
export const BLOCKING = [
  // text alternatives
  'image-alt', 'svg-img-alt', 'role-img-alt', 'input-image-alt', 'area-alt', 'object-alt',
  // language
  'html-has-lang', 'html-lang-valid', 'html-xml-lang-mismatch', 'valid-lang',
  // headings and structure
  'heading-order', 'page-has-heading-one', 'empty-heading', 'list', 'listitem',
  // names of links and buttons
  'link-name', 'button-name', 'aria-command-name', 'frame-title',
  // ids and ARIA
  'duplicate-id-aria', 'duplicate-id-active', 'duplicate-id',
  'aria-allowed-attr', 'aria-required-attr', 'aria-valid-attr', 'aria-valid-attr-value',
  'aria-hidden-focus', 'aria-prohibited-attr', 'nested-interactive', 'document-title',
  // landmarks, keyboard access to scrolling code blocks, form labels (search palette)
  'region', 'landmark-one-main', 'landmark-unique', 'landmark-no-duplicate-main', 'landmark-main-is-top-level',
  'scrollable-region-focusable', 'label', 'aria-dialog-name',
  // text colour contrast, WCAG AA (BLO-13)
  'color-contrast',
  // checked by this script, not axe
  'dark-mode-applies', 'dark-widget-contrast', 'figure-on-paper',
  'page-lang-follows-address', 'image-alt-follows-language', 'old-lang-url-redirects', 'page-script-error',
];

const args = process.argv.slice(2);
const ALL = args.includes('--all');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;

// Pages to check: the top-level pages and every post, in English and (when there is one) Chinese.
function pages() {
  const top = ['/index.html', '/gists.html', '/about.html', '/projects.html'];
  const list = [...top, ...top.map(p => '/zh' + p)].map(p => ({ url: p, label: p }));
  for (const file of fs.readdirSync(path.join(ROOT, 'src/posts')).sort()) {
    if (!file.endsWith('.md')) continue;
    const slug = file.slice(0, -3);
    list.push({ url: `/posts/${slug}.html`, label: `/posts/${slug}` });
    if (fs.existsSync(path.join(ROOT, `zh/posts/${slug}.html`))) list.push({ url: `/zh/posts/${slug}.html`, label: `/zh/posts/${slug}` });
  }
  // The 404 page (BLO-35) at a missing English and a missing /zh/ address: it turns Chinese under /zh/
  list.push({ url: '/no-such-page', label: '404 (English)' }, { url: '/zh/no-such-page', label: '404 (/zh/)' });
  return list;
}

// Old addresses (the language used to be chosen with ?lang=) and where they must land
function oldAddresses() {
  const list = [];
  for (const file of fs.readdirSync(path.join(ROOT, 'zh/posts')).sort()) {
    if (!file.endsWith('.html')) continue;
    const slug = file.slice(0, -5);
    list.push({ from: `/posts/${slug}?lang=zh#x`, to: `/zh/posts/${slug}#x` });
    list.push({ from: `/posts/${slug}.html?lang=en`, to: `/posts/${slug}.html?lang=en` });
    list.push({ from: `/zh/posts/${slug}?lang=en`, to: `/posts/${slug}` });
  }
  return list;
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    const msg = 'check-a11y: Chrome not found (set CHROME_PATH)';
    if (process.env.CI) { console.error(msg); process.exit(1); }
    console.warn(`${msg}; skipped`);
    return;
  }
  const server = await serve(ROOT);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
  const results = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    // Check the committed page only: no third-party requests, so results do not depend on the network
    await page.setRequestInterception(true);
    page.on('request', req => (req.url().startsWith(base) || req.url().startsWith('data:') ? req.continue() : req.abort()));
    let scriptErrors = [];
    page.on('pageerror', err => scriptErrors.push(String(err.message || err)));
    for (const { url, label } of pages()) {
      scriptErrors = [];
      await page.goto(base + url, { waitUntil: 'load' });
      await page.evaluate(AXE_SOURCE);
      const r = await page.evaluate(async () => {
        const out = await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
          resultTypes: ['violations'],
        });
        // <html lang> follows the address (/zh/... is Chinese), and images carry the page language's alt
        const want = location.pathname.startsWith('/zh/') ? 'zh' : 'en';
        const lang = document.documentElement.lang;
        if (!lang.toLowerCase().startsWith(want)) {
          out.violations.push({ id: 'page-lang-follows-address', impact: 'serious', help: `<html lang> must be ${want} on ${location.pathname}`,
            nodes: [{ target: ['html'], failureSummary: `lang="${lang}"`, html: document.documentElement.outerHTML.slice(0, 60) }] });
        }
        // Shared images (outside the language blocks) get their alt in the page's language at build time
        const cjk = /[\u4e00-\u9fff]/;
        const wrongAlt = [...document.querySelectorAll('img')].filter(img => {
          if (img.hasAttribute('data-alt-zh')) return true;
          const alt = img.getAttribute('alt') || '';
          if (!alt || img.closest('[lang]') !== document.documentElement) return false;
          return want === 'zh' ? !cjk.test(alt) && img.closest('.post-content') : cjk.test(alt);
        });
        if (wrongAlt.length) {
          out.violations.push({ id: 'image-alt-follows-language', impact: 'serious', help: 'Images must use the alt of the page language',
            nodes: wrongAlt.map(img => ({ target: [`img[src="${img.getAttribute('src')}"]`], failureSummary: '', html: img.outerHTML.slice(0, 200) })) });
        }
        return { lang, violations: out.violations.map(v => ({
          id: v.id, impact: v.impact, help: v.help,
          nodes: v.nodes.map(n => ({ target: n.target.join(' '), summary: n.failureSummary, html: n.html.slice(0, 200) })),
        })) };
      });
      // A script error can leave the language toggle half set up
      if (scriptErrors.length) r.violations.push({ id: 'page-script-error', impact: 'serious', help: 'Page scripts must run without errors',
        nodes: scriptErrors.map(e => ({ target: 'window', summary: e, html: '' })) });
      results.push({ page: label, lang: r.lang, violations: r.violations });
      if (url === '/index.html') {
        await page.click('#searchBtn');
        await page.type('#searchInput', 'agent');
        await new Promise(resolve => setTimeout(resolve, 400));
        const palette = await page.evaluate(async () => {
          const out = await window.axe.run('#searchModal', {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
            rules: { region: { enabled: false } },
            resultTypes: ['violations'],
          });
          return out.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help,
            nodes: v.nodes.map(n => ({ target: n.target.join(' '), summary: n.failureSummary, html: n.html.slice(0, 200) })) }));
        });
        results.push({ page: '/index.html (search open)', lang: r.lang, violations: palette });
      }
    }
    // Old ?lang= links: the page's <head> sends them to the language's own address
    const moved = [];
    for (const { from, to } of oldAddresses()) {
      await page.goto(base + from, { waitUntil: 'load' });
      await page.waitForFunction(t => location.pathname + location.search + location.hash === t || location.pathname + location.hash === t, { timeout: 3000 }, to)
        .catch(() => {});
      const at = await page.evaluate(() => location.pathname + location.search + location.hash);
      if (at !== to) moved.push({ target: from, summary: `landed on ${at}, expected ${to}`, html: '' });
    }
    results.push({ page: `old ?lang= addresses (${oldAddresses().length})`, lang: '', violations: moved.length
      ? [{ id: 'old-lang-url-redirects', impact: 'serious', help: 'Old ?lang= links must land on that language\'s page', nodes: moved }] : [] });
    await page.close();
    results.push(...await darkPass(browser, base));
  } finally {
    await browser.close();
    server.close();
  }

  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));

  let blocking = 0;
  const byRule = new Map();
  for (const { page, violations } of results) {
    for (const v of violations) {
      const isBlocking = BLOCKING.includes(v.id);
      if (isBlocking) blocking += v.nodes.length;
      if (!isBlocking && !ALL) continue;
      if (!byRule.has(v.id)) byRule.set(v.id, { help: v.help, impact: v.impact, blocking: isBlocking, hits: [] });
      for (const n of v.nodes) byRule.get(v.id).hits.push(`${page}  ${n.target}`);
    }
  }
  for (const [id, r] of byRule) {
    console.log(`${r.blocking ? 'FAIL' : 'note'} ${id} (${r.impact}): ${r.help} — ${r.hits.length} element(s)`);
    for (const h of r.hits.slice(0, ALL ? 1000 : 50)) console.log(`    ${h}`);
  }
  console.log(`check-a11y: ${results.length} pages, ${blocking} blocking violation(s)`);
  if (blocking) process.exit(1);
}

// Night reading (BLO-57): every page in dark mode on a phone (touch, so copy buttons, section links and the
// search palette's Cancel button show as they do there). Reduced motion keeps the section link note still.
const DARK_PAPER = '#faf7f0';
const DARK_BG = 'rgb(27, 25, 22)'; // --cream in dark mode
async function darkPass(browser, base) {
  const out = [];
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setRequestInterception(true);
  page.on('request', req => (req.url().startsWith(base) || req.url().startsWith('data:') ? req.continue() : req.abort()));
  for (const { url, label } of pages()) {
    await page.goto(base + url, { waitUntil: 'load' });
    // Use the controls whose look changes after a tap: the first copy button and the first section link
    await page.evaluate(async () => {
      document.querySelector('.copy-btn')?.click();
      document.querySelector('a.section-link')?.click();
      await new Promise(resolve => setTimeout(resolve, 150));
    });
    out.push({ page: `${label} (dark)`, lang: '', violations: await darkCheck(page, 'html') });
    if (url === '/index.html' || url === '/zh/index.html') {
      await page.evaluate(() => document.getElementById('searchBtn').click());
      await page.type('#searchInput', 'agent');
      await new Promise(resolve => setTimeout(resolve, 400));
      out.push({ page: `${label} (dark, search open)`, lang: '', violations: await darkCheck(page, '#searchModal') });
    }
  }
  await page.close();
  return out;
}

async function darkCheck(page, scope) {
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async (scope, PAPER, DARK_BG) => {
    const found = [];
    const add = (id, help, nodes) => nodes.length && found.push({ id, impact: 'serious', help, nodes });
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    add('dark-mode-applies', 'The page must follow prefers-color-scheme: dark',
      bodyBg === DARK_BG ? [] : [{ target: 'body', summary: `background ${bodyBg}`, html: '' }]);
    const axe = await window.axe.run(scope, { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['violations'] });
    for (const v of axe.violations) found.push({ id: v.id, impact: v.impact, help: `${v.help} (dark mode)`,
      nodes: v.nodes.map(n => ({ target: n.target.join(' '), summary: n.failureSummary, html: n.html.slice(0, 200) })) });

    // Small notes axe leaves out (aria-hidden, or shown only after a tap): text against the first solid background behind it
    const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const solidBg = el => { for (; el; el = el.parentElement) { const c = rgb(getComputedStyle(el).backgroundColor); if (c.length === 3 || c[3] === 1) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
    const low = [];
    for (const el of document.querySelectorAll('.section-link-tip, .copy-btn, .search-close-text, .search-result-item mark, .search-kbd, .post-meta > span')) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || !el.getClientRects().length) continue;
      const a = lum(rgb(style.color)), b = lum(solidBg(el));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5) low.push({ target: el.className || el.tagName, summary: `${ratio.toFixed(2)}:1 (${style.color} on ${solidBg(el).join(',')})`, html: el.outerHTML.slice(0, 120) });
    }
    add('dark-widget-contrast', 'Copy button, section link note and search text need 4.5:1 in dark mode', low);

    // Figures are never recoloured: no CSS filter, and SVG figures sit on light paper (BLO-57)
    const toHex = c => '#' + rgb(c).slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
    const bad = [...document.querySelectorAll('.post-content img')].filter(img => {
      const s = getComputedStyle(img);
      return s.filter !== 'none' || s.mixBlendMode !== 'normal' || (/\.svg$/.test(img.getAttribute('src')) && toHex(s.backgroundColor) !== PAPER);
    }).map(img => ({ target: `img[src="${img.getAttribute('src')}"]`, summary: `filter ${getComputedStyle(img).filter}, background ${getComputedStyle(img).backgroundColor}`, html: '' }));
    add('figure-on-paper', 'Post figures keep their colours in dark mode: no filter, SVGs on light paper', bad);
    return found;
  }, scope, DARK_PAPER, DARK_BG);
}

// check-search.js imports BLOCKING; run only when started directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err); process.exit(1); });
}
