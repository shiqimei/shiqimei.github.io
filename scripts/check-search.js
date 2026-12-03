// Search palette check (BLO-22): headless Chrome on the built site.
//   - the post text files (search-body-en.json / search-body-zh.json) are not loaded with the page,
//     only when the palette opens, and only the page language's file
//   - words that appear only in a post's text are found, in either language, and the result links
//     to that language's page; text-only hits show a passage with the word marked
//   - title hits come first, then summary hits, then text-only hits
//   - while the text file is loading, or if it fails, titles and summaries are still searched and a
//     short note says so
//   - axe (the BLOCKING rules of check-a11y.js) passes on the palette with text hits and with the note
// BLO-51:
//   - fixed queries find the posts readers expect, in both languages (QUERIES): Chinese words of 2 and
//     4 characters, Chinese with English (Agent 架构, Agent架构, RAG), a Chinese phrase not in any post
//     as a whole (智能体架构), English case, plurals, hyphens and words inside other words (rag is not
//     "fragile"); every result is marked, links to the page's language, and results come in the order
//     title → summary → text → other language
//   - a query found only in the other language's titles/summaries shows that line, marked, last
//   - no results: a hint in the page's language
//   - on a phone (390px, touch): a tap opens the palette with the keyboard in the input (on the home pages,
//     which load js/search.js only then, an input holds the focus from the tap until it arrives, BLO-65), Cancel/取消 is
//     a 44px button that closes it, letters typed while a Chinese input method composes are not
//     searched, and with the keyboard up the result list ends above it and scrolls
//
//   node scripts/check-search.js [--only=queries,phone]   (CHECK_SEARCH_JS=file serves file as js/search.js,
//   CHECK_SEARCH_FILES='{"/site/path":"file"}' serves more files)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import puppeteer from 'puppeteer-core';
import { findChrome, serve } from './browser.js';
import { BLOCKING } from './check-a11y.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const AXE_SOURCE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf-8');
const readJson = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf-8'));
const BODY = { en: readJson('search-body-en.json'), zh: readJson('search-body-zh.json') };
const INDEX = readJson('search-index.json');

// Queries: [page, query, language]. Each must occur only in post text (checked below), so a hit
// proves the text is searched. 幻觉 and 知识截止 are the words from the BLO-22 request.
const TEXT_ONLY = [
  ['/zh/index.html', '幻觉', 'zh'],
  ['/zh/posts/the-living-kernel.html', '知识截止', 'zh'],
  ['/index.html', 'monolithic', 'en'],
  ['/posts/rag-architectures-overview.html', 'weaviate', 'en'],
];
const MIXED = ['/index.html', 'agent']; // hits in titles, summaries and text: checks the order

