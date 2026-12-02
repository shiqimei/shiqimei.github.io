// Search palette check (BLO-22): headless Chrome on the built site.
//   - the post text files (search-body-en.json / search-body-zh.json) are not loaded with the page,
//     only when the palette opens, and only the page language's file
//   - words that appear only in a post's text are found, in either language, and the result links
//     to that language's page; text-only hits show a passage with the word marked
//   - title hits come first, then summary hits, then text-only hits
//   - while the text file is loading, or if it fails, titles and summaries are still searched and a
//     short note says so
//   - axe (the BLOCKING rules of check-a11y.js) passes on the palette with text hits and with the note
//
//   node scripts/check-search.js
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

const errors = [];
const fail = msg => errors.push(msg);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hits = (lang, q) => Object.keys(BODY[lang]).filter(k => BODY[lang][k].toLowerCase().includes(q.toLowerCase()));
const inIndex = q => INDEX.some(i => [i.title, i.zhTitle, i.excerpt, i.zhExcerpt].some(t => t && t.toLowerCase().includes(q.toLowerCase())));

async function results(page) {
  return page.$$eval('#searchResults .search-result-item', els => els.map(a => ({
    href: a.getAttribute('href'), match: a.dataset.match || '',
    snippet: a.querySelector('.search-result-snippet')?.innerHTML || null,
  })));
}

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

  const server = await serve(ROOT);
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
  try {
    // 1. Text-only words, both languages; lazy loading; language of links and of the file
    for (const [url, q, lang] of TEXT_ONLY) {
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
    {
      const page = await browser.newPage();
      await page.goto(base + MIXED[0], { waitUntil: 'networkidle0' });
      await openPalette(page);
      await querySettled(page, MIXED[1]);
      const got = await results(page);
      const rank = { title: 0, summary: 1, text: 2 };
      const order = got.map(r => rank[r.match]);
      if (new Set(order).size < 3) fail(`"${MIXED[1]}" should hit titles, summaries and text (got ${[...new Set(got.map(r => r.match))].join(', ')})`);
      if (order.some((v, i) => i && v < order[i - 1])) fail(`"${MIXED[1]}": results not ordered title → summary → text: ${got.map(r => r.match).join(' ')}`);
      if (got.some(r => (r.match === 'text') !== (r.snippet !== null))) fail(`"${MIXED[1]}": only text-only hits should show a passage`);
      await page.close();
    }

    // 3. Text file slow, then failing: titles and summaries still searched, with a note
    for (const mode of ['slow', 'fail']) {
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
