// Accessibility check (BLO-10, BLO-57, BLO-60): axe-core in headless Chrome with every axe rule on (WCAG A/AA,
// best practices and the experimental ones; only the AAA rules are left out, as meeting them would mean new colours),
// on every built page, English and Chinese (/zh/...), in three passes:
//   light, desktop 1280px          light, phone 390px (touch)          dark, phone 390px (touch, reduced motion)
// and with the interactive parts open, each pass: the search palette with results (both home pages), and on posts
// the contents list, the copy button and section link once used, and the figure viewer.
// Any serious or critical violation fails, from any rule, plus the rules in BLOCKING whatever their impact.
// It also opens the old ?lang= addresses and checks that they land on the right page, and in dark mode checks the
// small notes axe leaves out and that post figures stay on light paper.
//
//   node scripts/check-a11y.js            fail on serious/critical and BLOCKING (build + CI)
//   node scripts/check-a11y.js --all      also list the moderate/minor findings that do not fail
//   node scripts/check-a11y.js --json f   also write all violations to f
//   --pages=/a.html,/zh/b.html            only these pages (tests); CHECK_A11Y_FILES='{"/site/path":"file"}' serves
//                                         those files in place of the built ones (scripts/tests/check-a11y.test.js)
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

// Impacts that fail on any rule
const FAILING_IMPACTS = ['serious', 'critical'];
// AAA rules (enhanced 7:1 contrast and the like) are not part of the WCAG AA target
const isAAA = rule => rule.tags.some(t => /^wcag\d*aaa$/.test(t));

// Rules that fail whatever axe rates them (these used to be the only enforced ones, BLO-10);
// the check-only ids at the end are this script's own.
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
const ONLY = (args.find(a => a.startsWith('--pages=')) || '').slice(8).split(',').filter(Boolean);
const FILES = process.env.CHECK_A11Y_FILES ? JSON.parse(process.env.CHECK_A11Y_FILES) : {};

// Every axe rule but the AAA ones
const axeCore = require('axe-core');
const RULES = Object.fromEntries(axeCore.getRules().map(r => [r.ruleId, { enabled: !isAAA(r) }]));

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
  return ONLY.length ? list.filter(p => ONLY.includes(p.url)) : list;
}

// Old addresses (the language used to be chosen with ?lang=) and where they must land
function oldAddresses() {
  const list = [];
  if (ONLY.length) return list;
  for (const file of fs.readdirSync(path.join(ROOT, 'zh/posts')).sort()) {
    if (!file.endsWith('.html')) continue;
    const slug = file.slice(0, -5);
    list.push({ from: `/posts/${slug}?lang=zh#x`, to: `/zh/posts/${slug}#x` });
    list.push({ from: `/posts/${slug}.html?lang=en`, to: `/posts/${slug}.html?lang=en` });
    list.push({ from: `/zh/posts/${slug}?lang=en`, to: `/posts/${slug}` });
  }
  return list;
}

// The three passes. Light is set explicitly, so a machine in dark mode gives the same result.
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true };
const PASSES = [
  { name: 'light', viewport: { width: 1280, height: 900 }, media: [{ name: 'prefers-color-scheme', value: 'light' }] },
  { name: 'light, phone', viewport: PHONE, media: [{ name: 'prefers-color-scheme', value: 'light' }] },
  // reduced motion keeps the section link note still for the contrast check
  { name: 'dark, phone', viewport: PHONE, dark: true,
    media: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] },
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    const msg = 'check-a11y: Chrome not found (set CHROME_PATH)';
    if (process.env.CI) { console.error(msg); process.exit(1); }
    console.warn(`${msg}; skipped`);
    return;
  }
  const server = await serve(ROOT, FILES);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
  const results = [];
  try {
    for (const pass of PASSES) results.push(...await runPass(browser, base, pass));
    results.push(await oldLangAddresses(browser, base));
  } finally {
    await browser.close();
    server.close();
  }

  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));

  let failing = 0;
  const byRule = new Map();
  for (const { page, violations } of results) {
    for (const v of violations) {
      const fails = FAILING_IMPACTS.includes(v.impact) || BLOCKING.includes(v.id);
      if (fails) failing += v.nodes.length;
      if (!fails && !ALL) continue;
      if (!byRule.has(v.id)) byRule.set(v.id, { help: v.help, impact: v.impact, fails, hits: [] });
      for (const n of v.nodes) byRule.get(v.id).hits.push(`${page}  ${n.target}${n.summary ? `  (${n.summary.replace(/\s+/g, ' ').slice(0, 160)})` : ''}`);
    }
  }
  for (const [id, r] of byRule) {
    console.log(`${r.fails ? 'FAIL' : 'note'} ${id} (${r.impact}): ${r.help} — ${r.hits.length} element(s)`);
    for (const h of r.hits.slice(0, ALL ? 1000 : 50)) console.log(`    ${h}`);
  }
  console.log(`check-a11y: ${results.length} page states (${PASSES.map(p => p.name).join(' / ')}), every axe rule but AAA, ${failing} failing violation(s)`);
  if (failing) process.exit(1);
}