// Fixed queries (BLO-51): [page, query, expectations]. Posts by slug. first: the first result;
// top: [n, slugs] all within the first n; has: anywhere; not: absent; match: every result's data-match.
const ZH = '/zh/index.html', EN = '/index.html';
const QUERIES = [
  [ZH, '智能体', { top: [3, ['onboard-agents-as-teammates', 'ai-agents-code-universal-tool', 'claude-code-fork-agent-subagents']] }],
  [ZH, '上下文', { top: [2, ['agent-skill-vs-mcp-context-efficiency', 'the-context-protocol']] }],
  [ZH, '数据分析', { first: 'claude-code-data-analysis-codebases-all-you-need' }],
  [ZH, '知识图谱', { first: 'rag-architectures-overview' }],
  [ZH, '出海', { first: 'tech-company-going-global-guide' }],
  [ZH, 'Agent 架构', { first: 'agent-skill-vs-mcp-context-efficiency', has: ['rag-architectures-overview'] }],
  [ZH, 'Agent架构', { first: 'agent-skill-vs-mcp-context-efficiency', has: ['rag-architectures-overview'] }],
  [ZH, 'RAG', { first: 'rag-architectures-overview' }],
  [ZH, 'rag 架构', { first: 'rag-architectures-overview' }],
  [ZH, '分块 图谱', { first: 'rag-architectures-overview' }],
  [ZH, '智能体架构', { has: ['onboard-agents-as-teammates'] }],
  [ZH, 'Claude Code 技能', { first: 'claude-code-fork-agent-subagents' }],
  [ZH, 'agents', { top: [3, ['let-agents-act-humans-decide', 'agent-skill-vs-mcp-context-efficiency']] }],
  ['/zh/posts/the-living-kernel.html', '范式翻转', { first: 'end-of-human-bandwidth' }],
  [ZH, 'context window', { has: ['claude-code-fork-agent-subagents'], match: 'other' }],
  [EN, 'agent', { top: [5, ['onboard-agents-as-teammates', 'let-agents-act-humans-decide', 'claude-code-fork-agent-subagents', 'agent-skill-vs-mcp-context-efficiency', 'ai-agents-code-universal-tool']] }],
  [EN, 'AGENTS', { top: [5, ['onboard-agents-as-teammates', 'let-agents-act-humans-decide', 'claude-code-fork-agent-subagents', 'agent-skill-vs-mcp-context-efficiency', 'ai-agents-code-universal-tool']] }],
  [EN, 'sub-agents', { first: 'claude-code-fork-agent-subagents' }],
  [EN, 'subagents', { first: 'claude-code-fork-agent-subagents' }],
  [EN, 'sub agents', { first: 'claude-code-fork-agent-subagents' }],
  [EN, 'multi agent', { has: ['onboard-agents-as-teammates', 'the-bootstrap-spiral', 'ralph-wiggum-loop-claude-code', 'rag-architectures-overview'] }],
  [EN, 'rag', { first: 'rag-architectures-overview', not: ['end-of-human-bandwidth', 'the-bootstrap-spiral', 'web-scraping-infrastructure-complexity'] }],
  [EN, 'kernels', { first: 'the-living-kernel' }],
  [EN, 'proxies', { first: 'claude-code-zero-tokens-hang' }],
  [EN, 'WebSocket StrictMode', { first: 'websocket-cold-start-react-strictmode' }],
  [EN, 'scraping', { first: 'web-scraping-infrastructure-complexity' }],
  [EN, 'claude code skills', { first: 'claude-code-fork-agent-subagents' }],
  [EN, 'context window', { has: ['agent-skill-vs-mcp-context-efficiency', 'rag-architectures-overview'] }],
  ['/posts/rag-architectures-overview.html', 'graph rag', { first: 'rag-architectures-overview' }],
  [EN, '智能体', { has: ['onboard-agents-as-teammates'], match: 'other' }],
];
const EMPTY = { [ZH]: /^没有找到与「xyzzy」相关的内容试试.*[\u4e00-\u9fff]/, [EN]: /^No results for “xyzzy”Try [^\u4e00-\u9fff]*$/ };
const RANK = { title: 0, summary: 1, text: 2, other: 3 };
const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const run = part => !only.length || only.includes(part);

const errors = [];
const fail = msg => errors.push(msg);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hits = (lang, q) => Object.keys(BODY[lang]).filter(k => BODY[lang][k].toLowerCase().includes(q.toLowerCase()));
const inIndex = q => INDEX.some(i => [i.title, i.zhTitle, i.excerpt, i.zhExcerpt].some(t => t && t.toLowerCase().includes(q.toLowerCase())));

