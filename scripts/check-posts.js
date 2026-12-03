// Post source check: reads src/posts/*.md (not the built site) and says plainly what a post is missing.
// For every post:
//   - slug is lowercase-hyphenated (it becomes /posts/<slug> and /zh/posts/<slug>)
//   - front matter has title, title_zh, date, excerpt and 1-3 topics; no unknown fields (a typo such as
//     `titleZh` would otherwise be silently ignored by the build)
//   - date (and updated, if present) is a real YYYY-MM-DD date; updated is not before date
//   - title_zh has Chinese in it and only characters the Chinese share-card font has (scripts/og/zh-font.js)
//   - both languages are there: at least one <div class="lang-en"> and one <div class="lang-zh">, the same number
//     of each, none empty
//   - images: /images/... paths (not ../images/), the file exists, no CSS filter on the <img>; an SVG has no
//     <filter> or CSS filter and is not drawn on a black background (filters blur on phones, BLO-1..BLO-4)
//   - no TODO left from `npm run new-post`
//   - every topic is one of the site's topics (scripts/topics.js: the home page filter row and "Reading on" use them)
//   - description / description_zh (optional share-card summaries, BLO-43), when set, fit on a card and end at the
//     end of a sentence (scripts/share-text.js); description_zh is Chinese, description is not
//
// Usage: node scripts/check-posts.js [--allow-todo] [slug ...]
//   --allow-todo   report leftover TODOs as "to fill" instead of failing (npm run build uses this, so a draft
//                  can be previewed; CI runs without it, so a template never passes)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { zhFontLacks, ZH_FONT_FAMILY } from './og/zh-font.js';
import { TOPIC_IDS, MERGED_TOPICS } from './topics.js';
import { descriptionProblem } from './share-text.js';

export const DEFAULT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const REQUIRED = ['title', 'title_zh', 'date', 'excerpt', 'topics'];
export const OPTIONAL = ['series_part', 'ogImage', 'updated', 'description', 'description_zh'];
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

// Half-width quotes and parentheses in Chinese text (BLO-31/32): inside lang-zh blocks, "…" next to or around Chinese
// should be “…”, and (…) around Chinese should be （…）. Skipped: front matter, code (fenced and inline), HTML tags,
// entities, URLs and link text/targets. `中文术语 (English Term)` glosses and O(n) have no Chinese inside, so they pass.
const HAN_RE = /[㐀-鿿豈-﫿]/;
const ZH_PUNCT = '，。、；：？！（）《》「」『』【】—…“”';
const zhish = c => !!c && (HAN_RE.test(c) || ZH_PUNCT.includes(c));
// Quoted literals kept half-width on purpose (BLO-32): example formats a reader would type
export const KEPT_HALF_WIDTH = new Set(['"2026-01-07"', '"2026/01/07"', '"January 7"', '"1月7日"', '"1.8B"', '"18亿"', '"1.8 billion"']);

