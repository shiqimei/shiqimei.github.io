// Keyboard and screen reader walk-through (BLO-60), English and Chinese pages, keyboard only:
// skip link, visible focus and a sensible Tab order, the search palette and its results, code copy buttons,
// section links, the figure viewer (open, Esc, focus back, focus kept inside), the contents list, the topic
// filter and the language switch. Live regions must say what happened ("Copied", the result count) in the
// page's language. scripts/tests/keyboard.test.js breaks each part on purpose and checks these tests fail.
import { test, expect } from '@playwright/test';

const POST = 'rag-architectures-overview'; // contents list, figures, code, tables and section links
const LANGS = [
  { lang: 'en', home: '/', post: `/posts/${POST}`, other: `/zh/posts/${POST}`,
    skip: 'Skip to content', copied: 'Code copied', linkCopied: 'Link copied', count: /^\d+ results?$/,
    topic: 'Claude Code', topicStatus: 'Claude Code: 6 posts', figure: /^View full screen: /, close: 'Close' },
  { lang: 'zh', home: '/zh/', post: `/zh/posts/${POST}`, other: `/posts/${POST}`,
    skip: '跳到正文', copied: '代码已复制', linkCopied: '已复制', count: /^找到 \d+ 条结果$/,
    topic: 'Claude Code', topicStatus: 'Claude Code：6 篇', figure: /^全屏查看：/, close: '关闭' },
];
const PAGES = ['/', '/gists.html', '/about.html', '/projects.html', `/posts/${POST}`, '/no-such-page'];
const CLAY = ['rgb(208, 112, 74)', 'rgb(217, 122, 82)']; // --clay, light and dark

// What has focus, in terms a test can compare
const focused = page => page.evaluate(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  // Fades that start on focus (section links, copy buttons) count at their end
  for (const a of el.getAnimations({ subtree: false })) a.finish();
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  return {
    tag: el.tagName.toLowerCase(), cls: String(el.className), id: el.id,
    name: (el.getAttribute('aria-label') || el.textContent).trim().replace(/\s+/g, ' '),
    outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
    visible: r.width > 1 && r.height > 1 && s.opacity !== '0' && s.visibility !== 'hidden' && r.bottom > 0 && r.top < innerHeight,
    top: r.top + scrollY,
    region: el.closest('header.site-header') ? 'header' : el.closest('main') ? 'main' : el.closest('footer') ? 'footer' : 'other',
    inSearch: !!el.closest('#searchModal'), inViewer: !!el.closest('dialog.lightbox'),
  };
});

// Press Tab until the focused element matches `selector`; fails after `max` presses
async function tabTo(page, selector, max = 120) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(sel => !!document.activeElement?.matches(sel), selector)) return;
  }
  throw new Error(`Tab never reached ${selector} in ${max} presses`);
}

const liveText = (page, selector) => page.locator(selector).evaluate(el =>
  (el.getAttribute('role') === 'status' || el.getAttribute('aria-live')) ? el.textContent.trim() : `(not a live region) ${el.textContent.trim()}`);

