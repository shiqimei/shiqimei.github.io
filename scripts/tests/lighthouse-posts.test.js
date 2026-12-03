// scripts/lighthouse-posts.js (BLO-71): which addresses the daily check takes from the sitemap, the
// lhci config it hands the gate, and how it judges pages (median run; performance < 95, SEO < 95 (BLO-72)
// or CLS > 0 fails). Also scripts/lighthouse-gate.js's verdict on SEO, with a stand-in for lhci.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { postUrls, shardOf, rcFor, judge, markdown, minScores, CATEGORIES } from '../lighthouse-posts.js';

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
  assert.deepEqual(by['/posts/seo'].problems, [], 'without an SEO threshold, SEO is reported, not failed');
  assert.deepEqual(by['/posts/seo'].failedAudits.seo.map((a) => a.id), ['hreflang']);

  const md = markdown(pages, 0.95);
  assert.match(md, /\*\*2 page\(s\) failed\*\*/);
  assert.match(md, /\/zh\/posts\/slow: performance 94 < 95 — largest contentful paint/);
  assert.match(md, /\/posts\/jumps: CLS 0\.002 .*shifted: figure > img/);
  assert.match(md, /\/posts\/seo: seo: hreflang/);
});

// BLO-72: SEO below 95 fails too; the threshold is lighthouserc.json's, which the shards' config keeps
test('SEO below the threshold fails, judged on the median of the runs', () => {
  const base = JSON.parse(fs.readFileSync('lighthouserc.json', 'utf8'));
  assert.deepEqual(minScores(base), { performance: 0.95, seo: 0.95 });
  assert.deepEqual(minScores(rcFor(base, [`${S}/posts/a`])), minScores(base));
  const pages = judge(
    [
      lhr(`${S}/posts/seo`, 1, { seo: 0.92 }), lhr(`${S}/posts/seo`, 1, { seo: 0.92 }), lhr(`${S}/posts/seo`, 1),
      lhr(`${S}/posts/one-low`, 1, { seo: 0.92 }), lhr(`${S}/posts/one-low`, 1), lhr(`${S}/posts/one-low`, 1),
      lhr(`${S}/zh/posts/both`, 0.9, { seo: 0.92 }),
    ],
    0.95,
    0.95
  );
  const by = Object.fromEntries(pages.map((p) => [p.url.replace(S, ''), p]));
  assert.deepEqual(by['/posts/seo'].problems, ['SEO 92 < 95']);
  assert.deepEqual(by['/posts/one-low'].problems, []);
  assert.equal(by['/posts/one-low'].seo, 100);
  assert.deepEqual(by['/zh/posts/both'].problems, ['performance 90 < 95', 'SEO 92 < 95']);
  const md = markdown(pages, 0.95, 0.95);
  assert.match(md, /\*\*2 page\(s\) failed\*\* \(performance below 95, SEO below 95 or CLS above 0\)/);
  assert.match(md, /- \/posts\/seo: SEO 92 < 95 — seo: hreflang\n/);
  assert.match(md, /- \/zh\/posts\/both: performance 90 < 95, SEO 92 < 95 — seo: hreflang · largest contentful paint/);
  assert.match(markdown(pages.filter((p) => !p.problems.length), 0.95, 0.95), /All 1 pages pass: performance 95\+, SEO 95\+ and CLS 0\./);
});

// scripts/lighthouse-gate.js with a stand-in npx that writes lhr files with the given scores instead of running Lighthouse
const GATE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lighthouse-gate.js');
const FAKE_NPX = `#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
const opt = (n) => (args.find((a) => a.startsWith('--' + n + '=')) || '').split('=').slice(1).join('=');
const rc = JSON.parse(fs.readFileSync(opt('config'), 'utf8')).ci.collect;
const scores = JSON.parse(process.env.FAKE_SCORES);
fs.mkdirSync('.lighthouseci', { recursive: true });
if (!args.includes('--additive')) for (const f of fs.readdirSync('.lighthouseci')) fs.rmSync('.lighthouseci/' + f);
const urls = args.filter((a) => a.startsWith('--url=')).map((a) => a.slice(6));
const runs = Number(opt('numberOfRuns') || rc.numberOfRuns);
for (const u of urls.length ? urls : rc.url) for (let i = 0; i < runs; i++) {
  const s = scores[new URL(u).pathname];
  fs.writeFileSync('.lighthouseci/lhr-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json',
    JSON.stringify({ requestedUrl: u, categories: { performance: { score: s.performance }, seo: { score: s.seo } } }));
}
`;
function gate(scores) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lighthouse-gate-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.writeFileSync(path.join(dir, 'bin', 'npx'), FAKE_NPX, { mode: 0o755 });
    const rc = JSON.parse(fs.readFileSync('lighthouserc.json', 'utf8'));
    rc.ci.collect.url = Object.keys(scores).map((p) => `http://localhost${p}`);
    fs.writeFileSync(path.join(dir, 'rc.json'), JSON.stringify(rc));
    const run = spawnSync(process.execPath, [GATE], {
      cwd: dir,
      encoding: 'utf-8',
      env: { ...process.env, PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}`, LIGHTHOUSE_RC: 'rc.json', FAKE_SCORES: JSON.stringify(scores) },
    });
    return { status: run.status, out: run.stdout + run.stderr };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the gate fails a page with SEO 92, but not 404.html (noindex on purpose)', () => {
  const ok = gate({ '/index.html': { performance: 1, seo: 1 }, '/404.html': { performance: 1, seo: 0.54 } });
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /pass \/404\.html medians of 3 runs: performance 100 \(100 \/ 100 \/ 100\) \(seo not judged\)/);
  assert.match(ok.out, /pass \/index\.html medians of 3 runs: performance 100 .*, seo 100 /);
  const bad = gate({ '/index.html': { performance: 1, seo: 1 }, '/posts/a.html': { performance: 1, seo: 0.92 } });
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /FAIL \/posts\/a\.html medians of 9 runs: performance 100 .*, seo 92 .* — below the threshold: seo/);
  assert.match(bad.out, /1 page\(s\) below the mobile Lighthouse threshold \(performance 95, seo 95\)/);
  const slow = gate({ '/posts/a.html': { performance: 0.9, seo: 1 } });
  assert.equal(slow.status, 1, slow.out);
  assert.match(slow.out, /below the threshold: performance$/m);
});
