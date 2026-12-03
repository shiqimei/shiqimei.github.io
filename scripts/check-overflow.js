// Phone overflow check (BLO-5, BLO-24): headless Chrome opens every page at 390, 360 and 320px and
// fails if anything sticks out sideways. English pages at their own address, Chinese pages directly
// at /zh/... (not through the old ?lang=zh redirect); a page that redirects, or whose <html lang>
// does not match its address, fails too, so the check always measures the page it names.
//
//   node scripts/check-overflow.js                 all pages, 390/360/320px
//   node scripts/check-overflow.js --only <slug>   only the posts whose slug contains <slug>
//   node scripts/check-overflow.js --json f        also write every result to f
//   OVERFLOW_INJECT='css' node ...                 add CSS first (to prove the check catches overflow)
//
// body has overflow-x:hidden, which hides overflow from scrollWidth while the content is still
// clipped (and iOS Safari can still pan), so the check switches it off before measuring. Text that
// overflows does not widen its element's box, so text nodes are measured with a Range as well.
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the check is skipped locally
// (warning) but fails in CI.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer-core';
import { findChrome, serve } from './browser.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIDTHS = [390, 360, 320];
const args = process.argv.slice(2);
const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const ONLY = opt('--only');
const jsonOut = opt('--json');

// The top-level pages and every post, English and (when there is one) Chinese, at their own addresses
function pages() {
  const top = ['/index.html', '/gists.html', '/about.html', '/projects.html'];
  // The home pages filtered to a topic too (BLO-29): the chosen topic link is scrolled into view
  const filtered = ['/index.html?topic=startup', '/zh/index.html?topic=engineering'];
  // The 404 page (BLO-35) at a missing address in each language, one with a suggested post
  const notFound = ['/no-such-page', '/zh/posts/the-living-kernl'];
  const list = ONLY ? [] : [...top, ...top.map(p => '/zh' + p), ...filtered, ...notFound];
  for (const file of fs.readdirSync(path.join(ROOT, 'src/posts')).sort()) {
    if (!file.endsWith('.md')) continue;
    const slug = file.slice(0, -3);
    if (ONLY && !slug.includes(ONLY)) continue;
    list.push(`/posts/${slug}.html`);
    if (fs.existsSync(path.join(ROOT, `zh/posts/${slug}.html`))) list.push(`/zh/posts/${slug}.html`);
  }
  return list;
}

// Runs in the page: elements and text that reach past the viewport edges, and post content cut off
// by an overflow:hidden ancestor
function measure() {
  const de = document.documentElement;
  const vw = de.clientWidth;
  const scrolls = el => { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true; return false; };
  const hiddenBy = el => {
    const b = el.getBoundingClientRect();
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const o = getComputedStyle(a).overflowX;
      if (o === 'auto' || o === 'scroll') return null;
      if (o === 'hidden' || o === 'clip') { const r = a.getBoundingClientRect(); if (b.right > r.right + 1 || b.left < r.left - 1) return a; }
    }
    return null;
  };
  const outside = b => b.right > vw + 0.5 || b.left < -0.5;
  const off = [];
  for (const el of document.body.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.position === 'fixed' || el.closest('.search-modal')) continue;
    const b = el.getBoundingClientRect();
    if (b.width === 0 && b.height === 0) continue;
    if (outside(b) && !scrolls(el)) off.push(el);
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const pe = n.parentElement;
    if (!n.textContent.trim() || !pe || pe.closest('.search-modal,script,style') || !pe.getClientRects().length) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    if (outside(range.getBoundingClientRect()) && !scrolls(pe) && !off.includes(pe)) off.push(pe);
  }
  const name = el => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  const desc = el => { const b = el.getBoundingClientRect(); return `${name(el)} [${Math.round(b.left)}..${Math.round(b.right)}] ${(el.getAttribute('src') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 70)}`; };
  // Report the innermost offenders only
  const set = new Set(off);
  const culprits = off.filter(el => ![...el.querySelectorAll('*')].some(c => set.has(c))).map(desc);
  const hidden = [];
  for (const el of document.body.querySelectorAll('.post-content *')) {
    if (getComputedStyle(el).display === 'none' || !el.getClientRects().length) continue;
    const a = hiddenBy(el); if (a) hidden.push(`${name(el)} cut off by ${name(a)}`);
  }
  return { lang: de.lang, scrollWidth: de.scrollWidth, clientWidth: vw, culprits, hidden };
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    const msg = 'check-overflow: Chrome not found (set CHROME_PATH)';
    if (process.env.CI) { console.error(msg); process.exit(1); }
    console.warn(`${msg}; skipped`);
    return;
  }
  const server = await serve(ROOT);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
  const results = [];
  const failures = [];
  try {
    const page = await browser.newPage();
    // The pages' CSP (BLO-37) would block the measuring <style> injected below; CSP itself is checked by check-csp.js
    await page.setBypassCSP(true);
    // Only the committed site: no third-party requests
    await page.setRequestInterception(true);
    page.on('request', req => (req.url().startsWith(base) || req.url().startsWith('data:') ? req.continue() : req.abort()));
    const list = pages();
    for (const width of WIDTHS) {
      await page.setViewport({ width, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      for (const url of list) {
        const res = await page.goto(base + url, { waitUntil: 'load' });
        const problems = [];
        // Must be the page asked for: no ?lang= style redirect, and the language its address says
        const at = await page.evaluate(() => location.pathname + location.search);
        if (at !== url || res.url() !== base + url) problems.push(`redirected to ${at}`);
        await page.addStyleTag({ content: 'html,body{overflow-x:visible!important}' + (process.env.OVERFLOW_INJECT || '') });
        // Measure folded content too: a long post's contents list (BLO-38) is closed until the reader opens it
        await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
        await new Promise(r => setTimeout(r, 150));
        const m = await page.evaluate(measure);
        const want = url.startsWith('/zh/') ? 'zh' : 'en';
        if (!m.lang.toLowerCase().startsWith(want)) problems.push(`<html lang="${m.lang}">, expected ${want}`);
        if (m.scrollWidth > m.clientWidth) problems.push(`page is ${m.scrollWidth}px wide`);
        problems.push(...m.culprits.map(c => `sticks out: ${c}`), ...m.hidden.map(h => `clipped: ${h}`));
        results.push({ url, width, ...m, problems });
        if (problems.length) failures.push(`${width}px ${url}\n` + problems.slice(0, 12).map(p => `    ${p}`).join('\n'));
      }
    }
    if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 1));
    for (const f of failures) console.log(`FAIL ${f}`);
    const zh = list.filter(u => u.startsWith('/zh/')).length;
    console.log(`check-overflow: ${list.length} pages (${list.length - zh} English, ${zh} /zh/) × ${WIDTHS.join('/')}px, ${failures.length} failing`);
  } finally {
    await browser.close();
    server.close();
  }
  if (failures.length) process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
