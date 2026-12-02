// Post source check: reads src/posts/*.md (not the built site) and says plainly what a post is missing.
// For every post:
//   - slug is lowercase-hyphenated (it becomes /posts/<slug> and /zh/posts/<slug>)
//   - front matter has title, title_zh, date, excerpt and 1-3 topics; no unknown fields (a typo such as
//     `titleZh` would otherwise be silently ignored by the build)
//   - date (and updated, if present) is a real YYYY-MM-DD date; updated is not before date
//   - title_zh has Chinese in it and only characters the Chinese share-card font has (scripts/og/noto-serif-sc.txt)
//   - both languages are there: at least one <div class="lang-en"> and one <div class="lang-zh">, the same number
//     of each, none empty
//   - images: /images/... paths (not ../images/), the file exists, no CSS filter on the <img>; an SVG has no
//     <filter> or CSS filter and is not drawn on a black background (filters blur on phones, BLO-1..BLO-4)
//   - no TODO left from `npm run new-post`
// When given slugs, a topic no other post uses is a warning (reuse existing topics so "Related posts" can find neighbours).
//
// Usage: node scripts/check-posts.js [--allow-todo] [slug ...]
//   --allow-todo   report leftover TODOs as "to fill" instead of failing (npm run build uses this, so a draft
//                  can be previewed; CI runs without it, so a template never passes)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';

export const DEFAULT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const REQUIRED = ['title', 'title_zh', 'date', 'excerpt', 'topics'];
export const OPTIONAL = ['series_part', 'ogImage', 'updated'];
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TOPIC_RE = SLUG_RE;
const CJK = /[㐀-鿿]/;

