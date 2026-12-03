// Structured data check (schema.org JSON-LD), the part of a rich-results test that needs no network.
// Every post (both generated files: posts/slug.html and posts/slug/index.html) must carry exactly one
// BlogPosting whose fields match the post's front matter; the home page must carry WebSite and Person.
// Every JSON-LD block on any page must be valid JSON. Fields outside the known list fail, so nothing
// is added that the front matter does not say. A Chinese page (/zh/posts/slug) carries its own
// BlogPosting (inLanguage zh-CN, translationOfWork -> English page, no description because the
// front matter has no Chinese summary); the English one points to it with workTranslation.
// Usage: node scripts/check-jsonld.js [--show slug|index ...]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { updatedFor } from './reading-time.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_URL = 'https://shiqimei.github.io';
const PERSON_ID = `${SITE_URL}/#person`;
const WEBSITE_ID = `${SITE_URL}/#website`;

const POST_FIELDS = new Set(['@context', '@type', '@id', 'mainEntityOfPage', 'url', 'headline', 'description',
  'datePublished', 'dateModified', 'inLanguage', 'author', 'image', 'isPartOf', 'workTranslation', 'translationOfWork']);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;

const isoDate = d => new Date(d).toISOString().slice(0, 10);

// Parsed JSON-LD blocks of a page; a block that is not valid JSON is reported as an error
export function readJsonLd(html) {
  const blocks = [];
  const errors = [];
  for (const m of html.matchAll(/<script\b[^>]*\btype="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      blocks.push(JSON.parse(m[1]));
    } catch (e) {
      errors.push(`JSON-LD is not valid JSON: ${e.message}`);
    }
  }
  return { blocks, errors };
}

