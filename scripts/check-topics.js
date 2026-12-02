// Home page topic filter check (BLO-29): the source tags and the built row, then headless Chrome.
//   - every post's topics are in scripts/topics.js (check-posts says so too) and every topic has a post
//   - / and /zh/ have a row of links: All/全部 first, then every topic in order with its name in the page's
//     language; links stay in that language's home (/?topic=<id>, /zh/?topic=<id>); each card's
//     data-topics equals its post's front matter
//   - /?topic=<id> opens with exactly that topic's posts showing and its link marked aria-current;
//     the language switch keeps the topic; an unknown topic shows everything
//   - clicking a topic filters without a reload and changes the address; clicking it again or All shows
//     everything again; Back and Forward go through the choices; a status line announces the count
//   - the row fits the page and, on phones, the chosen topic is scrolled into view
//   - without JavaScript every post shows and the row is hidden (its links would do nothing)
//
//   node scripts/check-topics.js
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import puppeteer from 'puppeteer-core';
import { findChrome, serve } from './browser.js';
import { TOPICS, TOPIC_IDS, TOPIC_UI } from './topics.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const fail = msg => errors.push(msg);

const posts = fs.readdirSync(path.join(ROOT, 'src/posts')).filter(f => f.endsWith('.md')).sort().map(f => ({
  slug: f.slice(0, -3), topics: (matter(fs.readFileSync(path.join(ROOT, 'src/posts', f), 'utf-8')).data.topics || []).map(String),
}));
const bySlug = new Map(posts.map(p => [p.slug, p]));
const withTopic = id => posts.filter(p => p.topics.includes(id)).map(p => p.slug).sort();
const HOME = { en: '/', zh: '/zh/' };
const slugOf = href => href.replace(/^\/?(zh\/)?posts\//, '').replace(/(\.html|\/)$/, '');

// Source and built HTML
function checkStatic() {
  for (const p of posts) for (const t of p.topics) if (!TOPIC_IDS.includes(t)) fail(`src/posts/${p.slug}.md: topic "${t}" is not in scripts/topics.js`);
  for (const t of TOPICS) {
    if (!withTopic(t.id).length) fail(`topic ${t.id} has no posts (drop it from scripts/topics.js or tag a post)`);
    if (!t.en || !t.zh) fail(`topic ${t.id} needs an English and a Chinese name`);
  }
  for (const lang of ['en', 'zh']) {
    const file = lang === 'zh' ? 'zh/index.html' : 'index.html';
    const html = fs.readFileSync(path.join(ROOT, file), 'utf-8');
    const row = /<div class="topic-filter" role="group" aria-label="([^"]*)">([\s\S]*?)<\/div>/.exec(html);
    if (!row) { fail(`${file}: no topic row`); continue; }
    if (row[1] !== TOPIC_UI[lang].label) fail(`${file}: topic row label "${row[1]}", expected "${TOPIC_UI[lang].label}"`);
    const links = [...row[2].matchAll(/<a href="([^"]*)" data-topic="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(m => ({ href: m[1], id: m[2], label: m[3] }));
    const want = [{ id: '', label: TOPIC_UI[lang].all, href: HOME[lang] },
      ...TOPICS.map(t => ({ id: t.id, label: t[lang].replace(/&/g, '&amp;'), href: `${HOME[lang]}?topic=${t.id}` }))];
    if (JSON.stringify(links) !== JSON.stringify(want.map(w => ({ href: w.href, id: w.id, label: w.label })))) {
      fail(`${file}: topic row is\n      ${links.map(l => `${l.label} ${l.href}`).join(', ')}\n    expected\n      ${want.map(l => `${l.label} ${l.href}`).join(', ')}`);
    }
    const cards = [...html.matchAll(/<a class="post-card[^"]*" href="([^"]*)" data-topics="([^"]*)">/g)];
    if (cards.length !== posts.length) fail(`${file}: ${cards.length} cards with data-topics, ${posts.length} posts`);
    for (const [, href, topics] of cards) {
      const p = bySlug.get(slugOf(href));
      if (!p) fail(`${file}: card ${href} is not a post`);
      else if (topics !== p.topics.join(' ')) fail(`${file}: card ${href} data-topics "${topics}", front matter [${p.topics.join(', ')}]`);
    }
  }
}

async function state(page) {
  return page.evaluate(() => ({
    url: location.pathname + location.search,
    shown: [...document.querySelectorAll('.post-card')].filter(c => c.getClientRects().length).map(c => c.getAttribute('href')),
    current: [...document.querySelectorAll('.topic-filter [aria-current]')].map(a => a.dataset.topic),
    status: document.querySelector('.topic-status').textContent,
    rowShown: !!document.querySelector('.topic-filter').getClientRects().length,
    switch: [...document.querySelectorAll('.lang-toggle a')].map(a => a.getAttribute('href')),
  }));
}

function expect(where, s, topic, lang, { status } = {}) {
  if (!s.rowShown) fail(`${where}: the topic row is hidden`);
  const shown = s.shown.map(slugOf).sort();
  const want = topic ? withTopic(topic) : posts.map(p => p.slug).sort();
  if (JSON.stringify(shown) !== JSON.stringify(want)) fail(`${where}: shows ${shown.length} posts (${shown.join(', ')}), expected ${want.length} (${want.join(', ')})`);
  if (JSON.stringify(s.current) !== JSON.stringify([topic])) fail(`${where}: aria-current on [${s.current}], expected [${topic}]`);
  const q = topic ? `?topic=${topic}` : '';
  if (JSON.stringify(s.switch) !== JSON.stringify([`/${q}`, `/zh/${q}`])) fail(`${where}: language switch links ${s.switch.join(' ')}, expected /${q} /zh/${q}`);
  if (status) {
    const name = topic ? TOPICS.find(t => t.id === topic)[lang] : TOPIC_UI[lang].all;
    const n = want.length;
    if (!s.status.includes(name) || !s.status.includes(TOPIC_UI[lang].count(n))) fail(`${where}: status "${s.status}", expected ${name} and ${TOPIC_UI[lang].count(n)}`);
  }
}

