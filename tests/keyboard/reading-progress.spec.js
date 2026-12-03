// Reading progress bar and back-to-top button on posts (BLO-63, js/section-link.js), English and Chinese:
// the bar follows the scroll through the article and only posts have it; the button shows after the first
// screen, sits beside the text on wide screens, on phones shows only on the way back up or at the end and never
// over a copy button or the contents list; it is a 44px button named in the page's language, reached by Tab with
// the clay ring, and Enter / Space / a click take the reader to the top with focus on the title. Reduced motion
// means no smooth scroll and no fade; nothing on the page shifts (CLS 0); print and the feeds leave both out.
// scripts/tests/keyboard.test.js breaks each part on purpose and checks these tests fail.
import { test, expect } from '@playwright/test';

const POST = 'rag-architectures-overview'; // long, with a contents list and code blocks
const LANGS = [
  { lang: 'en', post: `/posts/${POST}`, others: ['/', '/about.html', '/gists.html'], label: 'Back to top', feed: '/feed.xml' },
  { lang: 'zh', post: `/zh/posts/${POST}`, others: ['/zh/', '/zh/about.html', '/zh/gists.html'], label: '回到顶部', feed: '/zh/feed.xml' },
];
const CLAY = ['rgb(208, 112, 74)', 'rgb(217, 122, 82)']; // --clay, light and dark
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 900 };

const frames = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
async function scrollTo(page, y) {
  await page.evaluate(top => window.scrollTo(0, top), y);
  await frames(page);
}
// Where the end of the article reaches the bottom of the screen
const articleEnd = page => page.evaluate(() => document.querySelector('main article').getBoundingClientRect().bottom + scrollY - innerHeight);

