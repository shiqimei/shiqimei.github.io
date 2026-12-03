// Share cards as the platforms actually fetch them (BLO-43): every address in the live sitemap, plus a home page
// topic address in each language, fetched with the user agent of each platform's card fetcher (Facebook, X,
// LinkedIn, Slack, Telegram, Discord). check-share checks the built files; this checks what GitHub Pages serves.
//
// For every address and user agent:
//   - 200 text/html straight away, no redirect (http:// → https:// is checked once: a single 301)
//   - the share tags end within the first 32 KB of the response (some fetchers read only the start)
//   - og:url is the address itself; og:image and og:url are absolute https addresses
// Every og:image (once each): 200 image/png straight away, under 5 MB (the strictest platform limit), and the
// PNG is 1200x630 as og:image:width/height say.
//
// Posts this push changed (BLO-55), checked first: with --since <commit> (the Deploy Pages workflow passes the commit
// main was at before the push) every post whose source, built pages, share cards or figures changed since then, or
// the posts named with --posts a,b. For each one, in both languages:
//   - the page is 200 and byte for byte the file in this commit (GitHub Pages serves the committed files unchanged),
//     so an old version or a 404 fails; og:title and <title> are the front matter title / title_zh
//   - its og:image is 200, an image, and the committed file
//   - feed.xml / zh/feed.xml have its item, identical to the committed one (a new post is listed, an edit is live)
//   - sitemap.xml lists the address
// GitHub Pages can serve the previous version for a while after a deploy, so the whole set is retried every
// --interval seconds (20) for up to --wait seconds (600). Only what still fails then is reported, and the run fails.
// A push that changed no post skips this part; the crawl below always runs.
//
// Run after a deploy (the Deploy Pages workflow does) or by hand:
//   node scripts/check-share-live.js [base-url] [--since <commit> | --posts a,b] [--wait s] [--interval s] [--posts-only]
// Needs network and git (for --since); no npm packages.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://shiqimei.github.io';
const opts = { wait: 600, interval: 20 };
const positional = [];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--since') opts.since = process.argv[++i] || '';
  else if (a === '--posts') opts.posts = (process.argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
  else if (a === '--wait') opts.wait = Number(process.argv[++i]);
  else if (a === '--interval') opts.interval = Number(process.argv[++i]);
  else if (a === '--posts-only') opts.postsOnly = true;
  else if (a.startsWith('--')) { console.error(`unknown option ${a}`); process.exit(2); }
  else positional.push(a);
}
const BASE = (positional[0] || 'https://shiqimei.github.io').replace(/\/$/, '');
const AGENTS = {
  Facebook: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  X: 'Twitterbot/1.0',
  LinkedIn: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
  Slack: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  Telegram: 'TelegramBot (like TwitterBot)',
  Discord: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
};
const HEAD_BYTES = 32 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const errors = [];
const fail = (where, msg) => errors.push(`${where}: ${msg}`);

// fetch without following redirects; retry network errors and 5xx (Pages' CDN right after a deploy)
async function get(url, ua) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': ua }, redirect: 'manual', signal: AbortSignal.timeout(30000) });
      if (res.status >= 500 && attempt < 4) throw new Error(`HTTP ${res.status}`);
      return { res, body: Buffer.from(await res.arrayBuffer()) };
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise(r => setTimeout(r, attempt * 2000));
    }
  }
}

const attr = (tag, name) => (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];
function shareTags(body) {
  const html = body.toString('utf-8');
  const tags = {};
  let end = 0;
  for (const m of html.matchAll(/<meta\b[^>]*>/g)) {
    const key = attr(m[0], 'property') || attr(m[0], 'name');
    if (!key || !/^(description|og:|twitter:|article:)/.test(key)) continue;
    (tags[key] ||= []).push((attr(m[0], 'content') || '').replace(/&amp;/g, '&'));
    end = Buffer.byteLength(html.slice(0, m.index + m[0].length));
  }
  return { tags, end };
}

// ---- Posts this push changed (BLO-55) ----
const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const postExists = slug => fs.existsSync(path.join(REPO, 'src/posts', `${slug}.md`));

