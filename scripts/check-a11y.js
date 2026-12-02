// Accessibility check: runs axe-core in headless Chrome on every built page, English and Chinese
// (/zh/...). It also opens the old ?lang= addresses and checks that they land on the right page.
//
//   node scripts/check-a11y.js            fail on the rules in BLOCKING (build + CI)
//   node scripts/check-a11y.js --all      report every axe violation, fail on BLOCKING only
//   node scripts/check-a11y.js --json f   also write all violations to f
//
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the check is
// skipped locally (warning) but fails in CI.
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import puppeteer from 'puppeteer-core';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf-8');

// Rules the site passes today; any new violation of these fails the build.
// Other rules that need a visual change are reported (--all) but not enforced.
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
  'page-lang-follows-address', 'image-alt-follows-language', 'old-lang-url-redirects', 'page-script-error',
];

const args = process.argv.slice(2);
const ALL = args.includes('--all');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);
  return candidates.find(p => fs.existsSync(p));
}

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
  return list;
}

// Old addresses (the language used to be chosen with ?lang=) and where they must land
function oldAddresses() {
  const list = [];
  for (const file of fs.readdirSync(path.join(ROOT, 'zh/posts')).sort()) {
    if (!file.endsWith('.html')) continue;
    const slug = file.slice(0, -5);
    list.push({ from: `/posts/${slug}?lang=zh#x`, to: `/zh/posts/${slug}#x` });
    list.push({ from: `/posts/${slug}.html?lang=en`, to: `/posts/${slug}.html?lang=en` });
    list.push({ from: `/zh/posts/${slug}?lang=en`, to: `/posts/${slug}` });
  }
  return list;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.json': 'application/json', '.woff2': 'font/woff2', '.xml': 'application/xml' };

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    else if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html';
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    const msg = 'check-a11y: Chrome not found (set CHROME_PATH)';
    if (process.env.CI) { console.error(msg); process.exit(1); }
    console.warn(`${msg}; skipped`);
    return;
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
  const results = [];
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    // Check the committed page only: no third-party requests, so results do not depend on the network
    await page.setRequestInterception(true);
    page.on('request', req => (req.url().startsWith(base) || req.url().startsWith('data:') ? req.continue() : req.abort()));
    let scriptErrors = [];
    page.on('pageerror', err => scriptErrors.push(String(err.message || err)));
    for (const { url, label } of pages()) {
      scriptErrors = [];
      await page.goto(base + url, { waitUntil: 'load' });
      await page.evaluate(AXE_SOURCE);
      const r = await page.evaluate(async () => {
        const out = await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
          resultTypes: ['violations'],
        });
        // <html lang> follows the address (/zh/... is Chinese), and images carry the page language's alt
        const want = location.pathname.startsWith('/zh/') ? 'zh' : 'en';
        const lang = document.documentElement.lang;
        if (!lang.toLowerCase().startsWith(want)) {
          out.violations.push({ id: 'page-lang-follows-address', impact: 'serious', help: `<html lang> must be ${want} on ${location.pathname}`,
            nodes: [{ target: ['html'], failureSummary: `lang="${lang}"`, html: document.documentElement.outerHTML.slice(0, 60) }] });
        }
        // Shared images (outside the language blocks) get their alt in the page's language at build time
        const cjk = /[\u4e00-\u9fff]/;
        const wrongAlt = [...document.querySelectorAll('img')].filter(img => {
          if (img.hasAttribute('data-alt-zh')) return true;
          const alt = img.getAttribute('alt') || '';
          if (!alt || img.closest('[lang]') !== document.documentElement) return false;
          return want === 'zh' ? !cjk.test(alt) && img.closest('.post-content') : cjk.test(alt);
        });
        if (wrongAlt.length) {
          out.violations.push({ id: 'image-alt-follows-language', impact: 'serious', help: 'Images must use the alt of the page language',
            nodes: wrongAlt.map(img => ({ target: [`img[src="${img.getAttribute('src')}"]`], failureSummary: '', html: img.outerHTML.slice(0, 200) })) });
        }
        return { lang, violations: out.violations.map(v => ({
          id: v.id, impact: v.impact, help: v.help,
          nodes: v.nodes.map(n => ({ target: n.target.join(' '), summary: n.failureSummary, html: n.html.slice(0, 200) })),
        })) };
      });
      // A script error can leave the language toggle half set up
      if (scriptErrors.length) r.violations.push({ id: 'page-script-error', impact: 'serious', help: 'Page scripts must run without errors',
        nodes: scriptErrors.map(e => ({ target: 'window', summary: e, html: '' })) });
      results.push({ page: label, lang: r.lang, violations: r.violations });
      if (url === '/index.html') {
        await page.click('#searchBtn');
        await page.type('#searchInput', 'agent');
        await new Promise(resolve => setTimeout(resolve, 400));
        const palette = await page.evaluate(async () => {
          const out = await window.axe.run('#searchModal', {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
            rules: { region: { enabled: false } },
            resultTypes: ['violations'],
          });
          return out.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help,
            nodes: v.nodes.map(n => ({ target: n.target.join(' '), summary: n.failureSummary, html: n.html.slice(0, 200) })) }));
        });
        results.push({ page: '/index.html (search open)', lang: r.lang, violations: palette });
      }
    }
    // Old ?lang= links: the page's <head> sends them to the language's own address
    const moved = [];
    for (const { from, to } of oldAddresses()) {
      await page.goto(base + from, { waitUntil: 'load' });
      await page.waitForFunction(t => location.pathname + location.search + location.hash === t || location.pathname + location.hash === t, { timeout: 3000 }, to)
        .catch(() => {});
      const at = await page.evaluate(() => location.pathname + location.search + location.hash);
      if (at !== to) moved.push({ target: from, summary: `landed on ${at}, expected ${to}`, html: '' });
    }
    results.push({ page: `old ?lang= addresses (${oldAddresses().length})`, lang: '', violations: moved.length
      ? [{ id: 'old-lang-url-redirects', impact: 'serious', help: 'Old ?lang= links must land on that language\'s page', nodes: moved }] : [] });
  } finally {
    await browser.close();
    server.close();
  }

  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));

  let blocking = 0;
  const byRule = new Map();
  for (const { page, violations } of results) {
    for (const v of violations) {
      const isBlocking = BLOCKING.includes(v.id);
      if (isBlocking) blocking += v.nodes.length;
      if (!isBlocking && !ALL) continue;
      if (!byRule.has(v.id)) byRule.set(v.id, { help: v.help, impact: v.impact, blocking: isBlocking, hits: [] });
      for (const n of v.nodes) byRule.get(v.id).hits.push(`${page}  ${n.target}`);
    }
  }
  for (const [id, r] of byRule) {
    console.log(`${r.blocking ? 'FAIL' : 'note'} ${id} (${r.impact}): ${r.help} — ${r.hits.length} element(s)`);
    for (const h of r.hits.slice(0, ALL ? 1000 : 50)) console.log(`    ${h}`);
  }
  console.log(`check-a11y: ${results.length} pages, ${blocking} blocking violation(s)`);
  if (blocking) process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
