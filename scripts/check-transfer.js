// What a phone downloads when it first opens the English and Chinese home pages (BLO-65) and posts
// (BLO-68), and a budget for it. Serves the built site on 127.0.0.1 gzipped like GitHub Pages, opens each home page
// in a fresh Chrome profile (cold cache) as a 390px touch phone, waits until the network has been
// quiet for a second, and adds up every response Chrome received (its encodedDataLength: the bytes
// on the wire, gzipped as served, with this server's ~150 B of headers; GitHub Pages' headers add
// about 0.5 KB a request, so Lighthouse on the live site reads ~3 KB more). Prints them by type
// (HTML, CSS, JS, fonts, images, other) and fails when a page goes over its byte or request budget.
// Headless Chrome does not ask for the favicon; every real browser does, so the <link rel="icon">
// file is counted from disk.
//
// Then it checks that css/home.css and css/post.css (scripts/home-css.js: the rules of css/style.css
// the home pages / the post pages can use) draw them exactly like css/style.css: every element's
// computed style, ::before and ::after included, with each stylesheet, at 390px and 1280px, light and
// dark, with the search palette open on results, and in print; on the home pages also with a topic
// picked, on posts also with the figure viewer open and at the end of the article (contents list
// open, progress bar full, back-to-top button shown). Posts compared: the measured ones, then more
// until every class and element of any post page is on one of them.
//
//   node scripts/check-transfer.js [--report] [--only=budget|css|css-home|css-posts] [--pages=/posts/a,/zh/posts/b] [--look-jobs=N]
//   TRANSFER_FILES='{"/index.html":"/tmp/x.html"}' serves those files in place of the built ones
//   (scripts/tests/check-transfer.test.js breaks the pages on purpose this way)
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import { findChrome, serve } from './browser.js';
import { HOME_CSS, POST_CSS, postPages } from './home-css.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = process.argv.includes('--report');
const ONLY = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7);
// --pages=/posts/a,/zh/posts/b: compare the look of only these pages (scripts/tests/check-transfer.test.js)
const ONLY_PAGES = (process.argv.find(a => a.startsWith('--pages=')) || '').slice(8).split(',').filter(Boolean);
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
//
// Posts, measured after BLO-68 (2026-12-04), KB / requests, before -> after:
//   rag-architectures-overview (long, code, contents list, many figures) EN 175.5 / 11 -> 157.3 / 9, ZH 142.7 / 11 -> 124.5 / 9
//   tech-company-going-global-guide (photo hero) EN 241.9 / 10 -> 222.3 / 7, ZH 242.4 / 10 -> 222.9 / 7
//   let-agents-act-humans-decide (short) EN 139.6 / 11 -> 120.0 / 8, ZH 140.0 / 11 -> 120.5 / 8
//   Cut: css/style.css 15.7 -> css/post.css 8.7; js/search.js 8.3 and js/lightbox.js 3.7 load when the reader reaches for
//   them; js/copy-code.js 1.3 only on pages with code. HTML +0.7-0.9 for the two inline loaders.
//   Left: the core fonts 81.4 (+ the italic core 34.2 on a page with italic text: EN rag), favicon 9.4,
//   the photo hero (107 KB AVIF at 3x; BLO-36: smaller is visibly worse), js/section-link.js 4.2 (progress bar and
//   back-to-top need it from the first scroll).
// Bytes: +3 KB. A post page does not grow with the site (unlike the home pages' cards), only when its own text or
// figures change; 3 KB is several paragraphs of gzipped HTML. Smaller than every slip worth catching that keeps the
// request count: css/style.css on posts again (+7 KB), a Latin character the core fonts lack (+48 KB or more), a
// heavier hero. Slips that add a file (search.js, lightbox.js or copy-code.js with the page) fail on requests.
// Raise a budget only on purpose, in the commit that needs it, and say why there.
const BUDGET = {
  '/': { bytes: 116 * 1024, requests: 5 },
  '/zh/': { bytes: 118 * 1024, requests: 5 },
  // Posts (BLO-68): measured after + 3 KB (rounded up to a whole KB), requests exactly as measured
  '/posts/rag-architectures-overview': { bytes: 161 * 1024, requests: 9 },
  '/zh/posts/rag-architectures-overview': { bytes: 128 * 1024, requests: 9 },
  '/posts/tech-company-going-global-guide': { bytes: 226 * 1024, requests: 7 },
  '/zh/posts/tech-company-going-global-guide': { bytes: 226 * 1024, requests: 7 },
  '/posts/let-agents-act-humans-decide': { bytes: 123 * 1024, requests: 8 },
  '/zh/posts/let-agents-act-humans-decide': { bytes: 124 * 1024, requests: 8 },
};
const HOMES = [['/', 'English home'], ['/zh/', 'Chinese home']];
const POSTS = [
  ['/posts/rag-architectures-overview', 'English long post'], ['/zh/posts/rag-architectures-overview', 'Chinese long post'],
  ['/posts/tech-company-going-global-guide', 'English photo post'], ['/zh/posts/tech-company-going-global-guide', 'Chinese photo post'],
  ['/posts/let-agents-act-humans-decide', 'English short post'], ['/zh/posts/let-agents-act-humans-decide', 'Chinese short post'],
];
const PAGES = [...HOMES, ...POSTS];
// Page settings compared at once (each opens two pages, one per stylesheet); --look-jobs=N to change
const LOOK_JOBS = Number((process.argv.find(a => a.startsWith('--look-jobs=')) || '').slice(12)) || 2;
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

