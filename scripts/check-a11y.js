// Accessibility check: runs axe-core in headless Chrome on every built page,
// posts in both languages (?lang=en and ?lang=zh).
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
  'page-lang-follows-query', 'image-alt-follows-language', 'page-script-error',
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

// Pages to check: every post (both languages when bilingual) and the top-level pages.
function pages() {
  const list = ['/index.html', '/gists.html', '/about.html', '/projects.html'].map(p => ({ url: p, label: p }));
  for (const file of fs.readdirSync(path.join(ROOT, 'src/posts')).sort()) {
    if (!file.endsWith('.md')) continue;
    const slug = file.slice(0, -3);
    const md = fs.readFileSync(path.join(ROOT, 'src/posts', file), 'utf-8');
    const langs = /class="lang-zh"/.test(md) ? ['en', 'zh'] : [null];
    for (const lang of langs) {
      const url = `/posts/${slug}.html${lang ? `?lang=${lang}` : ''}`;
      list.push({ url, label: `/posts/${slug}${lang ? `?lang=${lang}` : ''}` });
    }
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
        // <html lang> must follow ?lang=, and images shown in both languages must carry that language's alt
        const want = new URLSearchParams(location.search).get('lang');
        const lang = document.documentElement.lang;
        if (want && !lang.toLowerCase().startsWith(want)) {
          out.violations.push({ id: 'page-lang-follows-query', impact: 'serious', help: `<html lang> must follow ?lang=${want}`,
            nodes: [{ target: ['html'], failureSummary: `lang="${lang}"`, html: document.documentElement.outerHTML.slice(0, 60) }] });
        }
        const wrongAlt = [...document.querySelectorAll('img[data-alt-zh]')]
          .filter(img => img.getAttribute('alt') !== (want === 'zh' ? img.dataset.altZh : img.dataset.altEn ?? img.getAttribute('alt')));
        if (wrongAlt.length) {
          out.violations.push({ id: 'image-alt-follows-language', impact: 'serious', help: 'Images shown in both languages must use the alt of the shown language',
            nodes: wrongAlt.map(img => ({ target: [`img[src="${img.getAttribute('src')}"]`], failureSummary: '', html: img.outerHTML })) });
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
