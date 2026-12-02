// Structured data check (schema.org JSON-LD), the part of a rich-results test that needs no network.
// Every post (both generated files: posts/slug.html and posts/slug/index.html) must carry exactly one
// BlogPosting whose fields match the post's front matter; the home page must carry WebSite and Person.
// Every JSON-LD block on any page must be valid JSON. Fields outside the known list fail, so nothing
// is added that the front matter does not say.
// Usage: node scripts/check-jsonld.js [--show slug|index ...]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_URL = 'https://shiqimei.github.io';
const PERSON_ID = `${SITE_URL}/#person`;
const WEBSITE_ID = `${SITE_URL}/#website`;

const POST_FIELDS = new Set(['@context', '@type', '@id', 'mainEntityOfPage', 'url', 'headline', 'description',
  'datePublished', 'dateModified', 'inLanguage', 'author', 'image', 'isPartOf', 'workTranslation']);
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

function checkPost(file, fm, slug) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf-8');
  const { blocks, errors } = readJsonLd(html);
  const url = `${SITE_URL}/posts/${slug}`;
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
  want('headline', fm.title);
  want('url', url);
  want('mainEntityOfPage', url);
  want('datePublished', isoDate(fm.date));
  want('inLanguage', 'en');
  if (fm.excerpt) want('description', fm.excerpt);
  else if (p.description !== undefined) errors.push('description set but the front matter has no excerpt');
  if (fm.updated) want('dateModified', isoDate(fm.updated));
  else if (p.dateModified !== undefined) errors.push('dateModified set but the front matter has no updated date');
  if (fm.ogImage) want('image', new URL(fm.ogImage, SITE_URL).href);
  else if (p.image !== undefined) errors.push('image set but the front matter has no ogImage');
  for (const k of ['datePublished', 'dateModified']) if (p[k] && !ISO_DATE.test(p[k])) errors.push(`${k} is not ISO 8601: ${p[k]}`);
  const a = p.author;
  if (!a || a['@type'] !== 'Person' || !a.name || !/^https:\/\//.test(a.url || '')) errors.push(`author must be a Person with name and absolute url: ${JSON.stringify(a)}`);
  if (p.headline && p.headline.length > 110) errors.push(`headline is ${p.headline.length} characters (Google shows up to 110)`);
  const og = (html.match(/<meta property="og:url" content="([^"]*)"/) || [])[1];
  if (og && og !== p.url) errors.push(`url ${p.url} differs from og:url ${og}`);
  const t = p.workTranslation;
  if (t && (t.inLanguage !== 'zh-CN' || t.url !== `${url}?lang=zh`)) errors.push(`workTranslation is ${JSON.stringify(t)}`);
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
    const { data } = matter(fs.readFileSync(path.join(postsDir, f), 'utf-8'));
    for (const file of [`posts/${slug}.html`, `posts/${slug}/index.html`]) {
      if (!fs.existsSync(path.join(ROOT, file))) results.push({ file, blocks: [], errors: ['file missing'] });
      else results.push(checkPost(file, data, slug));
    }
  }
  // Any other page that carries JSON-LD must at least be valid JSON
  for (const file of ['about.html', 'projects.html', 'gists.html']) {
    const { errors } = readJsonLd(fs.readFileSync(path.join(ROOT, file), 'utf-8'));
    results.push({ file, blocks: [], errors });
  }

  for (const s of show) {
    const file = s === 'index' ? 'index.html' : `posts/${s}.html`;
    const r = results.find(r => r.file === file);
    console.log(`${file}\n${r ? JSON.stringify(r.blocks, null, 2) : '(not checked)'}\n`);
  }

  const failed = results.filter(r => r.errors.length);
  for (const r of failed) for (const e of r.errors) console.error(`  ${r.file}: ${e}`);
  const checked = results.filter(r => r.file !== 'about.html' && r.file !== 'projects.html' && r.file !== 'gists.html').length;
  if (failed.length) {
    console.error(`\nStructured data: ${failed.length} file(s) with problems`);
    process.exit(1);
  }
  console.log(`Structured data: ${checked} pages OK (BlogPosting on every post, WebSite + Person on the home page)`);
}

main();