// Computed style of every element (and its ::before / ::after), keyed by its place in the document.
// Every property and value is sent once and the elements as lists of their numbers (BLO-70): a long post is
// about 4 MB that way instead of 17 MB of JSON, and the transfer, not the page, was most of the check's time
async function snapshot(page) {
  const { names, values, rows } = await page.evaluate(() => {
    const names = new Map(), values = new Map();
    const id = (map, x) => { let i = map.get(x); if (i === undefined) { i = map.size; map.set(x, i); } return i; };
    const rows = [];
    const all = document.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (el.closest('head')) continue;
      const key = `${i} ${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.classList.length ? '.' + [...el.classList].join('.') : ''}`;
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo);
        if (pseudo && (cs.content === 'none' || cs.content === 'normal')) continue;
        const v = [];
        for (let j = 0; j < cs.length; j++) v.push(id(names, cs[j]), id(values, cs.getPropertyValue(cs[j])));
        rows.push([key + (pseudo || ''), v.join(',')]);
      }
    }
    return { names: [...names.keys()], values: [...values.keys()], rows };
  });
  const out = {};
  for (const [key, list] of rows) {
    const v = {};
    const n = list ? list.split(',') : [];
    for (let j = 0; j < n.length; j += 2) v[names[n[j]]] = values[n[j + 1]];
    out[key] = v;
  }
  return out;
}

function diff(a, b, name) {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!a[k] || !b[k]) { out.push(`${k}: only with ${a[k] ? 'css/style.css' : name}`); continue; }
    for (const p of Object.keys(a[k])) if (a[k][p] !== b[k][p]) out.push(`${k} { ${p}: ${a[k][p]} with css/style.css, ${b[k][p]} with ${name} }`);
  }
  return out;
}

// One page in one setting, with each stylesheet: initial, print, search palette open on results.
// Each in its own browser context: a second tab in the same context would hide the first (document.hidden,
// timers and animation frames held back), while pages of different contexts both stay visible (BLO-70)
async function states(browser, base, url, { width, scheme }) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport(width < 700 ? { ...PHONE, width } : { width, height: 900 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.goto(base + url, { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  const shots = {};
  shots.page = await snapshot(page);
  // Colours change between screen and print, and links have a 0.2 s colour transition: let it end before reading
  await page.emulateMediaType('print');
  await sleep(400);
  shots.print = await snapshot(page);
  await page.emulateMediaType(null);
  await sleep(400);
  await page.click('#searchBtn');
  await page.waitForSelector('#searchModal.active', { timeout: 5000 });
  await page.type('#searchInput', 'agent');
  await page.waitForSelector('#searchResults .search-result-item', { timeout: 5000 }).catch(() => {});
  await sleep(300);
  shots.search = await snapshot(page);
  if (url.includes('/posts/')) {
    await page.keyboard.press('Escape');
    await page.waitForSelector('#searchModal.active', { hidden: true, timeout: 5000 });
    if (await page.$('a.figure-link')) {
      await page.$eval('a.figure-link', a => a.click());
      await page.waitForSelector('dialog.lightbox[open] .lightbox-img', { timeout: 5000 });
      await page.waitForFunction(() => document.querySelector('dialog.lightbox .lightbox-img').complete, { timeout: 5000 }).catch(() => {});
      await sleep(300);
      shots.viewer = await snapshot(page);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('dialog.lightbox[open]'), { timeout: 5000 });
    }
    await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; scrollTo(0, document.documentElement.scrollHeight); });
    await page.waitForSelector('.to-top.shown', { timeout: 5000 }).catch(() => {});
    await sleep(300);
    shots.end = await snapshot(page);
  }
  await ctx.close();
  return shots;
}

