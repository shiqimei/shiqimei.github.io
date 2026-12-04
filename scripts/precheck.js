// Pre-publish check for new or edited posts: one command that says whether a post can go out, before pushing.
// It runs the same checks as CI (no copy of their logic) and sorts what they find by post and by topic:
//
//   1. Build          share images (og-images.js), feed figures (feed-images.js), photo AVIF / WebP copies (photos.js)
//                     and pages (build.js) regenerated
//   2. Both languages title, title_zh, date, excerpt, topics present; English and Chinese blocks paired;
//                     /posts/<slug> and /zh/posts/<slug> built; no TODO left     (check-posts.js)
//   3. Figures        images exist under /images/, SVGs have no filter and no dark background (check-posts.js)
//   4. Chinese text   no half-width "…" or (…) around Chinese in lang-zh blocks  (check-posts.js, BLO-31/32)
//   5. Share images   English and Chinese cards exist and match the titles       (og-images.js --check)
//   6. Links          internal links, anchors, contents list, images, language links (check-links.js)
//   7. Metadata       share tags, JSON-LD, hreflang, sitemap, feeds, date line   (check-meta, check-jsonld, check-share, check-post-meta)
//                     and every post in both languages with its own Chinese card (check-share, BLO-76)
//   8. Feeds          full text in both feeds reads cleanly in feed readers: absolute addresses, PNG figures,
//                     no page-only markup, valid by the W3C Feed Validator    (check-feeds, BLO-41)
//   9. Alt text       every image's alt is in its page's language and says what the figure shows (not a title,
//                     file name or placeholder); both language pages have the figure; feeds carry the same alt (check-alt, BLO-44)
//     Photos         every photo has AVIF and WebP copies and a <picture>; the <img> keeps JPEG / PNG (check-photos, BLO-62)
// 10. Author name    the author's Chinese name is 世祺 everywhere: sources, templates, scripts, docs, built files (check-author-name, BLO-50)
// 11. External links only with --external (goes online; this post's links only)
//
// Usage: npm run precheck [-- <slug> ...] [--all] [--external] [--no-build] [--base <ref>]
//   no slug       posts changed against origin/main (committed, uncommitted and new files, figures included)
//   --all         every post (CI runs `npm run precheck -- --all --no-build`)
//   --no-build    check the files as they are instead of rebuilding first (CI: the committed site)
//   --base REF    compare with REF instead of origin/main (or main)
// Exit code 0 when everything passes, 1 otherwise. Problems elsewhere on the site also fail, since CI would.
import fs from 'fs';
import path from 'path';
import { spawn, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { checkPosts, DEFAULT_ROOT, postFiles } from './check-posts.js';

const ROOT = DEFAULT_ROOT;
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const value = name => (args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : undefined);
const ALL = flag('--all'), EXTERNAL = flag('--external'), BUILD = !flag('--no-build');
const named = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--base').map(a => a.replace(/^src\/posts\//, '').replace(/\.md$/, ''));

const git = (...a) => {
  const r = spawnSync('git', a, { cwd: ROOT, encoding: 'utf-8' });
  return r.status === 0 ? r.stdout.trim() : null;
};
const postExists = slug => fs.existsSync(path.join(ROOT, 'src/posts', slug + '.md'));

// Posts touched since the base: their source or anything under images/<slug>/ (committed, staged, unstaged, untracked)
function changedSlugs(base) {
  const ref = base || ['origin/main', 'main'].find(r => git('rev-parse', '--verify', '-q', r) !== null);
  const mergeBase = ref && git('merge-base', 'HEAD', ref);
  if (!mergeBase) return { ref, slugs: null };
  const files = [
    ...(git('diff', '--name-only', mergeBase) || '').split('\n'),
    ...(git('ls-files', '--others', '--exclude-standard', 'src/posts', 'images') || '').split('\n'),
  ];
  const slugs = new Set();
  for (const f of files) {
    const m = /^src\/posts\/([^/]+)\.md$/.exec(f) || /^images\/(?!og\/)([^/]+)\//.exec(f);
    if (m && postExists(m[1])) slugs.add(m[1]);
  }
  return { ref, slugs: [...slugs].sort() };
}

// One check script in its own Node process, without blocking: the site checks below run side by side (BLO-52)
function run(script, ...a) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', script), ...a], { cwd: ROOT });
    let out = '', err = '';
    child.stdout.setEncoding('utf-8').on('data', d => { out += d; });
    child.stderr.setEncoding('utf-8').on('data', d => { err += d; });
    child.on('error', e => resolve({ ok: false, out, err: err + e.message, status: null }));
    child.on('close', status => resolve({ ok: status === 0, out, err, status }));
  });
}
// Items that read the same script's report share one run of it
const shared = new Map();
const runShared = (...a) => { const k = a.join('\0'); if (!shared.has(k)) shared.set(k, run(...a)); return shared.get(k); };
const lines = s => s.split('\n').map(l => l.trimEnd()).filter(l => l.trim());

