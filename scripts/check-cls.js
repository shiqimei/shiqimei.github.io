// Layout shift while reading on a phone (BLO-61): Lighthouse measures only the first screen, so this
// opens every page (English and /zh/) cold in headless Chrome as a 390px touch phone on a slow network
// and a slow CPU, scrolls it from the top to the bottom the way a reader does (a screen at a time,
// pausing between) with scroll anchoring off as on an iPhone, waits at the bottom for everything late (lazy figures, fonts, scripts), and adds
// up every layout-shift entry a PerformanceObserver sees from the first byte to the end. It does this
// with a light and with a dark system setting.
//
// A page fails when its total is above CLS_LIMIT. Entries with hadRecentInput (a shift right after a
// tap or key, which CLS ignores) are not counted, and this check makes no taps or keys; a scroll is
// not input in this sense, so everything a reader sees move while scrolling counts. Each shift is
// reported with the elements that moved and where, so a failure names its cause.
//
// Before the scroll each page is also checked for boxes that could jump: every <img> needs
// width/height (or a CSS aspect-ratio), every inline <svg> a size from CSS or attributes, and every
// <picture>/<video>/<iframe> the same. The static rules for <img> (and that their shape matches the
// file) are in check-perf.js; this one checks what the browser actually lays out.
//
//   node scripts/check-cls.js                      all pages, light and dark
//   node scripts/check-cls.js --only <slug>        only posts whose slug contains <slug> (no top-level pages)
//   node scripts/check-cls.js --pages /a.html,/b  only these addresses
//   node scripts/check-cls.js --scheme dark        one scheme only
//   node scripts/check-cls.js --fast               no network / CPU throttling (quick local run)
//   node scripts/check-cls.js --json f             also write every page's result to f
//   node scripts/check-cls.js --jobs N             pages measured side by side (default 3)
//   CLS_INJECT_JS='js'                             run a script in every page at DOMContentLoaded (tests)
//   CLS_FILES='{"/posts/x.html":"/tmp/x.html"}'   serve a file in place of a page (tests)
//
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the check is skipped locally
// (warning) but fails in CI.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';
import { findChrome, serve } from './browser.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Total layout shift allowed over a whole load-and-scroll. The site measures 0 on every page in both
// schemes; a single real jump of the kind this check exists for (a 700x394 figure without a size
// arriving under the reader) scores 0.1-0.5, a late font swap moving a paragraph about 0.02-0.05,
// a script inserting a 44px row above the reader about 0.03. 0.01 leaves no room for any of these
// and still some for sub-pixel rounding (0.0001-ish) that is not a visible jump.
export const CLS_LIMIT = 0.01;

const args = process.argv.slice(2);
const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const ONLY = opt('--only');
const PAGES = opt('--pages') ? opt('--pages').split(',') : null;
const SCHEMES = opt('--scheme') ? [opt('--scheme')] : ['light', 'dark'];
const FAST = args.includes('--fast');
const JOBS = Number(opt('--jobs') || 3);
const jsonOut = opt('--json');

// Slow 4G as Lighthouse's mobile preset uses it (150 ms round trip, 1.6 Mbit/s down, 750 kbit/s up)
// and a CPU four times slower, the Lighthouse phone setting
const NETWORK = { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 };
const CPU_SLOWDOWN = 4;
const PHONE = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

// Every page a reader can open: the top-level pages, each post in both languages, the 404 page
export function pages(root = ROOT, only = ONLY) {
  if (PAGES) return PAGES;
  const top = ['/index.html', '/gists.html', '/about.html', '/projects.html'];
  // The home pages filtered to a topic (the chosen topic is scrolled into view), and the 404 page
  // (BLO-35) in each language, plain and at a mistyped post address (it offers the post)
  const extra = ['/index.html?topic=startup', '/zh/index.html?topic=engineering',
    '/no-such-page', '/zh/no-such-page', '/posts/the-living-kernl', '/zh/posts/the-living-kernl'];
  const list = only ? [] : [...top, ...top.map(p => '/zh' + p), ...extra];
  for (const file of fs.readdirSync(path.join(root, 'src/posts')).sort()) {
    if (!file.endsWith('.md')) continue;
    const slug = file.slice(0, -3);
    if (only && !slug.includes(only)) continue;
    list.push(`/posts/${slug}.html`);
    if (fs.existsSync(path.join(root, `zh/posts/${slug}.html`))) list.push(`/zh/posts/${slug}.html`);
  }
  return list;
}

