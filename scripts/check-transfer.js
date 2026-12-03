// What a phone downloads when it first opens the English and Chinese home pages (BLO-65), and a
// budget for it. Serves the built site on 127.0.0.1 gzipped like GitHub Pages, opens each home page
// in a fresh Chrome profile (cold cache) as a 390px touch phone, waits until the network has been
// quiet for a second, and adds up every response Chrome received (its encodedDataLength: the bytes
// on the wire, gzipped as served, with this server's ~150 B of headers; GitHub Pages' headers add
// about 0.5 KB a request, so Lighthouse on the live site reads ~3 KB more). Prints them by type
// (HTML, CSS, JS, fonts, images, other) and fails when a page goes over its byte or request budget.
// Headless Chrome does not ask for the favicon; every real browser does, so the <link rel="icon">
// file is counted from disk.
//
// Then it checks that css/home.css (scripts/home-css.js: the rules of css/style.css the home pages
// can use) draws them exactly like css/style.css: every element's computed style, ::before and
// ::after included, with each stylesheet, at 390px and 1280px, light and dark, a topic picked,
// with the search palette open on results, and in print.
//
//   node scripts/check-transfer.js [--report] [--only=budget|css]
//   TRANSFER_FILES='{"/index.html":"/tmp/x.html"}' serves those files in place of the built ones
//   (scripts/tests/check-transfer.test.js breaks the pages on purpose this way)
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { findChrome, serve } from './browser.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = process.argv.includes('--report');
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7);
const FILES = process.env.TRANSFER_FILES ? JSON.parse(process.env.TRANSFER_FILES) : {};
// A page given as /dir/index.html is also served at /dir/, the address the check opens
for (const [p, f] of Object.entries(FILES)) if (p.endsWith('/index.html')) FILES[p.slice(0, -'index.html'.length)] = f;

// Budgets: measured after BLO-65 (2026-12-04, 27 posts on the home pages) plus headroom.
//   English home 109.8 KB in 5 requests, Chinese home 111.5 KB in 5: HTML 12.8 / 14.5, css/home.css 6.2,
//   the two core fonts 81.4, favicon 9.4. Before BLO-65: 126.7 / 128.4 KB in 6 (css/style.css 15.3 and
//   js/search.js 8.3 with the page). Lighthouse on the live site read 127.0 / 128.5 KB then.
// Bytes: +6 KB. Each new post adds about 0.3 KB of gzipped HTML (its card) to each home page, so this is
// room for about 20 more posts, and still less than any slip worth catching: css/style.css back on the
// home pages (+9 KB), js/search.js loading with the page again (+8 KB), a Latin character the core
// fonts lack (+48 to +122 KB, a full font file), an image.
// Requests: none extra. A new file on the first load is a decision, not a slip.
// Raise a budget only on purpose, in the commit that needs it, and say why there.
const BUDGET = {
  '/': { bytes: 116 * 1024, requests: 5 },
  '/zh/': { bytes: 118 * 1024, requests: 5 },
};
const PAGES = [['/', 'English home'], ['/zh/', 'Chinese home']];
const PHONE = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const KIND = { Document: 'HTML', Stylesheet: 'CSS', Script: 'JS', Font: 'fonts', Image: 'images' };
const kb = n => `${(n / 1024).toFixed(1)} KB`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const failures = [];
const fail = msg => failures.push(msg);

