// Post figures open full screen with zoom (BLO-39, js/lightbox.js). Checks the built site:
//   static, every post page in both languages:
//     - every article image (alt text, not aria-hidden, not in an HTML comment) sits in <a class="figure-link">
//       whose href is the image's own file and whose aria-label names it in the page's language
//     - a page has the lightbox loader exactly when it has figure links, and does not load js/lightbox.js with the
//       page (BLO-68: it loads when the reader reaches for a figure); no figure link outside the article
//   in Chrome at 390x844 with touch, every post with figures, English and /zh/:
//     - every figure opens in the dialog (language label, the same image with the same alt text, fitted to the screen, focus on Close,
//       a history entry, address unchanged) and closes again by Esc, the close button, a tap on the background
//       or Back, with focus back on the figure and the page still at the article
//     - on one SVG and one photo per language: + zooms, two-finger pinch zooms, double tap toggles; after each,
//       the image's real width is the zoomed width (no transform scale left: SVGs are redrawn as vectors)
//     - no console error or CSP violation
//     - js/lightbox.js is not downloaded with the page; on the first post with figures in each language, a tap that
//       comes while it is still loading opens the viewer once it arrives (not the image file), and when it cannot
//       load the tap opens the image file as without JS
//
//   LIGHTBOX_FILES='{"/posts/x.html":"/tmp/x.html"}' serves those files in place of the built ones (in Chrome;
//   scripts/tests/check-lightbox.test.js breaks the loader this way)
//
//   node scripts/check-lightbox.js [--static] [--only <slug>]
//
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the browser part is skipped locally
// (warning) but fails in CI.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { COMMENT } from './html-comments.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const STATIC_ONLY = args.includes('--static');
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const LABEL = { en: 'View full screen: ', zh: '全屏查看：' };
const DIALOG = { en: 'Image viewer', zh: '图片查看' };
const CLOSE = { en: 'Close', zh: '关闭' };
const SCRIPT_TAG = '<script src="/js/lightbox.js"';
const LOADER = "s.src='/js/lightbox.js'"; // scripts/build.js LIGHTBOX_LOADER, inline
const FILES = process.env.LIGHTBOX_FILES ? JSON.parse(process.env.LIGHTBOX_FILES) : {};

const failures = [];
const fail = (where, msg) => failures.push(`${where}: ${msg}`);

// ---------- static ----------
const pages = [];
for (const [lang, dir] of [['en', 'posts'], ['zh', 'zh/posts']]) {
  for (const f of fs.readdirSync(path.join(ROOT, dir)).filter(f => f.endsWith('.html')).sort()) {
    const slug = f.replace(/\.html$/, '');
    if (ONLY && slug !== ONLY) continue;
    const rel = `${dir}/${f}`;
    const html = fs.readFileSync(FILES[`/${rel}`] || path.join(ROOT, rel), 'utf-8');
    if (/http-equiv="refresh"/i.test(html)) continue; // redirect stub
    const start = html.indexOf('<div class="post-content">');
    const end = html.indexOf('</article>', start);
    if (start < 0 || end < 0) { fail(rel, 'no .post-content in <article>'); continue; }
    const article = html.slice(start, end).replace(COMMENT, '');
    let figures = 0;
    // every image, with the link around it if there is one
    // a photo sits in <picture> with its AVIF / WebP sources (BLO-62) between the link and the <img>
    for (const m of article.matchAll(/(<a\b[^>]*>)?\s*(?:<picture\b[^>]*>(?:\s*<source\b[^>]*>)*\s*)?(<img\b[^>]*>)/g)) {
      const [, link, img] = m;
      const src = (img.match(/\ssrc="([^"]+)"/) || [])[1];
      const alt = (img.match(/\salt="([^"]*)"/) || [])[1];
      if (!alt || /\saria-hidden="true"/.test(img)) continue; // decorative
      if (!link || !/class="figure-link"/.test(link)) { fail(rel, `${src} does not open full screen (no a.figure-link around it)`); continue; }
      figures++;
      const href = (link.match(/\shref="([^"]+)"/) || [])[1];
      if (href !== src) fail(rel, `figure link to ${href} around ${src}`);
      if (!href || !fs.existsSync(path.join(ROOT, decodeURI(href)))) fail(rel, `figure link to a missing file ${href}`);
      const label = (link.match(/\saria-label="([^"]*)"/) || [])[1];
      if (label !== LABEL[lang] + alt) fail(rel, `figure link label "${label}", expected "${LABEL[lang]}${alt}"`);
    }
    const linksOutside = (html.slice(0, start) + html.slice(end)).match(/class="figure-link"/g);
    if (linksOutside) fail(rel, 'figure link outside the article');
    const loads = html.includes(LOADER);
    if (html.includes(SCRIPT_TAG)) fail(rel, 'loads js/lightbox.js with the page; the inline loader (scripts/build.js LIGHTBOX_LOADER) loads it when the reader reaches for a figure');
    if (figures && !loads) fail(rel, `has ${figures} figure(s) but no lightbox loader`);
    if (!figures && loads) fail(rel, 'has the lightbox loader but no figures');
    pages.push({ rel, lang, slug, figures, address: `/${dir}/${slug}` });
  }
}
const withFigures = pages.filter(p => p.figures);
console.log(`check-lightbox: ${pages.length} post pages, ${withFigures.length} with figures (${withFigures.reduce((n, p) => n + p.figures, 0)} figures)`);