export function isValidDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// The value of a top-level front matter key exactly as written (gray-matter turns dates into Date objects)
function rawValue(frontMatter, key) {
  const m = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(frontMatter);
  return m ? m[1].replace(/\s+#.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2') : undefined;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// Relative luminance 0..1 of a CSS colour (hex, rgb(), black/white); null when unknown
function luminance(color) {
  if (!color) return null;
  const c = color.trim().toLowerCase();
  if (c === 'black') return 0;
  if (c === 'white') return 1;
  let rgb;
  let m = /^#([0-9a-f]{3})$/.exec(c);
  if (m) rgb = [...m[1]].map(h => parseInt(h + h, 16));
  m = /^#([0-9a-f]{6})$/.exec(c);
  if (m) rgb = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c);
  if (m) rgb = [m[1], m[2], m[3]].map(Number);
  if (!rgb) return null;
  const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const isDark = color => { const l = luminance(color); return l !== null && l < 0.2; };

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? (m[1] ?? m[2]) : undefined;
};
const styleProp = (style, prop) => (new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(style || '') || [])[1];

// Problems of one SVG file: runtime filters (blur on phones) and a black background (BLO-1..BLO-4)
export function svgProblems(svg) {
  const problems = [];
  if (/<filter\b/.test(svg)) problems.push('uses an SVG <filter> (blurs on phones; bake the effect into the paths, e.g. ~/.local/share/blog-tools/bake-rough-svg.js)');
  if (/\sfilter\s*=\s*["']/.test(svg) || /[{;"'\s]filter\s*:/.test(svg.replace(/<text\b[\s\S]*?<\/text>/g, ''))) problems.push('uses a CSS filter (blurs on phones; bake the colours into the SVG)');
  const root = (svg.match(/<svg\b[^>]*>/) || [''])[0];
  const rootBg = styleProp(attr(root, 'style'), 'background(?:-color)?');
  // First painted rect covering the whole picture
  const viewBox = (attr(root, 'viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const [vw, vh] = viewBox.length === 4 ? [viewBox[2], viewBox[3]] : [parseFloat(attr(root, 'width')), parseFloat(attr(root, 'height'))];
  const body = svg.slice(svg.indexOf(root) + root.length).replace(/<defs\b[\s\S]*?<\/defs>/g, '');
  const first = (body.match(/<(?!\/|!|\?)[a-zA-Z]+\b[^>]*>/) || [''])[0];
  let firstBg = null;
  if (/^<rect\b/.test(first)) {
    const w = attr(first, 'width'), h = attr(first, 'height');
    const full = v => v === '100%';
    if ((full(w) || parseFloat(w) >= vw) && (full(h) || parseFloat(h) >= vh)) firstBg = attr(first, 'fill') || styleProp(attr(first, 'style'), 'fill');
  }
  if (isDark(rootBg) || isDark(firstBg)) problems.push(`is drawn on a dark background (${rootBg || firstBg}); draw on paper (#faf7f0) or bake with ~/.local/share/blog-tools/bake-css-paper-filter.py`);
  return problems;
}

export function postFiles(root = DEFAULT_ROOT) {
  const dir = path.join(root, 'src/posts');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort().map(f => path.join(dir, f)) : [];
}

// Topics used by each post, for the "new topic" warning and the list new-post writes into the template
export function topicCounts(root = DEFAULT_ROOT) {
  const counts = new Map();
  for (const file of postFiles(root)) {
    const { data } = matter(fs.readFileSync(file, 'utf-8'));
    for (const t of Array.isArray(data.topics) ? data.topics : []) counts.set(String(t), (counts.get(String(t)) || 0) + 1);
  }
  return counts;
}

// Check one post source. Returns { errors, todos, warnings }, each a list of messages without the file name.
export function checkPost(file, { root = DEFAULT_ROOT, topics, warnNewTopics = false } = {}) {
  const errors = [], todos = [], warnings = [];
  const slug = path.basename(file, '.md');
  const text = fs.readFileSync(file, 'utf-8');

  if (!SLUG_RE.test(slug)) errors.push(`slug "${slug}" must be lowercase letters, digits and single hyphens (e.g. macos-square-corners)`);

  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!fm) return { errors: [...errors, 'no front matter (the file must start with a --- block)'], todos, warnings };
  let data;
  try {
    data = matter(text).data;
  } catch (e) {
    return { errors: [...errors, `front matter is not valid YAML: ${e.reason || e.message}`], todos, warnings };
  }
  const body = text.slice(fm[0].length);
  const bodyLine = lineOf(text, fm[0].length) - 1;

  // TODO placeholders left by new-post
  text.split('\n').forEach((line, i) => {
    if (/\bTODO\b/.test(line)) todos.push(`line ${i + 1}: ${line.trim().replace(/^<!--\s*|\s*-->$/g, '').slice(0, 100)}`);
  });
  const isTodo = v => typeof v === 'string' && /\bTODO\b/.test(v);

  // Fields
  const missing = REQUIRED.filter(k => data[k] === undefined || data[k] === null || data[k] === '');
  for (const k of missing) errors.push(`missing front matter field "${k}"`);
  for (const key of Object.keys(data)) {
    if (!REQUIRED.includes(key) && !OPTIONAL.includes(key)) {
      const hint = { titleZh: 'title_zh', title_cn: 'title_zh', summary: 'excerpt', description: 'excerpt', tags: 'topics', keywords: 'topics', og_image: 'ogImage' }[key];
      errors.push(`unknown front matter field "${key}"${hint ? ` (did you mean "${hint}"?)` : ''}; fields are ${[...REQUIRED, ...OPTIONAL].join(', ')}`);
    }
  }

  for (const k of ['title', 'title_zh', 'excerpt']) {
    if (missing.includes(k)) continue;
    if (typeof data[k] !== 'string') errors.push(`"${k}" must be text (put it in quotes)`);
  }
  if (typeof data.title_zh === 'string' && !isTodo(data.title_zh)) {
    if (!CJK.test(data.title_zh)) errors.push(`title_zh "${data.title_zh}" has no Chinese characters`);
    const fontFile = path.join(root, 'scripts/og/noto-serif-sc.txt');
    if (fs.existsSync(fontFile)) {
      const have = new Set(fs.readFileSync(fontFile, 'utf-8').trim());
      const lacking = [...new Set([...data.title_zh].filter(ch => ch > '\x7e' && !have.has(ch)))];
      if (lacking.length) errors.push(`title_zh uses ${lacking.join(' ')}, which the Chinese share-card font lacks: append to scripts/og/noto-serif-sc.txt and rebuild the subset (pyftsubset command in CLAUDE.md)`);
    }
  }

  for (const k of ['date', 'updated']) {
    if (data[k] === undefined) continue;
    const raw = rawValue(fm[1], k);
    if (!isValidDate(raw || '')) errors.push(`${k} "${raw}" must be a real date written YYYY-MM-DD (e.g. 2026-01-05)`);
  }
  if (data.updated !== undefined && isValidDate(rawValue(fm[1], 'updated') || '') && isValidDate(rawValue(fm[1], 'date') || '')
    && rawValue(fm[1], 'updated') < rawValue(fm[1], 'date')) errors.push('updated is earlier than date');

  if (!missing.includes('topics')) {
    if (!Array.isArray(data.topics)) errors.push('topics must be a list, e.g. topics: [claude-code, agent-context]');
    else if (data.topics.length < 1 || data.topics.length > 3) {
      // An empty list still marked TODO is already listed as a placeholder
      const listed = !data.topics.length && /\bTODO\b/.test((/^topics:.*$/m.exec(fm[1]) || [''])[0]);
      if (!listed) errors.push(`topics has ${data.topics.length} entries; give 1-3 (in use: ${[...(topics || new Map()).keys()].sort().join(', ')})`);
    } else {
      for (const t of data.topics.map(String)) {
        if (!TOPIC_RE.test(t)) errors.push(`topic "${t}" must be lowercase-hyphenated`);
        else if (warnNewTopics && topics && (topics.get(t) || 0) < 2) warnings.push(`topic "${t}" is used by no other post (fine for a new subject; reuse an existing one if it fits)`);
      }
    }
  }
  if (data.series_part !== undefined && !(Number.isInteger(data.series_part) && data.series_part > 0)) errors.push('series_part must be a whole number from 1');

  // Both languages
  const open = [...body.matchAll(/<div class="lang-(en|zh)"[^>]*>/g)];
  const en = open.filter(m => m[1] === 'en').length, zh = open.filter(m => m[1] === 'zh').length;
  if (!en) errors.push('no English version: add a <div class="lang-en"> block');
  if (!zh) errors.push('no Chinese version: add a <div class="lang-zh"> block');
  if (en && zh && en !== zh) errors.push(`${en} English block(s) but ${zh} Chinese block(s); pair them`);
  for (const m of open) {
    // Content up to the matching </div>
    const re = /<div\b[^>]*>|<\/div>/g;
    re.lastIndex = m.index + m[0].length;
    let depth = 1, end = -1, t;
    while ((t = re.exec(body))) { depth += t[0] === '</div>' ? -1 : 1; if (!depth) { end = t.index; break; } }
    const line = bodyLine + lineOf(body, m.index);
    if (end < 0) { errors.push(`line ${line}: <div class="lang-${m[1]}"> is never closed`); continue; }
    const inner = body.slice(m.index + m[0].length, end).replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').trim();
    if (!inner) errors.push(`line ${line}: empty ${m[1] === 'en' ? 'English' : 'Chinese'} block`);
  }

  // Images
  for (const m of body.matchAll(/<img\b[^>]*>|!\[[^\]]*\]\(([^)\s]+)[^)]*\)/g)) {
    const line = bodyLine + lineOf(body, m.index);
    const before = body.slice(0, m.index);
    if (before.lastIndexOf('<!--') > before.lastIndexOf('-->')) continue; // commented out
    const src = m[1] || attr(m[0], 'src');
    if (m[0].startsWith('<img') && /filter\s*:/.test(attr(m[0], 'style') || '')) errors.push(`line ${line}: CSS filter on <img> (blurs on phones; bake the look into the image)`);
    if (!src || /^(https?:|data:)/.test(src)) continue;
    if (!src.startsWith('/')) { errors.push(`line ${line}: image ${src} must start with /images/ (posts are also served at /posts/slug/, where relative paths break)`); continue; }
    const fileOnDisk = path.join(root, decodeURI(src.split(/[?#]/)[0]));
    if (!fs.existsSync(fileOnDisk)) { errors.push(`line ${line}: image ${src} does not exist`); continue; }
    if (fileOnDisk.endsWith('.svg')) for (const p of svgProblems(fs.readFileSync(fileOnDisk, 'utf-8'))) errors.push(`line ${line}: ${src} ${p}`);
  }

  if (data.ogImage && !isTodo(data.ogImage) && !fs.existsSync(path.join(root, String(data.ogImage)))) errors.push(`ogImage ${data.ogImage} does not exist`);

  return { errors, todos, warnings };
}

// Check posts (all, or the given slugs). Returns a list of { slug, errors, todos, warnings }.
export function checkPosts({ root = DEFAULT_ROOT, slugs } = {}) {
  const topics = topicCounts(root);
  let files = postFiles(root);
  if (slugs && slugs.length) {
    files = slugs.map(s => path.join(root, 'src/posts', s.replace(/\.md$/, '') + '.md'));
  }
  return files.map(file => {
    if (!fs.existsSync(file)) return { slug: path.basename(file, '.md'), errors: [`${path.relative(root, file)} does not exist`], todos: [], warnings: [] };
    return { slug: path.basename(file, '.md'), ...checkPost(file, { root, topics, warnNewTopics: Boolean(slugs && slugs.length) }) };
  });
}

// Print results; returns true when nothing blocks
export function report(results, { allowTodo = false, log = console.log } = {}) {
  let ok = true;
  for (const r of results) {
    const where = `src/posts/${r.slug}.md`;
    const blocking = [...r.errors, ...(allowTodo ? [] : r.todos.map(t => `still a placeholder: ${t}`))];
    if (blocking.length) ok = false;
    for (const e of blocking) log(`  ✗ ${where}: ${e}`);
    if (allowTodo) for (const t of r.todos) log(`  … ${where}: to fill: ${t}`);
    for (const w of r.warnings) log(`  ! ${where}: ${w}`);
  }
  const n = results.length, todos = results.reduce((t, r) => t + r.todos.length, 0);
  log(!ok ? 'check-posts: fix the ✗ lines above'
    : todos ? `check-posts: no errors; ${todos} placeholder${todos === 1 ? '' : 's'} left to fill`
    : `check-posts: ${n} post${n === 1 ? '' : 's'} OK`);
  return ok;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const allowTodo = args.includes('--allow-todo');
  const slugs = args.filter(a => !a.startsWith('--'));
  const ok = report(checkPosts({ slugs }), { allowTodo, log: console.error });
  process.exit(ok ? 0 : 1);
}