async function main() {
  checkStatic();
  const chrome = findChrome();
  if (!chrome) {
    const msg = 'check-topics: Chrome not found (set CHROME_PATH)';
    if (process.env.CI) { console.error(msg); process.exit(1); }
    console.warn(`${msg}; browser part skipped`);
  } else {
    const server = await serve(ROOT);
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu'] });
    try {
      const page = await browser.newPage();
      await page.setRequestInterception(true);
      page.on('request', req => (req.url().startsWith(base) || req.url().startsWith('data:') ? req.continue() : req.abort()));
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(e.message));
      const go = url => page.goto(base + url, { waitUntil: 'load' });

      for (const lang of ['en', 'zh']) {
        const home = HOME[lang];
        await page.setViewport({ width: 1280, height: 900 });
        // Every topic's own address, and an unknown one
        await go(home);
        expect(`${home}`, await state(page), '', lang);
        for (const t of TOPIC_IDS) {
          await go(`${home}?topic=${t}`);
          expect(`${home}?topic=${t}`, await state(page), t, lang);
        }
        await go(`${home}?topic=nope`);
        const unknown = await state(page);
        if (unknown.shown.length !== posts.length) fail(`${home}?topic=nope: shows ${unknown.shown.length} posts, expected all ${posts.length}`);

        // Clicks, the same topic again, All, Back and Forward
        await go(home);
        const nav = await page.evaluate(() => performance.getEntriesByType('navigation').length);
        const click = id => page.click(`.topic-filter a[data-topic="${id}"]`).catch(() => fail(`${home}: cannot click the "${id || 'All'}" topic link (row hidden?)`));
        const [a, b] = [TOPIC_IDS[0], TOPIC_IDS[4]];
        await click(a);
        let s = await state(page);
        if (s.url !== `${home}?topic=${a}`) fail(`${home}: after clicking ${a} the address is ${s.url}`);
        expect(`${home} click ${a}`, s, a, lang, { status: true });
        await click(a);
        s = await state(page);
        if (s.url !== home) fail(`${home}: clicking ${a} again leaves the address at ${s.url}`);
        expect(`${home} click ${a} again`, s, '', lang, { status: true });
        await click(b);
        await click('');
        s = await state(page);
        if (s.url !== home) fail(`${home}: after All the address is ${s.url}`);
        expect(`${home} click All`, s, '', lang);
        await page.goBack();
        expect(`${home} back to ${b}`, await state(page), b, lang, { status: true });
        await page.goBack();
        expect(`${home} back to all`, await state(page), '', lang);
        await page.goForward();
        expect(`${home} forward to ${b}`, await state(page), b, lang);
        const reloaded = await page.evaluate(() => performance.getEntriesByType('navigation').length);
        if (await page.evaluate(() => location.pathname) !== home || reloaded !== nav) fail(`${home}: filtering reloaded or left the page`);

        // Phones: the row scrolls inside itself, the chosen topic is in view
        for (const width of [390, 320]) {
          await page.setViewport({ width, height: 844, isMobile: true, hasTouch: true });
          for (const t of [TOPIC_IDS[TOPIC_IDS.length - 1], TOPIC_IDS[5]]) {
            await go(`${home}?topic=${t}`);
            const m = await page.evaluate(id => {
              const row = document.querySelector('.topic-filter').getBoundingClientRect();
              const chip = document.querySelector(`.topic-filter a[data-topic="${id}"]`).getBoundingClientRect();
              return { row: [row.left, row.right], chip: [chip.left, chip.right], page: document.documentElement.scrollWidth, vw: innerWidth };
            }, t);
            if (m.page > m.vw) fail(`${home}?topic=${t} at ${width}px: page is ${m.page}px wide`);
            if (m.chip[0] < m.row[0] - 1 || m.chip[1] > m.row[1] + 1) fail(`${home}?topic=${t} at ${width}px: the chosen topic is out of view (${m.chip.map(Math.round)} in row ${m.row.map(Math.round)})`);
          }
        }

        // No JavaScript: everything shows, no row
        await page.setJavaScriptEnabled(false);
        await page.setViewport({ width: 1280, height: 900 });
        for (const url of [home, `${home}?topic=${TOPIC_IDS[0]}`]) {
          await go(url);
          const n = await page.evaluate(() => ({
            shown: [...document.querySelectorAll('.post-card')].filter(c => c.getClientRects().length).length,
            row: !!document.querySelector('.topic-filter').getClientRects().length,
          }));
          if (n.shown !== posts.length) fail(`${url} without JS: shows ${n.shown} posts, expected all ${posts.length}`);
          if (n.row) fail(`${url} without JS: the topic row shows, but its links cannot filter`);
        }
        await page.setJavaScriptEnabled(true);
      }
      for (const e of pageErrors) fail(`script error: ${e}`);
    } finally {
      await browser.close();
      server.close();
    }
  }
  for (const e of errors) console.log(`  ✗ ${e}`);
  const counts = TOPICS.map(t => `${t.id} ${withTopic(t.id).length}`).join(', ');
  console.log(`check-topics: ${errors.length} problem(s) (${TOPICS.length} topics: ${counts})`);
  if (errors.length) process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
