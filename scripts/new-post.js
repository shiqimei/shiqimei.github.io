// Start a new bilingual post: writes src/posts/<slug>.md (front matter + an English and a Chinese block)
// and creates images/<slug>/ for its figures, then runs scripts/check-posts.js on it and lists what is
// still to fill. Both languages live in the one file, as in every other post: the build turns the
// lang-en block into /posts/<slug> and the lang-zh block into /zh/posts/<slug>.
//
// Usage: npm run new-post -- <slug> [--title "English title"] [--title-zh "中文标题"]
//                                   [--date YYYY-MM-DD] [--topics a,b] [--excerpt "One or two sentences"]
//        npm run new-post -- --topics   lists the topics to pick from (scripts/topics.js)
// Anything not given is left as a TODO; CI (npm run check-posts) fails until no TODO is left.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DEFAULT_ROOT, SLUG_RE, isValidDate, checkPost, topicCounts, report } from './check-posts.js';
import { TOPICS, TOPIC_IDS, MERGED_TOPICS } from './topics.js';

const USAGE = 'Usage: npm run new-post -- <slug> [--title "English title"] [--title-zh "中文标题"] [--date YYYY-MM-DD] [--topics a,b] [--excerpt "…"]\n       npm run new-post -- --topics    (list the topics)';

function parseArgs(argv) {
  const opts = {}, rest = [];
  const names = { '--title': 'title', '--title-zh': 'titleZh', '--date': 'date', '--topics': 'topics', '--excerpt': 'excerpt', '--root': 'root' };
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    if (flag === '-h' || flag === '--help') opts.help = true;
    else if (names[flag]) {
      let value = inline !== undefined ? inline : argv[++i];
      // `--topics` alone lists the topics
      if (flag === '--topics' && inline === undefined && (value === undefined || value.startsWith('-'))) { if (value !== undefined) i--; value = true; }
      if (value === undefined) throw new Error(`${flag} needs a value`);
      opts[names[flag]] = value;
    } else if (flag.startsWith('-')) throw new Error(`unknown option ${flag}`);
    else rest.push(argv[i]);
  }
  if (rest.length > 1) throw new Error(`one slug only, got: ${rest.join(' ')} (quote titles: --title "My title")`);
  opts.slug = rest[0];
  return opts;
}

// Today on this computer's clock, YYYY-MM-DD
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Why this slug cannot be used, or null
export function slugProblem(slug, root = DEFAULT_ROOT) {
  if (!slug) return 'give a slug, e.g. npm run new-post -- my-new-post';
  if (!SLUG_RE.test(slug)) return `slug "${slug}" must be lowercase letters, digits and single hyphens, e.g. ${slug.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'my-new-post'}`;
  if (fs.existsSync(path.join(root, 'src/posts', slug + '.md'))) return `src/posts/${slug}.md already exists; pick another slug`;
  // Published or redirect addresses (a moved post keeps a stub at its old slug)
  for (const p of [`posts/${slug}.html`, `posts/${slug}`]) {
    if (fs.existsSync(path.join(root, p))) return `${p} already exists (an old address that redirects elsewhere); pick another slug`;
  }
  return null;
}

const q = s => JSON.stringify(s); // a JSON string is a valid double-quoted YAML string

// The topics to pick from, one per line: id, English / Chinese name, posts using it
export function topicList(counts = new Map(), prefix = '') {
  const width = Math.max(...TOPIC_IDS.map(t => t.length));
  return TOPICS.map(t => `${prefix}${t.id.padEnd(width)}  ${t.en} / ${t.zh} (${counts.get(t.id) || 0})`).join('\n');
}