// Runs in the page before anything else: record every layout shift with what moved
function observe() {
  window.__shifts = [];
  // Safari on iPhone has no scroll anchoring: when something above the reader changes size, the text
  // they are reading moves. Chrome would hide that by scrolling along, so the check turns it off and
  // sees what an iPhone shows (set through the CSSOM, which the page's CSP allows)
  const noAnchor = () => { if (document.documentElement) document.documentElement.style.overflowAnchor = 'none'; };
  noAnchor();
  new MutationObserver(noAnchor).observe(document, { childList: true });
  document.addEventListener('DOMContentLoaded', noAnchor);
  const name = n => {
    if (!n || n.nodeType !== 1) return n && n.nodeType === 3 ? `#text "${n.textContent.trim().slice(0, 40)}"` : String(n);
    const cls = typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
    const extra = n.getAttribute('src') ? ` src=${n.getAttribute('src')}` : n.id ? `#${n.id}` : '';
    return n.tagName.toLowerCase() + cls + extra;
  };
  const r = b => `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`;
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) {
      window.__shifts.push({
        value: e.value, input: e.hadRecentInput, t: Math.round(e.startTime), scrollY: Math.round(scrollY),
        sources: (e.sources || []).map(s => `${name(s.node)} ${r(s.previousRect)} -> ${r(s.currentRect)}`),
      });
    }
  }).observe({ type: 'layout-shift', buffered: true });
}

// Runs in the page: boxes whose size the browser would only learn from the loaded file
function unsizedBoxes() {
  const out = [];
  const desc = el => el.tagName.toLowerCase() + (el.getAttribute('src') ? ` src=${el.getAttribute('src')}` : '') +
    (typeof el.className === 'string' && el.className ? ` class="${el.className}"` : '') +
    (el.className && el.className.baseVal ? ` class="${el.className.baseVal}"` : '');
  for (const el of document.querySelectorAll('img, video, iframe')) {
    const cs = getComputedStyle(el);
    const attrs = /^\d+(\.\d+)?$/.test(el.getAttribute('width') || '') && /^\d+(\.\d+)?$/.test(el.getAttribute('height') || '');
    const ratio = /\d/.test(cs.aspectRatio); // "auto 700 / 394" from width/height, "16 / 9" from CSS; "auto" is none
    const fixed = el.style.height && el.style.height !== 'auto';
    if (!attrs && !ratio && !fixed) out.push(`${desc(el)} has no width/height or aspect-ratio`);
  }
  for (const el of document.querySelectorAll('picture source')) {
    // A <source> with another shape than its <img> needs its own width/height
    if (!el.getAttribute('width') && el.getAttribute('media')) out.push(`<picture> <source media=${el.getAttribute('media')}> has no width/height`);
  }
  // An inline <svg> without CSS or attribute size is laid out at 300x150 until CSS says otherwise;
  // CSS is in the <head>, so this only matters for one no rule covers: then its box is whatever
  // the viewBox and the parent make of it, which is stable, but say so when it has neither
  for (const el of document.querySelectorAll('svg')) {
    if (el.closest('svg') !== el) continue;
    if (el.getAttribute('width') || el.getAttribute('height') || el.getAttribute('viewBox')) continue;
    out.push(`${desc(el)} has no width/height or viewBox`);
  }
  return out;
}