for (const L of LANGS) {
  test.describe(`${L.lang}`, () => {
    test('skip link: first Tab stop, visible, moves on to the main content', async ({ page }) => {
      for (const p of PAGES) {
        const url = L.lang === 'zh' ? '/zh' + (p === '/' ? '/' : p) : p;
        await page.goto(url);
        await page.keyboard.press('Tab');
        const f = await focused(page);
        expect(f, `${url}: first Tab stop`).toMatchObject({ cls: 'skip-link', name: L.skip, visible: true });
        expect(CLAY.some(c => f.outline.includes(c)), `${url}: skip link focus ring ${f.outline}`).toBe(true);
        await page.keyboard.press('Enter');
        await page.keyboard.press('Tab');
        expect((await focused(page))?.region, `${url}: Tab after the skip link`).toBe('main');
      }
    });

    test('focus is always visible and Tab goes down the page in order', async ({ page }) => {
      for (const url of [L.home, L.post, L.lang === 'zh' ? '/zh/about.html' : '/about.html']) {
        await page.goto(url);
        const regions = [];
        let last = null;
        for (let i = 0; i < 70; i++) {
          await page.keyboard.press('Tab');
          const f = await focused(page);
          if (!f) break; // past the last stop
          expect(f.visible, `${url}: Tab stop ${i + 1} (${f.tag}.${f.cls} "${f.name.slice(0, 40)}") is not visible`).toBe(true);
          expect(f.outline.startsWith('solid') && parseFloat(f.outline.split(' ')[1]) >= 2 && CLAY.some(c => f.outline.includes(c)),
            `${url}: Tab stop ${i + 1} (${f.tag}.${f.cls} "${f.name.slice(0, 40)}") has no clay focus ring: ${f.outline}`).toBe(true);
          if (f.cls !== 'skip-link') {
            if (regions.at(-1) !== f.region) regions.push(f.region);
            if (last && f.region === 'main') expect(f.top, `${url}: Tab stop ${i + 1} "${f.name.slice(0, 40)}" jumps back up the page`).toBeGreaterThan(last.top - 60);
            last = f;
          }
        }
        expect(regions, `${url}: Tab order goes header, main, footer`).toEqual(['header', 'main', 'footer'].slice(0, regions.length));
      }
    });

    test('search: opens from the keyboard, results by arrow keys, count announced, focus kept and given back', async ({ page }) => {
      await page.goto(L.home);
      await tabTo(page, '#searchBtn');
      await page.keyboard.press('Enter');
      await expect(page.locator('#searchInput')).toBeFocused();
      await expect(page.locator('#searchModal')).toHaveAttribute('aria-modal', 'true');
      await page.keyboard.type('agent');
      await expect.poll(() => liveText(page, '#searchCount')).toMatch(L.count);
      const n = Number((await liveText(page, '#searchCount')).match(/\d+/)[0]);
      expect(await page.locator('.search-result-item').count()).toBe(n);
      // Arrow keys move the active result; screen readers follow aria-activedescendant
      const input = page.locator('#searchInput');
      await expect(input).toHaveAttribute('aria-activedescendant', 'searchResult0');
      await page.keyboard.press('ArrowDown');
      await expect(input).toHaveAttribute('aria-activedescendant', 'searchResult1');
      await expect(page.locator('#searchResult1')).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('#searchResult0')).toHaveAttribute('aria-selected', 'false');
      // Tab and Shift+Tab stay inside the palette
      for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        const f = await focused(page);
        expect(f?.inSearch, `after ${key} focus left the search palette: ${JSON.stringify(f)}`).toBe(true);
      }
      // Esc closes and gives focus back to the search button
      await page.keyboard.press('Escape');
      await expect(page.locator('#searchModal')).not.toHaveClass(/active/);
      await expect(page.locator('#searchBtn')).toBeFocused();
      // Ctrl+K opens it again; Enter opens the active result
      await page.keyboard.press('Control+k');
      await page.keyboard.type('agent');
      await expect.poll(() => liveText(page, '#searchCount')).toMatch(L.count);
      const href = await page.locator('#searchResult0').getAttribute('href');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(url => url.pathname === href || url.pathname + url.hash === href);
    });

    test('search: no results is announced', async ({ page }) => {
      await page.goto(L.home);
      await tabTo(page, '#searchBtn');
      await page.keyboard.press('Enter');
      await page.keyboard.type('xyzzyqq');
      await expect.poll(() => liveText(page, '#searchCount')).toBe(L.lang === 'zh' ? '没有找到结果' : 'No results');
      await expect(page.locator('#searchInput')).toHaveAttribute('aria-expanded', 'false');
    });

    test('code copy button: Tab, Enter and Space copy and say so', async ({ page }) => {
      await page.goto(L.post);
      await tabTo(page, '.copy-btn');
      const code = await page.evaluate(() => document.activeElement.closest('.code-block').querySelector('pre').textContent);
      await page.keyboard.press('Enter');
      await expect.poll(() => liveText(page, '.copy-status')).toBe(L.copied);
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);
      await expect.poll(() => liveText(page, '.copy-status'), { timeout: 4000 }).toBe('');
      await page.keyboard.press('Space');
      await expect.poll(() => liveText(page, '.copy-status')).toBe(L.copied);
    });

    test('section link: Enter copies the address and says so', async ({ page }) => {
      await page.goto(L.post);
      await tabTo(page, 'a.section-link');
      const hash = await page.evaluate(() => document.activeElement.getAttribute('href'));
      await page.keyboard.press('Enter');
      await expect.poll(() => liveText(page, '.section-link-status')).toBe(L.linkCopied);
      expect(decodeURIComponent(new URL(page.url()).hash)).toBe(hash);
      expect(decodeURIComponent(await page.evaluate(() => navigator.clipboard.readText())).endsWith(hash)).toBe(true);
    });

    test('figure viewer: Enter opens it, focus stays inside, Esc closes and focus returns', async ({ page }) => {
      await page.goto(L.post);
      await tabTo(page, 'a.figure-link');
      const opener = await focused(page);
      expect(opener.name).toMatch(L.figure);
      await page.keyboard.press('Enter');
      await expect(page.locator('dialog.lightbox')).toHaveJSProperty('open', true);
      await expect(page.locator('dialog.lightbox')).toHaveAttribute('aria-label', L.lang === 'zh' ? '图片查看' : 'Image viewer');
      expect(await focused(page)).toMatchObject({ inViewer: true, name: L.close });
      // Tab and Shift+Tab never reach the page behind the viewer (focus may pass through the browser's own UI)
      for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        const f = await focused(page);
        expect(f === null || f.inViewer, `after ${key} focus is on the page behind the viewer: ${JSON.stringify(f)}`).toBe(true);
      }
      await page.locator('dialog.lightbox .lightbox-close').focus();
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog.lightbox')).toHaveJSProperty('open', false);
      expect(await focused(page)).toMatchObject({ cls: 'figure-link', name: opener.name });
    });

    test('contents list: opens with Enter and its links jump to the section', async ({ page }) => {
      await page.goto(L.post);
      await tabTo(page, '.toc summary');
      await page.keyboard.press('Enter');
      await expect(page.locator('.toc details')).toHaveJSProperty('open', true);
      await page.keyboard.press('Tab');
      const href = await page.evaluate(() => document.activeElement.closest('.toc') && document.activeElement.getAttribute('href'));
      expect(href, 'Tab after the open contents summary goes to its first link').toMatch(/^#/);
      await page.keyboard.press('Enter');
      // the jump updates the address after the key event; a busy runner can read it a moment too early
      await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toBe(href);
      const top = await page.evaluate(h => document.getElementById(decodeURIComponent(h.slice(1))).getBoundingClientRect().top, href);
      expect(top).toBeLessThan(200);
      await page.keyboard.press('Shift+Tab'); // focus moved to the section: keyboard reading carries on from there
    });

    test('topic filter: Enter picks a topic, says how many posts, and the address follows', async ({ page }) => {
      await page.goto(L.home);
      await tabTo(page, `.topic-filter a[data-topic="claude-code"]`);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\?topic=claude-code$/);
      await expect(page.locator('.topic-filter a[data-topic="claude-code"]')).toHaveAttribute('aria-current', 'true');
      await expect.poll(() => liveText(page, '.topic-status')).toBe(L.topicStatus);
      expect(await page.locator('.post-card:visible').count()).toBe(6);
      await page.keyboard.press('Enter'); // again: back to all posts
      await expect(page.locator('.topic-filter a[data-topic=""]')).toHaveAttribute('aria-current', 'true');
    });

    test('language switch: Enter opens the other language at the section being read', async ({ page }) => {
      await page.goto(`${L.post}#${L.lang === 'zh' ? '2-传统rag' : '2-traditional-rag'}`);
      await page.waitForTimeout(100);
      // Shift+Tab from the section back up the page to the switch, keyboard only
      for (let i = 0; i < 80; i++) {
        await page.keyboard.press('Shift+Tab');
        if (await page.evaluate(() => !!document.activeElement?.matches('#langToggle a:not([aria-current])'))) break;
      }
      await expect(page.locator('#langToggle a:not([aria-current])')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`${L.other}#${encodeURIComponent(L.lang === 'zh' ? '2-traditional-rag' : '2-传统rag')}$`));
    });

    test('landmarks, one h1, headings in order, names in the page language', async ({ page }) => {
      for (const p of PAGES) {
        const url = L.lang === 'zh' ? '/zh' + (p === '/' ? '/' : p) : p;
        await page.goto(url);
        const r = await page.evaluate(() => {
          const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(h => h.offsetParent || h.closest('details')).map(h => +h.tagName[1]);
          const named = [...document.querySelectorAll('header.site-header a, header.site-header button, .copy-btn, a.section-link, a.figure-link, .toc summary')]
            .map(el => (el.getAttribute('aria-label') || el.textContent).replace(/\s+/g, ' ').trim()).filter(n => n && n !== 'Shiqi Mei');
          return {
            lang: document.documentElement.lang, banner: document.querySelectorAll('body > .container > header.site-header').length,
            main: document.querySelectorAll('main#main').length, footer: document.querySelectorAll('footer.site-footer').length,
            unnamedNavs: [...document.querySelectorAll('nav')].length > 1 ? [...document.querySelectorAll('nav')].filter(n => !n.getAttribute('aria-label')).length : 0,
            h1: levels.filter(l => l === 1).length, skips: levels.filter((l, i) => i && l > levels[i - 1] + 1).length, named,
          };
        });
        expect(r, url).toMatchObject({ lang: L.lang === 'zh' ? 'zh-CN' : 'en', banner: 1, main: 1, footer: 1, unnamedNavs: 0, h1: 1, skips: 0 });
        const cjk = /[一-鿿]/;
        for (const n of r.named) {
          if (n === 'English' || n === '中文') continue; // the language switch names each language in itself
          expect(L.lang === 'zh' ? cjk.test(n) : !cjk.test(n), `${url}: "${n}" should be in ${L.lang === 'zh' ? 'Chinese' : 'English'}`).toBe(true);
        }
      }
    });
  });
}
