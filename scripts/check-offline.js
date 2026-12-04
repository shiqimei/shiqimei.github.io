// Offline reading (BLO-64): npm run check-offline (end of npm run build, and CI).
//
// Static, on the committed site:
//   - every page (not offline.html or a redirect stub) has the service worker registration, exactly once, before </body>
//   - offline.html exists, is noindex and not in the sitemap or feeds; sw.js is what scripts/offline.js makes from the
//     current files (a stale sw.js would keep old files); it lists no feeds, share images or other non-page files
// In Chrome, against a local server that answers like GitHub Pages and with the real /sw.js:
//   1. open an English and a Chinese post with figures, as a reader would (online)
//   2. a network that connects but never answers (a very weak signal): a read post shows its saved copy within ~3 s
//   then stop the server: the network is really gone, for the page and the worker alike
//   3. in a new tab, both posts open again with their title, text, styles and every figure of their language
//   4. a post never opened shows the offline page in its language (not the browser's error), listing the saved posts
//   5. start the server again as a "new deploy" (changed post text and stylesheet, so a new sw.js): the post shows the
//      new text at once, the new worker takes over, drops the old stylesheet and the page gets the new one
// Home pages (BLO-67), as a 390px phone:
//   1b. online, after the two posts: the English home tags exactly the English post read, the Chinese home exactly the
//       Chinese one ("Saved" / "已存", and the link's name says "for offline reading" / "可离线阅读"); no card is
//       set aside; the tags move no card (each card's box is the same with the tags taken out) and cover no text
//   3b. offline: both homes open (not the offline page) with their hero, every card and the styles, marked as a saved
//       copy; the read post keeps its tag, every other card is dashed and named "needs a connection"; still no card
//       moves; axe finds no contrast or name problem in light and in dark
//   5b. the new deploy's home (changed hero) shows at once online, not the saved one
//
//   0. data (BLO-69), each in a fresh browser on a server that caches like GitHub Pages (ETag, max-age=600): a phone
//      saving data (navigator.connection.saveData, then a 2g connection) opens the home page: the worker fetches
//      nothing in the background, yet keeps that home page; then a post, which opens without a network, styled.
//      On a normal network the worker registers only after load, saves what it saved before (the shell, both homes)
//      and takes the files the page had just loaded from the browser's HTTP cache, not the network.
//
//   node scripts/check-offline.js [--static-only]
//
// CHECK_OFFLINE_FILES='{"/site/path":"file"}' serves those files in place of the built ones (scripts/tests/
// check-offline.test.js breaks the registration or the worker this way). Without Chrome the browser part is skipped
// locally (warning) but fails in CI.
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { sitePages } from './security.js';
import { POST_CSS, postCss } from './home-css.js';
import { createRequire } from 'module';
import { HOME_SAVED_TAG, OFFLINE_PAGE, PAGES_CACHE, REGISTER_TAG, SAVE_DATA_CACHE, SAVED_TEXT, assetFiles, hashOf, isHome, serviceWorkerSource, wantsRegistration } from './offline.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const errors = [];
// Where the time goes (BLO-75): one line at the end, "step 1.2 s" for each step below
const times = [];
let lapAt = Date.now();
const lap = name => { const now = Date.now(); times.push(`${name} ${((now - lapAt) / 1000).toFixed(1)} s`); lapAt = now; };
const fail = (where, msg) => errors.push(`${where}: ${msg}`);
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf-8');

// Posts with figures in both languages (rag has the most; ralph also has code); the "never opened" ones have figures too
const READ = [
  { url: '/posts/rag-architectures-overview', lang: 'en' },
  { url: '/zh/posts/ralph-wiggum-loop-claude-code', lang: 'zh' },
];
const UNREAD = [
  { url: '/posts/the-living-kernel', lang: 'en' },
  { url: '/zh/posts/the-living-kernel', lang: 'zh' },
];
const OFFLINE_TEXT = { en: 'No connection right now.', zh: '现在没有网络。' };
// Home pages (BLO-67) and the post each should tag once the posts above are read
const HOMES = [
  { url: '/', file: 'index.html', lang: 'en', tagged: [READ[0].url] },
  { url: '/zh/', file: 'zh/index.html', lang: 'zh', tagged: [READ[1].url] },
];
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const require = createRequire(import.meta.url);