async function measure(browser, base, url, scheme) {
  const context = await browser.createBrowserContext(); // cold: no cache, no fonts loaded
  const page = await context.newPage();
  try {
    const cdp = await page.createCDPSession();
    if (!FAST) {
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', NETWORK);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
    }
    await page.setViewport(PHONE);
    await page.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36');
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
    await page.evaluateOnNewDocument(observe);
    // Added through DevTools, so the page's CSP (no eval, no inline script) does not stop it
    if (process.env.CLS_INJECT_JS) await page.evaluateOnNewDocument(`document.addEventListener('DOMContentLoaded', () => { ${process.env.CLS_INJECT_JS} });`);
    const errors = [];
    // A reader starts scrolling once the text is there, not when every figure has loaded
    const res = await page.goto(base + url, { waitUntil: 'domcontentloaded', timeout: 90000 });
    if (!res || (res.status() !== 200 && !/no-such-page|kernl/.test(url))) errors.push(`status ${res && res.status()}`);
    await new Promise(r => setTimeout(r, FAST ? 100 : 600));
    // Down a screen at a time (about 80% of it, as a flick does), pausing like a reader, until the
    // bottom stays put; the page can still grow while figures arrive
    const pause = FAST ? 60 : 450;
    for (let i = 0; i < 400; i++) {
      const done = await page.evaluate(() => {
        const before = scrollY;
        scrollBy(0, Math.round(innerHeight * 0.8));
        return scrollY === before && Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 1;
      });
      await new Promise(r => setTimeout(r, pause));
      if (done) break;
    }
    // At the bottom: let everything still on its way arrive (lazy figures, fonts, late scripts)
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 60000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    await new Promise(r => setTimeout(r, FAST ? 200 : 800));
    // And back to the top, since anything that changed size above the reader moves the page there too
    await page.evaluate(() => scrollTo(0, 0));
    await new Promise(r => setTimeout(r, FAST ? 100 : 400));
    const shifts = await page.evaluate(() => window.__shifts);
    if (!shifts) errors.push('the layout-shift observer did not run');
    if (await page.evaluate(() => getComputedStyle(document.documentElement).overflowAnchor) !== 'none') errors.push('scroll anchoring was not turned off');
    const unsized = await page.evaluate(unsizedBoxes);
    const counted = (shifts || []).filter(s => !s.input);
    const cls = counted.reduce((n, s) => n + s.value, 0);
    return { url, scheme, cls, shifts: counted, unsized, errors };
  } finally {
    await context.close();
  }
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    if (process.env.CI) { console.error('check-cls: Chrome not found'); process.exit(1); }
    console.warn('check-cls: Chrome not found, skipped (set CHROME_PATH)');
    return;
  }
  const server = await serve(ROOT, process.env.CLS_FILES ? JSON.parse(process.env.CLS_FILES) : {});
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'] });
  const jobs = [];
  for (const scheme of SCHEMES) for (const url of pages()) jobs.push({ url, scheme });
  const results = [];
  const started = Date.now();
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const { url, scheme } = jobs[next++];
      let r;
      try { r = await measure(browser, base, url, scheme); }
      catch (e) {
        // One retry: a cold context on a busy runner can time out without anything being wrong
        try { r = await measure(browser, base, url, scheme); }
        catch (e2) { r = { url, scheme, cls: NaN, shifts: [], unsized: [], errors: [String(e2.message || e2)] }; }
      }
      results.push(r);
      const bad = !(r.cls <= CLS_LIMIT) || r.unsized.length || r.errors.length;
      if (bad || process.env.CLS_VERBOSE) console.log(`${bad ? '✗' : '✓'} ${scheme.padEnd(5)} ${r.cls.toFixed(4)} ${url}`);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(JOBS, jobs.length) }, worker));
  } finally {
    await browser.close();
    server.close();
  }
  results.sort((a, b) => a.scheme.localeCompare(b.scheme) || a.url.localeCompare(b.url));
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));
  const failed = [];
  for (const r of results) {
    const lines = [];
    if (!(r.cls <= CLS_LIMIT)) {
      lines.push(`layout shift ${r.cls.toFixed(4)} over load and scroll (limit ${CLS_LIMIT})`);
      for (const s of r.shifts.filter(s => s.value >= 0.0005).slice(0, 8)) {
        lines.push(`  ${s.value.toFixed(4)} at ${s.t} ms, scrolled ${s.scrollY}px: ${s.sources.join('; ') || '(no source)'}`);
      }
    }
    for (const u of r.unsized) lines.push(u);
    for (const e of r.errors) lines.push(e);
    if (lines.length) failed.push(`${r.url} (${r.scheme}):\n    ${lines.join('\n    ')}`);
  }
  const worst = results.reduce((m, r) => (r.cls > m.cls ? r : m), { cls: 0, url: '-', scheme: '' });
  console.log(`\nLayout shift: ${results.length} page loads (${SCHEMES.join(' + ')}${FAST ? ', no throttling' : ', slow 4G, 4x CPU'}), ` +
    `worst ${worst.cls.toFixed(4)} ${worst.url} ${worst.scheme}, ${failed.length} failing, ${Math.round((Date.now() - started) / 1000)} s`);
  if (failed.length) {
    console.error('\n' + failed.join('\n'));
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e); process.exit(1); });
}