function checkPost(file, fm, slug, lang = 'en') {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  const { blocks, errors } = readJsonLd(html);
  const enUrl = `${SITE_URL}/posts/${slug}`;
  const zhUrl = `${SITE_URL}/zh/posts/${slug}`;
  const url = lang === 'zh' ? zhUrl : enUrl;
  const posts = blocks.filter(b => b['@type'] === 'BlogPosting');
  if (posts.length !== 1) {
    errors.push(`expected 1 BlogPosting, found ${posts.length}`);
    return { file, blocks, errors };
  }
  const p = posts[0];
  const want = (key, value) => {
    if (p[key] === undefined || p[key] === '') errors.push(`missing ${key}`);
    else if (value !== undefined && p[key] !== value) errors.push(`${key} is ${JSON.stringify(p[key])}, expected ${JSON.stringify(value)}`);
  };
  if (p['@context'] !== 'https://schema.org') errors.push(`@context is ${p['@context']}`);
  want('headline', lang === 'zh' && fm.title_zh ? fm.title_zh : fm.title);
  want('url', url);
  want('mainEntityOfPage', url);
  want('datePublished', isoDate(fm.date));
  want('inLanguage', lang === 'zh' ? 'zh-CN' : 'en');
  if (fm.excerpt && lang === 'en') want('description', fm.excerpt);
  else if (p.description !== undefined) errors.push(lang === 'zh' ? 'description set on the Chinese page, but the front matter has no Chinese summary' : 'description set but the front matter has no excerpt');
  if (p['@id'] !== `${url}#article`) errors.push(`@id is ${p['@id']}`);
  const updated = updatedFor(fm.updated, fm.updated_zh, lang); // the Chinese page goes by the later of updated / updated_zh
  if (updated) want('dateModified', isoDate(updated));
  else if (p.dateModified !== undefined) errors.push('dateModified set but the front matter has no updated date');
  // image (only for a post with ogImage) is the page's own og:image: the Chinese card on the Chinese page
  if (fm.ogImage) want('image', new URL(lang === 'zh' && fm.title_zh ? `/images/og/zh/${slug}.png` : fm.ogImage, SITE_URL).href);
  else if (p.image !== undefined) errors.push('image set but the front matter has no ogImage');
  for (const k of ['datePublished', 'dateModified']) if (p[k] && !ISO_DATE.test(p[k])) errors.push(`${k} is not ISO 8601: ${p[k]}`);
  const a = p.author;
  if (!a || a['@type'] !== 'Person' || !a.name || !/^https:\/\//.test(a.url || '')) errors.push(`author must be a Person with name and absolute url: ${JSON.stringify(a)}`);
  if (p.headline && p.headline.length > 110) errors.push(`headline is ${p.headline.length} characters (Google shows up to 110)`);
  const og = (html.match(/<meta property="og:url" content="([^"]*)"/) || [])[1];
  if (og && og !== p.url) errors.push(`url ${p.url} differs from og:url ${og}`);
  const ogImage = (html.match(/<meta property="og:image" content="([^"]*)"/) || [])[1];
  if (p.image !== undefined && ogImage && new URL(ogImage, SITE_URL).href !== p.image) errors.push(`image ${p.image} differs from og:image ${ogImage}`);
  const zhPage = fs.existsSync(path.join(ROOT, `zh/posts/${slug}.html`));
  const link = (key, want) => {
    const t = p[key];
    if (!want) { if (t !== undefined) errors.push(`unexpected ${key}`); return; }
    if (!t || t['@type'] !== 'BlogPosting' || t.inLanguage !== want.inLanguage || t.url !== want.url || t['@id'] !== `${want.url}#article`) {
      errors.push(`${key} is ${JSON.stringify(t)}, expected ${want.inLanguage} ${want.url}`);
    }
  };
  link('workTranslation', lang === 'en' && zhPage ? { inLanguage: 'zh-CN', url: zhUrl } : null);
  link('translationOfWork', lang === 'zh' ? { inLanguage: 'en', url: enUrl } : null);
  for (const k of Object.keys(p)) if (!POST_FIELDS.has(k)) errors.push(`unexpected field ${k}`);
  return { file, blocks, errors };
}

function checkHome() {
  const file = 'index.html';
  const { blocks, errors } = readJsonLd(fs.readFileSync(path.join(ROOT, file), 'utf-8'));
  const nodes = blocks.flatMap(b => b['@graph'] ? b['@graph'].map(n => ({ '@context': b['@context'], ...n })) : [b]);
  for (const type of ['WebSite', 'Person']) {
    const found = nodes.filter(n => n['@type'] === type);
    if (found.length !== 1) { errors.push(`expected 1 ${type}, found ${found.length}`); continue; }
    const n = found[0];
    if (n['@context'] !== 'https://schema.org') errors.push(`${type} @context is ${n['@context']}`);
    if (!n.name) errors.push(`${type} has no name`);
    if (n.url !== `${SITE_URL}/`) errors.push(`${type} url is ${n.url}`);
    if (n['@id'] !== (type === 'WebSite' ? WEBSITE_ID : PERSON_ID)) errors.push(`${type} @id is ${n['@id']}`);
  }
  return { file, blocks, errors };
}

function main() {
  const show = process.argv.includes('--show') ? process.argv.slice(process.argv.indexOf('--show') + 1) : [];
  const results = [checkHome()];
  const postsDir = path.join(ROOT, 'src/posts');
  for (const f of fs.readdirSync(postsDir).filter(f => f.endsWith('.md')).sort()) {
    const slug = f.replace(/\.md$/, '');
    const { data, content } = matter(fs.readFileSync(path.join(postsDir, f), 'utf-8'));
    const bilingual = /<div class="lang-en">/.test(content) && /<div class="lang-zh">/.test(content);
    const files = [[`posts/${slug}.html`, 'en'], [`posts/${slug}/index.html`, 'en']];
    if (bilingual) files.push([`zh/posts/${slug}.html`, 'zh'], [`zh/posts/${slug}/index.html`, 'zh']);
    for (const [file, lang] of files) {
      if (!fs.existsSync(path.join(ROOT, file))) results.push({ file, blocks: [], errors: ['file missing'] });
      else results.push(checkPost(file, data, slug, lang));
    }
  }
  // Any other page that carries JSON-LD must at least be valid JSON
  for (const file of ['about.html', 'projects.html', 'gists.html', 'zh/index.html', 'zh/about.html', 'zh/projects.html', 'zh/gists.html']) {
    const { errors } = readJsonLd(fs.readFileSync(path.join(ROOT, file), 'utf-8'));
    results.push({ file, blocks: [], errors });
  }

  for (const s of show) {
    const file = s === 'index' ? 'index.html' : s.startsWith('zh/') ? `zh/posts/${s.slice(3)}.html` : `posts/${s}.html`;
    const r = results.find(r => r.file === file);
    console.log(`${file}\n${r ? JSON.stringify(r.blocks, null, 2) : '(not checked)'}\n`);
  }

  const failed = results.filter(r => r.errors.length);
  for (const r of failed) for (const e of r.errors) console.error(`  ${r.file}: ${e}`);
  const checked = results.filter(r => r.file === 'index.html' || /posts\//.test(r.file)).length;
  if (failed.length) {
    console.error(`\nStructured data: ${failed.length} file(s) with problems`);
    process.exit(1);
  }
  console.log(`Structured data: ${checked} pages OK (BlogPosting on every post, WebSite + Person on the home page)`);
}

main();
