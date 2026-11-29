import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import matter from 'gray-matter';
import { marked } from 'marked';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.join(__dirname, '..');

const SITE_URL = 'https://shiqimei.github.io';
const SITE_TITLE = 'Shiqi Mei';
const SITE_DESCRIPTION = 'notes on software, systems, and tools';

// Configure marked for syntax highlighting classes
marked.setOptions({
  gfm: true,
  breaks: false
});

// Custom renderer to add language classes to code blocks
const renderer = {
  code({ text, lang }) {
    const language = lang || 'text';
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
    return `<pre><code class="language-${language}">${escaped}</code></pre>`;
  }
};
marked.use({ renderer });

// Date formatting: "Mon D, YYYY"
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function formatDate(date) {
  const d = new Date(date);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function parseDate(dateStr) {
  return new Date(dateStr);
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Fix CommonMark emphasis edge case: **text ending with punctuation**followed-by-non-whitespace
// fails because the closing ** doesn't form a valid right-flanking delimiter run.
// Pre-convert these to <strong> HTML tags so marked passes them through correctly.
function fixEmphasis(md) {
  return md.replace(/\*\*([^*\n]+[)\]}>!?.,;:'"])\*\*(?=\S)/g, '<strong>$1</strong>');
}

// Process markdown body, handling content inside HTML block elements like <div>
// marked follows CommonMark and skips markdown processing inside HTML blocks.
// This function splits on div wrappers, processes each section's markdown, and reassembles.
function processMarkdown(body) {
  body = fixEmphasis(body);
  const divRegex = /(<div\b[^>]*>)\s*\n([\s\S]*?)\n\s*(<\/div>)/g;
  let lastIndex = 0;
  let result = '';
  let match;

  while ((match = divRegex.exec(body)) !== null) {
    // Process markdown before this div block
    const before = body.slice(lastIndex, match.index);
    if (before.trim()) {
      result += marked(before);
    }

    // Process markdown inside the div block
    const openTag = match[1];
    const innerMarkdown = match[2];
    const closeTag = match[3];
    result += openTag + '\n' + marked(innerMarkdown.trim()) + '\n' + closeTag;

    lastIndex = match.index + match[0].length;
  }

  // Process any remaining markdown after the last div
  const remaining = body.slice(lastIndex);
  if (remaining.trim()) {
    result += marked(remaining);
  }

  return result || marked(body);
}

// Read and parse markdown files
function readMarkdownFiles(dir) {
  const files = [];
  const dirPath = path.join(ROOT, dir);

  if (!fs.existsSync(dirPath)) {
    return files;
  }

  for (const file of fs.readdirSync(dirPath)) {
    if (!file.endsWith('.md')) continue;

    const filePath = path.join(dirPath, file);
    const content = fs.readFileSync(filePath, 'utf-8');
    const { data, content: body } = matter(content);
    const slug = file.replace('.md', '');

    files.push({
      slug,
      title: data.title,
      date: data.date,
      excerpt: data.excerpt || '',
      ogImage: data.ogImage || '',
      content: body,
      html: processMarkdown(body)
    });
  }

  // Sort by date descending
  files.sort((a, b) => new Date(b.date) - new Date(a.date));
  return files;
}

// Read template files
function readTemplate(name) {
  return fs.readFileSync(path.join(ROOT, 'templates', name), 'utf-8');
}

// Generate post HTML files
// Creates both /posts/slug.html AND /posts/slug/index.html for extensionless URL support
function generatePosts(posts) {
  const template = readTemplate('post.html');
  const postsDir = path.join(ROOT, 'posts');

  if (!fs.existsSync(postsDir)) {
    fs.mkdirSync(postsDir, { recursive: true });
  }

  for (const post of posts) {
    const postUrl = `${SITE_URL}/posts/${post.slug}`;
    const title = escapeAttribute(post.title);
    const description = escapeAttribute(post.excerpt);
    const socialMeta = post.ogImage ? (() => {
      const ogImageUrl = new URL(post.ogImage, SITE_URL).href;
      return `  <meta name="description" content="${description}">
  <link rel="canonical" href="${postUrl}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Shiqi Mei">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${postUrl}">
  <meta property="og:image" content="${ogImageUrl}">
  <meta property="og:image:secure_url" content="${ogImageUrl}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${title}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${ogImageUrl}">
  <meta name="twitter:image:alt" content="${title}">
`;
    })() : '';
    const html = template
      .replace(/\{\{TITLE\}\}/g, title)
      .replace(/\{\{DESCRIPTION\}\}/g, description)
      .replace(/\{\{URL\}\}/g, postUrl)
      .replace(/\{\{SOCIAL_META\}\}/g, socialMeta)
      .replace(/\{\{DATE\}\}/g, formatDate(post.date))
      .replace(/\{\{CONTENT\}\}/g, post.html);

    // Generate /posts/slug.html (traditional)
    fs.writeFileSync(path.join(postsDir, `${post.slug}.html`), html);

    // Generate /posts/slug/index.html (extensionless URL support)
    const slugDir = path.join(postsDir, post.slug);
    if (!fs.existsSync(slugDir)) {
      fs.mkdirSync(slugDir, { recursive: true });
    }
    fs.writeFileSync(path.join(slugDir, 'index.html'), html);
  }

  console.log(`Generated ${posts.length} posts`);
}

// Sketchbook card art: soft tints and hand-drawn doodles, cycled per post
const CARD_TINTS = [
  { bg: '#f6e3d8', accent: '#d0704a' },
  { bg: '#e5eadf', accent: '#7d8c6b' },
  { bg: '#e1e8ee', accent: '#6f8fa8' },
  { bg: '#f1e6cf', accent: '#b8893a' },
];
const CARD_DOODLES = [
  '<path d="M14 80 C 40 30, 68 30, 80 60 S 128 90, 146 22" stroke="ACCENT"/><circle cx="146" cy="22" r="6"/>',
  '<rect x="22" y="26" width="48" height="48" rx="10" stroke="ACCENT"/><path d="M74 50 H 98"/><circle cx="122" cy="50" r="22"/><path d="M114 50 l6 7 l11 -13" stroke="ACCENT"/>',
  '<circle cx="50" cy="38" r="14"/><path d="M28 86 C 30 60, 70 60, 72 86"/><rect x="96" y="34" width="42" height="34" rx="10" stroke="ACCENT"/><path d="M74 56 C 82 50, 90 50, 96 52" stroke-dasharray="4 5"/>',
  '<rect x="26" y="18" width="108" height="64" rx="8"/><path d="M38 40 l10 8 l-10 8" stroke="ACCENT"/><path d="M56 58 H 80"/>',
  '<circle cx="40" cy="50" r="10" stroke="ACCENT"/><circle cx="90" cy="26" r="8"/><circle cx="96" cy="76" r="8"/><circle cx="132" cy="50" r="10"/><path d="M50 46 L 82 30 M50 54 L 88 72 M98 30 L 124 46 M104 72 L 124 56"/>',
  '<path d="M30 70 L 80 84 L 130 70 L 80 56 Z"/><path d="M30 54 L 80 68 L 130 54 L 80 40 Z" stroke="ACCENT"/><path d="M30 38 L 80 52 L 130 38 L 80 24 Z"/>',
];

// Generate index.html with timeline
function generateIndex(posts) {
  const template = readTemplate('index.html');

  const timelineHtml = posts.map((post, i) => {
    const tint = CARD_TINTS[i % CARD_TINTS.length];
    const doodle = CARD_DOODLES[i % CARD_DOODLES.length].replace(/ACCENT/g, tint.accent);
    return `      <a class="post-card${i === 0 ? ' featured' : ''}" href="posts/${post.slug}">
        <div class="post-card-thumb" style="background:${tint.bg}" aria-hidden="true">
          <svg class="sketch" viewBox="0 0 160 100">${doodle}</svg>
        </div>
        <div class="post-card-body">
          <time class="post-card-date">${formatDate(post.date)}</time>
          <h2 class="post-card-title">${post.title}</h2>
          <p class="post-card-excerpt">${post.excerpt}</p>
        </div>
      </a>`;
  }).join('\n');

  const html = template.replace('{{TIMELINE}}', timelineHtml);
  fs.writeFileSync(path.join(ROOT, 'index.html'), html);
  console.log('Generated index.html');
}

// Generate gists.html
function generateGists(gists) {
  const template = readTemplate('gists.html');

  const gistsHtml = gists.map(gist => `      <article class="gist" id="${gist.slug}">
        <header class="gist-header">
          <h2 class="gist-title">${gist.title}</h2>
          <time class="gist-date">${formatDate(gist.date)}</time>
        </header>
        <div class="gist-content">
          ${gist.html}
        </div>
      </article>`).join('\n\n');

  const html = template.replace('{{GISTS}}', gistsHtml);
  fs.writeFileSync(path.join(ROOT, 'gists.html'), html);
  console.log(`Generated gists.html with ${gists.length} gists`);
}

// Generate search-index.json
function generateSearchIndex(posts, gists) {
  // Read projects from projects.html (keep projects manual for now)
  const projectsHtml = fs.readFileSync(path.join(ROOT, 'projects.html'), 'utf-8');
  const projectMatches = projectsHtml.matchAll(/<article class="project" id="([^"]+)"[\s\S]*?<h2 class="project-title">([^<]+)<\/h2>[\s\S]*?<p class="project-tagline">([^<]+)<\/p>/g);

  const projects = [];
  for (const match of projectMatches) {
    projects.push({
      type: 'project',
      title: match[2],
      excerpt: match[3],
      date: formatDate(new Date()), // Use current date for projects
      url: `projects.html#${match[1]}`
    });
  }

  const index = [
    ...projects,
    ...posts.map(p => ({
      type: 'post',
      title: p.title,
      excerpt: p.excerpt,
      date: formatDate(p.date),
      url: `posts/${p.slug}`
    })),
    ...gists.map(g => ({
      type: 'gist',
      title: g.title,
      excerpt: g.excerpt || g.title,
      date: formatDate(g.date),
      url: `gists.html#${g.slug}`
    }))
  ];

  // Sort by date descending
  index.sort((a, b) => {
    const dateA = parseDate(a.date);
    const dateB = parseDate(b.date);
    return dateB - dateA;
  });

  fs.writeFileSync(
    path.join(ROOT, 'search-index.json'),
    JSON.stringify(index, null, 2)
  );
  console.log(`Generated search-index.json with ${index.length} entries`);
}

// Generate sitemap.xml
function generateSitemap(posts, gists) {
  const urls = [
    SITE_URL + '/',
    SITE_URL + '/about.html',
    SITE_URL + '/gists.html',
    SITE_URL + '/projects.html',
    ...posts.map(p => `${SITE_URL}/posts/${p.slug}`),
    ...gists.map(g => `${SITE_URL}/gists.html#${g.slug}`)
  ];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url => `  <url>
    <loc>${url}</loc>
  </url>`).join('\n')}