// The measured posts, then more until every class and element any post page has is on one of them
// (ids are left out: the stylesheet only styles the header's and search's, which every post has)
function postsToCompare() {
  const have = html => new Set([
    ...[...html.matchAll(/\sclass="([^"]*)"/g)].flatMap(m => m[1].split(/\s+/).filter(Boolean).map(c => '.' + c)),
    ...[...html.matchAll(/<([a-zA-Z][\w-]*)/g)].map(m => m[1].toLowerCase()),
  ]);
  const files = postPages(ROOT).map(rel => ({ url: '/' + rel.replace(/\.html$/, ''), has: have(fs.readFileSync(FILES['/' + rel] || path.join(ROOT, rel), 'utf-8')) }));
  const chosen = files.filter(f => POSTS.some(([u]) => u === f.url));
  const covered = new Set(chosen.flatMap(f => [...f.has]));
  for (;;) {
    let best = null, gain = 0;
    for (const f of files) { const g = [...f.has].filter(x => !covered.has(x)).length; if (g > gain) { best = f; gain = g; } }
    if (!best) break;
    chosen.push(best);
    for (const x of best.has) covered.add(x);
  }
  return chosen.map(f => f.url);
}

async function sameLook(browser) {
  const style = FILES['/css/style.css'] || path.join(ROOT, 'css/style.css');
  const own = f => FILES['/' + f] || path.join(ROOT, f);
  const servers = [await serve(ROOT, { ...FILES, '/css/style.css': style, ['/' + HOME_CSS]: style, ['/' + POST_CSS]: style }),
    await serve(ROOT, { ...FILES, '/css/style.css': style, ['/' + HOME_CSS]: own(HOME_CSS), ['/' + POST_CSS]: own(POST_CSS) })];
  const [full, pruned] = servers.map(s => `http://127.0.0.1:${s.address().port}`);
  const compared = { [HOME_CSS]: 0, [POST_CSS]: 0 };
  const pages = ONLY_PAGES.length ? ONLY_PAGES : ONLY === 'css-posts' ? postsToCompare() : ONLY === 'css-home' ? [...HOMES.map(([u]) => u), '/?topic=data'] : [...HOMES.map(([u]) => u), '/?topic=data', ...postsToCompare()];
  // Every page in every setting, as a list of jobs; the two stylesheets of a job open side by side and
  // LOOK_JOBS jobs run at once (BLO-70: the comparison alone took over 6 minutes on CI one after another).
  // Problems are reported in the same order as before, whatever order the jobs finish in.
  const jobs = [];
  for (const url of pages) {
    for (const setting of [{ width: 390, scheme: 'light' }, { width: 390, scheme: 'dark' }, { width: 1280, scheme: 'light' }]) {
      if (url.includes('topic') && setting.scheme === 'dark') continue;
      jobs.push({ url, setting });
    }
  }
  const compare = async ({ url, setting }) => {
    const name = url.includes('/posts/') ? POST_CSS : HOME_CSS;
    const [a, b] = await Promise.all([states(browser, full, url, setting), states(browser, pruned, url, setting)]);
    const problems = [];
    let count = 0;
    for (const state of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!a[state] || !b[state]) { problems.push(`${url} at ${setting.width}px, ${setting.scheme}: state "${state}" only reached with ${a[state] ? 'css/style.css' : name}`); continue; }
      count += Object.keys(a[state]).length;
      const d = diff(a[state], b[state], name);
      if (d.length) problems.push(`${url} at ${setting.width}px, ${setting.scheme}, ${state}: ${name} draws it differently from css/style.css ` +
        `(${d.length} difference(s); scripts/home-css.js dropped a rule the page uses: is a class it needs built by a script from pieces?):\n    ${d.slice(0, 8).join('\n    ')}`);
    }
    return { name, count, problems };
  };
  const results = new Array(jobs.length);
  let next = 0;
  try {
    await Promise.all(Array.from({ length: Math.min(LOOK_JOBS, jobs.length) }, async () => {
      while (next < jobs.length) { const i = next++; results[i] = await compare(jobs[i]); }
    }));
  } finally { for (const s of servers) s.close(); }
  for (const { name, count, problems } of results) { compared[name] += count; problems.forEach(fail); }
  return { compared, pages: pages.filter(u => u.includes('/posts/')).length };
}

const browser = await puppeteer.launch({ executablePath: findChrome(), args: ['--no-sandbox', '--disable-gpu'] });
let rows = [], look = null;
try {
  if (!ONLY.startsWith('css')) rows = await budget(browser);
  if (ONLY !== 'budget') look = await sameLook(browser);
} finally { await browser.close(); }
for (const r of rows) console.log(r);
if (look?.compared[HOME_CSS]) console.log(`${HOME_CSS}: ${look.compared[HOME_CSS]} element styles on the home pages compared with css/style.css`);
if (look?.compared[POST_CSS]) console.log(`${POST_CSS}: ${look.compared[POST_CSS]} element styles on ${look.pages} post pages compared with css/style.css`);
for (const f of failures) console.error(`✗ ${f}`);
console.log(`check-transfer: ${failures.length ? `${failures.length} problem(s)` : 'home pages and posts within budget and drawn the same'}`);
if (failures.length) process.exit(1);