// Does a message from a site-wide check concern one of these posts? (slug bounded by non-slug characters)
const aboutPost = slug => msg => new RegExp(`(^|[^a-z0-9-])${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9-])`).test(msg);

// Point a problem found in a built page back to the Markdown line that wrote it, when the text is there
function sourceLine(slug, builtFile, needle) {
  const file = path.join(ROOT, 'src/posts', slug + '.md');
  if (!needle || !fs.existsSync(file)) return null;
  const src = fs.readFileSync(file, 'utf-8').split('\n');
  const zh = /^zh\//.test(builtFile);
  let lang = null, hit = null;
  src.forEach((l, i) => {
    const open = /<div class="lang-(en|zh)"/.exec(l);
    if (open) lang = open[1];
    if (hit === null && l.includes(needle) && (lang === null || lang === (zh ? 'zh' : 'en'))) hit = i + 1;
  });
  return hit && `src/posts/${slug}.md:${hit}`;
}

// --- which posts ---
let slugs, scope;
if (ALL) { slugs = postFiles(ROOT).map(f => path.basename(f, '.md')); scope = `all ${slugs.length} posts`; }
else if (named.length) { slugs = named; scope = slugs.join(', '); }
else {
  const { ref, slugs: changed } = changedSlugs(value('--base'));
  if (!changed) { console.error(`precheck: cannot compare with ${ref || 'main'}; name the post: npm run precheck -- <slug>`); process.exit(1); }
  if (!changed.length) { console.log(`precheck: no post changed against ${ref}. Name one: npm run precheck -- <slug> (or --all)`); process.exit(0); }
  slugs = changed; scope = `${slugs.join(', ')} (changed against ${ref})`;
}
const mine = msg => ALL || slugs.some(s => aboutPost(s)(msg));

console.log(`Precheck: ${scope}\n`);
const items = [];
const item = (title, problems, fix, note) => items.push({ title, problems, fix, note });

// --- sources (check-posts, strict: a TODO blocks) ---
const results = checkPosts({ root: ROOT, slugs: ALL ? undefined : slugs });
const bySort = { lang: [], figures: [], zh: [] };
for (const r of results) {
  const where = `src/posts/${r.slug}.md`;
  const fmt = m => { const l = /^line (\d+): (.*)$/.exec(m); return l ? `${where}:${l[1]}: ${l[2]}` : `${where}: ${m}`; };
  for (const e of r.errors) {
    const kind = /half-width/.test(e) ? 'zh' : /image|<img>|\.svg\b|ogImage/i.test(e) ? 'figures' : 'lang';
    bySort[kind].push(fmt(e));
  }
  for (const t of r.todos) bySort.lang.push(fmt(t.replace(/^(line \d+: )?/, '$1still a placeholder: ')));
}

// --- build ---
let built = true;
if (BUILD) {
  const og = await run('og-images.js');
  const fi = og.ok ? await run('feed-images.js') : null;
  const ph = og.ok && fi.ok ? await run('photos.js') : null; // AVIF / WebP copies of new or changed photos (BLO-62)
  const b = og.ok && fi.ok && ph.ok ? await run('build.js') : null;
  built = og.ok && fi.ok && ph.ok && b.ok;
  const failed = !og.ok ? og : !fi.ok ? fi : !ph.ok ? ph : b;
  item('Build: share images, feed figures, photo copies and pages regenerated', built ? [] : lines(failed.err + failed.out).slice(-8),
    'fix the error above (often a front matter problem listed below), then run the precheck again');
}

// Built pages for both languages
const pages = [];
for (const s of slugs) {
  if (!postExists(s)) continue;
  for (const f of [`posts/${s}.html`, `zh/posts/${s}.html`]) if (!fs.existsSync(path.join(ROOT, f))) pages.push(`${f} does not exist`);
}
item('Both languages: title, Chinese title, excerpt, date, topics; English and Chinese pages built', [...bySort.lang, ...pages],
  pages.length && !BUILD ? 'fill the fields named above; run npm run build to write the pages' : 'fill the fields named above (both languages live in the one src/posts/<slug>.md, see npm run new-post)');
item('Figures: under /images/, no SVG or CSS filter, no dark background', bySort.figures,
  'draw on paper (#faf7f0) without filters; an SVG drawn with a rough/turbulence filter: npm run bake-svg -- in.svg out.svg bakes the wobble into the paths (写一篇新文章.md, 插图)');
item('Chinese text: no half-width quotes or parentheses', bySort.zh, 'use “…” and （…） in lang-zh blocks; code, links and HTML are not checked');

