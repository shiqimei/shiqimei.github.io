// Prints the Lighthouse results the Lighthouse workflow collected (.lighthouseci/lhr-*.json).
//
//   node scripts/lighthouse-scores.js [dir]
//
// For each tested page, one fixed line that outside checks read from the run log (BLO-30):
//   LH_SCORE performance=<0-100> url=https://shiqimei.github.io/<path>
// The score is the median of the page's runs, the value lighthouserc.json asserts on
// (aggregationMethod "median"). The local test address is printed as the live address
// (/index.html -> /, /zh/index.html -> /zh/). Then one line per run with SEO (BLO-72), LCP, TBT and CLS.
import fs from 'fs';
import path from 'path';

const SITE = 'https://shiqimei.github.io';
const dir = process.argv[2] || '.lighthouseci';
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^lhr-.*\.json$/.test(f)) : [];
if (!files.length) {
  console.log(`No Lighthouse results in ${dir}`);
  process.exit(0);
}

const byPage = new Map();
for (const f of files) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  // requestedUrl, not finalDisplayedUrl: it is what lhci groups runs by.
  const page = new URL(r.requestedUrl || r.finalDisplayedUrl).pathname.replace(/(^|\/)index\.html$/, '$1');
  if (!byPage.has(page)) byPage.set(page, []);
  byPage.get(page).push(r);
}

const pages = [...byPage.keys()].sort();
const runLines = [];
for (const page of pages) {
  const runs = byPage.get(page);
  const scores = runs.map((r) => r.categories.performance.score * 100).sort((a, b) => a - b);
  // Same median lhci's assert uses: middle value, mean of the two middle ones for an even count.
  const mid = Math.floor(scores.length / 2);
  const median = scores.length % 2 ? scores[mid] : (scores[mid - 1] + scores[mid]) / 2;
  console.log(`LH_SCORE performance=${Math.round(median)} url=${SITE}${page}`);
  for (const r of runs) {
    const a = r.audits;
    runLines.push(
      `${page} ${Math.round(r.categories.performance.score * 100)}${r.categories.seo ? ` SEO ${Math.round(r.categories.seo.score * 100)}` : ''} LCP ${Math.round(a['largest-contentful-paint'].numericValue)}` +
        ` TBT ${Math.round(a['total-blocking-time'].numericValue)} CLS ${a['cumulative-layout-shift'].numericValue.toFixed(3)}`
    );
  }
}
console.log('');
for (const line of runLines.sort()) console.log(line);