// One pass over every page: the page as loaded, then with its interactive parts open
async function runPass(browser, base, pass) {
  const out = [];
  const page = await browser.newPage();
  await page.setViewport(pass.viewport);
  await page.emulateMediaFeatures(pass.media);
  // Check the committed page only: no third-party requests, so results do not depend on the network
  await page.setRequestInterception(true);
  page.on('request', req => (req.url().startsWith(base) || req.url().startsWith('data:') ? req.continue() : req.abort()));
  let scriptErrors = [];
  page.on('pageerror', err => scriptErrors.push(String(err.message || err)));
  for (const { url, label } of pages()) {
    scriptErrors = [];
    await page.goto(base + url, { waitUntil: 'load' });
    await page.evaluate(AXE_SOURCE);
    const violations = [...await scan(page, 'html'), ...await languageChecks(page)];
    if (pass.dark) violations.push(...await darkChecks(page));
    out.push({ page: `${label} (${pass.name})`, violations });

    // Home pages: the search palette with results, one moved down with the arrow key
    if (url === '/index.html' || url === '/zh/index.html') {
      await page.evaluate(() => document.getElementById('searchBtn').click());
      // The home pages load js/search.js on that click (BLO-65): the palette opens when it is in
      await page.waitForSelector('#searchModal.active', { timeout: 5000 });
      await page.type('#searchInput', 'agent');
      await sleep(400);
      await page.keyboard.press('ArrowDown');
      const v = await scan(page, '#searchModal', { region: { enabled: false } });
      if (pass.dark) v.push(...await darkChecks(page));
      out.push({ page: `${label} (${pass.name}, search open)`, violations: v });
      await page.keyboard.press('Escape');
    }

    // Posts: contents list open, copy button and section link used, then the figure viewer open
    const states = await page.evaluate(async () => {
      const done = [];
      const toc = document.querySelector('.toc details');
      if (toc) { toc.open = true; done.push('contents open'); }
      const copy = document.querySelector('.copy-btn');
      if (copy) { copy.click(); done.push('code copied'); }
      const section = document.querySelector('a.section-link');
      if (section) { section.click(); done.push('section link copied'); }
      await new Promise(resolve => setTimeout(resolve, 150));
      // The "Link copied" note fades in over 0.2 s, stays 1.4 s and fades out: hold it at full strength
      // (1 s in) so the scan measures the colour readers see, not a frame of the fade a slow runner
      // happens to catch (3.99:1 on CI, BLO-61)
      for (const tip of document.querySelectorAll('.section-link-tip')) {
        for (const a of tip.getAnimations()) { a.pause(); a.currentTime = 1000; }
      }
      return done;
    });
    if (states.length) {
      const v = await scan(page, 'html');
      if (pass.dark) v.push(...await darkChecks(page));
      out.push({ page: `${label} (${pass.name}, ${states.join(', ')})`, violations: v });
    }
    if (await page.$('a.figure-link')) {
      await page.evaluate(() => document.querySelector('a.figure-link').click());
      await page.waitForFunction(() => document.querySelector('dialog.lightbox')?.open, { timeout: 3000 }).catch(() => {});
      await sleep(100);
      out.push({ page: `${label} (${pass.name}, figure viewer open)`, violations: await scan(page, 'html') });
      await page.keyboard.press('Escape');
      // Escape closes the viewer through history.back() (js/lightbox.js), which runs later: wait until it has, or it
      // lands on the next page.goto and aborts it (net::ERR_ABORTED on the next post, CI run 47242067100, BLO-74)
      await page.waitForFunction(() => !document.querySelector('dialog.lightbox')?.open && !history.state?.lightbox, { timeout: 5000 });
    }
    // A script error can leave the language toggle or a widget half set up
    if (scriptErrors.length) out.push({ page: `${label} (${pass.name})`, violations: [{ id: 'page-script-error', impact: 'serious', help: 'Page scripts must run without errors',
      nodes: scriptErrors.map(e => ({ target: 'window', summary: e, html: '' })) }] });
  }
  await page.close();
  return out;
}