// ---- static ----
let registered = 0;
for (const file of sitePages(ROOT)) {
  const html = read(file);
  const count = html.split(REGISTER_TAG).length - 1;
  if (file === OFFLINE_PAGE) {
    if (count) fail(file, 'registers the service worker (it is what the worker shows; it needs none)');
    continue;
  }
  if (!wantsRegistration(file, html)) continue;
  registered++;
  if (count !== 1) fail(file, count ? `registers the service worker ${count} times` : 'does not register the service worker (run npm run build)');
  else if (html.indexOf(REGISTER_TAG) > html.lastIndexOf('</body>')) fail(file, 'the registration is not inside <body>');
  const marks = html.split(HOME_SAVED_TAG).length - 1;
  if (isHome(file) && marks !== 1) fail(file, marks ? `has the saved-posts script ${marks} times` : 'has no saved-posts script (run npm run build)');
  if (!isHome(file) && marks) fail(file, 'has the home pages\' saved-posts script');
}
for (const h of HOMES) if (!sitePages(ROOT).includes(h.file)) fail(h.file, 'missing');
if (!fs.existsSync(path.join(ROOT, OFFLINE_PAGE))) fail(OFFLINE_PAGE, 'missing (scripts/build.js writes it)');
else {
  const html = read(OFFLINE_PAGE);
  if (!/<meta name="robots" content="noindex">/.test(html)) fail(OFFLINE_PAGE, 'no <meta name="robots" content="noindex">');
  if (/rel="canonical"/.test(html)) fail(OFFLINE_PAGE, 'has a canonical link');
  for (const f of ['sitemap.xml', 'feed.xml', 'zh/feed.xml']) if (read(f).includes(OFFLINE_PAGE)) fail(f, `lists ${OFFLINE_PAGE}`);
}
if (!fs.existsSync(path.join(ROOT, 'sw.js'))) fail('sw.js', 'missing (scripts/build.js writes it)');
else {
  if (read('sw.js') !== serviceWorkerSource(ROOT)) fail('sw.js', 'does not list the current site files (run npm run build); readers would keep old copies');
  for (const f of assetFiles(ROOT)) {
    if (/\.(xml|txt|json|mp4|webm)$|^images\/(og|feed)\//.test(f)) fail('sw.js', `lists ${f}: feeds, share images, data and video are left to the browser`);
  }
}
if (registered < 100) fail('site', `only ${registered} pages could register the service worker`);
console.log(`Offline (static): ${registered} pages register sw.js; sw.js lists ${assetFiles(ROOT).length} files`);

if (args.includes('--static-only') || errors.length) finish();

// ---- Chrome ----
const { findChrome, serve } = await import('./browser.js');
const chrome = findChrome();
if (!chrome) {
  if (process.env.CI) { fail('check-offline', 'Chrome not found (set CHROME_PATH)'); finish(); }
  console.warn('check-offline: Chrome not found, browser part skipped');
  finish();
}
const { default: puppeteer } = await import('puppeteer-core');
const files = process.env.CHECK_OFFLINE_FILES ? JSON.parse(process.env.CHECK_OFFLINE_FILES) : {};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-offline-'));
lap('static');
let server = await serve(ROOT, files, 0, { serviceWorker: true });
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
const stop = () => new Promise(r => { server.closeAllConnections(); server.close(() => r()); });
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
const wait = ms => new Promise(r => setTimeout(r, ms));
lap('launch');

// In the page: what a reader sees
function look() {
  const lang = document.documentElement.getAttribute('data-lang') || 'en';
  const block = document.querySelector(`.post-content .lang-${lang}`) || document.querySelector('.post-content');
  const shown = el => el.getClientRects().length > 0;
  const imgs = block ? [...block.querySelectorAll('img')].filter(shown) : [];
  const sheet = [...document.styleSheets].find(s => /\/css\/[a-z-]+\.css$/.test(s.href || '')); // css/post.css since BLO-68
  let rules = 0;
  try { rules = sheet ? sheet.cssRules.length : 0; } catch {}
  return {
    url: location.href,
    lang: document.documentElement.lang,
    title: (document.querySelector('.post-title') || {}).textContent?.trim() || '',
    h1: (document.querySelector('h1') || {}).textContent?.trim() || '',
    text: block ? block.innerText.trim().length : 0,
    styled: rules > 0 && getComputedStyle(document.documentElement).getPropertyValue('--clay').trim() !== '',
    images: imgs.map(i => ({ src: i.currentSrc || i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 })),
    offline: !!document.getElementById('offRetry'),
    saved: [...document.querySelectorAll('#offList a')].map(a => a.getAttribute('href')),
    savedShown: !!document.getElementById('offSaved') && !document.getElementById('offSaved').hidden,
    controlled: !!navigator.serviceWorker?.controller,
  };
}

async function untilTrue(page, fn, arg, ms) {
  try { await page.waitForFunction(fn, { timeout: ms, polling: 200 }, arg); return true; } catch { return false; }
}

// Every figure of the page's language loaded (load them all, as a reader scrolling down would)
async function allFigures(page, ms) {
  await page.evaluate(() => document.querySelectorAll('img[loading=lazy]').forEach(i => { if (i.getClientRects().length) i.loading = 'eager'; }));
  return untilTrue(page, () => [...document.querySelectorAll('.post-content img')].filter(i => i.getClientRects().length)
    .every(i => i.complete && i.naturalWidth > 0), null, ms);
}

// In a home page: the cards, which are tagged, which set aside, and whether the tags moved anything
async function homeLook() {
  const d = document.documentElement;
  const cards = [...document.querySelectorAll('a.post-card')];
  const path = a => new URL(a.href).pathname;
  const box = el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(v => Math.round(v * 2) / 2).join(','); };
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const sheet = [...document.styleSheets].find(s => /\/css\/[a-z-]+\.css$/.test(s.href || ''));
  let rules = 0;
  try { rules = sheet ? sheet.cssRules.length : 0; } catch {}
  const tagged = cards.filter(a => a.querySelector('.saved-tag')).map(a => {
    const t = a.querySelector('.saved-tag'), r = t.getBoundingClientRect(), c = a.getBoundingClientRect();
    // the lines of text themselves (the date is a full-width block; its text is not)
    const lines = e => { const g = document.createRange(); g.selectNodeContents(e); return [...g.getClientRects()]; };
    const covers = [...a.querySelectorAll('.post-card-date, .post-card-title, .post-card-excerpt')]
      .filter(e => e.getClientRects().length && lines(e).some(l => l.width && overlap(r, l))).map(e => e.className);
    const cs = getComputedStyle(t);
    return { href: path(a), text: [...t.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim(), name: a.textContent.replace(/\s+/g, ' ').trim(), covers,
      shown: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.opacity !== '0' && r.left >= c.left - 4 && r.right <= c.right + 4 && r.top >= c.top - 4 };
  });
  // the same page without what the script added: no card may sit or size differently
  const before = cards.map(box);
  const added = [...document.querySelectorAll('.saved-tag, .need-net')];
  const parents = added.map(e => e.parentNode), net = d.getAttribute('data-net'), saved = cards.filter(a => a.classList.contains('saved'));
  added.forEach(e => e.remove()); d.removeAttribute('data-net'); saved.forEach(a => a.classList.remove('saved'));
  const moved = cards.filter((a, i) => box(a) !== before[i]).map(path);
  added.forEach((e, i) => parents[i].appendChild(e)); if (net) d.setAttribute('data-net', net); saved.forEach(a => a.classList.add('saved'));
  return {
    url: location.href, lang: d.lang, offline: !!document.getElementById('offRetry'),
    hero: (document.querySelector('.hero-title') || {}).textContent?.trim() || '',
    cards: cards.length, styled: rules > 0 && getComputedStyle(d).getPropertyValue('--clay').trim() !== '',
    copy: d.hasAttribute('data-saved-copy'), net, tagged, moved,
    need: cards.filter(a => a.querySelector('.need-net')).map(a => ({ href: path(a), name: a.textContent.replace(/\s+/g, ' ').trim() })),
    dashed: cards.filter(a => getComputedStyle(a).borderTopStyle === 'dashed').map(path),
  };
}

// Open a home page as a phone and wait for its script to tag the saved posts
async function openHome(h, label) {
  const tab = await browser.newPage();
  await tab.emulate({ viewport: PHONE, userAgent: (await browser.userAgent()).replace('Headless', '') + ' Mobile' });
  let res = null;
  try { res = await tab.goto(base + h.url, { waitUntil: 'load', timeout: 20000 }); } catch (e) { fail(h.url, `${label}: did not open (${e.message.split('\n')[0]})`); return { tab, now: null }; }
  if (!res || !res.ok()) { fail(h.url, `${label}: status ${res && res.status()}`); return { tab, now: null }; }
  if (!await untilTrue(tab, n => document.querySelectorAll('.saved-tag').length >= n, h.tagged.length, 8000)) {
    // not there yet, or never coming: look once more after a pause either way
    await wait(500);
  }
  await wait(400); // a script that tags too many would have done so by now
  return { tab, now: await tab.evaluate(homeLook) };
}

function checkTags(h, now, label) {
  const T = SAVED_TEXT[h.lang];
  const got = now.tagged.map(t => t.href).sort();
  const want = [...h.tagged].sort();
  if (got.join() !== want.join()) {
    const extra = got.filter(x => !want.includes(x)), missing = want.filter(x => !got.includes(x));
    fail(h.url, `${label}: ${missing.length ? `no "${T.saved}" tag on ${missing.join(', ')}` : ''}${missing.length && extra.length ? '; ' : ''}${extra.length ? `tags posts not saved here: ${extra.slice(0, 4).join(', ')}${extra.length > 4 ? ` (+${extra.length - 4})` : ''}` : ''}`);
  }
  for (const t of now.tagged) {
    if (t.text !== T.saved) fail(h.url, `${label}: tag on ${t.href} reads "${t.text}", expected "${T.saved}"`);
    if (!t.name.includes(T.saved + T.savedMore)) fail(h.url, `${label}: the link to ${t.href} is not named "${T.saved + T.savedMore}" (name: "${t.name.slice(-60)}")`);
    if (!t.shown) fail(h.url, `${label}: tag on ${t.href} is not shown inside its card`);
    if (t.covers.length) fail(h.url, `${label}: tag on ${t.href} covers the card's ${t.covers.join(', ')}`);
  }
  if (now.moved.length) fail(h.url, `${label}: the tags move cards (layout shift): ${now.moved.slice(0, 4).join(', ')}`);
}

async function axeHome(tab, h, label) {
  await tab.evaluate(fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf-8'));
  const out = [];
  for (const scheme of ['light', 'dark']) {
    await tab.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
    await wait(100);
    const v = await tab.evaluate(() => window.axe.run(document.querySelector('.post-grid'), {
      runOnly: ['color-contrast', 'link-name', 'aria-hidden-focus', 'nested-interactive', 'svg-img-alt'], resultTypes: ['violations'] })
      .then(r => r.violations.map(x => `${x.id} (${x.nodes.length}): ${x.nodes[0].failureSummary.split('\n').slice(1, 2).join('').trim()}`)));
    for (const x of v) out.push(`${scheme}: ${x}`);
  }
  await tab.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  for (const x of out) fail(h.url, `${label}: axe ${x}`);
  return out.length === 0;
}

// A server that caches like GitHub Pages (Cache-Control max-age=600, ETag, 304 on a match) and writes down every
// request with its Sec-Fetch-Dest: the worker's own fetches are "empty", the worker script "serviceworker"
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.json': 'application/json' };
function cachingServer() {
  const log = [];
  const srv = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = files[p] || path.join(ROOT, p);
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    else if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file += '.html';
    if (!file.startsWith(ROOT) && !files[p] || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    const body = fs.readFileSync(file), etag = `"${hashOf(body)}"`, same = req.headers['if-none-match'] === etag;
    log.push({ at: Date.now(), path: p, dest: req.headers['sec-fetch-dest'] || '', status: same ? 304 : 200 });
    res.writeHead(same ? 304 : 200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'max-age=600', ETag: etag });
    res.end(same ? undefined : body);
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, log, base: `http://127.0.0.1:${srv.address().port}` })));
}

