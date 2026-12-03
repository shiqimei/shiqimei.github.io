// scripts/lighthouse-posts.js (BLO-71): which addresses the daily check takes from the sitemap, the
// lhci config it hands the gate, and how it judges pages (median run; performance < 95 or CLS > 0 fails).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { postUrls, shardOf, rcFor, judge, markdown, CATEGORIES } from '../lighthouse-posts.js';

const S = 'https://shiqimei.github.io';

test('post addresses come from the sitemap, both languages, nothing else', () => {
  const xml = ['/', '/zh/', '/about.html', '/posts/b', '/zh/posts/b', '/posts/a', '/posts/a', '/zh/posts/a']
    .map((p) => `<url><loc>${S}${p}</loc><xhtml:link href="${S}/posts/x"/></url>`)
    .join('');
  assert.deepEqual(postUrls(xml), [`${S}/posts/a`, `${S}/posts/b`, `${S}/zh/posts/a`, `${S}/zh/posts/b`]);
  const sitemap = fs.readFileSync('sitemap.xml', 'utf8');
  const all = postUrls(sitemap);
  const zh = fs.readdirSync('zh/posts').filter((f) => f.endsWith('.html')).length;
  assert.equal(all.filter((u) => u.includes('/zh/')).length, zh, 'every Chinese post');
  assert.ok(all.length >= 2 * zh);
});

test('shards cover every page exactly once', () => {
  const urls = Array.from({ length: 54 }, (_, i) => `${S}/posts/p${i}`);
  const parts = [1, 2, 3, 4, 5, 6].map((s) => shardOf(urls, s, 6));
  assert.deepEqual(parts.flat().sort(), [...urls].sort());
  assert.ok(parts.every((p) => p.length === 9));
});

test('the config keeps lighthouserc.json settings, live addresses, all four categories', () => {
  const base = JSON.parse(fs.readFileSync('lighthouserc.json', 'utf8'));
  const rc = rcFor(base, [`${S}/posts/a`]);
  assert.equal(rc.ci.collect.staticDistDir, undefined);
  assert.deepEqual(rc.ci.collect.url, [`${S}/posts/a`]);
  assert.deepEqual(rc.ci.collect.settings.onlyCategories, CATEGORIES);
  assert.equal(rc.ci.collect.settings.chromeFlags, base.ci.collect.settings.chromeFlags);
  assert.equal(rc.ci.collect.numberOfRuns, base.ci.collect.numberOfRuns);
  assert.deepEqual(rc.ci.assert, base.ci.assert);
  assert.equal(base.ci.collect.staticDistDir, '.', 'the gate config itself is not changed');
});

function lhr(url, perf, { cls = 0, lcp = 900, seo = 1 } = {}) {
  const metric = (id, score, value, weight) => [id, { id, score, numericValue: value, displayValue: `${value}`, weight }];
  const metrics = [
    metric('first-contentful-paint', 1, 800, 10),
    metric('speed-index', 1, 900, 10),
    metric('largest-contentful-paint', perf, lcp, 25),
    metric('total-blocking-time', 1, 0, 30),
    metric('cumulative-layout-shift', cls ? 0.9 : 1, cls, 25),
  ];
  const audits = Object.fromEntries(metrics.map(([id, a]) => [id, a]));
  audits.hreflang = { id: 'hreflang', score: seo, title: 'Document has a valid hreflang' };
  audits['layout-shifts'] = { details: { items: cls ? [{ node: { selector: 'figure > img' }, score: cls }] : [] } };
  return {
    requestedUrl: url,
    categories: {
      performance: { score: perf, auditRefs: metrics.map(([id, a]) => ({ id, weight: a.weight })) },
      accessibility: { score: 1, auditRefs: [] },
      'best-practices': { score: 1, auditRefs: [] },
      seo: { score: seo, auditRefs: [{ id: 'hreflang', weight: 1 }] },
    },
    audits,
  };
}

test('judged on the median run: one slow run passes, a slow page fails, a layout shift in the median run fails', () => {
  const pages = judge(
    [
      lhr(`${S}/posts/ok`, 1), lhr(`${S}/posts/ok`, 0.7), lhr(`${S}/posts/ok`, 0.99),
      lhr(`${S}/zh/posts/slow`, 0.93, { lcp: 2600 }), lhr(`${S}/zh/posts/slow`, 0.94, { lcp: 2500 }), lhr(`${S}/zh/posts/slow`, 0.99),
      lhr(`${S}/posts/jumps`, 1, { cls: 0.002 }), lhr(`${S}/posts/jumps`, 1, { cls: 0.002 }), lhr(`${S}/posts/jumps`, 1),
      lhr(`${S}/posts/seo`, 1, { seo: 0.92 }),
    ],
    0.95
  );
  const by = Object.fromEntries(pages.map((p) => [p.url.replace(S, ''), p]));
  assert.deepEqual(by['/posts/ok'].problems, []);
  assert.equal(by['/posts/ok'].performance, 99);
  assert.deepEqual(by['/zh/posts/slow'].problems, ['performance 94 < 95']);
  assert.equal(by['/zh/posts/slow'].lang, 'zh');
  assert.equal(by['/zh/posts/slow'].metricLosses[0].id, 'largest-contentful-paint');
  assert.deepEqual(by['/posts/jumps'].problems, ['CLS 0.002']);
  assert.equal(by['/posts/jumps'].layoutShifts[0].selector, 'figure > img');
  assert.deepEqual(by['/posts/seo'].problems, [], 'SEO is reported, not failed');
  assert.deepEqual(by['/posts/seo'].failedAudits.seo.map((a) => a.id), ['hreflang']);

  const md = markdown(pages, 0.95);
  assert.match(md, /\*\*2 page\(s\) failed\*\*/);
  assert.match(md, /\/zh\/posts\/slow: performance 94 < 95 — largest contentful paint/);
  assert.match(md, /\/posts\/jumps: CLS 0\.002 .*shifted: figure > img/);
  assert.match(md, /\/posts\/seo: seo: hreflang/);
});