// --- checks on the built site; the post's own problems first, the rest of the site after ---
// The checks read the built site and nothing else, so they all start at once; each item keeps its place in the report
const pending = [];
// failed(r): whether a run's failure belongs to this item (an item reading part of a shared report says when)
function siteCheck(title, scripts, fix, { pick = r => lines(r.err), map = m => m, failed: failedRun = r => !r.ok } = {}) {
  if (!built) return item(title, ['not run: the build failed'], 'fix the build first');
  const slot = { title, problems: [], fix };
  items.push(slot);
  pending.push(Promise.all(scripts.map(a => runShared(...a))).then(runs => {
    const found = [];
    let failed = false;
    for (const r of runs) {
      const msgs = pick(r);
      if (failedRun(r)) failed = true;
      found.push(...msgs);
      if (failedRun(r) && !msgs.length) found.push(...lines(r.err + r.out).slice(-5));
    }
    // Each post is served as posts/<slug>.html and posts/<slug>/index.html with the same content: report it once
    const once = m => m.replace(/((?:zh\/)?posts\/[^/\s:()]+)\/index\.html/g, '$1.html');
    const ours = [...new Set(found.filter(mine).map(once).map(map))];
    const other = [...new Set(found.filter(m => !mine(m)).map(once))];
    if (failed && !ours.length && !other.length) other.push('the check failed (see npm run ' + title + ')');
    slot.problems = [...ours, ...other.map(m => `elsewhere on the site: ${m}`)];
  }));
}

siteCheck('Share images: English and Chinese cards exist and match the titles', [['og-images.js', '--check']],
  'npm run build renders them; commit images/og/ (including manifest.json)',
  { pick: r => lines(r.err).filter(l => /^og-images: /.test(l)).map(l => l.replace(/^og-images: (?!images\/)/, 'og-images: images/og/')) });

// Links and Sections split check-links' report; either shows raw output only when it failed without error lines
// Section pairing (BLO-54): the language switch lands on the same section, so both languages need the same ## / ### sequence
const SECTION_PAIRING = /sections do not line up|data-pair|UNPAIRED_SECTIONS/;
const linksCrashed = r => !r.ok && !lines(r.out).some(l => l.startsWith('error: '));

siteCheck('Links: internal links, anchors and contents list', [['check-links.js']],
  'fix the link in the Markdown line shown (link other posts as /posts/<slug> in both blocks: the build points Chinese pages at /zh/posts/<slug>; an anchor is the heading text, e.g. #处理流程)',
  {
    failed: linksCrashed,
    pick: r => lines(r.out).filter(l => l.startsWith('error: ') && !SECTION_PAIRING.test(l)).map(l => l.slice(7)),
    // "/posts/x (posts/x.html:120): broken link /nope (-> /nope)" -> "src/posts/x.md:42: broken link /nope (built page posts/x.html:120)"
    map: m => {
      const w = /^\S+ \(((?:zh\/)?posts\/([^/.]+)\.html):(\d+)\): (.*)$/.exec(m);
      if (!w) return m;
      const ref = (/(?:broken link|missing anchor|unparsable URL) (\S+)/.exec(w[4]) || [])[1];
      const src = sourceLine(w[2], w[1], ref);
      const what = w[4].replace(/ \(-> [^)]*\)$/, '');
      return src ? `${src}: ${what} (built page ${w[1]}:${w[3]})` : `${w[1]}:${w[3]}: ${what}`;
    },
  });

siteCheck('Sections: English and Chinese headings pair up (## with ##, ### with ###, in the same order)', [['check-links.js']],
  'give both language blocks the same ## / ### headings in the same order (the language switch takes the reader to the same section); a section written in one language only goes in UNPAIRED_SECTIONS in scripts/toc.js',
  {
    failed: linksCrashed,
    pick: r => lines(r.out).filter(l => l.startsWith('error: ') && SECTION_PAIRING.test(l)).map(l => l.slice(7)),
    // "posts/x.html / zh/posts/x.html: sections do not line up: …; section 2 is h3 "A" in English, h2 "B" in Chinese. …"
    // -> "src/posts/x.md:58: sections do not line up: … (English heading at src/posts/x.md:31)"
    map: m => {
      const w = /^posts\/([^/.]+)\.html \/ zh\/posts\/[^:]+: (.*)$/.exec(m);
      if (!w) return m;
      const h = /section \d+ is (?:h\d "(.*?)"|nothing) in English, (?:h\d "(.*?)"|nothing) in Chinese/.exec(w[2]) || [];
      const en = h[1] && sourceLine(w[1], `posts/${w[1]}.html`, h[1]);
      const zh = h[2] && sourceLine(w[1], `zh/posts/${w[1]}.html`, h[2]);
      const first = zh || en || `src/posts/${w[1]}.md`;
      return `${first}: ${w[2]}${zh && en ? ` (English heading at ${en})` : ''}`;
    },
  });

