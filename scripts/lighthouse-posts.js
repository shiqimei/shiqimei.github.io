// Daily mobile Lighthouse check of every post on the live site, English and Chinese (BLO-71).
// The push/PR gate (.github/workflows/lighthouse.yml) only tests a few pages; this one tests all
// posts listed in the live sitemap.xml, so a new post is included the day it goes up.
//
//   node scripts/lighthouse-posts.js rc <shard> <shards>      prints an lhci config for one shard
//   node scripts/lighthouse-posts.js report <dir> [--json <file>] [--summary <file>]
//
// rc: lighthouserc.json with the live post addresses of this shard instead of the local server,
// and all four categories (the push gate runs performance and SEO). Same Chrome flags, runs and threshold;
// it is run by scripts/lighthouse-gate.js (LIGHTHOUSE_RC=<file>), so the warm-up run of every page
// (BLO-66) and the retest of a page below the threshold (BLO-45) are the gate's own.
//
// report: reads every lhr-*.json under <dir> (all shards), groups runs by address and judges each
// page on its median run (the run with the median performance score), as the gate does:
// performance below the threshold, SEO (median of the runs) below its threshold (BLO-72) or a layout
// shift (CLS above 0) fails. Both thresholds come from lighthouserc.json's assertions. Accessibility and
// best practices are reported with the audits that cost points but do not fail. Writes a Markdown
// table (--summary, e.g. $GITHUB_STEP_SUMMARY) and every number as JSON (--json); exit 1 on a failure.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const SITE = 'https://shiqimei.github.io';
export const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];

// Post addresses (/posts/<slug>, /zh/posts/<slug>) from a sitemap, sorted.
export function postUrls(sitemapXml) {
  const urls = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  return [...new Set(urls.filter((u) => /^https?:\/\/[^/]+\/(zh\/)?posts\/[^/]+$/.test(u)))].sort();
}

export function shardOf(urls, shard, shards) {
  return urls.filter((_, i) => i % shards === shard - 1);
}

export function rcFor(baseRc, urls) {
  const rc = structuredClone(baseRc);
  delete rc.ci.collect.staticDistDir;
  rc.ci.collect.url = urls;
  rc.ci.collect.settings = { ...rc.ci.collect.settings, onlyCategories: CATEGORIES };
  rc.ci.upload = { target: 'filesystem', outputDir: '.lighthouseci/reports' };
  return rc;
}

function lhrFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...lhrFiles(p));
    else if (/^lhr-.*\.json$/.test(e.name)) out.push(p);
  }
  return out;
}

const pct = (s) => (s == null ? null : Math.round(s * 100));

// Points a metric costs the performance score: weight x (1 - its score), in score points.
function metricLosses(lhr) {
  const refs = lhr.categories.performance.auditRefs.filter((r) => r.weight > 0);
  const total = refs.reduce((n, r) => n + r.weight, 0);
  return refs
    .map((r) => {
      const a = lhr.audits[r.id];
      return { id: r.id, value: a.displayValue || '', points: Math.round((r.weight / total) * (1 - (a.score ?? 1)) * 1000) / 10 };
    })
    .filter((m) => m.points > 0)
    .sort((a, b) => b.points - a.points);
}

// Audits that suggest savings (Lighthouse insights / opportunities), largest first.
function savings(lhr) {
  const ids = new Set(lhr.categories.performance.auditRefs.map((r) => r.id));
  return Object.values(lhr.audits)
    .filter((a) => ids.has(a.id) && a.score != null && a.score < 1 && a.scoreDisplayMode !== 'informative' && a.metricSavings)
    .map((a) => ({ id: a.id, title: a.title, value: a.displayValue || '', ...a.metricSavings }))
    .filter((a) => (a.LCP || 0) + (a.FCP || 0) + (a.TBT || 0) + (a.CLS || 0) > 0)
    .sort((a, b) => (b.LCP || 0) + (b.TBT || 0) + (b.FCP || 0) - ((a.LCP || 0) + (a.TBT || 0) + (a.FCP || 0)));
}

// Audits of a category that did not pass (score < 1, weight > 0).
function failedAudits(lhr, cat) {
  const c = lhr.categories[cat];
  if (!c) return [];
  return c.auditRefs
    .filter((r) => r.weight > 0 && lhr.audits[r.id]?.score != null && lhr.audits[r.id].score < 1)
    .map((r) => ({ id: r.id, title: lhr.audits[r.id].title }));
}

