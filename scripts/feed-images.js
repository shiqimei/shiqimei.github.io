// PNG copies of the posts' SVG figures, for the RSS feeds only (BLO-41).
//
// The web pages keep showing the SVGs. Feed readers are another matter: several fetch article images through their
// own image proxy, which drops or does not convert SVG (Feedly, Inoreader), and an SVG without a background shows
// dark lines on a dark-mode reader's dark page. So in feed.xml and zh/feed.xml every /images/<path>.svg becomes
// /images/feed/<path>.png: the same figure drawn by Chrome at 1400px wide (2x the 700px column) on the site's paper
// colour (#faf7f0), so it reads the same in light and dark readers.
//
// The PNGs are committed; images/feed/manifest.json stores a hash of each SVG and of this script's drawing settings,
// so a normal build renders nothing and Chrome only starts when a figure changed.
//
//   node scripts/feed-images.js            render missing or stale PNGs, remove orphans (part of npm run build)
//   node scripts/feed-images.js --check    fail if any PNG is missing, stale or orphaned, without rendering (CI)
//   node scripts/feed-images.js --force    render every PNG again
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import UPNG from 'upng-js';
import { findChrome } from './browser.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'images/feed');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');
const ORIGIN = 'https://feed-images.invalid'; // requests to it are answered from the repo; anything else is refused
export const PAPER = '#faf7f0';
const CSS_WIDTH = 700; // the post column
const SCALE = 2; // 1400px PNG: sharp on a 2x screen at the column width

const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const FORCE = args.includes('--force');

// /images/a/b.svg -> /images/feed/a/b.png (the address used in the feeds)
export const feedImagePath = src => src.replace(/^\/images\/(.+)\.svg$/, '/images/feed/$1.png');

// Every SVG an article shows: <img src="/images/....svg"> or ![](/images/....svg) in the post sources
export function figureSvgs(root = ROOT) {
  const dir = path.join(root, 'src/posts');
  const srcs = new Set();
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort()) {
    const md = fs.readFileSync(path.join(dir, file), 'utf-8');
    for (const m of md.matchAll(/(?:\ssrc="|\]\()(\/images\/[^")\s]+\.svg)[")\s]/g)) srcs.add(m[1]);
  }
  return [...srcs].sort();
}

// Flat line art and diagrams: a 256-colour palette keeps them looking the same at a fraction of the size
const PALETTE_COLORS = 256;
function shrink(png) {
  const img = UPNG.decode(png);
  return Buffer.from(UPNG.encode(UPNG.toRGBA8(img), img.width, img.height, PALETTE_COLORS));
}

const page = src => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:${PAPER}}img{display:block;width:${CSS_WIDTH}px;height:auto}</style><img src="${src}">`;
const DESIGN = crypto.createHash('sha1').update(page.toString()).update(shrink.toString())
  .update(JSON.stringify({ PAPER, CSS_WIDTH, SCALE, PALETTE_COLORS })).digest('hex');
const hashOf = (src, root = ROOT) => crypto.createHash('sha1').update(DESIGN).update(fs.readFileSync(path.join(root, src))).digest('hex').slice(0, 16);

async function render(srcs) {
  const { default: puppeteer } = await import('puppeteer-core');
  const chrome = findChrome();
  if (!chrome) throw new Error('feed-images: Chrome not found (set CHROME_PATH)');
  const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox', '--disable-gpu', '--font-render-hinting=none'] });
  try {
    const tab = await browser.newPage();
    await tab.setViewport({ width: CSS_WIDTH, height: 400, deviceScaleFactor: SCALE });
    await tab.setRequestInterception(true);
    let html = '';
    tab.on('request', req => {
      const url = new URL(req.url());
      if (url.origin !== ORIGIN) return req.abort();
      if (url.pathname === '/') return req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      const file = path.join(ROOT, decodeURIComponent(url.pathname));
      if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return req.respond({ status: 404, body: '' });
      req.respond({ status: 200, contentType: 'image/svg+xml', body: fs.readFileSync(file) });
    });
    for (const src of srcs) {
      html = page(src);
      await tab.goto(`${ORIGIN}/`, { waitUntil: 'load' });
      const height = await tab.evaluate(() => {
        const img = document.querySelector('img');
        if (!img.complete || !img.naturalWidth) throw new Error('did not load');
        return img.getBoundingClientRect().height;
      }).catch(err => { throw new Error(`feed-images: ${src}: ${err.message}`); });
      const clip = { x: 0, y: 0, width: CSS_WIDTH, height: Math.round(height) };
      const shot = await tab.screenshot({ type: 'png', clip, captureBeyondViewport: true });
      const out = path.join(ROOT, feedImagePath(src));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, shrink(shot));
      console.log(`  ${feedImagePath(src)} (${CSS_WIDTH * SCALE}x${clip.height * SCALE}, ${Math.round(fs.statSync(out).size / 1024)} KB)`);
    }
  } finally {
    await browser.close();
  }
}

// Which PNGs are missing or older than their SVG, and which belong to no figure (also used by check-feeds.js)
export function feedImageStatus(root = ROOT, { force = false } = {}) {
  const outDir = path.join(root, 'images/feed');
  const manifestFile = path.join(outDir, 'manifest.json');
  const srcs = figureSvgs(root);
  const rel = src => path.relative(outDir, path.join(root, feedImagePath(src)));
  const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf-8')) : {};
  const wanted = Object.fromEntries(srcs.map(s => [rel(s), hashOf(s, root)]));
  const stale = srcs.filter(s => force || manifest[rel(s)] !== wanted[rel(s)] || !fs.existsSync(path.join(outDir, rel(s))));
  const onDisk = fs.existsSync(outDir)
    ? fs.readdirSync(outDir, { recursive: true }).filter(f => f !== 'manifest.json' && fs.statSync(path.join(outDir, f)).isFile())
    : [];
  const orphans = [...new Set([...Object.keys(manifest), ...onDisk])].filter(f => !(f in wanted));
  return { srcs, rel, wanted, stale, orphans };
}

async function main() {
  const started = Date.now();
  const { srcs, rel, wanted, stale, orphans } = feedImageStatus(ROOT, { force: FORCE });

  if (CHECK) {
    for (const s of stale) console.error(`feed-images: images/feed/${rel(s)} is missing or older than ${s}`);
    for (const f of orphans) console.error(`feed-images: images/feed/${f} belongs to no figure`);
    if (stale.length || orphans.length) {
      console.error('Run `node scripts/feed-images.js` and commit images/feed/.');
      process.exit(1);
    }
    console.log(`Feed images: ${srcs.length}/${srcs.length} up to date`);
    return;
  }

  for (const f of orphans) fs.rmSync(path.join(OUT_DIR, f), { force: true });
  if (stale.length) {
    console.log(`Rendering ${stale.length} feed image(s):`);
    await render(stale);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(wanted, null, 2) + '\n');
  console.log(`Feed images: ${srcs.length} figures, ${stale.length} rendered, ${orphans.length} removed (${Date.now() - started} ms)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err.message || err); process.exit(1); });
}