// What the page and the worker have saved: cache name -> site paths (with ?v=)
const savedKeys = () => (async () => {
  const out = {};
  for (const n of await caches.keys()) out[n] = (await (await caches.open(n)).keys()).map(r => { const u = new URL(r.url); return u.pathname + u.search; });
  return out;
})();

// 0. data (BLO-69): what the worker downloads in the background on a first visit
async function dataCheck(mode) {
  const { srv, log, base: at } = await cachingServer();
  const ctx = await browser.createBrowserContext();
  const label = `${mode.name}, first visit`;
  try {
    const tab = await ctx.newPage();
    await tab.emulate({ viewport: PHONE, userAgent: (await browser.userAgent()).replace('Headless', '') + ' Mobile' });
    if (mode.connection) {
      await tab.evaluateOnNewDocument(c => {
        const conn = { ...c, downlink: 0.3, rtt: 1200, addEventListener() {}, removeEventListener() {} };
        Object.defineProperty(Navigator.prototype, 'connection', { get: () => conn, configurable: true });
      }, mode.connection);
    }
    await tab.goto(`${at}/`, { waitUntil: 'load' });
    const loaded = await tab.evaluate(() => ({ at: performance.timeOrigin + performance.getEntriesByType('navigation')[0].loadEventStart,
      files: ['/', ...performance.getEntriesByType('resource').map(e => new URL(e.name).pathname)] }));
    if (!await untilTrue(tab, () => !!navigator.serviceWorker?.controller, null, 15000)) { fail('/', `${label}: no service worker took control within 15 s`); return; }
    // the home page saved (keep() done), then quiet: no request for 1.5 s
    if (!await untilTrue(tab, cacheName => caches.match(location.origin + '/', { cacheName }).then(Boolean), PAGES_CACHE, 10000)) fail('/', `${label}: the home page was not saved`);
    for (let n = -1; n !== log.length;) { n = log.length; await wait(1500); }
    const worker = log.filter(e => e.dest === 'empty');
    const script = log.find(e => e.dest === 'serviceworker');
    const keys = await tab.evaluate(savedKeys);
    const assets = (keys['blog-assets-v1'] || []).map(k => k.replace(/\?.*/, ''));
    const sheet = loaded.files.find(f => /^\/css\/[a-z-]+\.css$/.test(f));
    if (!assets.includes(sheet)) fail('/', `${label}: the home page's stylesheet ${sheet} was not kept (saved: ${assets.join(', ') || 'nothing'})`);
    if (script && script.at < loaded.at) fail('/', `${label}: the worker was registered before the load event`);
    const shown = list => list.slice(0, 6).map(e => `${e.path}${e.status === 304 ? ' (304)' : ''}`).join(', ') + (list.length > 6 ? ` (+${list.length - 6})` : '');
    if (mode.light) {
      if (worker.length) fail('/', `${label}: the worker downloaded ${worker.length} file(s) in the background: ${shown(worker)}`);
      if (!keys[SAVE_DATA_CACHE]) fail('/', `${label}: the page left no ${SAVE_DATA_CACHE} mark for the worker`);
      if (!worker.length) console.log(`  ✓ ${mode.name}: home page kept with its stylesheet; no download in the background`);
      if (mode.post) {
        // a post read while saving data is kept and opens without a network
        await tab.goto(at + READ[0].url, { waitUntil: 'load' });
        const kept = await untilTrue(tab, cacheName => caches.match(location.origin + location.pathname, { cacheName }).then(Boolean), PAGES_CACHE, 10000);
        await wait(1000);
        await new Promise(r => { srv.closeAllConnections(); srv.close(() => r()); });
        let now = null;
        try { await tab.goto(at + READ[0].url, { waitUntil: 'load', timeout: 20000 }); now = await tab.evaluate(look); } catch {}
        if (!kept || !now || now.offline || now.text < 500 || !now.styled) fail(READ[0].url, `${label}: the post read while saving data does not open without a network${now ? ` (${now.offline ? 'offline page' : `${now.text} characters, ${now.styled ? 'styled' : 'no stylesheet'}`})` : ''}`);
        else console.log(`  ✓ ${mode.name}: ${READ[0].url} read while saving data opens without a network, styled`);
      }
    } else {
      const again = worker.filter(e => loaded.files.includes(e.path));
      if (again.length) fail('/', `${label}: the worker fetched again what the page had just loaded (not from the HTTP cache): ${shown(again)}`);
      if (keys[SAVE_DATA_CACHE]) fail('/', `${label}: a ${SAVE_DATA_CACHE} mark without Save-Data`);
      const missing = ['/zh/', '/offline.html', '/css/style.css'].filter(f => !(keys[PAGES_CACHE] || []).some(k => k === f) && !assets.includes(f));
      if (missing.length) fail('/', `${label}: the worker did not save ${missing.join(', ')} in the background`);
      console.log(`  ✓ ${mode.name}: registered after load; ${worker.length} background download(s), none of the ${loaded.files.length} files the page loaded`);
    }
  } finally {
    await ctx.close();
    await new Promise(r => { srv.closeAllConnections(); srv.close(() => r()); });
  }
}

