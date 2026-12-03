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
// Run after a deploy (the Deploy Pages workflow does) or by hand: node scripts/check-share-live.js [base-url]
// Needs network; no npm packages.
const BASE = (process.argv[2] || 'https://shiqimei.github.io').replace(/\/$/, '');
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
if (errors.length) process.exit(1);
