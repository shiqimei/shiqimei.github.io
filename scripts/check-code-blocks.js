// Code blocks and their copy buttons (BLO-47). Checks the built site:
//   static, every page:
//     - every code block in an article or gist (<pre>) sits in <div class="code-block"> with exactly one
//       <button type="button" class="copy-btn"> after it
//     - the button speaks the page's language: aria-label "Copy code" and text "Copy" on English pages,
//       "复制代码" / "复制" with lang="zh-CN" on /zh/ pages (also where the code itself is English, as on the gists)
//     - a page with code blocks loads js/copy-code.js (deferred, from this site); a page without them does not need it
//   in Chrome, every page with code blocks, English and /zh/:
//     - phone (390x844, touch): every button is shown, covers no line of code, and answers taps in a 44px tall area;
//       a block wider than the screen has the scroll shadow
//     - keyboard: Tab from the code reaches its button; Enter (and Space) copies exactly the block's text and the
//       button says "Copied" / "已复制" (screen readers hear it from the status line), then goes back to "Copy" / "复制"
//     - desktop (1280, mouse): the button stays out of sight until the block is hovered or the button has keyboard focus
//     - no console error or CSP violation
//
//   node scripts/check-code-blocks.js [--static] [--only <page path>]
//
// Chrome: $CHROME_PATH, else the usual install paths. Without Chrome the browser part is skipped locally
// (warning) but fails in CI.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { COMMENT } from './html-comments.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const COPY = {
  en: { label: 'Copy code', text: 'Copy', copied: 'Copied', status: 'Code copied' },
  zh: { label: '复制代码', text: '复制', copied: '已复制', status: '代码已复制' },
};
const SCRIPT = /<script src="\/?js\/copy-code\.js" defer><\/script>/;

// Problems with the code blocks of one built page (lang: 'en' | 'zh')
export function codeBlockProblems(html, lang) {
  const problems = [];
  const body = html.replace(COMMENT, '');
  const want = COPY[lang];
  let blocks = 0;
  // every <pre> must be the first thing in a code-block, followed by one button and the closing </div>
  for (const m of body.matchAll(/<pre\b[^>]*>[\s\S]*?<\/pre>/g)) {
    const before = body.slice(Math.max(0, m.index - 40), m.index);
    const after = body.slice(m.index + m[0].length);
    const line = body.slice(0, m.index).split('\n').length;
    if (!/<div class="code-block">\s*$/.test(before)) { problems.push(`line ${line}: a code block (<pre>) outside <div class="code-block">, so it has no copy button`); continue; }
    blocks++;
    const rest = after.match(/^\s*(<button\b[^>]*>)([\s\S]*?)<\/button>\s*<\/div>/);
    if (!rest) { problems.push(`line ${line}: code block without its copy button right after the code`); continue; }
    const [, open, inner] = rest;
    if (!/\btype="button"/.test(open) || !/\bclass="copy-btn"/.test(open)) problems.push(`line ${line}: copy button is not <button type="button" class="copy-btn">`);
    const label = (open.match(/\baria-label="([^"]*)"/) || [])[1];
    if (label !== want.label) problems.push(`line ${line}: copy button aria-label is ${JSON.stringify(label)}, expected ${JSON.stringify(want.label)} on ${lang === 'zh' ? 'a Chinese' : 'an English'} page`);
    const text = (inner.match(/<span class="copy-text">([^<]*)<\/span>/) || [])[1];
    if (text !== want.text) problems.push(`line ${line}: copy button says ${JSON.stringify(text)}, expected ${JSON.stringify(want.text)}`);
    const btnLang = (open.match(/\blang="([^"]*)"/) || [])[1];
    if (lang === 'zh' && btnLang !== 'zh-CN') problems.push(`line ${line}: copy button on a Chinese page needs lang="zh-CN" (the code around it may be marked English)`);
    if (lang === 'en' && btnLang) problems.push(`line ${line}: copy button on an English page has lang="${btnLang}"`);
  }
  const strayButtons = (body.match(/class="copy-btn"/g) || []).length - blocks;
  if (strayButtons > 0) problems.push(`${strayButtons} copy button(s) outside a code block`);
  if (blocks && !SCRIPT.test(body)) problems.push('page has code blocks but does not load js/copy-code.js (deferred)');
  return { blocks, problems };
}

// Built pages: [{ file, url, lang }]
export function builtPages(root = ROOT) {
  const pages = [];
  const walk = dir => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) { if (!['node_modules', 'templates', 'src', 'scripts', '.git', 'images', 'fonts', 'public'].includes(e.name)) walk(rel); continue; }
      if (!e.name.endsWith('.html') || e.name.startsWith('google')) continue;
      if (/(^|\/)index\.html$/.test(rel) && /posts\//.test(rel)) continue; // /posts/x/index.html is a copy of /posts/x.html
      const lang = rel.startsWith('zh/') ? 'zh' : 'en';
      pages.push({ file: rel, url: '/' + rel.replace(/(^|\/)index\.html$/, '$1'), lang });
    }
  };
  walk('.');
  return pages.sort((a, b) => a.file.localeCompare(b.file));
}