siteCheck('Metadata: share tags, JSON-LD, hreflang, sitemap, date line and reading time agree', [['check-meta.js'], ['check-jsonld.js'], ['check-share.js'], ['check-post-meta.js']],
  'these pages are written by the build from the front matter: fix the field, rebuild, and commit the built files',
  { pick: r => lines(r.err).map(l => l.trim()).filter(l => !/^(Structured data|Post meta): /.test(l)) });

siteCheck('Feeds: full text reads cleanly in feed readers', [['check-feeds.js']],
  'the feeds are written by the build (feedContent in scripts/build.js): rebuild, run node scripts/feed-images.js for new or changed SVG figures, and commit feed.xml, zh/feed.xml and images/feed/',
  { pick: r => lines(r.err).map(l => l.trim()) });

// "posts/x.html:120: /images/a.svg: alt "…" only names the figure… (src/posts/x.md:45)" -> "src/posts/x.md:45: …"
siteCheck('Alt text: every figure explained in its page\'s language', [['check-alt.js']],
  'write the alt in one or two sentences on what the figure shows, in the language of its block (a figure outside the blocks: English alt plus data-alt-zh); purely decorative images get alt="" role="presentation"; rebuild and commit',
  {
    pick: r => lines(r.err).map(l => l.trim()),
    map: m => { const w = /^(\S+?:\d+): (.*) \((src\/posts\/[^)]+?)\)$/.exec(m); return w ? `${w[3]}: ${w[2]} (built page ${w[1]})` : m; },
  });

// Photos: a phone loads the srcset copy; the full-size file alone fails check-perf in npm run build and CI
siteCheck('Page speed: photos have phone-sized copies, images within budget', [['check-perf.js']],
  'a photo wider than 1600px or over 300 KB needs smaller copies of the same shape in srcset; on a Mac: sips --resampleWidth 1600 photo.jpg --out photo-1600.jpg && sips --resampleWidth 800 photo.jpg --out photo-800.jpg, then use the tag in 写一篇新文章.md (照片) and drop the full-size file',
  { pick: r => lines(r.err).map(l => l.trim()).filter(l => !/^warning: /.test(l)) });

// Photos (BLO-62): AVIF and WebP copies written by the build, <picture> on the page; the author only adds the JPEG / PNG
siteCheck('Photos: AVIF and WebP copies, JPEG / PNG for older browsers and feeds', [['check-photos.js']],
  'run npm run precheck (or npm run build) without --no-build: it writes the copies (scripts/photos.js); commit them with images/photos.json and the built pages',
  { pick: r => lines(r.err).map(l => l.trim()).filter(l => /^photos: /.test(l)).map(l => l.slice(8)) });

siteCheck('Author name: the Chinese name is 世祺 everywhere', [['check-author-name.js']],
  'write 世祺 in the Markdown, template or script shown, rebuild, and commit the built files',
  { pick: r => lines(r.err).map(l => l.trim()).filter(l => !/^Author name: /.test(l)) });

if (EXTERNAL) {
  const ext = await run('check-links.js', '--external', ...(ALL ? [] : ['--external-posts', slugs.join(',')]));
  const bad = [];
  const out = lines(ext.out);
  out.forEach((l, i) => {
    if (!l.startsWith('external ')) return;
    const where = [];
    for (let j = i + 1; j < out.length && /^\s+in /.test(out[j]); j++) where.push(out[j].trim().slice(3));
    bad.push(`${l.slice(9)}  (in ${where.join(', ')})`);
  });
  const total = (/External: (\d+) URLs/.exec(ext.out) || [])[1];
  item(`External links (${total ?? '?'} checked online)`, bad, 'update or remove the link; a site that blocks robots may still work in a browser, so open it before changing anything');
}

// --- report ---
await Promise.all(pending);
let ok = true;
for (const it of items) {
  const pass = !it.problems.length;
  if (!pass) ok = false;
  console.log(`${pass ? '✓' : '✗'} ${it.title}`);
  for (const p of it.problems) console.log(`    ${p}`);
  if (!pass) console.log(`    → ${it.fix}`);
}
if (!EXTERNAL) console.log('· External links not checked (add --external to check this post\'s links online)');
console.log(ok
  ? `\nReady to publish: ${slugs.length} post${slugs.length === 1 ? '' : 's'} passed. npm run build also runs the browser checks (HTML, a11y, search, figure viewer, CSP).`
  : '\nNot ready: fix the ✗ items above and run the precheck again.');
process.exit(ok ? 0 : 1);