// ---------- in Chrome ----------
async function browserChecks() {
  const { findChrome, serve } = await import('./browser.js');
  const chrome = findChrome();
  if (!chrome) {
    if (process.env.CI) fail('chrome', 'Chrome not found (set CHROME_PATH)');
    else console.warn('check-lightbox: Chrome not found, browser part skipped');
    return;
  }
  const { default: puppeteer } = await import('puppeteer-core');
  const server = await serve(ROOT, FILES);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const zoomTested = { en: { svg: false, photo: false }, zh: { svg: false, photo: false } };
  let opened = 0;

  // js/lightbox.js loads when the reader reaches for a figure (BLO-68): not with the page; a tap while it loads opens
  // the viewer when it arrives; a failed load leaves the tap to open the image file
  const onDemand = async (p, mode) => {
    const where = `${p.address} (lightbox.js ${mode === 'fail' ? 'fails to load' : 'held while loading'})`;
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    page.on('pageerror', e => fail(where, `script error ${e.message}`));
    await page.setRequestInterception(true);
    const held = [];
    let asked = 0, loaded = false;
    page.on('request', r => {
      if (!/\/js\/lightbox\.js$/.test(r.url())) return r.continue();
      if (!loaded) { asked++; return r.continue(); } // with the page: let it through, counted
      if (mode === 'fail') return r.respond({ status: 500, body: '' });
      held.push(r);
    });
    await page.goto(base + p.address, { waitUntil: 'networkidle0' });
    loaded = true;
    if (asked) fail(where, 'js/lightbox.js was downloaded with the page, before the reader reached for a figure');
    const link = await page.$('.post-content a.figure-link');
    const href = await link.evaluate(a => { a.scrollIntoView({ block: 'center' }); return a.href; });
    await sleep(50);
    await link.tap();
    if (mode === 'fail') {
      await page.waitForFunction(h => location.href === h, { timeout: 5000 }, href)
        .catch(async () => fail(where, `a tap on a figure did not open the image file ${href} (now at ${await page.evaluate(() => location.href)})`));
    } else {
      for (let i = 0; i < 40 && !held.length; i++) await sleep(50);
      if (!held.length) fail(where, 'a tap on a figure did not ask for js/lightbox.js');
      await sleep(200);
      if (page.url() !== base + p.address) fail(where, `while js/lightbox.js loaded, the tap left the post for ${page.url()}`);
      for (const r of held.splice(0)) r.continue();
      const open = await page.waitForFunction(() => document.querySelector('dialog.lightbox[open]'), { timeout: 5000 }).then(() => true, () => false);
      if (!open) fail(where, 'a tap that came while js/lightbox.js loaded did not open the viewer when it arrived');
      else if (page.url() !== base + p.address) fail(where, `the address changed to ${page.url()}`);
      else console.log(`  ✓ ${p.address}: lightbox.js loads on the tap, and the viewer opens when it arrives`);
    }
    await page.close();
  };

  try {
    for (const lang of ['en', 'zh']) {
      const p = withFigures.find(x => x.lang === lang);
      if (!p) continue;
      await onDemand(p, 'hold');
      await onDemand(p, 'fail');
    }
    for (const p of withFigures) {
      const where = p.address;
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const problems = [];
      page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
      page.on('pageerror', e => problems.push(e.message));
      await page.evaluateOnNewDocument(() => {
        document.addEventListener('securitypolicyviolation', e => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
      });
      await page.goto(base + p.address, { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('a.figure-link[aria-haspopup="dialog"]'), { timeout: 5000 })
        .catch(() => fail(where, 'js/lightbox.js did not run (no aria-haspopup on the figure links)'));
      const cdp = await page.createCDPSession();
      const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
      const tapAt = async (x, y) => { await touch('touchStart', [[x, y]]); await touch('touchEnd', []); };

      const state = () => page.evaluate(() => {
        const d = document.querySelector('dialog.lightbox');
        const img = d && d.querySelector('.lightbox-img');
        const r = img && img.getBoundingClientRect();
        const a = document.activeElement;
        return {
          open: !!(d && d.open), label: d && d.getAttribute('aria-label'), alt: img && img.getAttribute('alt'),
          src: img && img.currentSrc, complete: !!(img && img.complete && img.naturalWidth),
          rect: r && { l: r.left, t: r.top, w: r.width, h: r.height },
          styleW: img && parseFloat(img.style.width), transform: img && img.style.transform,
          focus: a && (a.className || a.tagName), focusLabel: a && a.getAttribute('aria-label'),
          history: history.state, path: location.pathname + location.search + location.hash,
          locked: document.documentElement.classList.contains('lightbox-open'),
          vw: innerWidth, vh: innerHeight, scrollY,
        };
      });
      const zoomedOk = async (what, min) => {
        await sleep(250); // the wheel/pinch commit and a frame
        const s = await state();
        if (!(s.styleW >= min)) fail(where, `${what}: image width ${s.styleW}px, expected at least ${min.toFixed(0)}px`);
        if (/scale/.test(s.transform)) fail(where, `${what}: a transform scale is left after the gesture (${s.transform}), the SVG would be blurred`);
        if (Math.abs(s.rect.w - s.styleW) > 1) fail(where, `${what}: drawn ${s.rect.w}px wide but laid out ${s.styleW}px`);
        return s;
      };

      const count = await page.$$eval('.post-content a.figure-link', a => a.length);
      const closers = ['Escape', 'button', 'background', 'back'];
      try { for (let i = 0; i < count; i++) {
        const fig = `${where} figure ${i + 1}`;
        const info = await page.$$eval('.post-content a.figure-link', (a, i) => {
          a[i].scrollIntoView({ block: 'center' });
          const img = a[i].querySelector('img');
          const avif = a[i].getAttribute('data-avif');
          const variant = a[i].querySelector('source[type="image/svg+xml"][media]');
          const portrait = variant && matchMedia(variant.media).matches;
          return { href: a[i].href, label: a[i].getAttribute('aria-label'), svg: /\.svg$/.test(a[i].href), srcset: img.hasAttribute('srcset'), alt: img.alt,
            expected: portrait ? new URL(variant.srcset, location.href).href : a[i].href,
            aspect: portrait ? +variant.getAttribute('width') / +variant.getAttribute('height') : null,
            avif: avif && new URL(avif, location.href).href, width: +img.getAttribute('width') };
        }, i);
        await sleep(50);
        const before = await state();
        // open from the keyboard for the first figure, by tap for the others
        if (i === 0) { await page.focus(`.post-content a.figure-link[href="${new URL(info.href).pathname}"]`); await page.keyboard.press('Enter'); }
        else await (await page.$$('.post-content a.figure-link'))[i].tap();
        await page.waitForFunction(() => { const i = document.querySelector('dialog.lightbox[open] .lightbox-img'); return i && i.complete && i.naturalWidth; }, { timeout: 5000 })
          .catch(() => {});
        let s = await state();
        if (!s.open) { fail(fig, 'did not open'); continue; }
        opened++;
        if (s.label !== DIALOG[p.lang]) fail(fig, `dialog label "${s.label}", expected "${DIALOG[p.lang]}"`);
        if (!info.srcset && s.src !== info.expected) fail(fig, `shows ${s.src}, expected ${info.expected}`);
        if (info.aspect && Math.abs(s.rect.w / s.rect.h - info.aspect) > 0.002) fail(fig, 'wrong aspect ratio for the phone illustration');
        // a photo (BLO-62): Chrome shows AVIF, so the viewer must end on the full-size AVIF, not a phone copy or the JPEG
        if (info.avif) {
          const full = await page.waitForFunction((want, w) => {
            const i = document.querySelector('dialog.lightbox[open] .lightbox-img');
            return i && i.src === want && i.complete && i.naturalWidth === w;
          }, { timeout: 8000 }, info.avif, info.width).then(() => true, () => false);
          if (!full) fail(fig, `does not end on the full-size photo ${info.avif} (${info.width}px wide): shows ${(await state()).src}`);
        }
        if (!s.complete) fail(fig, 'image did not load');
        if (s.alt !== info.alt) fail(fig, `full-screen image alt ${JSON.stringify(s.alt)}, expected the figure's ${JSON.stringify(info.alt)} (BLO-44)`);
        if (s.focusLabel !== CLOSE[p.lang]) fail(fig, `focus is on ${s.focus} "${s.focusLabel}", expected the close button "${CLOSE[p.lang]}"`);
        if (!(s.history && s.history.lightbox)) fail(fig, 'no history entry (Back would leave the post)');
        if (s.path !== before.path) fail(fig, `address changed to ${s.path}`);
        if (!s.locked) fail(fig, 'page behind is not locked');
        const r = s.rect;
        if (r.l < -1 || r.t < -1 || r.l + r.w > s.vw + 1 || r.t + r.h > s.vh + 1) fail(fig, `image not inside the screen at first (${JSON.stringify(r)})`);
        if (Math.max(r.w / s.vw, r.h / s.vh) < 0.9) fail(fig, `image does not fill the screen (${r.w.toFixed(0)}x${r.h.toFixed(0)})`);

        const kind = info.svg ? 'svg' : 'photo';
        if (!zoomTested[p.lang][kind]) {
          zoomTested[p.lang][kind] = true;
          const fitW = r.w;
          await page.keyboard.press('+');
          await zoomedOk('+ key', fitW * 1.45);
          await page.keyboard.press('0');
          await sleep(50);
          // two-finger pinch around the middle of the image
          const cx = r.l + r.w / 2, cy = r.t + r.h / 2;
          await touch('touchStart', [[cx - 30, cy], [cx + 30, cy]]);
          for (let k = 1; k <= 10; k++) await touch('touchMove', [[cx - 30 - 9 * k, cy], [cx + 30 + 9 * k, cy]]);
          await touch('touchEnd', []);
          s = await zoomedOk('pinch', fitW * 3.5);
          // pan with one finger while zoomed: the image moves
          await touch('touchStart', [[cx, cy]]);
          for (let k = 1; k <= 5; k++) await touch('touchMove', [[cx + 10 * k, cy]]);
          await touch('touchEnd', []);
          await sleep(100);
          const panned = await state();
          if (Math.abs(panned.rect.l - s.rect.l - 50) > 2) fail(fig, `one-finger drag moved the zoomed image by ${(panned.rect.l - s.rect.l).toFixed(1)}px, expected 50`);
          await page.keyboard.press('0');
          await sleep(50);
          await tapAt(cx, cy); await sleep(80); await tapAt(cx, cy);
          await zoomedOk('double tap', fitW * 2.4);
          await sleep(400); // let the double tap expire
          await tapAt(cx, cy); await sleep(80); await tapAt(cx, cy);
          await sleep(100);
          s = await state();
          if (Math.abs(s.rect.w - fitW) > 1) fail(fig, 'a second double tap did not zoom back out');
          if (!s.open) fail(fig, 'a tap on the image closed it');
          await sleep(400);
        }

        const how = closers[i % closers.length];
        if (how === 'Escape') await page.keyboard.press('Escape');
        else if (how === 'button') await page.click('.lightbox-close');
        else if (how === 'back') await page.goBack();
        else {
          // the background: above or below the image, else the left edge
          s = await state();
          const y = s.rect.t > 70 ? s.rect.t / 2 + 20 : s.rect.t + s.rect.h < s.vh - 20 ? (s.rect.t + s.rect.h + s.vh) / 2 : s.vh / 2;
          const x = s.rect.t > 70 || s.rect.t + s.rect.h < s.vh - 20 ? s.vw / 2 : 4;
          await tapAt(x, y);
        }
        await page.waitForFunction(() => !document.querySelector('dialog.lightbox[open]'), { timeout: 3000 }).catch(() => {});
        await sleep(how === 'back' ? 150 : 50);
        s = await state();
        if (s.open) { fail(fig, `did not close by ${how}`); await page.keyboard.press('Escape'); continue; }
        if (s.history && s.history.lightbox) fail(fig, `history entry left after closing by ${how}`);
        if (s.path !== before.path) fail(fig, `closing by ${how} changed the address to ${s.path}`);
        if (s.locked) fail(fig, `page still locked after closing by ${how}`);
        if (s.focusLabel !== info.label) fail(fig, `focus not back on the figure after closing by ${how} (on ${s.focus})`);
        if (Math.abs(s.scrollY - before.scrollY) > 2) fail(fig, `page scrolled from ${before.scrollY} to ${s.scrollY} after closing by ${how}`);
      } } catch (e) { fail(where, `stopped: ${e.message.split('\n')[0]} (did Back leave the post?)`); }
      for (const m of problems) fail(where, m);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  for (const lang of ['en', 'zh']) if (!ONLY && !zoomTested[lang].svg) fail(lang, 'no SVG figure was zoom-tested');
  console.log(`check-lightbox: ${opened} figures opened and closed in Chrome at 390px`);
}

if (!STATIC_ONLY) await browserChecks();
for (const f of failures) console.error(`  ✗ ${f}`);
console.log(failures.length ? `check-lightbox: ${failures.length} problem(s)` : 'check-lightbox: OK');
process.exit(failures.length ? 1 : 0);