const bar = page => page.evaluate(() => {
  const el = document.querySelector('.read-progress');
  if (!el) return null;
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const m = s.transform.match(/^matrix\(([^,]+),/);
  return { scale: s.transform === 'none' ? 1 : m ? Number(m[1]) : NaN, top: r.top, height: r.height, left: r.left,
    width: el.offsetWidth, colour: s.backgroundColor, hidden: el.getAttribute('aria-hidden'), position: s.position };
});

// The button as the reader sees it once its fade has ended
const button = page => page.evaluate(() => {
  const el = document.querySelector('.to-top');
  if (!el) return null;
  for (const a of el.getAnimations()) a.finish();
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const col = document.querySelector('main article').getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return {
    shown: s.visibility === 'visible' && s.opacity === '1' && r.bottom <= innerHeight && r.right <= innerWidth && r.top >= 0,
    tappable: hit === el || el.contains(hit),
    tag: el.tagName.toLowerCase(), type: el.type, name: el.getAttribute('aria-label'), width: r.width, height: r.height,
    left: r.left, right: r.right, top: r.top, bottom: r.bottom, colLeft: col.left, colRight: col.right,
    radii: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map(k => s[k]),
    transition: s.transitionDuration, inMain: !!el.closest('main'),
  };
});

// Copy buttons and contents-list entries the button would cover, with their tap area (the copy button's
// invisible 44px area reaches 7-13px past what is drawn)
const covered = page => page.evaluate(() => {
  const r = document.querySelector('.to-top').getBoundingClientRect();
  const M = 8;
  return [...document.querySelectorAll('.copy-btn, .toc summary, .toc a')].filter(el => {
    const b = el.getBoundingClientRect();
    return b.width && b.left - M < r.right && b.right + M > r.left && b.top - M < r.bottom && b.bottom + M > r.top;
  }).map(el => el.className || el.tagName);
});

for (const L of LANGS) {
  test.describe(`${L.lang}`, () => {
    test('reading progress: a clay bar at the top follows the article, only on posts', async ({ page }) => {
      await page.setViewportSize(PHONE);
      await page.goto(L.post);
      await frames(page);
      const b = await bar(page);
      expect(b, 'the post has no .read-progress bar').not.toBeNull();
      expect(b).toMatchObject({ top: 0, left: 0, height: 3, width: PHONE.width, hidden: 'true', position: 'fixed' });
      expect(CLAY, `bar colour ${b.colour}`).toContain(b.colour);
      expect(b.scale, 'the bar is empty at the top').toBe(0);
      const end = await articleEnd(page);
      expect(end, 'the post is long').toBeGreaterThan(PHONE.height * 5);
      let last = 0;
      for (const f of [0.1, 0.25, 0.5, 0.75, 0.9]) {
        await scrollTo(page, Math.round(end * f));
        const { scale } = await bar(page);
        expect(scale, `at ${f * 100}% of the article the bar shows ${scale}`).toBeCloseTo(f, 1);
        expect(scale).toBeGreaterThan(last);
        last = scale;
      }
      await scrollTo(page, end);
      expect((await bar(page)).scale, 'full at the end of the article').toBe(1);
      await scrollTo(page, end + 2000);
      expect((await bar(page)).scale, 'still full below the article').toBe(1);
      await scrollTo(page, Math.round(end / 2));
      expect((await bar(page)).scale, 'back up, the bar goes back').toBeCloseTo(0.5, 1);
      // The contents list opening makes the article longer: the bar follows without a scroll. Safari has no
      // scroll anchoring (Chrome's moves the scroll position, which would update the bar anyway), so turn it off
      await scrollTo(page, 0);
      await scrollTo(page, Math.round(end / 2));
      const before = (await bar(page)).scale;
      await page.evaluate(() => {
        document.documentElement.style.overflowAnchor = 'none';
        document.querySelector('.toc details').open = true;
      });
      await frames(page);
      await frames(page);
      const now = await page.evaluate(() => scrollY);
      const after = (await bar(page)).scale;
      expect(after, 'the bar did not change when the article grew').toBeLessThan(before);
      expect(after, 'the bar does not follow the open contents list').toBeCloseTo(now / await articleEnd(page), 2);
      // Dark mode: the dark clay
      await page.emulateMedia({ colorScheme: 'dark' });
      expect((await bar(page)).colour).toBe(CLAY[1]);
      // Not on other pages
      for (const url of L.others) {
        await page.goto(url);
        expect(await page.locator('.read-progress, .to-top').count(), `${url} has the bar or the button`).toBe(0);
      }
    });

    test('back to top: shows after the first screen beside the text and takes the reader to the top', async ({ page }) => {
      await page.setViewportSize(WIDE);
      await page.goto(L.post);
      await frames(page);
      let s = await button(page);
      expect(s, 'the post has no .to-top button').not.toBeNull();
      expect(s.shown, 'shown at the top of the page').toBe(false);
      await scrollTo(page, WIDE.height / 2);
      expect((await button(page)).shown, 'shown before the first screen is read').toBe(false);
      await scrollTo(page, WIDE.height * 2);
      s = await button(page);
      expect(s.shown, 'not shown after two screens').toBe(true);
      expect(s.tappable, 'something covers the button').toBe(true);
      expect(s).toMatchObject({ tag: 'button', type: 'button', name: L.label, inMain: true });
      expect(s.width).toBeGreaterThanOrEqual(44);
      expect(s.height).toBeGreaterThanOrEqual(44);
      expect(s.left, 'the button sits on the text column').toBeGreaterThanOrEqual(s.colRight + 8);
      // Rounded corners, but not a circle
      for (const r of s.radii) {
        const px = r.split(' ').map(parseFloat);
        expect(r.includes('%') || px.some(v => v >= s.width / 2), `corner radius ${r} makes a circle`).toBe(false);
        expect(px.some(v => v > 0), 'square corners').toBe(true);
      }
      expect(new Set(s.radii).size, 'corners all the same: the button should be drawn a little uneven').toBeGreaterThan(1);
      // Scrolling up keeps it on wide screens
      await scrollTo(page, WIDE.height * 1.6);
      expect((await button(page)).shown).toBe(true);
      await page.locator('.to-top').click();
      await expect.poll(() => page.evaluate(() => scrollY), { timeout: 5000 }).toBe(0);
      expect(await page.evaluate(() => document.activeElement?.matches('h1.post-title')), 'focus did not go to the title').toBe(true);
      await frames(page);
      expect((await button(page)).shown, 'still shown at the top').toBe(false);
    });

    test('back to top on phones: not over the text while reading, nor over copy buttons or the contents list', async ({ page }) => {
      test.setTimeout(60_000); // about 400 scroll positions
      await page.setViewportSize(PHONE);
      await page.goto(L.post);
      await page.evaluate(() => { document.querySelector('.toc details').open = true; });
      const end = await articleEnd(page);
      // Reading down: hidden
      for (let y = 0; y < PHONE.height * 3; y += 300) await scrollTo(page, y);
      expect((await button(page)).shown, 'shown while the reader scrolls down through the text').toBe(false);
      // Back up a little: shown, inside the screen, on the right
      await scrollTo(page, PHONE.height * 3 - 400);
      let s = await button(page);
      expect(s.shown, 'not shown when the reader scrolls back up').toBe(true);
      expect(s.tappable, 'something covers the button').toBe(true);
      expect(s.right).toBeLessThanOrEqual(PHONE.width - 8);
      expect(s.width).toBeGreaterThanOrEqual(44);
      expect(s.height).toBeGreaterThanOrEqual(44);
      // At rest it goes away again, so it does not stay on the text
      await page.waitForTimeout(3300);
      await frames(page);
      expect((await button(page)).shown, 'still shown 3 s after the reader stopped scrolling up').toBe(false);
      // Down again: hidden at once
      await scrollTo(page, PHONE.height * 3 - 600);
      await scrollTo(page, PHONE.height * 3);
      expect((await button(page)).shown, 'shown again when the reader scrolls down').toBe(false);
      // Scroll up through the whole article: when shown, it never covers a copy button or a contents entry,
      // and it does pass over some (otherwise this proves nothing)
      let shownSteps = 0, avoided = 0;
      for (let y = Math.round(end); y > PHONE.height; y -= 40) {
        await scrollTo(page, y);
        const [st, under] = await Promise.all([button(page), covered(page)]);
        if (st.shown) {
          shownSteps++;
          expect(under, `at ${y}px the button covers ${under.join(', ')}`).toEqual([]);
        } else if (under.length) avoided++;
      }
      expect(shownSteps, 'the button hardly showed on the way up').toBeGreaterThan(20);
      expect(avoided, 'no copy button or contents entry came under the button, so nothing was tested').toBeGreaterThan(0);
      // The end of the article: shown while reading down too
      await scrollTo(page, Math.round(end) - 50);
      await scrollTo(page, Math.round(end) + 300);
      expect((await button(page)).shown, 'not shown at the end of the article').toBe(true);
      // Tap: to the top
      await page.locator('.to-top').click();
      await expect.poll(() => page.evaluate(() => scrollY), { timeout: 5000 }).toBe(0);
    });

    test('back to top by keyboard: Tab reaches it with the clay ring, Enter and Space go to the top', async ({ page }) => {
      await page.setViewportSize(WIDE);
      await page.goto(L.post);
      for (const key of ['Enter', 'Space']) {
        // The last stop before it: the last link of "Reading on"
        await page.locator('main .read-next a').last().focus();
        await frames(page);
        await page.keyboard.press('Tab');
        const f = await page.evaluate(() => {
          const el = document.activeElement;
          for (const a of el.getAnimations()) a.finish();
          const s = getComputedStyle(el);
          return { cls: el.className, outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, visible: s.visibility === 'visible' && s.opacity === '1' };
        });
        expect(f.cls, 'Tab after "Reading on" did not reach the button').toContain('to-top');
        expect(f.visible, 'the focused button is not visible').toBe(true);
        expect(f.outline.startsWith('solid') && parseFloat(f.outline.split(' ')[1]) >= 2 && CLAY.some(c => f.outline.includes(c)),
          `no clay focus ring: ${f.outline}`).toBe(true);
        await page.keyboard.press(key);
        await expect.poll(() => page.evaluate(() => scrollY), { timeout: 5000 }).toBe(0);
        expect(await page.evaluate(() => document.activeElement?.matches('h1.post-title')), `${key}: focus did not go to the title`).toBe(true);
        // The next Tab goes on from the top of the article, not from the end of the page
        await page.keyboard.press('Tab');
        const top = await page.evaluate(() => document.activeElement.getBoundingClientRect().top + scrollY);
        expect(top, `${key}: Tab after going to the top`).toBeLessThan(WIDE.height);
      }
    });

    test('back to top with reduced motion: no smooth scroll and no fade', async ({ page }) => {
      await page.setViewportSize(WIDE);
      const jump = () => page.evaluate(async () => {
        window.scrollTo(0, innerHeight * 3);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        document.querySelector('.to-top').click();
        await new Promise(r => requestAnimationFrame(r));
        return scrollY;
      });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto(L.post);
      expect(await jump(), 'without reduced motion the scroll should be smooth').toBeGreaterThan(0);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(L.post);
      expect(await jump(), 'with reduced motion the jump should be instant').toBe(0);
      const t = await page.evaluate(() => getComputedStyle(document.querySelector('.to-top')).transitionDuration);
      expect(t.split(',').every(d => parseFloat(d) === 0), `the button still fades with reduced motion: ${t}`).toBe(true);
    });

    test('reading progress and back to top move nothing on the page (CLS 0)', async ({ page }) => {
      await page.setViewportSize(PHONE);
      await page.goto(L.post);
      await page.evaluate(() => {
        // iPhone Safari has no scroll anchoring, which in Chrome hides a shift above the screen (as in BLO-61's check-cls)
        document.documentElement.style.overflowAnchor = 'none';
        window.__shifts = [];
        new PerformanceObserver(list => {
          for (const e of list.getEntries()) window.__shifts.push({ value: e.value, sources: (e.sources || []).map(s => s.node?.className || s.node?.nodeName) });
        }).observe({ type: 'layout-shift', buffered: true });
      });
      const end = await articleEnd(page);
      for (let y = 0; y < end; y += 500) await scrollTo(page, y);
      // the end of the article and the page below it, where the button shows while reading down
      await scrollTo(page, Math.round(end) + 1);
      await scrollTo(page, Math.round(end) + 3000);
      expect((await button(page)).shown, 'not shown at the end').toBe(true);
      for (let y = Math.round(end); y > PHONE.height; y -= 700) await scrollTo(page, y);
      await page.locator('.to-top').click();
      await expect.poll(() => page.evaluate(() => scrollY), { timeout: 5000 }).toBe(0);
      await frames(page);
      const shifts = await page.evaluate(() => window.__shifts);
      expect(shifts, 'layout shifts').toEqual([]);
    });

    test('reading progress and back to top: not on paper, not in the feed', async ({ page, request }) => {
      await page.setViewportSize(WIDE);
      await page.goto(L.post);
      await scrollTo(page, WIDE.height * 2);
      expect((await button(page)).shown).toBe(true);
      await page.emulateMedia({ media: 'print' });
      const shown = await page.evaluate(() => ['.read-progress', '.to-top'].filter(sel => getComputedStyle(document.querySelector(sel)).display !== 'none'));
      expect(shown, 'printed').toEqual([]);
      const feed = await (await request.get(L.feed)).text();
      expect(feed).not.toMatch(/read-progress|to-top|回到顶部|Back to top/);
    });
  });
}