async function scan(page, scope, rules = {}) {
  return page.evaluate(async (scope, rules) => {
    const r = await window.axe.run(scope, { rules, resultTypes: ['violations'] });
    return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help,
      nodes: v.nodes.map(n => ({ target: n.target.join(' '), summary: n.failureSummary, html: n.html.slice(0, 200) })) }));
  }, scope, { ...RULES, ...rules });
}

// <html lang> follows the address (/zh/... is Chinese), and images carry the page language's alt
async function languageChecks(page) {
  return page.evaluate(() => {
    const out = [];
    const want = location.pathname.startsWith('/zh/') ? 'zh' : 'en';
    const lang = document.documentElement.lang;
    if (!lang.toLowerCase().startsWith(want)) {
      out.push({ id: 'page-lang-follows-address', impact: 'serious', help: `<html lang> must be ${want} on ${location.pathname}`,
        nodes: [{ target: 'html', summary: `lang="${lang}"`, html: document.documentElement.outerHTML.slice(0, 60) }] });
    }
    // Shared images (outside the language blocks) get their alt in the page's language at build time
    const cjk = /[一-鿿]/;
    const wrongAlt = [...document.querySelectorAll('img')].filter(img => {
      if (img.hasAttribute('data-alt-zh')) return true;
      const alt = img.getAttribute('alt') || '';
      if (!alt || img.closest('[lang]') !== document.documentElement) return false;
      return want === 'zh' ? !cjk.test(alt) && img.closest('.post-content') : cjk.test(alt);
    });
    if (wrongAlt.length) {
      out.push({ id: 'image-alt-follows-language', impact: 'serious', help: 'Images must use the alt of the page language',
        nodes: wrongAlt.map(img => ({ target: `img[src="${img.getAttribute('src')}"]`, summary: '', html: img.outerHTML.slice(0, 200) })) });
    }
    return out;
  });
}

// Old addresses (?lang=): the page's <head> sends them to the language's own address
async function oldLangAddresses(browser, base) {
  const page = await browser.newPage();
  const moved = [];
  for (const { from, to } of oldAddresses()) {
    await page.goto(base + from, { waitUntil: 'load' });
    await page.waitForFunction(t => location.pathname + location.search + location.hash === t || location.pathname + location.hash === t, { timeout: 3000 }, to)
      .catch(() => {});
    const at = await page.evaluate(() => location.pathname + location.search + location.hash);
    if (at !== to) moved.push({ target: from, summary: `landed on ${at}, expected ${to}`, html: '' });
  }
  await page.close();
  return { page: `old ?lang= addresses (${oldAddresses().length})`, violations: moved.length
    ? [{ id: 'old-lang-url-redirects', impact: 'serious', help: 'Old ?lang= links must land on that language\'s page', nodes: moved }] : [] };
}

// Night reading (BLO-57): the page follows dark mode, the small notes axe leaves out have 4.5:1, and figures
// are never recoloured
const DARK_PAPER = '#faf7f0';
const DARK_BG = 'rgb(27, 25, 22)'; // --cream in dark mode
async function darkChecks(page) {
  return page.evaluate((PAPER, DARK_BG) => {
    const found = [];
    const add = (id, help, nodes) => nodes.length && found.push({ id, impact: 'serious', help, nodes });
    const bodyBg = getComputedStyle(document.body).backgroundColor;
    add('dark-mode-applies', 'The page must follow prefers-color-scheme: dark',
      bodyBg === DARK_BG ? [] : [{ target: 'body', summary: `background ${bodyBg}`, html: '' }]);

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
  }, DARK_PAPER, DARK_BG);
}

// check-search.js imports BLOCKING; run only when started directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err); process.exit(1); });
}