function shiftedElements(lhr) {
  const items = lhr.audits['layout-shifts']?.details?.items || [];
  return items.map((i) => ({ selector: i.node?.selector || i.node?.snippet || '?', score: i.score }));
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Thresholds from an lhci config's assertions: { performance: 0.95, seo: 0.95 }
export function minScores(rc) {
  const a = rc.ci.assert.assertions;
  return { performance: a['categories:performance'][1].minScore, seo: a['categories:seo']?.[1].minScore };
}

// minSeo: SEO median below it fails (BLO-72); left out, SEO is only reported
export function judge(lhrs, minScore, minSeo) {
  const byUrl = new Map();
  for (const r of lhrs) {
    const u = new URL(r.requestedUrl);
    const key = SITE + u.pathname;
    if (!byUrl.has(key)) byUrl.set(key, []);
    byUrl.get(key).push(r);
  }
  const pages = [];
  for (const [url, runs] of [...byUrl].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sorted = [...runs].sort((a, b) => a.categories.performance.score - b.categories.performance.score);
    const mid = sorted[Math.floor((sorted.length - 1) / 2)]; // the median run (lower middle for an even count)
    const perfScores = runs.map((r) => r.categories.performance.score);
    const seoScores = runs.map((r) => r.categories.seo?.score).filter((x) => x != null);
    const cls = mid.audits['cumulative-layout-shift'].numericValue;
    const clsAll = runs.map((r) => r.audits['cumulative-layout-shift'].numericValue);
    const page = {
      url,
      lang: new URL(url).pathname.startsWith('/zh/') ? 'zh' : 'en',
      runs: runs.length,
      performance: pct(median(perfScores)),
      performanceRuns: perfScores.map(pct).sort((a, b) => a - b),
      accessibility: pct(mid.categories.accessibility?.score),
      bestPractices: pct(mid.categories['best-practices']?.score),
      seo: seoScores.length ? pct(median(seoScores)) : null,
      cls: Math.round(cls * 1000) / 1000,
      clsMax: Math.round(Math.max(...clsAll) * 1000) / 1000,
      lcpMs: Math.round(mid.audits['largest-contentful-paint'].numericValue),
      tbtMs: Math.round(mid.audits['total-blocking-time'].numericValue),
      fcpMs: Math.round(mid.audits['first-contentful-paint'].numericValue),
      metricLosses: metricLosses(mid),
      savings: savings(mid).slice(0, 3),
      layoutShifts: cls > 0 ? shiftedElements(mid) : [],
      failedAudits: Object.fromEntries(
        ['accessibility', 'best-practices', 'seo'].map((c) => [c, failedAudits(mid, c)]).filter(([, a]) => a.length)
      ),
      problems: [],
    };
    if (median(perfScores) < minScore) page.problems.push(`performance ${page.performance} < ${Math.round(minScore * 100)}`);
    if (minSeo != null && (!seoScores.length || median(seoScores) < minSeo)) page.problems.push(`SEO ${page.seo} < ${Math.round(minSeo * 100)}`);
    if (cls > 0) page.problems.push(`CLS ${page.cls}`);
    pages.push(page);
  }
  return pages;
}

const short = (u) => u.replace(SITE, '');
const seoRule = (minSeo, before, after = '') => (minSeo != null ? `${before}${Math.round(minSeo * 100)}${after}` : '');

function why(p) {
  const parts = p.metricLosses.slice(0, 3).map((m) => `${m.id.replace(/-/g, ' ')} ${m.value} (-${m.points})`);
  if (p.savings.length) parts.push('fix: ' + p.savings.map((s) => s.title).join('; '));
  if (p.layoutShifts.length) parts.push('shifted: ' + p.layoutShifts.map((s) => s.selector).join(', '));
  return parts.join(' · ');
}

export function markdown(pages, minScore, minSeo) {
  const failing = pages.filter((p) => p.problems.length);
  const byPerf = [...pages].sort((a, b) => a.performance - b.performance || b.lcpMs - a.lcpMs);
  const lines = [];
  lines.push(`## Mobile Lighthouse, every post (${pages.length} pages)`, '');
  lines.push(
    failing.length
      ? `**${failing.length} page(s) failed** (performance below ${Math.round(minScore * 100)}${seoRule(minSeo, ', SEO below ')} or CLS above 0):`
      : `All ${pages.length} pages pass: performance ${Math.round(minScore * 100)}+${seoRule(minSeo, ', SEO ', '+')} and CLS 0.`,
    ''
  );
  for (const p of failing) {
    // an SEO-only failure is explained by its audits, not by the performance metrics
    const perf = p.problems.some((x) => !x.startsWith('SEO ')) ? [why(p)] : [];
    const seo = p.problems.some((x) => x.startsWith('SEO ')) ? [`seo: ${(p.failedAudits.seo || []).map((a) => a.id).join(', ') || '?'}`] : [];
    lines.push(`- ${short(p.url)}: ${p.problems.join(', ')} — ${[...seo, ...perf].filter(Boolean).join(' · ')}`);
  }
  if (failing.length) lines.push('');
  lines.push('Lowest performance: ' + byPerf.slice(0, 5).map((p) => `${short(p.url)} ${p.performance} (${why(p) || 'no metric below 100'})`).join('; '), '');
  lines.push('| Page | Perf | A11y | Best pr. | SEO | CLS | LCP | TBT | Runs |', '|---|---|---|---|---|---|---|---|---|');
  for (const p of byPerf) {
    lines.push(
      `| ${p.problems.length ? '❌ ' : ''}${short(p.url)} | ${p.performance} | ${p.accessibility} | ${p.bestPractices} | ${p.seo} | ${p.cls} | ${(p.lcpMs / 1000).toFixed(2)} s | ${p.tbtMs} ms | ${p.performanceRuns.join(' ')} |`
    );
  }
  const audits = pages.filter((p) => Object.keys(p.failedAudits).length);
  if (audits.length) {
    lines.push('', `Audits that cost accessibility / best-practices / SEO points (${minSeo != null ? 'SEO fails below its threshold, the others are reported' : 'reported, do not fail'}):`, '');
    for (const p of audits) {
      lines.push(`- ${short(p.url)}: ` + Object.entries(p.failedAudits).map(([c, a]) => `${c}: ${a.map((x) => x.id).join(', ')}`).join(' · '));
    }
  }
  return lines.join('\n') + '\n';
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const baseRc = JSON.parse(fs.readFileSync('lighthouserc.json', 'utf8'));
  if (cmd === 'rc') {
    const [shard, shards] = args.map(Number);
    const res = await fetch(`${SITE}/sitemap.xml`);
    if (!res.ok) throw new Error(`sitemap.xml: HTTP ${res.status}`);
    const all = postUrls(await res.text());
    if (!all.length) throw new Error('no post addresses in the live sitemap.xml');
    const urls = shardOf(all, shard || 1, shards || 1);
    console.error(`Shard ${shard || 1}/${shards || 1}: ${urls.length} of ${all.length} post pages`);
    process.stdout.write(JSON.stringify(rcFor(baseRc, urls), null, 2) + '\n');
  } else if (cmd === 'report') {
    const dir = args[0];
    const opt = (n) => (args.indexOf(n) >= 0 ? args[args.indexOf(n) + 1] : null);
    const { performance: minScore, seo: minSeo } = minScores(baseRc);
    const pages = judge(lhrFiles(dir).map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))), minScore, minSeo);
    if (!pages.length) {
      console.error(`No Lighthouse results under ${dir}`);
      process.exit(2);
    }
    const md = markdown(pages, minScore, minSeo);
    console.log(md);
    if (opt('--summary')) fs.appendFileSync(opt('--summary'), md);
    if (opt('--json')) {
      fs.writeFileSync(
        opt('--json'),
        JSON.stringify({ site: SITE, checked: new Date().toISOString(), threshold: Math.round(minScore * 100), seoThreshold: minSeo != null ? Math.round(minSeo * 100) : null, pages }, null, 2) + '\n'
      );
    }
    if (pages.some((p) => p.problems.length)) process.exit(1);
  } else {
    console.error('usage: lighthouse-posts.js rc <shard> <shards> | report <dir> [--json <file>] [--summary <file>]');
    process.exit(2);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