async function results(page) {
  return page.$$eval('#searchResults .search-result-item', els => els.map(a => ({
    href: a.getAttribute('href'), match: a.dataset.match || '',
    snippet: a.querySelector('.search-result-snippet')?.innerHTML || null,
    marks: a.querySelectorAll('mark').length,
    other: a.querySelector('.search-result-excerpt [lang]')?.innerHTML || null,
  })));
}
const slug = href => href.replace(/^\/(zh\/)?posts\//, '').replace(/\.html$/, '');

async function query(page, q) {
  await page.$eval('#searchInput', el => { el.value = ''; });
  await page.type('#searchInput', q);
  await sleep(350); // debounce is 150 ms
}

// Type a query and wait until the post text is in (the note clears) or 5 s pass
async function querySettled(page, q) {
  await query(page, q);
  await page.waitForFunction(() => !document.getElementById('searchStatus').textContent, { timeout: 5000 }).catch(() => {});
}

async function openPalette(page) {
  await page.click('#searchBtn');
  await page.waitForSelector('#searchModal.active');
}

const status = page => page.$eval('#searchStatus', el => el.textContent.trim());

async function axe(page, label) {
  await page.evaluate(AXE_SOURCE);
  const v = await page.evaluate(async () => (await window.axe.run('#searchModal', {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    rules: { region: { enabled: false } }, resultTypes: ['violations'],
  })).violations.map(x => ({ id: x.id, nodes: x.nodes.map(n => n.target.join(' ')) })));
  for (const x of v.filter(x => BLOCKING.includes(x.id))) fail(`${label}: axe ${x.id} on ${x.nodes.join(', ')}`);
}

async function main() {
  const chrome = findChrome();
  if (!chrome) {
    const msg = 'check-search: Chrome not found (set CHROME_PATH)';
    if (process.env.CI) { console.error(msg); process.exit(1); }
    console.warn(`${msg}; skipped`);
    return;
  }
  for (const [, q, lang] of TEXT_ONLY) {
    if (inIndex(q)) fail(`test word "${q}" is in a title or summary now; pick a word that is only in post text`);
    if (!hits(lang, q).length) fail(`test word "${q}" is not in any ${lang} post text`);
  }

  // CHECK_SEARCH_FILES='{"/index.html":"/tmp/x.html"}' serves more files in place of the built ones (the tests break the home pages' search loader this way, BLO-65)
  const extra = process.env.CHECK_SEARCH_FILES ? JSON.parse(process.env.CHECK_SEARCH_FILES) : {};
  const server = await serve(ROOT, { ...extra, ...(process.env.CHECK_SEARCH_JS ? { '/js/search.js': path.resolve(process.env.CHECK_SEARCH_JS) } : {}) });
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
  try {
    // 1. Text-only words, both languages; lazy loading; language of links and of the file
    for (const [url, q, lang] of run('basic') ? TEXT_ONLY : []) {
      const page = await browser.newPage();
      const bodyRequests = [];
      page.on('request', r => { if (/search-body/.test(r.url())) bodyRequests.push(new URL(r.url()).pathname); });
      page.on('pageerror', e => fail(`${url}: script error ${e.message}`));
      await page.goto(base + url, { waitUntil: 'networkidle0' });
      await sleep(300);
      if (bodyRequests.length) fail(`${url}: ${bodyRequests.join(', ')} loaded with the page, before the search palette opened`);
      await openPalette(page);
      await querySettled(page, q);
      if (bodyRequests.join() !== `/search-body-${lang}.json`) fail(`${url}: expected only /search-body-${lang}.json, got ${bodyRequests.join(', ') || 'none'}`);
      const got = await results(page);
      const prefix = lang === 'zh' ? '/zh/' : '/posts/';
      for (const key of hits(lang, q)) {
        const want = lang === 'zh' ? `/zh/${key}` : `/${key}`;
        const r = got.find(x => x.href === want);
        if (!r) { fail(`${url}: "${q}" did not find ${want} (results: ${got.map(x => x.href).join(', ') || 'none'})`); continue; }
        if (r.match !== 'text' || !r.snippet) fail(`${url}: "${q}" → ${want} has no passage from the post text`);
        else if (!r.snippet.toLowerCase().includes(`<mark>${q.toLowerCase()}</mark>`)) fail(`${url}: "${q}" passage does not mark the word: ${r.snippet}`);
      }
      for (const r of got) if (!r.href.startsWith(prefix)) fail(`${url}: result ${r.href} is not a ${lang} page`);
      if (await status(page)) fail(`${url}: note shown after the text loaded: ${await status(page)}`);
      if (url === '/zh/index.html' || url === '/index.html') await axe(page, `${url} text hits`);
      await page.close();
    }

    // 2. Order: title hits, then summary hits, then text-only hits
    if (run('basic')) {
      const page = await browser.newPage();
      await page.goto(base + MIXED[0], { waitUntil: 'networkidle0' });
      await openPalette(page);
      await querySettled(page, MIXED[1]);
      const got = await results(page);
      const order = got.filter(r => r.match !== 'other').map(r => RANK[r.match]);
      if (got.some(r => r.match === 'other')) fail(`"${MIXED[1]}" is in English titles: no result should come only from the Chinese ones`);
      if (new Set(order).size < 3) fail(`"${MIXED[1]}" should hit titles, summaries and text (got ${[...new Set(got.map(r => r.match))].join(', ')})`);
      if (order.some((v, i) => i && v < order[i - 1])) fail(`"${MIXED[1]}": results not ordered title → summary → text: ${got.map(r => r.match).join(' ')}`);
      if (got.some(r => (r.match === 'text') !== (r.snippet !== null))) fail(`"${MIXED[1]}": only text-only hits should show a passage`);
      await page.close();
    }

    // 3. Text file slow, then failing: titles and summaries still searched, with a note
    for (const mode of run('basic') ? ['slow', 'fail'] : []) {
      for (const [url, lang] of [['/index.html', 'en'], ['/zh/index.html', 'zh']]) {
        const page = await browser.newPage();
        await page.setRequestInterception(true);
        const held = [];
        page.on('request', r => {
          if (!/search-body/.test(r.url())) return r.continue();
          if (mode === 'fail') return r.respond({ status: 500, body: '' });
          held.push(r);
        });
        page.on('pageerror', e => fail(`${url} (${mode}): script error ${e.message}`));
        await page.goto(base + url, { waitUntil: 'load' });
        await openPalette(page);
        const titleWord = lang === 'zh' ? '图谱' : 'Chunks to Graphs';
        const textWord = TEXT_ONLY.find(t => t[2] === lang)[1];
        await query(page, titleWord);
        const got = await results(page);
        if (!got.some(r => r.match === 'title')) fail(`${url} (${mode}): title search "${titleWord}" found nothing`);
        const note = await status(page);
        if (!note) fail(`${url} (${mode}): no note while the post text is ${mode === 'slow' ? 'loading' : 'unavailable'}`);
        await axe(page, `${url} (${mode}) note`);
        if (mode === 'slow') {
          if (!held.length) fail(`${url}: post text was not requested when the palette opened`);
          held.forEach(r => r.continue());
          await query(page, textWord);
          await page.waitForFunction(() => !document.getElementById('searchStatus').textContent, { timeout: 5000 }).catch(() => {});
          if (!(await results(page)).some(r => r.match === 'text')) fail(`${url} (slow): "${textWord}" not found once the text arrived`);
          if (await status(page)) fail(`${url} (slow): note still shown after the text arrived`);
        } else {
          await query(page, textWord);
          if ((await results(page)).length) fail(`${url} (fail): text-only word found without the text file?`);
          if (!(await status(page))) fail(`${url} (fail): note gone`);
        }
        await page.close();
      }
    }

    // 4. Fixed queries → expected posts, both languages (BLO-51)
    const pages = {};
    for (const [url, q, want] of run('queries') ? QUERIES : []) {
      if (!pages[url]) {
        pages[url] = await browser.newPage();
        pages[url].on('pageerror', e => fail(`${url}: script error ${e.message}`));
        await pages[url].goto(base + url, { waitUntil: 'networkidle0' });
        await openPalette(pages[url]);
      }
      const page = pages[url];
      await querySettled(page, q);
      const got = await results(page);
      const slugs = got.map(r => slug(r.href));
      const label = `${url} "${q}"`;
      const list = `got: ${slugs.slice(0, 6).join(', ') || 'none'}`;
      if (want.first && slugs[0] !== want.first) fail(`${label}: first result should be ${want.first} (${list})`);
      if (want.top) for (const x of want.top[1]) if (!slugs.slice(0, want.top[0]).includes(x)) fail(`${label}: ${x} should be in the first ${want.top[0]} (${list})`);
      for (const x of want.has || []) if (!slugs.includes(x)) fail(`${label}: should find ${x} (${list})`);
      for (const x of want.not || []) if (slugs.includes(x)) fail(`${label}: should not find ${x}, the word is only inside other words there`);
      if (want.match && got.some(r => r.match !== want.match)) fail(`${label}: every result should be data-match="${want.match}" (got ${got.map(r => r.match).join(' ')})`);
      if (want.match === 'other' && got.some(r => !r.other || !r.other.includes('<mark>'))) fail(`${label}: other-language hits should show the marked line they were found in`);
      const zh = url.startsWith('/zh/');
      for (const r of got) {
        if (!r.href.startsWith(zh ? '/zh/' : '/') || (!zh && r.href.startsWith('/zh/'))) fail(`${label}: ${r.href} is not a ${zh ? 'Chinese' : 'English'} page`);
        if (!r.marks) fail(`${label}: nothing marked in the result ${r.href}`);
      }
      const order = got.map(r => RANK[r.match]);
      if (order.some((v, i) => v === undefined || (i && v < order[i - 1]))) fail(`${label}: results not ordered title → summary → text → other (${got.map(r => r.match).join(' ')})`);
    }
    for (const url of run('queries') ? [ZH, EN] : []) {
      const page = pages[url];
      await querySettled(page, 'xyzzy');
      const empty = await page.$eval('#searchResults', el => el.querySelector('.search-empty')?.textContent.trim() || '');
      if (!EMPTY[url].test(empty)) fail(`${url} "xyzzy": no-results hint missing or in the wrong language: "${empty}"`);
      await axe(page, `${url} no results`);
    }
    for (const page of Object.values(pages)) await page.close();

    // 5. Phones (BLO-51): tap to open, Cancel button, Chinese input method, keyboard up
    for (const url of run('phone') ? [ZH, EN] : []) {
      const zh = url === ZH;
      const page = await browser.newPage();
      page.on('pageerror', e => fail(`${url} (phone): script error ${e.message}`));
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      // A stand-in for the visual viewport, so the test can raise the on-screen keyboard
      await page.evaluateOnNewDocument(() => {
        const vv = Object.assign(new EventTarget(), { width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, pageTop: 0, scale: 1 });
        Object.defineProperty(window, 'visualViewport', { get: () => vv, configurable: true });
      });
      // Hold the post text, so it arrives while the input method composes (it calls search() then)
      await page.setRequestInterception(true);
      const heldBody = [];
      // The home pages load js/search.js when the button is touched (BLO-65): hold it too, to see what the
      // tap does before it arrives
      const heldJs = [];
      let holdJs = false;
      page.on('request', r => (/search-body/.test(r.url()) ? heldBody.push(r) : holdJs && /\/js\/search\.js$/.test(r.url()) ? heldJs.push(r) : r.continue()));
      await page.goto(base + url, { waitUntil: 'networkidle0' });
      const loadsLater = await page.evaluate(() => !document.getElementById('searchModal'));
      holdJs = loadsLater;
      await page.tap('#searchBtn');
      if (loadsLater) {
        for (let i = 0; i < 40 && !heldJs.length; i++) await sleep(50);
        // iPhone Safari raises the keyboard only for a focus inside the tap: an input must hold it until the palette's takes over
        const holds = await page.evaluate(() => document.activeElement?.tagName === 'INPUT');
        if (!holds) fail(`${url} (phone): nothing holds the focus while js/search.js loads after the tap, so iPhone Safari would not raise the keyboard`);
        // Letters typed before it arrives end up in the palette's input
        if (holds) await page.keyboard.type('rag');
        holdJs = false;
        for (const r of heldJs.splice(0)) r.continue();
        await page.waitForSelector('#searchModal.active', { timeout: 3000 }).catch(() => {});
        const typed = await page.$eval('#searchInput', el => el.value).catch(() => '');
        if (holds && typed !== 'rag') fail(`${url} (phone): letters typed while js/search.js loaded were lost (the input has "${typed}")`);
        await page.$eval('#searchInput', el => { el.value = ''; }).catch(() => {});
      }
      await page.waitForSelector('#searchModal.active', { timeout: 3000 }).catch(() => {});
      if (!(await page.$('#searchModal.active'))) { fail(`${url} (phone): tapping the search button did not open search`); await page.close(); continue; }
      if (!(await page.evaluate(() => document.activeElement?.id === 'searchInput'))) fail(`${url} (phone): the search input is not focused after the tap`);
      const close = await page.evaluate(() => {
        const b = document.querySelector('#searchModal button.search-close');
        if (!b) return { w: 0, h: 0, right: 0, text: '', kbd: '' };
        const r = b.getBoundingClientRect(), k = b.querySelector('kbd');
        return { w: r.width, h: r.height, right: r.right, text: b.innerText.trim(), kbd: k ? getComputedStyle(k).display : 'none' };
      });
      if (close.w < 44 || close.h < 44) fail(`${url} (phone): the close button is ${close.w}×${close.h}px, under 44px`);
      if (close.right > 390) fail(`${url} (phone): the close button sticks out of the screen`);
      if (close.text !== (zh ? '取消' : 'Cancel') || close.kbd !== 'none') fail(`${url} (phone): the close button should read ${zh ? '取消' : 'Cancel'} instead of the Esc key (got "${close.text}")`);
      // A Chinese input method types pinyin first: no search (and no "no results") until the characters arrive
      await page.$eval('#searchInput', el => {
        el.dispatchEvent(new CompositionEvent('compositionstart'));
        el.value = 'zhineng';
        el.dispatchEvent(new InputEvent('input', { isComposing: true, inputType: 'insertCompositionText', data: 'zhineng' }));
      });
      if (!heldBody.length) fail(`${url} (phone): post text was not requested when the palette opened`);
      const bodyArrived = page.waitForResponse(r => /search-body/.test(r.url()), { timeout: 10000 }).catch(() => {});
      heldBody.splice(0).forEach(r => r.continue());
      await bodyArrived;
      await sleep(350);
      if (await page.$('#searchResults .search-empty')) fail(`${url} (phone): searched the pinyin while the input method was still composing`);
      await page.$eval('#searchInput', el => {
        el.value = '智能体';
        el.dispatchEvent(new CompositionEvent('compositionend', { data: '智能体' }));
      });
      await page.waitForFunction(() => !document.getElementById('searchStatus').textContent, { timeout: 5000 }).catch(() => {});
      await sleep(350);
      const found = (await results(page)).map(r => slug(r.href));
      if (!found.includes('onboard-agents-as-teammates')) fail(`${url} (phone): 智能体 not searched after the input method finished (${found.slice(0, 3).join(', ') || 'none'})`);
      // Keyboard up: 844 - 336 px visible. The list must end above the keyboard and scroll to its last result
      await page.evaluate(() => { visualViewport.height = 508; visualViewport.dispatchEvent(new Event('resize')); });
      await sleep(100);
      const fit = await page.$eval('#searchResults', el => {
        el.scrollTop = el.scrollHeight;
        const items = el.querySelectorAll('.search-result-item');
        return { bottom: el.getBoundingClientRect().bottom, last: items[items.length - 1]?.getBoundingClientRect().bottom || 0, n: items.length };
      });
      if (fit.n < 3) fail(`${url} (phone): too few results (${fit.n}) to test the keyboard`);
      if (fit.bottom > 508 || fit.last > 508) fail(`${url} (phone): with the keyboard up the results end at ${Math.round(Math.max(fit.bottom, fit.last))}px, under the keyboard (visible: 508px)`);
      await axe(page, `${url} (phone)`);
      if (await page.$('#searchModal button.search-close')) await page.tap('#searchModal button.search-close');
      if (await page.$('#searchModal.active')) fail(`${url} (phone): tapping ${close.text} did not close search`);
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
  }

  for (const e of errors) console.error(`FAIL ${e}`);
  const sizes = ['en', 'zh'].map(l => `${l} ${Object.keys(BODY[l]).length} posts`).join(', ');
  console.log(`check-search: ${errors.length} problem(s) (post text: ${sizes})`);
  if (errors.length) process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