const seen = {};
const homeSeen = {};
try {
  for (const mode of [
    { name: 'Save-Data', light: true, post: true, connection: { saveData: true, effectiveType: '4g' } },
    { name: '2g', light: true, connection: { saveData: false, effectiveType: '2g' } },
    { name: 'normal network' },
  ]) { await dataCheck(mode); lap(`0 ${mode.name}`); }

  // 1. read two posts online
  const tab = await browser.newPage();
  for (const p of READ) {
    const res = await tab.goto(base + p.url, { waitUntil: 'load' });
    if (!res || res.status() !== 200) { fail(p.url, `online: status ${res && res.status()}`); continue; }
    if (!await untilTrue(tab, () => !!navigator.serviceWorker?.controller, null, 15000)) {
      fail(p.url, 'online: no service worker took control of the page within 15 s (is the registration missing?)');
      continue;
    }
    if (!await allFigures(tab, 15000)) fail(p.url, 'online: figures did not load');
    // saved: the page itself and every figure shown
    const saved = await untilTrue(tab, async cacheName => {
      const key = location.origin + location.pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
      if (!await caches.match(key, { cacheName })) return false;
      const keys = new Set();
      for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) keys.add(new URL(r.url).pathname);
      return [...document.querySelectorAll('.post-content img')].filter(i => i.getClientRects().length)
        .every(i => keys.has(new URL(i.currentSrc || i.src).pathname));
    }, PAGES_CACHE, 15000);
    if (!saved) fail(p.url, 'online: the page and its figures were not all saved within 15 s');
    seen[p.url] = await tab.evaluate(look);
    if (!seen[p.url].images.length) fail(p.url, 'online: no figures shown (pick a post with figures)');
  }
  await tab.close();
  lap('1 posts online');

  // 1b. the home pages tag the posts just read, and only those
  for (const h of HOMES) {
    const { tab: home, now } = await openHome(h, 'online home');
    if (now) {
      homeSeen[h.url] = now;
      if (now.offline || now.cards < 10) fail(h.url, `online home: ${now.offline ? 'the offline page' : `${now.cards} post cards`}`);
      if (now.copy || now.net) fail(h.url, `online home: treated as offline (${now.copy ? 'data-saved-copy' : ''} ${now.net ? `data-net=${now.net}` : ''})`);
      if (now.dashed.length || now.need.length) fail(h.url, `online home: ${now.dashed.length || now.need.length} cards set aside as needing a connection`);
      checkTags(h, now, 'online home');
      console.log(`  ✓ online home ${h.url}: ${now.cards} cards, "${SAVED_TEXT[h.lang].saved}" on ${now.tagged.map(t => t.href).join(', ') || 'none'}, no card moved`);
    }
    await home.close();
  }
  lap('1b homes online');

  // 2. a weak network: connections open, no answer
  await stop();
  const hung = new Set();
  server = http.createServer(req => { hung.add(req.socket); });
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  const slow = await browser.newPage();
  const t0 = Date.now();
  try {
    const res = await slow.goto(base + READ[0].url, { waitUntil: 'domcontentloaded', timeout: 10000 });
    const ms = Date.now() - t0;
    const now = await slow.evaluate(look);
    if (!res || !res.ok() || now.title !== seen[READ[0].url]?.title) fail(READ[0].url, `weak network: not the saved post (${now.url})`);
    else console.log(`  ✓ weak network ${READ[0].url}: saved copy shown after ${(ms / 1000).toFixed(1)} s`);
  } catch (e) { fail(READ[0].url, `weak network: nothing shown within 10 s (${e.message.split('\n')[0]})`); }
  await slow.close();
  for (const s of hung) s.destroy();
  // then no network at all
  await stop();
  lap('2 weak network');

  // 3. read posts open again
  const off = await browser.newPage();
  for (const p of READ) {
    if (!seen[p.url]) continue;
    let res = null;
    try { res = await off.goto(base + p.url, { waitUntil: 'load', timeout: 20000 }); } catch (e) { fail(p.url, `offline: did not open (${e.message.split('\n')[0]})`); continue; }
    if (!res || !res.ok()) { fail(p.url, `offline: status ${res && res.status()}`); continue; }
    const figures = await allFigures(off, 10000);
    const now = await off.evaluate(look);
    if (now.offline) { fail(p.url, 'offline: shows the offline page, not the saved post'); continue; }
    if (now.title !== seen[p.url].title) fail(p.url, `offline: title "${now.title}", expected "${seen[p.url].title}"`);
    if (now.text < seen[p.url].text * 0.95 || now.text < 500) fail(p.url, `offline: ${now.text} characters of text (online ${seen[p.url].text})`);
    if (!now.styled) fail(p.url, 'offline: the stylesheet did not load');
    if (!now.lang.startsWith(p.lang)) fail(p.url, `offline: lang="${now.lang}"`);
    const broken = now.images.filter(i => !i.ok).map(i => i.src);
    if (!figures || broken.length || now.images.length !== seen[p.url].images.length) {
      fail(p.url, `offline: ${now.images.length - broken.length} of ${seen[p.url].images.length} figures shown${broken.length ? ` (missing: ${broken.slice(0, 3).join(', ')})` : ''}`);
    }
    console.log(`  ✓ offline ${p.url}: "${now.title}", ${now.text} characters, ${now.images.length} figures, styled`);
  }

  // 3b. the home pages open without a network, with the saved post tagged and the rest set aside
  for (const h of HOMES) {
    const { tab: home, now } = await openHome(h, 'offline home');
    if (now) {
      const was = homeSeen[h.url] || {};
      if (now.offline) fail(h.url, 'offline home: shows the offline page, not the saved home page');
      else {
        if (!now.hero || now.hero !== was.hero) fail(h.url, `offline home: hero "${now.hero}", online "${was.hero}"`);
        if (now.cards !== was.cards) fail(h.url, `offline home: ${now.cards} post cards, online ${was.cards}`);
        if (!now.styled) fail(h.url, 'offline home: the stylesheet did not load');
        if (!now.lang.startsWith(h.lang)) fail(h.url, `offline home: lang="${now.lang}"`);
        if (!now.copy) fail(h.url, 'offline home: not marked as the saved copy (<html data-saved-copy>)');
        if (now.net !== 'off') fail(h.url, 'offline home: no <html data-net="off">: cards not saved are not set aside');
        checkTags(h, now, 'offline home');
        const T = SAVED_TEXT[h.lang];
        const rest = now.cards - h.tagged.length;
        const unnamed = now.need.filter(n => !n.name.endsWith(T.need.trim())).map(n => n.href);
        if (now.need.length !== rest || unnamed.length) fail(h.url, `offline home: ${now.need.length - unnamed.length} of ${rest} posts not saved are named "${T.need.trim()}"`);
        if (now.dashed.length !== rest || now.dashed.some(x => h.tagged.includes(x))) fail(h.url, `offline home: ${now.dashed.length} cards set aside (dashed), expected the ${rest} not saved`);
        const clean = await axeHome(home, h, 'offline home');
        console.log(`  ✓ offline home ${h.url}: saved copy, ${now.cards} cards, "${T.saved}" on ${now.tagged.map(t => t.href).join(', ')}, ${now.need.length} set aside, no card moved${clean ? ', axe clean light and dark' : ''}`);
      }
    }
    await home.close();
  }
  lap('3 posts offline + 3b homes offline');

  // 4. posts never opened: the offline page in their language
  for (const p of UNREAD) {
    let res = null;
    try { res = await off.goto(base + p.url, { waitUntil: 'load', timeout: 20000 }); } catch (e) { fail(p.url, `offline, never opened: the browser's error page (${e.message.split('\n')[0]})`); continue; }
    const now = await off.evaluate(look);
    if (!res || !now.offline) { fail(p.url, `offline, never opened: not the offline page (${now.url})`); continue; }
    if (now.h1 !== OFFLINE_TEXT[p.lang]) fail(p.url, `offline page heading "${now.h1}", expected "${OFFLINE_TEXT[p.lang]}"`);
    if (!now.lang.startsWith(p.lang)) fail(p.url, `offline page lang="${now.lang}", expected ${p.lang}`);
    if (!now.styled) fail(p.url, 'offline page: the stylesheet did not load');
    await untilTrue(off, () => !document.getElementById('offSaved').hidden, null, 5000);
    const listed = (await off.evaluate(look)).saved;
    for (const r of READ) if (!listed.includes(r.url)) fail(p.url, `offline page does not list the saved post ${r.url} (lists ${listed.join(', ') || 'nothing'})`);
    const own = READ.find(r => r.lang === p.lang).url;
    if (listed[0] !== own) fail(p.url, `offline page lists ${listed[0]} first, expected the post in its own language ${own}`);
    console.log(`  ✓ offline, never opened ${p.url}: offline page (${now.lang}), lists ${listed.length} saved posts`);
  }
  await off.close();
  lap('4 never opened');

  // 5. a new deploy: changed post text and stylesheet, so a new sw.js
  const p = READ[0];
  const marker = 'Offline check: a new deploy.';
  const postFile = path.join(ROOT, `${p.url}.html`);
  const newPost = path.join(tmp, 'post.html');
  fs.writeFileSync(newPost, fs.readFileSync(files[`${p.url}.html`] || postFile, 'utf-8').replace(/(<div class="post-content">)/, `$1<p id="deploy-marker">${marker}</p>`));
  // css/style.css changes, so does css/post.css made from it (BLO-68), the stylesheet the post links
  const newCss = path.join(tmp, 'style.css');
  fs.writeFileSync(newCss, fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf-8') + '\n:root { --offline-check: deployed; }\n');
  const newPostCss = path.join(tmp, 'post.css');
  fs.writeFileSync(newPostCss, postCss(ROOT, fs.readFileSync(newCss, 'utf-8')));
  const newSw = path.join(tmp, 'sw.js');
  fs.writeFileSync(newSw, files['/sw.js'] ? fs.readFileSync(files['/sw.js'], 'utf-8') : serviceWorkerSource(ROOT, { 'css/style.css': newCss, [POST_CSS]: newPostCss }));
  const oldCss = `/${POST_CSS}?v=${hashOf(fs.readFileSync(path.join(ROOT, POST_CSS)))}`;
  const newCssKey = `/${POST_CSS}?v=${hashOf(fs.readFileSync(newPostCss))}`;
  const homeMarker = 'Offline check: a new home.';
  const newHome = path.join(tmp, 'index.html');
  fs.writeFileSync(newHome, fs.readFileSync(files['/'] || path.join(ROOT, 'index.html'), 'utf-8').replace(/(<h1 class="hero-title">)[^<]*/, `$1${homeMarker}`));
  server = await serve(ROOT, { ...files, [p.url]: newPost, [`${p.url}.html`]: newPost, '/css/style.css': newCss, [`/${POST_CSS}`]: newPostCss, '/sw.js': newSw, '/': newHome, '/index.html': newHome }, port, { serviceWorker: true });
  const again = await browser.newPage();
  // 5b. first the home, while the old worker still answers (the new one saves the new home when it installs)
  await again.goto(base + '/', { waitUntil: 'load' });
  const hero = await again.evaluate(() => (document.querySelector('.hero-title') || {}).textContent || '');
  if (hero !== homeMarker) fail('/', `after a new deploy: the home page still shows the saved copy ("${hero.slice(0, 40)}")`);
  else console.log('  ✓ new deploy: the home page shows the new one at once');
  await again.goto(base + p.url, { waitUntil: 'load' });
  if (!await again.$('#deploy-marker')) fail(p.url, 'after a new deploy: the page still shows the saved copy, not the new one');
  // the browser checks sw.js on each visit; the new worker installs, takes over and drops the old stylesheet
  const replaced = ms => untilTrue(again, async ([oldKey, newKey]) => {
    const keys = [];
    for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) { const u = new URL(r.url); keys.push(u.pathname + u.search); }
    return keys.includes(newKey) && !keys.includes(oldKey);
  }, [oldCss, newCssKey], ms);
  // Chrome may hold back the check right after the failed ones of the offline steps; the next page a reader opens checks again
  let swapped = await replaced(15000);
  if (!swapped) { await again.reload({ waitUntil: 'load' }); swapped = await replaced(30000); }
  if (!swapped) {
    const left = await again.evaluate(async () => { const k = []; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) if (/\/css\//.test(r.url)) k.push(`${n} ${new URL(r.url).pathname}${new URL(r.url).search}`); const r = await navigator.serviceWorker.getRegistration(); const st = w => w ? w.state : '-'; return `${k.join(', ')}; installing ${st(r && r.installing)}, waiting ${st(r && r.waiting)}, active ${st(r && r.active)}, controlled ${!!navigator.serviceWorker.controller}`; });
    fail(p.url, `after a new deploy: the new worker did not replace ${oldCss} with ${newCssKey} within 45 s and two visits (saved: ${left}; workers: ${browser.targets().filter(t => t.type() === 'service_worker').map(t => t.url().replace(base, '')).join(' ')})`);
  }
  await again.reload({ waitUntil: 'load' });
  const css = await again.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--offline-check').trim());
  if (css !== 'deployed') fail(p.url, 'after a new deploy and a reload: still the old stylesheet');
  else console.log(`  ✓ new deploy: new text at once; the new worker replaced the stylesheet (${oldCss} → ${newCssKey})`);
  await again.close();
  lap('5 new deploy');
} catch (e) {
  fail('check-offline', e.stack || e.message);
} finally {
  await browser.close();
  await stop().catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
finish();

function finish() {
  lap('end');
  console.log(`Time: ${times.join(', ')}`);
  if (errors.length) {
    console.error(`\nOffline reading: ${errors.length} problem(s)`);
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }
  console.log('Offline reading: read posts and both home pages open without a network (the homes tag what is saved), others show the offline page, a new deploy replaces old files');
  process.exit(0);
}