export function checkStatic(root = ROOT) {
  const failures = [];
  const withCode = [];
  for (const p of builtPages(root)) {
    const { blocks, problems } = codeBlockProblems(fs.readFileSync(path.join(root, p.file), 'utf-8'), p.lang);
    for (const x of problems) failures.push(`${p.file}: ${x}`);
    if (blocks) withCode.push({ ...p, blocks });
  }
  return { failures, withCode };
}

async function checkBrowser(withCode, fail) {
  const { findChrome, serve } = await import('./browser.js');
  const chrome = findChrome();
  if (!chrome) {
    if (process.env.CI) fail('chrome', 'Chrome not found (set CHROME_PATH)');
    else console.warn('check-code-blocks: Chrome not found, browser part skipped');
    return;
  }
  const { default: puppeteer } = await import('puppeteer-core');
  const server = await serve(ROOT);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
  await browser.defaultBrowserContext().overridePermissions(base, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const resetChecked = new Set();
  try {
    for (const p of withCode) {
      const page = await browser.newPage();
      const problems = [];
      page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
      page.on('pageerror', e => problems.push(`script error: ${e.message}`));
      await page.evaluateOnNewDocument(() => {
        document.addEventListener('securitypolicyviolation', e => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
      });
      const where = p.url;
      try {
        // ---- phone ----
        await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
        await page.goto(base + p.url, { waitUntil: 'networkidle0' });
        await page.evaluate(() => document.fonts.ready);
        const phone = await page.evaluate(async () => {
          const out = [];
          const blocks = [...document.querySelectorAll('.code-block')];
          for (const [i, block] of blocks.entries()) {
            const btn = block.querySelector('.copy-btn');
            const pre = block.querySelector('pre');
            btn.scrollIntoView({ block: 'center' });
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            const b = btn.getBoundingClientRect();
            const s = getComputedStyle(btn);
            if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 1 || b.width < 1) out.push(`block ${i + 1}: copy button not shown on a touch screen`);
            // no glyph of the code under the button
            const range = document.createRange();
            range.selectNodeContents(pre);
            const hit = [...range.getClientRects()].find(r => r.width && r.height && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top
              && r.left < pre.getBoundingClientRect().right && r.right > pre.getBoundingClientRect().left);
            if (hit) out.push(`block ${i + 1}: copy button covers code text (button ${Math.round(b.top)}-${Math.round(b.bottom)}px, text ${Math.round(hit.top)}-${Math.round(hit.bottom)}px)`);
            // tap area at least 44px tall: walk up and down from the button's middle while a tap still lands on it
            const x = b.left + b.width / 2, mid = b.top + b.height / 2;
            const reach = dir => { let d = 0; while (d < 60 && document.elementFromPoint(x, mid + dir * (d + 1))?.closest('.copy-btn') === btn) d++; return d; };
            const tall = reach(-1) + reach(1) + 1;
            if (tall < 44) out.push(`block ${i + 1}: copy button answers taps in only ${tall}px of height (needs 44)`);
            if (pre.scrollWidth > pre.clientWidth + 1) {
              const ps = getComputedStyle(pre);
              if (!/radial-gradient/.test(ps.backgroundImage) || !/local/.test(ps.backgroundAttachment)) out.push(`block ${i + 1}: wider than the screen but has no scroll shadow`);
            }
          }
          return out;
        });
        for (const x of phone) fail(where, `phone: ${x}`);

        // ---- keyboard: Tab from the code to its button, Enter / Space copies ----
        const n = await page.$$eval('.code-block', b => b.length);
        for (let i = 0; i < n; i++) {
          await page.evaluate(i => { const pre = document.querySelectorAll('.code-block')[i].querySelector('pre'); if (!pre.hasAttribute('tabindex')) pre.tabIndex = 0; pre.focus(); }, i);
          await page.keyboard.press('Tab');
          const focused = await page.evaluate(i => document.activeElement === document.querySelectorAll('.code-block')[i].querySelector('.copy-btn'), i);
          if (!focused) { fail(where, `block ${i + 1}: Tab from the code does not reach its copy button`); continue; }
          await page.evaluate(() => navigator.clipboard.writeText('-'));
          await page.keyboard.press(i % 2 ? 'Space' : 'Enter');
          await page.waitForFunction(() => document.activeElement.classList.contains('copied'), { timeout: 3000 }).catch(() => {});
          const r = await page.evaluate(async i => {
            const block = document.querySelectorAll('.code-block')[i];
            const btn = block.querySelector('.copy-btn');
            return { clip: await navigator.clipboard.readText(), code: block.querySelector('pre').textContent,
              text: btn.querySelector('.copy-text').textContent, label: btn.getAttribute('aria-label'),
              status: document.querySelector('.copy-status[role="status"]')?.textContent };
          }, i);
          const want = COPY[p.lang];
          if (r.clip !== r.code) fail(where, `block ${i + 1}: ${i % 2 ? 'Space' : 'Enter'} copied ${JSON.stringify(r.clip.slice(0, 40))}, not the block's text`);
          if (r.text !== want.copied || r.label !== want.copied) fail(where, `block ${i + 1}: after copying the button says ${JSON.stringify(r.text)} (label ${JSON.stringify(r.label)}), expected ${JSON.stringify(want.copied)}`);
          await page.waitForFunction(s => document.querySelector('.copy-status').textContent === s, { timeout: 1000 }, want.status)
            .catch(() => fail(where, `block ${i + 1}: status line for screen readers is not ${JSON.stringify(want.status)}`));
          if (!resetChecked.has(p.lang)) {
            resetChecked.add(p.lang);
            await new Promise(r => setTimeout(r, 2300));
            const back = await page.evaluate(i => { const btn = document.querySelectorAll('.code-block')[i].querySelector('.copy-btn'); return [btn.querySelector('.copy-text').textContent, btn.getAttribute('aria-label'), btn.classList.contains('copied')]; }, i);
            if (back[0] !== want.text || back[1] !== want.label || back[2]) fail(where, `block ${i + 1}: button did not go back to ${JSON.stringify(want.text)} after copying (${JSON.stringify(back)})`);
          }
        }

        // ---- desktop: hidden until hover or keyboard focus (first block); a new page, so no touch emulation is left ----
        const desktop = await browser.newPage();
        desktop.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
        await desktop.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
        await desktop.goto(base + p.url, { waitUntil: 'networkidle0' });
        await desktop.mouse.move(1, 1);
        const desk = await desktop.evaluate(async () => {
          // Headless Chrome always reports (hover: none), even with a mouse; switch those rules off to stand in for a desktop screen
          for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) {
            if (rule instanceof CSSMediaRule && /hover:\s*none/.test(rule.conditionText)) rule.media.mediaText = 'not all';
          }
          const block = document.querySelector('.code-block');
          block.scrollIntoView({ block: 'center' });
          const btn = block.querySelector('.copy-btn');
          const wait = () => new Promise(r => setTimeout(r, 300));
          await wait();
          const idle = getComputedStyle(btn).opacity;
          const pre = block.querySelector('pre');
          if (!pre.hasAttribute('tabindex')) pre.tabIndex = 0;
          pre.focus();
          return { idle };
        });
        await desktop.keyboard.press('Tab');
        await new Promise(r => setTimeout(r, 300));
        const focusedOpacity = await desktop.evaluate(() => getComputedStyle(document.querySelector('.code-block .copy-btn')).opacity);
        if (desk.idle !== '0') fail(where, `desktop: copy button shows before the block is hovered (opacity ${desk.idle})`);
        if (focusedOpacity !== '1') fail(where, `desktop: copy button not shown when it has keyboard focus (opacity ${focusedOpacity})`);
        await desktop.evaluate(() => document.activeElement.blur());
        await desktop.hover('.code-block pre');
        await new Promise(r => setTimeout(r, 300));
        const hoverOpacity = await desktop.evaluate(() => getComputedStyle(document.querySelector('.code-block .copy-btn')).opacity);
        if (hoverOpacity !== '1') fail(where, `desktop: copy button not shown when the mouse is over the code (opacity ${hoverOpacity})`);
        await desktop.close();
      } catch (e) {
        fail(where, `browser check failed: ${e.message}`);
      }
      for (const x of problems) fail(where, x);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
  const failures = [];
  const fail = (where, msg) => failures.push(`${where}: ${msg}`);
  const { failures: staticFailures, withCode: all } = checkStatic();
  failures.push(...staticFailures);
  const withCode = ONLY ? all.filter(p => p.url === ONLY || p.file === ONLY) : all;
  console.log(`check-code-blocks: ${all.length} pages with code blocks (${all.reduce((n, p) => n + p.blocks, 0)} blocks), English and /zh/`);
  if (!args.includes('--static')) await checkBrowser(withCode, fail);
  if (failures.length) {
    console.error(`check-code-blocks: ${failures.length} problem(s)\n` + failures.map(f => `  ✗ ${f}`).join('\n'));
    process.exit(1);
  }
  console.log('check-code-blocks: every code block has its copy button in the page language; on a phone it covers no code and is easy to tap; Tab and Enter/Space copy the code with feedback');
}
