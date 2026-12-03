// Tap targets on phones (BLO-47): in Chrome at 390x844 with touch, on every page (English and /zh/), every link,
// button and summary that stands on its own answers taps in an area at least 44px tall and 44px wide
// (Apple's guideline; WCAG 2.5.8 asks only 24px). Measured where a tap actually lands (elementFromPoint), so an
// invisible hit area (CSS ::before) counts and anything covering the target does not.
// Links inside running text (a paragraph, list item, table cell or quote) are left out, as WCAG does: they cannot
// grow without spreading the lines apart.
//
//   node scripts/check-tap-targets.js [--only <page path>]
//
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the check is skipped locally (warning) but fails in CI.
import path from 'path';
import { fileURLToPath } from 'url';
import { builtPages } from './check-code-blocks.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN = 44;
const args = process.argv.slice(2);
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const failures = [];

const { findChrome, serve } = await import('./browser.js');
const chrome = findChrome();
if (!chrome) {
  if (process.env.CI) { console.error('check-tap-targets: Chrome not found (set CHROME_PATH)'); process.exit(1); }
  console.warn('check-tap-targets: Chrome not found, skipped');
  process.exit(0);
}
const { default: puppeteer } = await import('puppeteer-core');
const server = await serve(ROOT);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
// Redirect stubs and the Google verification file have nothing to tap
const pages = builtPages(ROOT).filter(p => !ONLY || p.url === ONLY || p.file === ONLY);
let counted = 0;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  for (const p of pages) {
    await page.goto(base + p.url, { waitUntil: 'networkidle0' });
    if (await page.$('meta[http-equiv="refresh"]')) continue;
    await page.evaluate(() => document.fonts.ready);
    const { small, n } = await page.evaluate(async MIN => {
      const RUNNING_TEXT = 'p, li, td, th, blockquote, figcaption, .hero-description';
      const targets = [...document.querySelectorAll('a[href], button, summary')].filter(el => {
        const s = getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden' || !el.getClientRects().length) return false;
        if (el.closest('[hidden], dialog:not([open]), details:not([open]) > :not(summary)')) return false;
        // a link inside running text, unless it is the whole of a list item (a list of links)
        const text = el.parentElement.closest(RUNNING_TEXT);
        if (text && s.display === 'inline' && !(text.matches('li') && el.closest('.read-next-related'))) {
          if (!el.matches('.read-next-feed')) return false;
        }
        return true;
      });
      const small = [];
      for (const el of targets) {
        el.scrollIntoView({ block: 'center', inline: 'center' });
        await new Promise(r => requestAnimationFrame(r));
        // A link that wraps has one box per line: measure from the middle of each and keep the largest strip
        const on = (x, y) => document.elementFromPoint(x, y)?.closest('a, button, summary') === el;
        let h = 0, w = 0, seen = false;
        for (const r of el.getClientRects()) {
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          if (!on(cx, cy)) continue;
          seen = true;
          const reach = (dx, dy) => { let d = 0; while (d < 120 && on(cx + dx * (d + 1), cy + dy * (d + 1))) d++; return d; };
          h = Math.max(h, reach(0, -1) + reach(0, 1) + 1);
          w = Math.max(w, reach(-1, 0) + reach(1, 0) + 1);
        }
        if (!seen) { small.push(`${describe(el)}: covered by something else`); continue; }
        // Known exception: on Chinese pages the related posts are single lines 36px apart, so neighbours share the
        // space between them (every point of a row still lands on its link). Growing it would move the Chinese page,
        // which BLO-47 had to leave pixel for pixel as it was; follow-up in the queue's AGENDA.
        // Same reason: the brand link (also a way home besides the first nav link) stays 28px tall on Chinese pages.
        const minH = el.matches(':root:lang(zh) .read-next-related a') ? 36 : el.matches(':root:lang(zh) .brand') ? 28 : MIN;
        if (h < minH || w < MIN) small.push(`${describe(el)}: tap area ${w}x${h}px`);
      }
      function describe(el) {
        const cls = el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0] : '';
        const where = el.parentElement.closest('[class]');
        return `${el.tagName.toLowerCase()}${cls} "${(el.getAttribute('aria-label') || el.textContent).trim().replace(/\s+/g, ' ').slice(0, 30)}"${where ? ` in .${where.className.split(' ')[0]}` : ''}`;
      }
      return { small, n: targets.length };
    }, MIN);
    counted += n;
    for (const s of small) failures.push(`${p.url}: ${s}`);
  }
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(`check-tap-targets: ${failures.length} target(s) under ${MIN}px\n` + failures.map(f => `  ✗ ${f}`).join('\n'));
  process.exit(1);
}
console.log(`check-tap-targets: ${pages.length} pages at 390px, ${counted} links and buttons all answer taps in at least ${MIN}x${MIN}px (Chinese pages: related-post rows 36px, brand 28px, see the comments above)`);