</urlset>`;

  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), xml);
  console.log('Generated sitemap.xml');
}

// Generate robots.txt
function generateRobots() {
  const robots = `User-agent: *
Allow: /

Sitemap: ${SITE_URL}/sitemap.xml
`;

  fs.writeFileSync(path.join(ROOT, 'robots.txt'), robots);
  console.log('Generated robots.txt');
}

// Generate llms.txt
function generateLlmsTxt(posts, gists) {
  const content = `# ${SITE_TITLE}

> ${SITE_DESCRIPTION}

## About

Personal blog by Shiqi Mei, a software engineer focused on AI-powered developer tools.

## Posts

${posts.map(p => `- [${p.title}](${SITE_URL}/posts/${p.slug}) - ${formatDate(p.date)}`).join('\n')}

## Gists

${gists.map(g => `- [${g.title}](${SITE_URL}/gists.html#${g.slug}) - ${formatDate(g.date)}`).join('\n')}

## Contact

- Website: ${SITE_URL}
- GitHub: https://github.com/shiqimei
- Email: shiqi.mei@outlook.com
`;

  fs.writeFileSync(path.join(ROOT, 'llms.txt'), content);
  console.log('Generated llms.txt');
}

// Main build function
function build() {
  console.log('Building site...\n');

  const posts = readMarkdownFiles('src/posts');
  const gists = readMarkdownFiles('src/gists');

  generatePosts(posts);
  generateIndex(posts);
  generateGists(gists);
  generateSearchIndex(posts, gists);
  generateSitemap(posts, gists);
  generateRobots();
  generateLlmsTxt(posts, gists);

  console.log('\nBuild complete!');
}

build();