// Posts whose source, built pages, share cards or figures changed between `since` and this checkout
function changedPosts(since) {
  let from = since;
  const known = from && !/^0+$/.test(from) && (() => { try { git('cat-file', '-e', `${from}^{commit}`); return true; } catch { return false; } })();
  if (!known) {
    // a new branch, a force push past a commit this clone lacks: compare with the parent instead
    from = 'HEAD~1';
    console.log(`--since ${since || '(empty)'} is not a commit here; comparing with the previous commit instead`);
  }
  const slugs = new Set(), removed = new Set();
  for (const file of git('diff', '--name-only', '--no-renames', from, 'HEAD').split('\n')) {
    const m = file.match(/^src\/posts\/([^/]+)\.md$/) || file.match(/^(?:zh\/)?posts\/([^/]+)\.html$/) ||
      file.match(/^images\/og\/(?:zh\/)?([^/]+)\.png$/) || file.match(/^images\/(?!og\/|feed\/)([^/]+)\//);
    if (!m) continue;
    if (postExists(m[1])) slugs.add(m[1]);
    else if (/^src\/posts\//.test(file)) removed.add(m[1]);
  }
  if (removed.size) console.log(`Removed posts, not checked: ${[...removed].join(', ')}`);
  return { from, slugs: [...slugs].sort() };
}

function frontMatterTitles(slug) {
  const src = fs.readFileSync(path.join(REPO, 'src/posts', `${slug}.md`), 'utf-8');
  const fm = (src.match(/^---\n([\s\S]*?)\n---/) || [])[1] || '';
  const field = name => {
    const v = (fm.match(new RegExp(`^${name}:[ \\t]*(.*)$`, 'm')) || [])[1];
    if (v === undefined || v === '') return '';
    if (v.startsWith('"')) return JSON.parse(v);
    if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
    return v.trim();
  };
  const en = field('title');
  return { en, zh: field('title_zh') || en };
}

const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const feedItem = (xml, link) => [...xml.matchAll(/<item>[\s\S]*?<\/item>/g)].map(m => m[0]).find(item => item.includes(`<link>${link}</link>`));
const UA = 'shiqimei.github.io deploy check (BLO-55)';

// One pass over every changed post; returns [{ post, item, ok, detail }]
async function checkPosts(slugs) {
  const results = [];
  const record = (post, item, problem) => results.push({ post, item, ok: !problem, detail: problem || '' });
  const shared = {};
  for (const file of ['feed.xml', 'zh/feed.xml', 'sitemap.xml']) {
    try {
      const { res, body } = await get(`${BASE}/${file}`, UA);
      shared[file] = res.status === 200 ? body.toString('utf-8') : new Error(`HTTP ${res.status}`);
    } catch (e) { shared[file] = e; }
  }
  for (const slug of slugs) {
    const titles = frontMatterTitles(slug);
    for (const lang of ['en', 'zh']) {
      const p = `${lang === 'zh' ? '/zh' : ''}/posts/${slug}`;
      const local = fs.readFileSync(path.join(REPO, `${p.slice(1)}.html`));
      const html = local.toString('utf-8');

      // the page
      let pageOk = false;
      try {
        const { res, body } = await get(`${BASE}${p}`, UA);
        if (res.status !== 200) record(p, 'page', `HTTP ${res.status}${res.headers.get('location') ? ` → ${res.headers.get('location')}` : ''}, expected 200`);
        else if (!body.equals(local)) {
          const served = decode((body.toString('utf-8').match(/<title>([^<]*)<\/title>/) || [])[1] || '(no <title>)');
          record(p, 'page', `200 but not the version in this commit (served <title> "${served}", Last-Modified ${res.headers.get('last-modified')}): an old version is still served`);
        } else { record(p, 'page'); pageOk = true; }
      } catch (e) { record(p, 'page', `fetch failed: ${e.message}`); }

      // the title, from the committed page (= the served one once it is current) against the front matter
      const want = titles[lang];
      const ogTitle = decode((html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1] || '');
      const docTitle = decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
      if (ogTitle !== want || docTitle !== `${want} - Shiqi Mei`) record(p, 'title', `og:title "${ogTitle}", <title> "${docTitle}"; front matter ${lang === 'zh' ? 'title_zh' : 'title'} is "${want}"`);
      else if (pageOk) record(p, 'title');
      else record(p, 'title', 'page not current yet');

      // its share card
      const image = (html.match(/<meta property="og:image" content="([^"]*)"/) || [])[1];
      if (!image) record(p, 'og:image', 'the page has no og:image');
      else {
        try {
          const { res, body } = await get(image.replace(SITE, BASE), UA);
          const type = res.headers.get('content-type') || '';
          const localImage = image.startsWith(`${SITE}/`) ? path.join(REPO, decodeURI(image.slice(SITE.length + 1))) : null;
          if (res.status !== 200) record(p, 'og:image', `${image}: HTTP ${res.status}, expected 200`);
          else if (!/^image\//.test(type)) record(p, 'og:image', `${image}: Content-Type ${type}, not an image`);
          else if (localImage && fs.existsSync(localImage) && !body.equals(fs.readFileSync(localImage))) record(p, 'og:image', `${image}: not the card in this commit (old card still served)`);
          else record(p, 'og:image');
        } catch (e) { record(p, 'og:image', `${image}: fetch failed: ${e.message}`); }
      }

      // its feed item
      const feed = lang === 'zh' ? 'zh/feed.xml' : 'feed.xml';
      const live = shared[feed];
      const committed = feedItem(fs.readFileSync(path.join(REPO, feed), 'utf-8'), `${SITE}${p}`);
      if (!committed) record(p, `/${feed}`, `the committed /${feed} has no item for ${SITE}${p}`);
      else if (live instanceof Error) record(p, `/${feed}`, `fetch failed: ${live.message}`);
      else {
        const item = feedItem(live, `${SITE}${p}`);
        if (!item) record(p, `/${feed}`, `no item links to ${SITE}${p} (the new post is not in the live feed yet)`);
        else if (item !== committed) record(p, `/${feed}`, `the item is not the one in this commit (the feed still has the old version)`);
        else record(p, `/${feed}`);
      }

      // the sitemap
      const map = shared['sitemap.xml'];
      if (map instanceof Error) record(p, '/sitemap.xml', `fetch failed: ${map.message}`);
      else if (!map.includes(`<loc>${SITE}${p}</loc>`)) record(p, '/sitemap.xml', `no <loc>${SITE}${p}</loc>`);
      else record(p, '/sitemap.xml');
    }
  }
  return results;
}

let postsFailed = false;
if (opts.posts || opts.since !== undefined) {
  let slugs;
  if (opts.posts) {
    slugs = opts.posts;
    for (const s of slugs) if (!postExists(s)) { console.error(`--posts: no src/posts/${s}.md`); process.exit(2); }
  } else {
    const changed = opts.since ? changedPosts(opts.since) : { from: '', slugs: [] };
    slugs = changed.slugs;
    if (!opts.since) console.log('No --since commit (a manual run): no post to check for freshness');
    else console.log(`Posts changed in ${changed.from.slice(0, 12)}..${git('rev-parse', '--short=12', 'HEAD')}: ${slugs.length ? slugs.join(', ') : 'none'}`);
  }
  if (slugs.length) {
    const started = Date.now();
    const deadline = started + opts.wait * 1000;
    for (let round = 1; ; round++) {
      const results = await checkPosts(slugs);
      const bad = results.filter(r => !r.ok);
      const secs = Math.round((Date.now() - started) / 1000);
      if (!bad.length || Date.now() + opts.interval * 1000 > deadline) {
        console.log(`\nChanged posts live (${slugs.length} post(s), round ${round}, ${secs}s after the start):`);
        for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.post}  ${r.item}${r.ok ? '' : `: ${r.detail}`}`);
        if (bad.length) {
          postsFailed = true;
          console.error(`\n${bad.length} check(s) still failing after ${secs}s (${round} rounds, limit ${opts.wait}s):`);
          for (const r of bad) console.error(`${r.post} ${r.item}: ${r.detail}`);
        } else console.log('Changed posts: all live and current');
        break;
      }
      console.log(`Round ${round} (${secs}s): ${bad.length} of ${results.length} not current yet, e.g. ${bad[0].post} ${bad[0].item}: ${bad[0].detail}; retrying in ${opts.interval}s`);
      await new Promise(r => setTimeout(r, opts.interval * 1000));
    }
  } else console.log('No post changed: only the share card crawl runs');
}
if (opts.postsOnly) process.exit(postsFailed ? 1 : 0);

// ---- Every address as the platforms fetch it (BLO-43) ----
const { res: mapRes, body: mapBody } = await get(`${BASE}/sitemap.xml`, AGENTS.Facebook);
if (mapRes.status !== 200) { console.error(`sitemap.xml: HTTP ${mapRes.status}`); process.exit(1); }
const addresses = [...mapBody.toString('utf-8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim().replace('https://shiqimei.github.io', BASE));
// The home page's topic addresses are the same file (GitHub Pages ignores the query), so they share the home card
const topicPages = [`${BASE}/?topic=startup`, `${BASE}/zh/?topic=engineering`];

const images = new Map(); // og:image -> declared size
let fetches = 0;
for (const url of [...addresses, ...topicPages]) {
  const canonical = url.replace(/\?.*$/, '');
  await Promise.all(Object.entries(AGENTS).map(async ([platform, ua]) => {
    const where = `${url.replace(BASE, '') || '/'} [${platform}]`;
    let res, body;
    try { ({ res, body } = await get(url, ua)); fetches++; } catch (e) { fail(where, `fetch failed: ${e.message}`); return; }
    if (res.status !== 200) { fail(where, `HTTP ${res.status}${res.headers.get('location') ? ` → ${res.headers.get('location')}` : ''}, expected 200 with no redirect`); return; }
    if (!/^text\/html\b/.test(res.headers.get('content-type') || '')) fail(where, `Content-Type ${res.headers.get('content-type')}`);
    const { tags, end } = shareTags(body);
    if (end > HEAD_BYTES) fail(where, `share tags end at byte ${end}, past the first ${HEAD_BYTES / 1024} KB`);
    const ogUrl = (tags['og:url'] || [])[0];
    const image = (tags['og:image'] || [])[0];
    if (!ogUrl || !ogUrl.startsWith('https://')) fail(where, `og:url ${ogUrl} is not an absolute https address`);
    else if (ogUrl.replace('https://shiqimei.github.io', BASE) !== canonical) fail(where, `og:url ${ogUrl} is not this address`);
    if (!image || !image.startsWith('https://')) fail(where, `og:image ${image} is not an absolute https address`);
    else images.set(image.replace('https://shiqimei.github.io', BASE), [(tags['og:image:width'] || [])[0], (tags['og:image:height'] || [])[0], where]);
  }));
}

for (const [image, [w, h, where]] of images) {
  let res, body;
  try { ({ res, body } = await get(image, AGENTS.Facebook)); fetches++; } catch (e) { fail(image, `fetch failed: ${e.message} (from ${where})`); continue; }
  if (res.status !== 200) { fail(image, `HTTP ${res.status}, expected 200 with no redirect (from ${where})`); continue; }
  if (res.headers.get('content-type') !== 'image/png') fail(image, `Content-Type ${res.headers.get('content-type')}, expected image/png`);
  if (body.length > MAX_IMAGE_BYTES) fail(image, `${body.length} bytes, over 5 MB`);
  const png = body.length > 24 && body.toString('latin1', 1, 4) === 'PNG';
  const size = png ? `${body.readUInt32BE(16)}x${body.readUInt32BE(20)}` : 'not a PNG';
  if (size !== `${w}x${h}`) fail(image, `is ${size}, the page says ${w}x${h}`);
}

// http:// goes to https:// in one step
{
  const { res } = await get(`${BASE.replace(/^https:/, 'http:')}/`, AGENTS.Facebook);
  const loc = res.headers.get('location');
  if (BASE.startsWith('https:') && (res.status !== 301 || loc !== `${BASE}/`)) fail('http://', `HTTP ${res.status} → ${loc}, expected one 301 to ${BASE}/`);
}

for (const e of errors) console.error(e);
console.log(`\nLive share cards: ${addresses.length + topicPages.length} addresses x ${Object.keys(AGENTS).length} fetchers, ${images.size} images, ${fetches} fetches: ${errors.length ? `${errors.length} problem(s)` : 'all OK'}`);
if (postsFailed) console.error('\nChanged posts: not all live and current (see above)');
if (errors.length || postsFailed) process.exit(1);
