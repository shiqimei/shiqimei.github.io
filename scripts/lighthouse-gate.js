// Mobile Lighthouse gate (BLO-11, BLO-45): every page in lighthouserc.json must reach the minScore of
// every category asserted there (performance; SEO since BLO-72), judged on the median score of its runs.
// SEO is not judged for SEO_NOT_JUDGED: 404.html says noindex and has no description on purpose.
//
//   node scripts/lighthouse-gate.js
//   LIGHTHOUSE_RC=<file> node scripts/lighthouse-gate.js   (another lhci config, e.g. the daily
//   check of every post, scripts/lighthouse-posts.js; same rules)
//
// Exit 1: a page is below a minScore. Exit 2: lhci itself failed (nothing to judge).
//
// lhci collects with the settings in lighthouserc.json (same server, URLs, Chrome flags, runs);
// this script decides instead of `lhci assert`, so that it can retest a page:
//   1. Warm-up: one run of every page that is thrown away. The first Lighthouse run on a fresh
//      runner is often slow (cold Chrome and disk), and a stalled main thread shows up as Total
//      Blocking Time multiplied by the 4x CPU slowdown: the home page dropped from 100 to 78.
//      Warming up the first page alone is not enough (BLO-66): the first run of a long Chinese post
//      in the job still stalled (zh rag 81-97 in 6 of 10 jobs after an English home warm-up, TBT up
//      to 740 ms, f859850 failed at 88) and scored like its later runs (97-99) once that page had
//      been loaded once. Reading the CJK font files beforehand did not help; a run of the page did.
//   2. numberOfRuns runs of every page.
//   3. A page whose median is below a minScore gets RETEST_RUNS more runs and is judged on the median
//      of all its runs. One stalled run cannot fail a page any more, but a real slowdown scores low
//      in every run and still fails.
// Each lhci collect starts its own server on a new port, so runs are grouped by path, as
// scripts/lighthouse-scores.js does (it prints the same medians afterwards).
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const LHCI = ['--yes', '@lhci/cli@0.16.1'];
const DIR = '.lighthouseci';
const RETEST_RUNS = 6;

const RC = process.env.LIGHTHOUSE_RC || 'lighthouserc.json';
const rc = JSON.parse(fs.readFileSync(RC, 'utf8')).ci;
const urls = rc.collect.url;
// { performance: 0.95, seo: 0.95 } from the "categories:<name>" assertions
const minScores = Object.fromEntries(
  Object.entries(rc.assert.assertions)
    .filter(([k]) => k.startsWith('categories:'))
    .map(([k, v]) => [k.slice('categories:'.length), v[1].minScore])
);
const SEO_NOT_JUDGED = ['/404.html'];
const judged = (page) => Object.keys(minScores).filter((c) => !(c === 'seo' && SEO_NOT_JUDGED.includes(page)));

function collect(args) {
  const r = spawnSync('npx', [...LHCI, 'collect', `--config=${RC}`, ...args], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`lhci collect ${args.join(' ')} failed (exit ${r.status})`);
    process.exit(2);
  }
}

const pathOf = (url) => new URL(url).pathname;

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// page -> one { performance, seo, ... } per run
function runsByPage() {
  const byPage = new Map(urls.map((u) => [pathOf(u), []]));
  for (const f of fs.readdirSync(DIR).filter((f) => /^lhr-.*\.json$/.test(f))) {
    const r = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    byPage.get(pathOf(r.requestedUrl))?.push(Object.fromEntries(Object.keys(minScores).map((c) => [c, r.categories[c]?.score ?? 0])));
  }
  return byPage;
}

// Categories of a page whose median is below their minScore (all of them when it has no runs)
function below(page, runs) {
  return judged(page).filter((c) => !runs.length || median(runs.map((r) => r[c])) < minScores[c]);
}

function failing() {
  return [...runsByPage()].filter(([page, runs]) => below(page, runs).length).map(([page]) => page);
}

const fmt = (scores) => scores.map((s) => Math.round(s * 100)).join(' / ');
const describe = (page, runs) =>
  judged(page).map((c) => `${c} ${Math.round(median(runs.map((r) => r[c])) * 100)} (${fmt(runs.map((r) => r[c]))})`).join(', ');
const needs = Object.entries(minScores).map(([c, s]) => `${c} ${s * 100}`).join(', ');

console.log(`Warm-up (not scored): one run of each of ${urls.length} pages`);
collect(['--numberOfRuns=1']);
collect([]); // without --additive this replaces the warm-up results

const retest = failing();
if (retest.length) {
  console.log(`\nBelow the threshold (${needs}) after ${rc.collect.numberOfRuns} runs, retesting ${RETEST_RUNS} more: ${retest.join(', ')}`);
  const before = runsByPage();
  for (const page of retest) console.log(`  ${page}: ${describe(page, before.get(page))}`);
  const retestUrls = urls.filter((u) => retest.includes(pathOf(u)));
  collect(['--additive', ...retestUrls.map((u) => `--url=${u}`), `--numberOfRuns=${RETEST_RUNS}`]);
}

let failed = 0;
console.log('');
for (const [page, runs] of runsByPage()) {
  const low = below(page, runs);
  if (low.length) failed++;
  const notJudged = Object.keys(minScores).filter((c) => !judged(page).includes(c));
  console.log(
    `${low.length ? 'FAIL' : 'pass'} ${page} medians of ${runs.length} runs: ${runs.length ? describe(page, runs) : 'none'}` +
      `${low.length ? ` — below the threshold: ${low.join(', ')}` : ''}${notJudged.length ? ` (${notJudged.join(', ')} not judged)` : ''}`
  );
}
if (failed) {
  console.log(`\n${failed} page(s) below the mobile Lighthouse threshold (${needs}).`);
  process.exit(1);
}
