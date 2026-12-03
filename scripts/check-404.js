// 404 page check (BLO-35): opens missing addresses the way GitHub Pages answers them (404.html,
// status 404) in headless Chrome and checks that
//   - English addresses get the English page, /zh/ addresses (and ?lang=zh) the Chinese one: <html lang>,
//     title, heading, header links and labels, footer, recent posts in that language
//   - without JS the page is English and still links to the Chinese home
//   - "Back to home" and the search button work (the button opens the ⌘K palette, in the page's language)
//   - an old or mistyped post address offers the post it meant, in the right language; others offer nothing
//   - noindex, no script errors
//
//   node scripts/check-404.js
//
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the check is skipped locally
// (warning) but fails in CI.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';
import { findChrome, serve } from './browser.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// [address, language, suggested link or null]
const CASES = [
  ['/no-such-page', 'en', null],
  ['/zh/no-such-page', 'zh', null],
  ['/zh/', null, null], // exists: not the 404 page (sanity check of the server)
  ['/posts/the-living-kernl', 'en', '/posts/the-living-kernel'],
  ['/the-living-kernel.html', 'en', '/posts/the-living-kernel'],
  ['/zh/posts/the-living-kernel.htm', 'zh', '/zh/posts/the-living-kernel'],
  ['/zh/posts/the-living-kernel/extra/', 'zh', null],
  ['/posts/rag-architecture-overview?lang=zh', 'zh', '/zh/posts/rag-architectures-overview'],
  ['/blog/rag-architectures-overview.html', 'en', '/posts/rag-architectures-overview'],
  ['/zh/about/', 'zh', '/zh/about.html'],
  ['/blog/2026/something-else-entirely', 'en', null],
];

