// Security metas for every served page (BLO-37). GitHub Pages cannot send response headers, so each page carries
// its Content-Security-Policy and referrer policy as <meta> tags, written right after <meta charset> (a CSP meta
// only covers what comes after it). The policy is worked out from the page itself:
//   - scripts: same-origin files plus the sha256 of each inline <script> on that page (never 'unsafe-inline')
//   - styles: same-origin files, the sha256 of each inline <style>, and of each style="" value ('unsafe-hashes';
//     Shiki writes code colours as style attributes, a few posts size images with one)
//   - images same-origin and data: (the CSS wavy underline), fonts and fetch() same-origin, video/audio same-origin
//     on pages that have one, nothing else
// Links that open a new tab (target="_blank") get rel="noopener".
// `npm run build` runs secureSite() last, so new posts need nothing by hand; check-csp.js recomputes the
// policy from each committed page and fails when it differs.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

// Folders that are sources or tools, not served pages (as in check-share.js)
const NOT_SITE = new Set(['node_modules', 'src', 'templates', 'scripts', '.git', '.github', '.lighthouseci']);
// Search Console verification file: Google compares its content, leave it alone
export const isVerificationFile = file => /^google[0-9a-f]+\.html$/.test(path.basename(file));

export function sitePages(root, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!NOT_SITE.has(e.name)) out.push(...sitePages(root, r)); }
    else if (e.name.endsWith('.html') && !isVerificationFile(r)) out.push(r);
  }
  return out.sort();
}

export const REFERRER_POLICY = 'strict-origin-when-cross-origin';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] !== '#' ? (ENTITIES[e.toLowerCase()] ?? m)
  : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));

// Start tags, with quoted attribute values that may contain '>' (alt text such as "A -> B")
const TAG = /<([a-zA-Z][^\s/>]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>/g;
export function attrs(attrText) {
  const out = {};
  for (const m of attrText.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

// The page with <script> and <style> contents blanked out, so tags written inside a script string are not read as tags
const RAW = /(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi;
const withoutRawText = html => html.replace(RAW, (m, open, name, body, close) => open + close);

const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);
export function isExecutableScript(a) { return a.src === undefined && JS_TYPES.has((a.type || '').trim().toLowerCase()); }

// What the policy has to allow on this page
export function inlineSources(html) {
  const scripts = [], styles = [], styleAttrs = [];
  let media = false;
  for (const m of html.matchAll(RAW)) {
    const a = attrs(m[1].replace(/^<\w+|>$/g, ''));
    if (m[2].toLowerCase() === 'script') { if (isExecutableScript(a)) scripts.push(m[3]); }
    else styles.push(m[3]);
  }
  for (const m of withoutRawText(html).matchAll(TAG)) {
    const a = attrs(m[2]);
    if (a.style !== undefined) styleAttrs.push(a.style);
    if (/^(video|audio)$/i.test(m[1])) media = true;
  }
  return { scripts, styles, styleAttrs, media };
}

const sha256 = text => `'sha256-${crypto.createHash('sha256').update(text, 'utf8').digest('base64')}'`;
const hashes = list => [...new Set(list.map(sha256))].sort();

export function cspPolicy(html) {
  const { scripts, styles, styleAttrs, media } = inlineSources(html);
  const styleSrc = ["'self'", ...hashes(styles)];
  if (styleAttrs.length) styleSrc.push("'unsafe-hashes'", ...hashes(styleAttrs));
  return [
    "default-src 'none'",
    ['script-src', "'self'", ...hashes(scripts)].join(' '),
    ['style-src', ...styleSrc].join(' '),
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    // only pages with a <video> / <audio> (projects: the LinguaCoach demo) may load media
    ...(media ? ["media-src 'self'"] : []),
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

const CSP_META = /[ \t]*<meta http-equiv="Content-Security-Policy"[^>]*>\n?/gi;
const REFERRER_META = /[ \t]*<meta name="referrer"[^>]*>\n?/gi;

// Add rel="noopener" to every <a target="_blank"> that lacks it
export function addNoopener(html) {
  let out = '', last = 0;
  // skip "tags" that are really text inside a script or style body
  const rawRanges = [...html.matchAll(RAW)].map(m => [m.index + m[1].length, m.index + m[1].length + m[3].length]);
  const inRaw = i => rawRanges.some(([s, e]) => i >= s && i < e);
  for (const m of html.matchAll(TAG)) {
    if (m[1].toLowerCase() !== 'a' || inRaw(m.index)) continue;
    const a = attrs(m[2]);
    if ((a.target || '').toLowerCase() !== '_blank') continue;
    const rel = (a.rel || '').split(/\s+/).filter(Boolean);
    if (rel.includes('noopener') || rel.includes('noreferrer')) continue;
    let tag = m[0];
    tag = a.rel !== undefined
      ? tag.replace(/(\srel\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/i, (x, pre) => `${pre}"${[...rel, 'noopener'].join(' ')}"`)
      : tag.replace(/^<a\b/i, '<a rel="noopener"');
    out += html.slice(last, m.index) + tag;
    last = m.index + m[0].length;
  }
  return out + html.slice(last);
}

// The page with its security metas (re)written right after <meta charset>. Idempotent.
export function secureHtml(html) {
  let out = addNoopener(html).replace(CSP_META, '').replace(REFERRER_META, '');
  const charset = out.match(/([ \t]*)<meta charset="[^"]*">(\n?)/i);
  if (!charset) throw new Error('no <meta charset> to put the Content-Security-Policy after');
  const policy = cspPolicy(out);
  const metas = [
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    `<meta name="referrer" content="${REFERRER_POLICY}">`,
  ];
  const [whole, indent, newline] = charset;
  const insert = newline ? metas.map(m => `${indent}${m}\n`).join('') : metas.join('');
  const at = charset.index + whole.length;
  return out.slice(0, at) + insert + out.slice(at);
}

export function secureSite(root) {
  let changed = 0;
  const pages = sitePages(root);
  for (const file of pages) {
    const p = path.join(root, file);
    const html = fs.readFileSync(p, 'utf-8');
    const out = secureHtml(html);
    if (out !== html) { fs.writeFileSync(p, out); changed++; }
  }
  return { pages: pages.length, changed };
}
