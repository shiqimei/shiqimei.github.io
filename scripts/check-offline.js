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
import { OFFLINE_PAGE, PAGES_CACHE, REGISTER_TAG, assetFiles, hashOf, serviceWorkerSource, wantsRegistration } from './offline.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const errors = [];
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
}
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
let server = await serve(ROOT, files, 0, { serviceWorker: true });
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
const stop = () => new Promise(r => { server.closeAllConnections(); server.close(() => r()); });
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
const wait = ms => new Promise(r => setTimeout(r, ms));

// In the page: what a reader sees
function look() {
  const lang = document.documentElement.getAttribute('data-lang') || 'en';
  const block = document.querySelector(`.post-content .lang-${lang}`) || document.querySelector('.post-content');
  const shown = el => el.getClientRects().length > 0;
  const imgs = block ? [...block.querySelectorAll('img')].filter(shown) : [];
  const sheet = [...document.styleSheets].find(s => /\/css\/style\.css$/.test(s.href || ''));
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

const seen = {};
try {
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

  // 5. a new deploy: changed post text and stylesheet, so a new sw.js
  const p = READ[0];
  const marker = 'Offline check: a new deploy.';
  const postFile = path.join(ROOT, `${p.url}.html`);
  const newPost = path.join(tmp, 'post.html');
  fs.writeFileSync(newPost, fs.readFileSync(files[`${p.url}.html`] || postFile, 'utf-8').replace(/(<div class="post-content">)/, `$1<p id="deploy-marker">${marker}</p>`));
  const newCss = path.join(tmp, 'style.css');
  fs.writeFileSync(newCss, fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf-8') + '\n:root { --offline-check: deployed; }\n');
  const newSw = path.join(tmp, 'sw.js');
  fs.writeFileSync(newSw, files['/sw.js'] ? fs.readFileSync(files['/sw.js'], 'utf-8') : serviceWorkerSource(ROOT, { 'css/style.css': newCss }));
  const oldCss = `/css/style.css?v=${hashOf(fs.readFileSync(path.join(ROOT, 'css/style.css')))}`;
  const newCssKey = `/css/style.css?v=${hashOf(fs.readFileSync(newCss))}`;
  server = await serve(ROOT, { ...files, [p.url]: newPost, [`${p.url}.html`]: newPost, '/css/style.css': newCss, '/sw.js': newSw }, port, { serviceWorker: true });
  const again = await browser.newPage();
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
} catch (e) {
  fail('check-offline', e.stack || e.message);
} finally {
  await browser.close();
  await stop().catch(() => {});
  fs.rmSync(tmp, { recursive: true, force: true });
}
finish();

function finish() {
  if (errors.length) {
    console.error(`\nOffline reading: ${errors.length} problem(s)`);
    for (const e of errors) console.error(`  ✗ ${e}`);
    process.exit(1);
  }
  console.log('Offline reading: read posts open without a network, others show the offline page, a new deploy replaces old files');
  process.exit(0);
}