async function measure(browser, base, url) {
  const ctx = await browser.createBrowserContext(); // its own profile: nothing cached
  const page = await ctx.newPage();
  await page.setViewport(PHONE);
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  const reqs = new Map();
  cdp.on('Network.requestWillBeSent', e => reqs.set(e.requestId, { url: e.request.url, type: e.type || 'Other', bytes: 0, done: false }));
  cdp.on('Network.responseReceived', e => { const r = reqs.get(e.requestId); if (r) { r.type = e.type || r.type; r.status = e.response.status; } });
  cdp.on('Network.loadingFinished', e => { const r = reqs.get(e.requestId); if (r) { r.bytes = e.encodedDataLength; r.done = true; } });
  cdp.on('Network.loadingFailed', e => { const r = reqs.get(e.requestId); if (r) { r.failed = e.errorText; r.done = true; } });
  await page.goto(base + url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForNetworkIdle({ idleTime: 1000, timeout: 30000 }).catch(() => {});
  const icon = await page.$eval('link[rel~="icon"]', l => l.href).catch(() => null);
  await ctx.close();
  const list = [...reqs.values()].filter(r => !r.url.startsWith('data:'));
  for (const r of list) {
    r.path = r.url.startsWith(base) ? r.url.slice(base.length) || '/' : r.url;
    r.kind = /favicon|icon/.test(r.path) && r.type === 'Other' ? 'other' : KIND[r.type] || 'other';
    if (r.failed) fail(`${url}: ${r.path} failed to load (${r.failed})`);
    else if (r.status >= 400) fail(`${url}: ${r.path} answered ${r.status}`);
  }
  if (icon && icon.startsWith(base) && !list.some(r => r.url === icon)) {
    const p = icon.slice(base.length);
    const file = FILES[p] || path.join(ROOT, p);
    if (fs.existsSync(file)) list.push({ path: p, kind: 'other', bytes: fs.statSync(file).size + 150, note: 'favicon, counted from the file' });
  }
  return list;
}

async function budget(browser) {
  const server = await serve(ROOT, FILES, 0, { gzip: true });
  const base = `http://127.0.0.1:${server.address().port}`;
  const rows = [];
  try {
    for (const [url, name] of PAGES) {
      const list = await measure(browser, base, url);
      const total = list.reduce((n, r) => n + r.bytes, 0);
      const by = {};
      for (const r of list) { by[r.kind] = by[r.kind] || { n: 0, bytes: 0 }; by[r.kind].n++; by[r.kind].bytes += r.bytes; }
      const b = BUDGET[url];
      const types = ['HTML', 'CSS', 'JS', 'fonts', 'images', 'other'].filter(k => by[k]).map(k => `${k} ${by[k].n} / ${kb(by[k].bytes)}`).join(', ');
      rows.push(`${name} (${url}): ${kb(total)} in ${list.length} requests (budget ${kb(b.bytes)}, ${b.requests}): ${types}`);
      const detail = list.map(r => `    ${r.kind.padEnd(6)} ${kb(r.bytes).padStart(9)}  ${r.path}${r.note ? ` (${r.note})` : ''}`).join('\n');
      if (REPORT) rows.push(detail);
      if (total > b.bytes) fail(`${name} (${url}) downloads ${kb(total)} on a first visit, over its budget of ${kb(b.bytes)} (scripts/check-transfer.js BUDGET):\n${detail}`);
      if (list.length > b.requests) fail(`${name} (${url}) makes ${list.length} requests on a first visit, over its budget of ${b.requests}:\n${detail}`);
    }
  } finally { server.close(); }
  return rows;
}

// Computed style of every element (and its ::before / ::after), keyed by its place in the document
function snapshot(page) {
  return page.evaluate(() => {
    const out = {};
    const all = document.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el.closest('head')) continue;
      const key = `${i} ${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.classList.length ? '.' + [...el.classList].join('.') : ''}`;
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo);
        if (pseudo && (cs.content === 'none' || cs.content === 'normal')) continue;
        const v = {};
        for (let j = 0; j < cs.length; j++) v[cs[j]] = cs.getPropertyValue(cs[j]);
        out[key + (pseudo || '')] = v;
      }
    }
    return out;
  });
}

function diff(a, b) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!a[k] || !b[k]) { out.push(`${k}: only with ${a[k] ? 'css/style.css' : 'css/home.css'}`); continue; }
    for (const p of Object.keys(a[k])) if (a[k][p] !== b[k][p]) out.push(`${k} { ${p}: ${a[k][p]} with css/style.css, ${b[k][p]} with css/home.css }`);
  }
  return out;
}

// One page in one setting, with each stylesheet: initial, print, search palette open on results
async function states(browser, base, url, { width, scheme }) {
  const page = await browser.newPage();
  await page.setViewport(width < 700 ? { ...PHONE, width } : { width, height: 900 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(base + url, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  const shots = {};
  shots.page = await snapshot(page);
  await page.emulateMediaType('print');
  shots.print = await snapshot(page);
  await page.emulateMediaType(null);
  await page.click('#searchBtn');
  await page.waitForSelector('#searchModal.active', { timeout: 5000 });
  await page.type('#searchInput', 'agent');
  await page.waitForSelector('#searchResults .search-result-item', { timeout: 5000 }).catch(() => {});
  await sleep(300);
  shots.search = await snapshot(page);
  await page.close();
  return shots;
}

async function sameLook(browser) {
  const homeCss = FILES['/css/home.css'] || path.join(ROOT, 'css/home.css');
  const servers = [await serve(ROOT, { ...FILES, '/css/home.css': path.join(ROOT, 'css/style.css') }), await serve(ROOT, { ...FILES, '/css/home.css': homeCss })];
  const [full, home] = servers.map(s => `http://127.0.0.1:${s.address().port}`);
  let compared = 0;
  try {
    for (const [url] of [...PAGES, ['/?topic=data']]) {
      for (const setting of [{ width: 390, scheme: 'light' }, { width: 390, scheme: 'dark' }, { width: 1280, scheme: 'light' }]) {
        if (url.includes('topic') && setting.scheme === 'dark') continue;
        const a = await states(browser, full, url, setting);
        const b = await states(browser, home, url, setting);
        for (const state of Object.keys(a)) {
          compared += Object.keys(a[state]).length;
          const d = diff(a[state], b[state]);
          if (d.length) fail(`${url} at ${setting.width}px, ${setting.scheme}, ${state}: css/home.css draws it differently from css/style.css ` +
            `(${d.length} difference(s); scripts/home-css.js dropped a rule the page uses: is a class it needs built by a script from pieces?):\n    ${d.slice(0, 8).join('\n    ')}`);
        }
      }
    }
  } finally { for (const s of servers) s.close(); }
  return compared;
}

const browser = await puppeteer.launch({ executablePath: findChrome(), args: ['--no-sandbox', '--disable-gpu'] });
let rows = [], compared = 0;
try {
  if (ONLY !== 'css') rows = await budget(browser);
  if (ONLY !== 'budget') compared = await sameLook(browser);
} finally { await browser.close(); }
for (const r of rows) console.log(r);
if (compared) console.log(`css/home.css: ${compared} element styles on the home pages compared with css/style.css`);
for (const f of failures) console.error(`✗ ${f}`);
console.log(`check-transfer: ${failures.length ? `${failures.length} problem(s)` : 'home pages within budget and drawn the same'}`);
if (failures.length) process.exit(1);
