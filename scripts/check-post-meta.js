// Post meta line check (BLO-46): the line above every post's title, English and Chinese pages (both generated files:
// posts/slug.html and posts/slug/index.html, zh/posts/...). For each page it fails when:
//   - the line is missing, or is not the first thing in the post header
//   - the published date is not in the page's language ("Jan 5, 2026" / "2026 年 1 月 5 日") or its datetime is not the front matter date
//   - the reading time is missing, in the other language ("5 min read" on a Chinese page, "约 5 分钟" on an English one),
//     or not what scripts/reading-time.js gives for the article on that page
//   - the front matter has `updated:` and the page does not show it ("Updated Dec 3, 2026" / "2026 年 12 月 3 日更新"),
//     or its datetime differs from the front matter, the JSON-LD dateModified or article:modified_time
//   - the front matter has no `updated:` and the page shows an updated date anyway
//   (a Chinese page goes by the later of `updated:` and `updated_zh:`, scripts/reading-time.js updatedFor)
// Usage: node scripts/check-post-meta.js [--root <site copy>]   (npm run check-post-meta; in npm run build, precheck and CI)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { readingMinutes, readingLabel, updatedLabel, updatedFor, READING_LABEL } from './reading-time.js';

const rootArg = process.argv.indexOf('--root');
const ROOT = rootArg > 0 ? path.resolve(process.argv[rootArg + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const iso = d => new Date(d).toISOString().slice(0, 10);
const shown = (d, lang) => {
  const t = new Date(d);
  return lang === 'zh' ? `${t.getUTCFullYear()} 年 ${t.getUTCMonth() + 1} 月 ${t.getUTCDate()} 日`
    : `${MONTHS[t.getUTCMonth()]} ${t.getUTCDate()}, ${t.getUTCFullYear()}`;
};
const LANG_NAME = { en: 'English', zh: 'Chinese' };

const errors = [];
const fail = (file, msg) => errors.push(`${file}: ${msg}`);

function checkPage(file, fm, lang) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  const header = (html.match(/<header class="post-header">([\s\S]*?)<\/header>/) || [])[1];
  if (header === undefined) return fail(file, 'no post header');
  const metas = header.match(/<p class="post-meta">[\s\S]*?<\/p>/g) || [];
  if (metas.length !== 1) return fail(file, `expected 1 meta line (date, reading time) in the post header, found ${metas.length}`);
  if (!/^\s*<p class="post-meta">/.test(header)) fail(file, 'the meta line is not the first line of the post header');
  const meta = metas[0];

  // Published date
  const pub = meta.match(/^<p class="post-meta"><span><span class="post-meta-items"><time datetime="([^"]*)">([^<]*)<\/time>/);
  if (!pub) fail(file, 'the meta line does not start with the published date');
  else {
    if (pub[1] !== iso(fm.date)) fail(file, `published datetime ${pub[1]}, front matter date is ${iso(fm.date)}`);
    if (pub[2] !== shown(fm.date, lang)) fail(file, `published date "${pub[2]}", expected "${shown(fm.date, lang)}" (${LANG_NAME[lang]})`);
  }

  // Reading time
  const rt = [...meta.matchAll(/<span class="reading-time">([^<]*)<\/span>/g)].map(m => m[1]);
  if (rt.length !== 1) fail(file, `expected 1 reading time, found ${rt.length}`);
  else {
    const other = lang === 'zh' ? 'en' : 'zh';
    const m = READING_LABEL[lang].exec(rt[0]);
    if (!m) {
      fail(file, READING_LABEL[other].test(rt[0])
        ? `reading time "${rt[0]}" is in ${LANG_NAME[other]} on a ${LANG_NAME[lang]} page`
        : `reading time "${rt[0]}" is not in the form "${readingLabel(5, lang)}"`);
    } else {
      const article = (html.match(/<div class="post-content">([\s\S]*?)<\/article>/) || [])[1];
      const want = article === undefined ? null : readingMinutes(article);
      if (want === null) fail(file, 'no article content to time');
      else if (Number(m[1]) !== want) fail(file, `reading time says ${m[1]} min, the article reads in ${want} (scripts/reading-time.js)`);
    }
  }

  // Updated date: only from the front matter, and the same day as JSON-LD dateModified and article:modified_time
  const upd = [...meta.matchAll(/<time class="post-updated" datetime="([^"]*)">([^<]*)<\/time>/g)];
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => { try { return JSON.parse(m[1]); } catch { return {}; } })
    .find(b => b['@type'] === 'BlogPosting') || {};
  const modified = (html.match(/<meta property="article:modified_time" content="([^"]*)">/) || [])[1];
  const updated = updatedFor(fm.updated, fm.updated_zh, lang);
  if (updated) {
    const want = iso(updated);
    if (upd.length !== 1) fail(file, `front matter has updated: ${want} but the page shows ${upd.length ? upd.length + ' updated dates' : 'no updated date'}`);
    else {
      const [, dt, text] = upd[0];
      if (dt !== want) fail(file, `updated datetime ${dt}, front matter updated is ${want}`);
      if (ld.dateModified !== dt) fail(file, `updated datetime ${dt} differs from JSON-LD dateModified ${ld.dateModified}`);
      if (modified !== dt) fail(file, `updated datetime ${dt} differs from article:modified_time ${modified}`);
      const label = updatedLabel(shown(updated, lang), lang);
      if (text !== label) fail(file, `updated date "${text}", expected "${label}" (${LANG_NAME[lang]})`);
    }
  } else if (upd.length || /Updated|更新/.test(meta)) {
    fail(file, 'shows an updated date, but the front matter has no updated:');
  }
}

let pages = 0;
const srcDir = path.join(ROOT, 'src', 'posts');
for (const f of fs.readdirSync(srcDir).filter(f => f.endsWith('.md')).sort()) {
  const slug = f.slice(0, -3);
  const fm = matter(fs.readFileSync(path.join(srcDir, f), 'utf-8')).data;
  for (const lang of ['en', 'zh']) {
    const dir = lang === 'zh' ? 'zh/posts' : 'posts';
    const files = [`${dir}/${slug}.html`, `${dir}/${slug}/index.html`];
    if (lang === 'zh' && !fs.existsSync(path.join(ROOT, files[0]))) continue; // English-only post
    for (const file of files) {
      if (!fs.existsSync(path.join(ROOT, file))) { fail(file, 'page not built'); continue; }
      checkPage(file, fm, lang);
      pages++;
    }
  }
}

if (errors.length) {
  for (const e of errors) console.error(`  ${e}`);
  console.error(`Post meta: ${errors.length} problem(s) on ${pages} post pages`);
  process.exit(1);
}
console.log(`Post meta: ${pages} post pages, date, reading time and updated date OK`);
