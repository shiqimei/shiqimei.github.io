// Security check on the built site (BLO-37). Fails when:
//   Every served page (not the Google verification file):
//   - there is not exactly one Content-Security-Policy <meta>, or it is not the first thing after <meta charset>
//     (a CSP meta does not cover scripts or styles above it)
//   - its policy differs from the one worked out from the page (scripts/security.js): an inline script or style
//     was added or changed without `npm run build`, or someone edited the policy by hand
//   - the policy allows 'unsafe-inline', 'unsafe-eval', a wildcard or any other origin
//   - there is no <meta name="referrer">
//   - a script or stylesheet from another origin has no integrity="sha256|384|512-…" and crossorigin (SRI)
//   - an <a target="_blank"> has no rel="noopener" (or noreferrer); a script that opens links in a new tab never says noopener
//   A workflow in .github/workflows has no top-level permissions, or uses an action not pinned to a commit SHA + "# vX" comment
// In Chrome (skip with --static), on English and Chinese home, a post, gists/about/projects, the topic filter,
// old ?lang= and redirect addresses and the 404 page, with search opened and a post-text query typed:
//   - no CSP violation and no console error (the 404 page's own 404 status excepted)
//   - the inline scripts did run (topic filter, language redirect, 404 language switch) and the figure viewer opens
//   - every link that opens a new tab, including ones scripts add, has rel noopener
//
//   node scripts/check-csp.js [--root <dir>] [--static]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { sitePages, cspPolicy, attrs, REFERRER_POLICY } from './security.js';