export function template({ slug, title, titleZh, date, topics, excerpt, counts }) {
  const topicLine = topics && topics.length ? `topics: [${topics.join(', ')}]`
    : `topics: []  # TODO pick 1-3 (they are the home page filters; post counts in brackets):\n${topicList(counts, '#   ')}`;
  return `---
title: ${title ? q(title) : '"TODO English title"'}
title_zh: ${titleZh ? q(titleZh) : '"TODO 中文标题"'}
date: ${date}
# updated: YYYY-MM-DD  # optional, add later: the day of a real content change (not typo fixes); shown as "Updated …" / "…更新" under the title, also JSON-LD dateModified and article:modified_time; must not be before date
# updated_zh: YYYY-MM-DD  # optional, add later: a real change to the Chinese text only (e.g. sections translated later); the Chinese page shows the later of updated / updated_zh, the English page only updated
${topicLine}
excerpt: ${excerpt ? q(excerpt) : '"TODO One or two sentences for the home card, search, feed and share previews."'}
# The Chinese summary is the first paragraph of the lang-zh block (Chinese home card, feed, search and share card),
# so write that paragraph as one or two whole sentences. Optional card-only summaries, each one sentence of at most
# 160 columns (a Chinese character counts 2): description: "…" (English) / description_zh: "…" (Chinese)
---

<!-- TODO delete this note when the figures are in.
Figures go in /images/${slug}/ as hand-drawn SVG: plain vector paths drawn on paper (#faf7f0), no black background,
no SVG filter element and no CSS filter (they blur on phones; npm run bake-svg -- in.svg out.svg bakes a rough filter into the paths).
At least 700 wide. Put one in each language block, with alt text written in that block's language:
<img class="illustration" src="/images/${slug}/<name>.svg" alt="…">
The alt says in one or two sentences what the figure shows, as a reader who cannot see it needs it (not its title
or drawing style; 8+ English words, 12+ Chinese characters). A figure outside the blocks (shown in both) takes the
English alt plus data-alt-zh="中文说明". Pure decoration: alt="" role="presentation". npm run precheck checks this.
A photo (jpg/png/webp) at the top goes before the language blocks, with a phone-sized copy: see 写一篇新文章.md (照片).
The build makes its AVIF / WebP copies and <picture> (commit them with images/photos.json); do not convert by hand.
Sections: use ## and ### headings, the same ones in the same order in both blocks (the language switch takes the
reader to the same section; precheck fails otherwise). A long post (4+ of them and 800+ words) gets a contents list
in both languages from the build, with an id for every heading; do not write one by hand.
Publish: npm run precheck, then npm run build, then commit the post AND what the build wrote (posts/, zh/,
images/og/, images/feed/, feeds, sitemap, search files): CI fails when a rebuild changes a file.
-->

<div class="lang-en">

TODO Write the English post.

</div>

<div class="lang-zh">

TODO 写中文正文。

</div>
`;
}

export function newPost(argv, { log = console.log, root: defaultRoot = DEFAULT_ROOT } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    log(`new-post: ${e.message}\n${USAGE}`);
    return 1;
  }
  if (opts.help) { log(USAGE); return 0; }
  if (opts.topics === true) { log(`Topics (npm run new-post -- <slug> --topics a,b):\n${topicList(topicCounts(opts.root ? path.resolve(opts.root) : defaultRoot), '  ')}`); return 0; }
  const root = opts.root ? path.resolve(opts.root) : defaultRoot;

  const problems = [];
  const slugIssue = slugProblem(opts.slug, root);
  if (slugIssue) problems.push(slugIssue);
  const date = opts.date || today();
  if (!isValidDate(date)) problems.push(`--date "${date}" must be a real date written YYYY-MM-DD`);
  const topics = opts.topics ? opts.topics.split(',').map(t => t.trim()).filter(Boolean) : [];
  if (topics.length > 3) problems.push(`--topics: give 1-3, got ${topics.length}`);
  for (const t of topics) {
    if (!TOPIC_IDS.includes(t)) problems.push(`--topics: "${t}" is not one of the site's topics${MERGED_TOPICS[t] ? ` (merged into "${MERGED_TOPICS[t]}")` : ''}; pick from:\n${topicList(topicCounts(root), '      ')}`);
  }
  if (problems.length) {
    for (const p of problems) log(`  ✗ ${p}`);
    log(`new-post: nothing written\n${USAGE}`);
    return 1;
  }

  const file = path.join(root, 'src/posts', opts.slug + '.md');
  const counts = topicCounts(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, template({ ...opts, date, topics, counts }), { flag: 'wx' });
  fs.mkdirSync(path.join(root, 'images', opts.slug), { recursive: true });
  log(`new-post: wrote src/posts/${opts.slug}.md and created images/${opts.slug}/`);

  const result = checkPost(file, { root });
  report([{ slug: opts.slug, ...result }], { allowTodo: true, log });
  log(`Next: write both blocks and fill every TODO
  npm run dev -- ${opts.slug}    (live preview: prints the English and Chinese addresses; pages reload as you save)
then
  npm run precheck -- ${opts.slug}    (builds this post and says, item by item, whether it can be published)
  npm run build    (builds the whole site and also runs the browser checks), then commit everything it wrote
Guide (命令、必填字段、常见报错): 写一篇新文章.md`);
  return result.errors.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(newPost(process.argv.slice(2)));
}