export function zhPunctuationProblems(body, firstLine = 1) {
  const problems = [];
  const lines = body.split('\n');
  let inZh = false, fence = false, depth = 0;
  lines.forEach((line, k) => {
    const lineNo = firstLine + k;
    if (!inZh) {
      if (/<div class="lang-zh"[^>]*>/.test(line)) { inZh = true; depth = 0; }
      else return;
    }
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
    if (fence) return;
    // Track the lang-zh <div> nesting so the block ends at its own </div>
    for (const t of line.matchAll(/<div\b[^>]*>|<\/div>/g)) depth += t[0] === '</div>' ? -1 : 1;
    if (depth <= 0) inZh = false;
    const skip = [];
    for (const re of [/`[^`]*`/g, /\]\([^)]*\)/g, /\[[^\]]*\](?=\()/g, /<[^>]+>/g, /https?:\/\/\S+/g, /&[a-zA-Z]+;|&#\d+;/g]) {
      for (const m of line.matchAll(re)) skip.push([m.index, m.index + m[0].length]);
    }
    const skipped = i => skip.some(([a, b]) => a <= i && i < b);
    const quotes = [...line].map((c, i) => (c === '"' && !skipped(i) ? i : -1)).filter(i => i >= 0);
    if (quotes.length % 2 === 0) {
      for (let q = 0; q < quotes.length; q += 2) {
        const a = quotes[q], b = quotes[q + 1];
        const text = line.slice(a, b + 1);
        if (KEPT_HALF_WIDTH.has(text)) continue;
        const ctx = [line[a - 1], line[b + 1]];
        if (line[a - 1] === ' ') ctx.push(line[a - 2]);
        if (line[b + 1] === ' ') ctx.push(line[b + 2]);
        if (HAN_RE.test(text) || ctx.some(zhish)) {
          problems.push(`line ${lineNo}: half-width quotes ${text} in Chinese text; write “${text.slice(1, -1)}” (and drop a space between it and Chinese)`);
        }
      }
    }
    for (let i = 0; i < line.length; i++) {
      if (line[i] !== '(' || skipped(i)) continue;
      const j = line.indexOf(')', i);
      if (j < 0 || skipped(j)) continue;
      const inner = line.slice(i + 1, j);
      if (HAN_RE.test(inner)) problems.push(`line ${lineNo}: half-width parentheses (${inner}) around Chinese; write （${inner}）`);
    }
  });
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
export function checkPost(file, { root = DEFAULT_ROOT } = {}) {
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
      const hint = { titleZh: 'title_zh', title_cn: 'title_zh', summary: 'excerpt', tags: 'topics', keywords: 'topics', og_image: 'ogImage' }[key];
      errors.push(`unknown front matter field "${key}"${hint ? ` (did you mean "${hint}"?)` : ''}; fields are ${[...REQUIRED, ...OPTIONAL].join(', ')}`);
    }
  }

  for (const k of ['title', 'title_zh', 'excerpt']) {
    if (missing.includes(k)) continue;
    if (typeof data[k] !== 'string') errors.push(`"${k}" must be text (put it in quotes)`);
  }
  if (typeof data.title_zh === 'string' && !isTodo(data.title_zh)) {
    if (!CJK.test(data.title_zh)) errors.push(`title_zh "${data.title_zh}" has no Chinese characters`);
    const lacking = zhFontLacks(data.title_zh);
    if (lacking.length) errors.push(`title_zh uses ${lacking.join(' ')}, which the Chinese share-card font (${ZH_FONT_FAMILY}) lacks: use another character`);
  }

  for (const k of ['description', 'description_zh']) {
    if (data[k] === undefined || isTodo(data[k])) continue;
    if (typeof data[k] !== 'string') { errors.push(`"${k}" must be text (put it in quotes)`); continue; }
    const problem = descriptionProblem(data[k]);
    if (problem) errors.push(`${k} ${problem}: write a shorter summary of whole sentences`);
    if (k === 'description_zh' && !CJK.test(data[k])) errors.push('description_zh has no Chinese characters');
    if (k === 'description' && CJK.test(data[k])) errors.push('description (English pages) has Chinese characters; the Chinese summary goes in description_zh');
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
      if (!listed) errors.push(`topics has ${data.topics.length} entries; give 1-3 of: ${TOPIC_IDS.join(', ')}`);
    } else {
      for (const t of data.topics.map(String)) {
        if (!TOPIC_RE.test(t)) errors.push(`topic "${t}" must be lowercase-hyphenated`);
        else if (!TOPIC_IDS.includes(t)) {
          const hint = MERGED_TOPICS[t] ? ` (merged into "${MERGED_TOPICS[t]}")` : '';
          errors.push(`topic "${t}" is not one of the site's topics${hint}; pick 1-3 of: ${TOPIC_IDS.join(', ')} (a new topic goes in scripts/topics.js with its English and Chinese name)`);
        }
      }
      if (new Set(data.topics.map(String)).size !== data.topics.length) errors.push('topics lists the same topic twice');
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

  errors.push(...zhPunctuationProblems(body, bodyLine + 1));

  if (data.ogImage && !isTodo(data.ogImage) && !fs.existsSync(path.join(root, String(data.ogImage)))) errors.push(`ogImage ${data.ogImage} does not exist`);

  return { errors, todos, warnings };
}

// Check posts (all, or the given slugs). Returns a list of { slug, errors, todos, warnings }.
export function checkPosts({ root = DEFAULT_ROOT, slugs } = {}) {
  let files = postFiles(root);
  if (slugs && slugs.length) {
    files = slugs.map(s => path.join(root, 'src/posts', s.replace(/\.md$/, '') + '.md'));
  }
  return files.map(file => {
    if (!fs.existsSync(file)) return { slug: path.basename(file, '.md'), errors: [`${path.relative(root, file)} does not exist`], todos: [], warnings: [] };
    return { slug: path.basename(file, '.md'), ...checkPost(file, { root }) };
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