const rootArg = process.argv.indexOf('--root');
const ROOT = rootArg > 0 ? path.resolve(process.argv[rootArg + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATIC_ONLY = process.argv.includes('--static');

const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);

const TAG = /<([a-zA-Z][^\s/>]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g;
const RAW = /(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi;
const tagsOf = html => [...html.replace(RAW, (m, open, n, body, close) => open + close).matchAll(TAG)]
  .map(m => ({ name: m[1].toLowerCase(), a: attrs(m[2]), text: m[0] }));
const crossOrigin = url => /^(https?:)?\/\//i.test(url || '') && !/^(https?:)?\/\/shiqimei\.github\.io(\/|$)/i.test(url);
const SRI = /^(sha256|sha384|sha512)-[A-Za-z0-9+/]+={0,2}(\s+(sha256|sha384|sha512)-[A-Za-z0-9+/]+={0,2})*$/;

// ---------- static ----------
const pages = sitePages(ROOT);
for (const file of pages) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  const tags = tagsOf(html);
  const csp = tags.filter(t => t.name === 'meta' && (t.a['http-equiv'] || '').toLowerCase() === 'content-security-policy');
  if (csp.length !== 1) { fail(file, `${csp.length} Content-Security-Policy metas (want 1)`); continue; }
  const charsetAt = tags.findIndex(t => t.name === 'meta' && t.a.charset !== undefined);
  const cspAt = tags.indexOf(csp[0]);
  if (charsetAt < 0 || cspAt !== charsetAt + 1) fail(file, 'the Content-Security-Policy meta must come right after <meta charset>');
  const policy = csp[0].a.content || '';
  const expected = cspPolicy(html);
  if (policy !== expected) {
    const have = new Set(policy.split(/[\s;]+/)), want = new Set(expected.split(/[\s;]+/));
    const missing = [...want].filter(x => !have.has(x)), extra = [...have].filter(x => !want.has(x));
    fail(file, `CSP is out of date (run npm run build)${missing.length ? `; missing ${missing.join(' ')}` : ''}${extra.length ? `; not needed ${extra.join(' ')}` : ''}`);
  }
  for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'", '*', 'http:', 'https:', 'blob:'])
    if (policy.split(/[\s;]+/).includes(bad)) fail(file, `CSP allows ${bad}`);
  const referrer = tags.filter(t => t.name === 'meta' && (t.a.name || '').toLowerCase() === 'referrer');
  if (referrer.length !== 1 || referrer[0].a.content !== REFERRER_POLICY) fail(file, `want one <meta name="referrer" content="${REFERRER_POLICY}">`);

  for (const t of tags) {
    const external =
      (t.name === 'script' && crossOrigin(t.a.src)) ||
      (t.name === 'link' && crossOrigin(t.a.href) && /(^|\s)(stylesheet|modulepreload)(\s|$)/i.test(t.a.rel || '')) ||
      (t.name === 'link' && crossOrigin(t.a.href) && /(^|\s)preload(\s|$)/i.test(t.a.rel || '') && /^(script|style)$/i.test(t.a.as || ''));
    if (external) {
      if (!SRI.test((t.a.integrity || '').trim())) fail(file, `no integrity (SRI) on ${t.text}`);
      if (t.a.crossorigin === undefined) fail(file, `no crossorigin on ${t.text}`);
    }
    if (t.name === 'a' && (t.a.target || '').toLowerCase() === '_blank') {
      const rel = (t.a.rel || '').toLowerCase().split(/\s+/);
      if (!rel.includes('noopener') && !rel.includes('noreferrer')) fail(file, `target="_blank" without rel="noopener": ${t.text}`);
    }
  }
  for (const m of html.matchAll(RAW)) {
    if (/_blank/.test(m[3]) && !/noopener|noreferrer/.test(m[3])) fail(file, 'an inline script opens links in a new tab but never sets rel="noopener"');
  }
}
const jsDir = path.join(ROOT, 'js');
for (const f of fs.existsSync(jsDir) ? fs.readdirSync(jsDir).filter(f => f.endsWith('.js')) : []) {
  const src = fs.readFileSync(path.join(jsDir, f), 'utf-8');
  if (/_blank/.test(src) && !/noopener|noreferrer/.test(src)) fail(`js/${f}`, 'opens links in a new tab but never sets rel="noopener"');
}
// GitHub Actions: every action pinned to a full commit SHA, with its version in a comment (Dependabot keeps both current)
const wfDir = path.join(ROOT, '.github', 'workflows');
for (const f of fs.existsSync(wfDir) ? fs.readdirSync(wfDir).filter(f => /\.ya?ml$/.test(f)) : []) {
  const yml = fs.readFileSync(path.join(wfDir, f), 'utf-8');
  if (!/^permissions:/m.test(yml)) fail(`.github/workflows/${f}`, 'no top-level permissions: block');
  for (const m of yml.matchAll(/^\s*-?\s*uses:\s*(\S+)(.*)$/gm)) {
    if (m[1].startsWith('./')) continue;
    if (!/@[0-9a-f]{40}$/.test(m[1]) || !/#\s*v\d/.test(m[2])) fail(`.github/workflows/${f}`, `${m[1]} is not pinned to a commit SHA with a "# vX.Y.Z" comment`);
  }
}
console.log(`check-csp: ${pages.length} pages checked statically`);

// ---------- in Chrome ----------
async function browserChecks() {
  const { default: puppeteer } = await import('puppeteer-core');
  const { findChrome, serve } = await import('./browser.js');
  const chrome = findChrome();
  if (!chrome) { fail('chrome', 'Chrome not found (set CHROME_PATH)'); return; }
  const server = await serve(ROOT);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // [address, expected final path, check after load]
  const VISITS = [
    ['/', '/', async p => { if (!await p.$eval('html', h => h.classList.contains('js'))) return 'the topic head script did not run'; }],
    ['/zh/', '/zh/', null],
    ['/?topic=data', '/', async p => { if (await p.$eval('html', h => h.getAttribute('data-topic')) !== 'data') return 'topic filter did not apply'; }],
    ['/posts/rag-architectures-overview', '/posts/rag-architectures-overview', async p => {
      // the figure viewer (js/lightbox.js) sizes and moves the image through el.style, which the CSP allows
      await p.$eval('.post-content a.figure-link', a => a.click());
      await p.waitForFunction(() => document.querySelector('dialog.lightbox[open]'), { timeout: 3000 }).catch(() => {});
      if (!await p.$eval('html', () => !!document.querySelector('dialog.lightbox[open] .lightbox-img[style*="width"]'))) return 'the figure viewer did not open';
      await p.keyboard.press('Escape');
    }],
    ['/zh/posts/the-living-kernel', '/zh/posts/the-living-kernel', null],
    ['/posts/the-living-kernel?lang=zh', '/zh/posts/the-living-kernel', null],
    ['/posts/xterm-shift-enter-multiline.html', '/posts/xterm-remote-terminal-clipboard-ux', null],
    ['/gists.html', '/gists.html', null],
    ['/about.html', '/about.html', null],
    ['/zh/projects', '/zh/projects', null],
    ['/no-such-page', '/no-such-page', null],
    ['/zh/posts/the-living-kernl', '/zh/posts/the-living-kernl', async p => {
      if (await p.$eval('html', h => h.lang) !== 'zh-CN') return '404 language script did not run';
    }],
  ];
  const SEARCH = { en: 'weaviate', zh: '幻觉' };

  for (const [address, finalPath, after] of VISITS) {
    const page = await browser.newPage();
    const problems = [];
    page.on('console', m => {
      if (m.type() !== 'error' && !/Content Security Policy/i.test(m.text())) return;
      // the 404 page itself answers 404 on purpose
      if (/status of 404/.test(m.text()) && /\/(no-such-page|the-living-kernl)$/.test(m.location()?.url || '')) return;
      // redirect stubs have no <link rel=icon>; Chrome sometimes asks for /favicon.ico before the refresh (not CSP)
      if (/status of 404/.test(m.text()) && /\/favicon\.ico$/.test(m.location()?.url || '')) return;
      problems.push(`console ${m.type()}: ${m.text()}${m.location()?.url ? ` (${m.location().url})` : ""}`);
    });
    page.on('pageerror', e => problems.push(`page error: ${e.message}`));
    await page.evaluateOnNewDocument(() => {
      document.addEventListener('securitypolicyviolation', e => {
        console.error(`CSP violation (Content Security Policy): ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} at ${e.sourceFile}:${e.lineNumber} sample=${e.sample}`);
      });
    });
    try {
      await page.goto(base + address, { waitUntil: 'networkidle0' });
      await sleep(200);
      if (new URL(page.url()).pathname !== finalPath) problems.push(`ended at ${new URL(page.url()).pathname}, expected ${finalPath}`);
      const msg = after && await after(page);
      if (msg) problems.push(msg);
      // Search: open with the button, type a word that is only in post text so the text file loads
      if (await page.$('#searchBtn')) {
        await page.click('#searchBtn');
        await page.waitForSelector('#searchInput', { visible: true, timeout: 5000 });
        const lang = await page.$eval('html', h => (h.lang || 'en').startsWith('zh') ? 'zh' : 'en');
        await page.type('#searchInput', SEARCH[lang]);
        await page.waitForSelector('#searchResults .search-result-item', { timeout: 5000 })
          .catch(() => problems.push(`search for ${SEARCH[lang]} found nothing`));
        await page.keyboard.press('Escape');
      }
      // Topic filter click on the home pages
      const topicLink = await page.$('.topic-filter a[data-topic]:not([data-topic=""]):not([aria-current])');
      if (topicLink) {
        const topic = await topicLink.evaluate(a => a.dataset.topic);
        await topicLink.click();
        await sleep(100);
        if (await page.$eval('html', h => h.getAttribute('data-topic')) !== topic) problems.push(`clicking topic ${topic} did not filter`);
      }
      const unsafe = await page.$$eval('a[target="_blank"]', as => as
        .filter(a => !/\b(noopener|noreferrer)\b/.test(a.rel)).map(a => a.outerHTML.slice(0, 120)));
      for (const u of unsafe) problems.push(`new-tab link without noopener: ${u}`);
      await sleep(200);
    } catch (e) {
      problems.push(`failed: ${e.message}`);
    }
    for (const p of problems) fail(address, p);
    await page.close();
  }
  await browser.close();
  server.close();
  console.log(`check-csp: ${VISITS.length} addresses opened in Chrome`);
}

if (!STATIC_ONLY) await browserChecks();

if (errors.length) {
  console.error(`check-csp: ${errors.length} problem(s)`);
  for (const e of errors) console.error('  ' + e);
  process.exit(1);
}
console.log('check-csp: OK');