const NAV = { en: ['Writing', 'Gists', 'Projects', 'About'], zh: ['文章', '小记', '项目', '关于'] };

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    const msg = 'check-404: Chrome not found (set CHROME_PATH)';
    if (process.env.CI) { console.error(msg); process.exit(1); }
    console.warn(`${msg}; skipped`);
    return;
  }
  if (!fs.existsSync(path.join(ROOT, '404.html'))) { console.error('check-404: 404.html missing (npm run build writes it)'); process.exit(1); }
  const server = await serve(ROOT);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
  const errors = [];
  let checked = 0;
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await page.setRequestInterception(true);
    page.on('request', req => (req.url().startsWith(base) || req.url().startsWith('data:') ? req.continue() : req.abort()));
    let scriptErrors = [];
    page.on('pageerror', err => scriptErrors.push(String(err.message || err)));
    const state = () => page.evaluate(() => {
      const q = s => document.querySelector(s);
      const vis = el => !!el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0;
      const suggest = q('#nfSuggest');
      return {
        lang: document.documentElement.lang, title: document.title,
        h1: q('h1') && q('h1').textContent, noindex: !!q('meta[name="robots"][content="noindex"]'),
        is404: !!q('main.not-found'),
        nav: [...document.querySelectorAll('.site-nav a')].map(a => [a.textContent, a.getAttribute('href')]),
        brand: q('.brand') && q('.brand').getAttribute('href'),
        home: q('.nf-actions a') && q('.nf-actions a').getAttribute('href'),
        footer: q('.site-footer p') && q('.site-footer p').textContent,
        recent: [...document.querySelectorAll('.read-next-related a')].map(a => a.getAttribute('href')),
        other: q('.nf-other a') && { href: q('.nf-other a').getAttribute('href'), lang: q('.nf-other').lang, visible: vis(q('.nf-other a')), text: q('.nf-other a').textContent },
        suggest: vis(suggest) ? (suggest.querySelector('a') || {}).pathname || 'shown without a link' : null,
      };
    });

    for (const [url, lang, want] of CASES) {
      scriptErrors = [];
      const res = await page.goto(base + url, { waitUntil: 'load' });
      const where = `${url}:`;
      if (!lang) {
        if (res.status() !== 200 || (await state()).is404) errors.push(`${where} exists but got the 404 page`);
        continue;
      }
      checked++;
      if (res.status() !== 404) errors.push(`${where} status ${res.status()}, expected 404`);
      // the suggestion arrives after search-index.json loads
      if (want) await page.waitForFunction(() => !document.getElementById('nfSuggest').hidden, { timeout: 3000 }).catch(() => {});
      else await new Promise(r => setTimeout(r, 300));
      const s = await state();
      if (!s.is404) { errors.push(`${where} not the 404 page`); continue; }
      const zh = lang === 'zh';
      if (!s.noindex) errors.push(`${where} no noindex`);
      if (s.lang !== (zh ? 'zh-CN' : 'en')) errors.push(`${where} <html lang="${s.lang}">`);
      if (!(zh ? /^找不到这个页面/ : /^Page not found/).test(s.title)) errors.push(`${where} title "${s.title}"`);
      if (zh !== /[一-鿿]/.test(s.h1)) errors.push(`${where} heading "${s.h1}"`);
      if (JSON.stringify(s.nav.map(n => n[0])) !== JSON.stringify(NAV[lang])) errors.push(`${where} nav labels ${s.nav.map(n => n[0]).join(' / ')}`);
      const prefix = zh ? '/zh/' : '/';
      if (!s.nav.every(n => n[1].startsWith(prefix)) || (zh && s.nav.some(n => !n[1].startsWith('/zh/')))) errors.push(`${where} nav links ${s.nav.map(n => n[1]).join(' ')}`);
      if (s.brand !== prefix || s.home !== prefix) errors.push(`${where} home links ${s.brand} / ${s.home}, expected ${prefix}`);
      if (s.footer !== (zh ? '© 2026 世祺' : '© 2026 Shiqi Mei')) errors.push(`${where} footer "${s.footer}"`);
      if (s.recent.length < 3 || !s.recent.every(h => (zh ? /^\/zh\/posts\// : /^\/posts\//).test(h))) errors.push(`${where} recent posts ${s.recent.join(' ')}`);
      const other = zh ? { href: '/', lang: 'en' } : { href: '/zh/', lang: 'zh-CN' };
      if (!s.other || s.other.href !== other.href || s.other.lang !== other.lang || !s.other.visible) errors.push(`${where} other-language link ${JSON.stringify(s.other)}`);
      if (s.suggest !== want) errors.push(`${where} suggests ${s.suggest}, expected ${want}`);
      if (scriptErrors.length) errors.push(`${where} script errors: ${scriptErrors.join('; ')}`);
    }

    // The search button opens the palette, in the page's language
    for (const [url, placeholder] of [['/no-such-page', 'Search...'], ['/zh/no-such-page', '搜索…']]) {
      await page.goto(base + url, { waitUntil: 'load' });
      await page.click('#nfSearch');
      const open = await page.waitForFunction(() => document.getElementById('searchModal')?.classList.contains('active') && document.activeElement?.id === 'searchInput', { timeout: 2000 })
        .then(() => true).catch(() => false);
      const ph = await page.evaluate(() => document.getElementById('searchInput')?.placeholder);
      if (!open) errors.push(`${url}: the search button does not open the palette`);
      if (ph !== placeholder) errors.push(`${url}: palette placeholder "${ph}", expected "${placeholder}"`);
    }

    // Without JS: English, with a visible link to the Chinese home
    await page.setJavaScriptEnabled(false);
    await page.goto(base + '/zh/no-such-page', { waitUntil: 'load' });
    const nojs = await state();
    if (nojs.lang !== 'en' || !/^Page not found/.test(nojs.title)) errors.push(`no JS: lang "${nojs.lang}", title "${nojs.title}"`);
    if (!nojs.other || nojs.other.href !== '/zh/' || !nojs.other.visible || nojs.other.text !== '返回中文首页') errors.push(`no JS: Chinese home link ${JSON.stringify(nojs.other)}`);
    if (nojs.suggest) errors.push('no JS: suggestion shown');
    await page.setJavaScriptEnabled(true);
  } finally {
    await browser.close();
    server.close();
  }
  for (const e of errors) console.log(`FAIL ${e}`);
  console.log(`check-404: ${checked} missing addresses, search button, no-JS fallback: ${errors.length ? `${errors.length} problem(s)` : 'all OK'}`);
  if (errors.length) process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
