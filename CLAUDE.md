# Project Memory

## Overview

Static blog site for Shiqi Mei hosted at https://shiqimei.github.io

## Structure

```
./
├── src/
│   ├── posts/*.md       # Markdown source files for posts
│   └── gists/*.md       # Markdown source files for gists
├── templates/           # HTML templates
│   ├── post.html        # Single post template
│   ├── index.html       # Homepage template
│   └── gists.html       # Gists page template
├── scripts/
│   ├── build.js         # Build script
│   └── og-images.js     # Share preview images (images/og/)
├── package.json         # Dependencies
├── posts/               # Generated HTML posts
├── index.html           # Generated homepage
├── gists.html           # Generated gists page
├── search-index.json    # Generated search index
├── sitemap.xml          # Generated sitemap (English and /zh/ addresses linked with hreflang)
├── feed.xml             # Generated RSS, English
├── zh/                  # Generated Chinese pages: index/about/projects/gists.html, posts/<slug>(.html|/index.html), feed.xml
├── robots.txt           # Generated robots file
├── llms.txt             # Generated AI-friendly description
├── css/style.css        # Shared styles (Sketchbook theme)
├── js/search.js         # Command palette search
└── about.html           # Static page (not generated)
```

## Build System

### Adding Content

The author's guide, in Chinese, is `写一篇新文章.md` (commands, fields, figures, photos, common errors; BLO-56): keep it in step when a command, field or check message changes.

New post (both languages in one file, as every post is):

```bash
npm run new-post -- <slug> [--title "English title"] [--title-zh "中文标题"] [--date YYYY-MM-DD] [--topics a,b] [--excerpt "…"]
```

- Writes `src/posts/<slug>.md` with every front matter field, an English and a Chinese block, and a note on figures; creates `images/<slug>/` for them. Anything not passed is a `TODO`. `--date` defaults to today on this computer
- Refuses (and writes nothing) when the slug is not lowercase-hyphenated, is taken by a post, or is an old redirect address (`posts/<slug>.html`), or the date is not a real `YYYY-MM-DD`
- `--topics` takes 1-3 of the site's topics and refuses any other; `npm run new-post -- --topics` lists them with their English / Chinese names and post counts, and the template's `topics:` comment lists them too
- The template's comments cover the Chinese summary (first lang-zh paragraph, or `description_zh`), photos, paired sections and committing the built files
- SVG drawn with a feTurbulence rough filter: `npm run bake-svg -- in.svg out.svg` (`scripts/bake-rough-svg.js`, needs Chrome) bakes it into the paths
- Then runs the post check on it and lists what is still to fill. Fill every TODO, `npm run precheck -- <slug>`, then `npm run build`. The full build needs real text in both blocks (the search check wants 200+ characters each)

Live preview while writing (BLO-48):

```bash
npm run dev [-- <slug>] [--port N] [--host H]
```

- `scripts/dev.js` serves the repo root like GitHub Pages (`/posts/x` → `posts/x.html`, `/zh/` → `zh/index.html`, `404.html` with status 404; `src/`, `scripts/`, `templates/` are not served) on port 4000 (next free one if taken; `--port` fixes it), on 0.0.0.0, and prints the English and Chinese addresses, plus the LAN address for a phone
- Watches `src/ templates/ css/ js/ images/ scripts/ fonts/` and `about.html`, `projects.html` (one non-recursive `fs.watch` per directory: Node's recursive watch on Linux loses a file that an editor or git replaces). Not watched: `images/og/`, `images/feed/`, generated pages
- On save it runs og-images.js, feed-images.js and build.js (the same as precheck's build; about 0.8 s, 1.2 s when a title changes and a share card is drawn). build.js is not incremental: home, feeds, search and "Reading on" depend on every post, and the full run is fast enough. It writes exactly what `npm run build` writes, so the committed-site check (`node scripts/build.js && git diff --exit-code`) is unaffected. It does not run the checks
- It hashes the served HTML before and after and reloads only the open tabs whose page changed (EventSource `/__dev/events`); `css/`, `js/`, `fonts/`, `images/` changes reload every tab
- The reload script (`<script src="/__dev/reload.js" defer>`) is inserted into HTML responses only, never written to a file. Being same-origin, it runs under each page's real CSP (`script-src 'self'`, `connect-src 'self'`), so the preview also catches CSP breakage
- After a rebuild caused by a post (`src/posts/<slug>.md`, `images/<slug>/`) it runs `precheck -- <slug> --no-build` in the background and prints the ✗ items; never blocking. A failed build keeps serving the last good one
- Test: `scripts/tests/dev.test.js` (copy of the site in a temp dir). Its waits follow the server's readiness, not a fixed clock (BLO-52): `dev.state()` says how many saves were noticed and whether a save, rebuild or precheck is still pending, and reload/precheck events carry the save's `batch`. A wait lasts while the server works on the save (alone ~2 s, over 20 s on a CI runner busy with the browser tests run beside it) and fails at once when the server is done without the event, or when the save goes unnoticed for 10 s

Before pushing a new or edited post (BLO-40):

```bash
npm run precheck [-- <slug> ...] [--external] [--no-build] [--all] [--base <ref>]
```

- `scripts/precheck.js` rebuilds (og-images.js, build.js), then runs check-posts (strict), `og-images --check`, check-links, check-meta, check-jsonld and check-share, (after the build, these run side by side, BLO-52: about 0.65 s instead of 1.1 s for one post) and sorts what they report into ✓/✗ items: build; both languages (fields, blocks, both pages built, no TODO); figures; Chinese half-width punctuation; share cards; links and anchors; sections paired across languages (check-links, BLO-54, pointed at the Markdown heading); metadata; feeds; alt text; page speed (check-perf: a photo without phone-sized srcset copies fails here, not only in `npm run build`, BLO-56); author name. Problems in built pages are pointed back to the Markdown line. It holds no check logic of its own: change a rule in the check script and both precheck and CI follow
- Without a slug: posts whose `src/posts/<slug>.md` or `images/<slug>/` changed against origin/main (committed, uncommitted, untracked). Problems elsewhere on the site are listed as "elsewhere on the site" and still fail, since CI would
- `--external` checks this post's external links online (check-links `--external-posts`); off by default. `--no-build` checks the files as they are
- CI runs `npm run precheck -- --all --no-build` in place of the separate check-posts / check-links / check-meta / check-og-images / check-jsonld / check-share steps. The browser checks (HTML, a11y, search, topics, 404, CSP, figure viewer) stay in `npm run build` and CI

`scripts/check-posts.js` (`npm run check-posts [-- slug ...]`) checks the Markdown sources: slug format; title, title_zh, date, excerpt and 1-3 topics present, each one of the site's topics (`scripts/topics.js`; a merged old name gets a "merged into" hint), and no unknown field (`titleZh`, `tags`… get a "did you mean"); `date` / `updated` real `YYYY-MM-DD` dates; title_zh has Chinese and only characters the share-card font has; at least one `lang-en` and one `lang-zh` block, the same number of each, none empty; images use `/images/...`, exist, carry no CSS filter, and an SVG has no `<filter>`, no CSS filter and no dark background; in `lang-zh` blocks no half-width `"…"` next to or around Chinese and no `(…)` around Chinese (code, links, HTML tags, entities skipped; `中文 (English)` glosses pass; literal example formats kept on purpose are in `KEPT_HALF_WIDTH`, BLO-32); no `TODO` left. With slugs, it also warns about a topic no other post uses.
It is the first step of `npm run build` with `--allow-todo` (TODOs listed, not fatal, so a draft builds) and runs strict in CI, with `npm test` (`scripts/tests/`, samples written to a temp dir only). Link, language-pair and output checks stay in check-links and the other checks; this one does not repeat them on the built site.

Gists: create `src/gists/<slug>.md` by hand, then `npm run build`. Commit and push.

### Markdown Frontmatter

Posts (`src/posts/*.md`):
```yaml
---
title: Post Title Here
title_zh: "中文标题"   # optional: Chinese title for the /zh/ page, zh feed, zh home card and Chinese share card
date: 2026-01-05
excerpt: Short description for search and timeline.
# description: "Card summary."    # optional: share-card / meta description when the excerpt is over 160 columns
# description_zh: "卡片摘要。"      # optional: same for the Chinese page (default: first Chinese paragraph)
# updated: 2026-02-01   # optional: last real content change (not typo fixes), not before date; shown under the title, and becomes dateModified and article:modified_time
# updated_zh: 2026-02-01   # optional: a real change to the Chinese text only (e.g. sections translated later); the Chinese page shows the later of updated / updated_zh
topics: [claude-code, agent-context]   # 1-3 of the topics in scripts/topics.js (home page filter, "Reading on")
---

Markdown content...
```

### Topics and the home page filter (BLO-29)
- `scripts/topics.js` is the list of topics: id, English and Chinese name, in the order the home page shows them (8 since BLO-29: claude-code, agent-context, human-ai-work, new-engine, data, engineering, systems, startup). Posts may use only these; a new topic goes there first, with both names. `MERGED_TOPICS` maps the old names to their new topic
- `/` and `/zh/` show a row of topic links (All / 全部 first) between the section title and the cards; each card has `data-topics`. `/?topic=<id>` (`/zh/?topic=<id>`) is a topic's own address: an inline `<head>` script copies it to `<html data-topic>` before the first paint and a generated `<style>` hides the other cards, so a shared link opens filtered with no jump. The script after the row filters on click with `history.pushState` (Back / Forward work), clicking the chosen topic again shows all, keeps the language switch on the same topic, sets `aria-current`, and announces the count in a hidden `role="status"` line. All of it is generated by `topicHead` / `topicFilter` in `scripts/build.js`, inline (no extra request)
- Without JS the row is hidden (`html.js` is set by the head script) and every post shows
- Look: oat pills like the language switch; the chosen one has an ink outline with uneven corners (hand-drawn, no filter). Phones (< 640px): one row that scrolls sideways inside the column, the chosen topic scrolled into view (again after the fonts load); wider: wraps (one row at 1280px)
- `scripts/check-topics.js` (`npm run check-topics`, end of `npm run build`, and CI) checks the row and card attributes against the sources, then in Chrome: every topic address shows exactly its posts, clicks / again / All / Back / Forward, the switch links, the status line, phones keep the chosen topic in view, and without JS all posts show with no row. `check-overflow` also opens a filtered home page per language

### Reading on (previous / next, related posts)
- Every post ends (after the article, before the footer) with previous / next by date, oldest first, and 3 related posts, built by `readingLinks` in `scripts/build.js`. Chinese pages link only to `/zh/` pages and show `title_zh`
- Posts on the same day: `series_part: N` keeps a series in order (the New Engine posts), then slug
- Related = shared `topics` (rarer topic weighs more), plus shared title/excerpt keywords when two posts share at least two; ties go to the closer date; if fewer than 3 share anything, the closest posts by date fill in. Never the post itself or its previous / next. Give a new post 1-3 existing topics; add a word to `KEYWORD_STOPWORDS` when a coincidental match shows up
- `scripts/check-links.js` checks the block on every post: one previous / next chain per language in date order, titles equal the target's `<h1>`, 2-3 related posts with no repeats, links stay in the page's language

### Date line and reading time (BLO-46)
- The line above every post title (`postMeta` in `scripts/build.js`, `{{POST_META}}` in `templates/post.html`): published date · updated date (only when the front matter has `updated:`) · reading time, in the page's language: `Jan 5, 2026 · Updated Dec 3, 2026 · 5 min read` / `2026 年 1 月 5 日 · 2026 年 12 月 3 日更新 · 约 5 分钟`. Dates are `<time datetime>`
- Reading time (`scripts/reading-time.js`): the article text of that language page, without code blocks, figures (img/svg), HTML comments and the contents list; Chinese characters at 400 a minute plus every other word at 230 a minute, rounded, at least 1. Authors do nothing; change the rule only there (the check uses the same file)
- `updated:` is the same field as JSON-LD dateModified and article:modified_time, so the three always agree. Set it only for a real content change; check-posts fails when it is not a real date or is before `date`
- `updated_zh:` (BLO-58) is for a real change to the Chinese text only, such as sections translated later: the English page keeps `updated:` (or none), the Chinese page shows the later of the two, with the same date in its dateModified and article:modified_time. One rule for build and checks: `updatedFor` in `scripts/reading-time.js`. Same date checks as `updated:`. First use: rag-architectures-overview, `updated_zh: 2026-12-03`
- One oat pill; the dots are CSS (`.post-meta-items`), each part wraps whole and a wrapped line never starts with a dot. At 390px it stays one line even for the longest Chinese case with an updated date; at 320px a post with an updated date takes two lines
- `scripts/check-post-meta.js` (`npm run check-post-meta`; in `npm run build`, precheck "Metadata" and so CI) fails on a missing line or reading time, a reading time in the other language or not matching the article, a published date in the wrong language or off the front matter, an updated date missing, extra, worded for the other language, or not equal to JSON-LD dateModified / article:modified_time. Tests: `scripts/tests/check-post-meta.test.js`

### Contents list of long posts (BLO-38)
- `scripts/toc.js`, used by `generatePosts` in `scripts/build.js`: every `##` / `###` heading in a post gets an `id` made from its own text in that page's language (`1. The Problem Space` → `1-the-problem-space`, `处理流程` → `处理流程`; repeats get `-2`, `-3`; ids the template and `js/*.js` use are avoided; a heading id written by hand is kept). The id changes only when the heading text does
- A post gets a list when its English page has at least `TOC_MIN_SECTIONS` (4) h2 + h3 headings and `TOC_MIN_WORDS` (800) words (`countWords`; code included, Chinese characters count 1.8 to a word). The English page decides for both pages. On 2026-12-03 the posts had up to 703 or at least 857 words, nothing in between: 16 of 27 have a list
- Markup: `<nav class="toc" aria-label="Contents|目录"><details><summary>…</summary><ol>…</ol></details></nav>` first in `.post-content`, closed, h3 nested under their h2. Plain HTML, works without JS. The same form at every width (the 700px column stays as it is). Post pages name the header nav (`aria-label="Site"` / `网站`) because html-validate wants unique landmark names once there are two navs; 404.html drops it
- CSS: closed it is an oat pill like the language switch, open a card with an ink border and uneven corners; no list numbers (headings often carry their own), sub-sections hang off a clay line; headings with an id get `scroll-margin-top: 20px`
- Checks: `scripts/check-links.js` fails when a heading has no id, an id repeats on the page, a long post lacks the list (either language) or a short one has it, the list is not first or starts open, or its entries differ from the headings (id, text, order); every `#anchor` is also resolved like any link. check-overflow opens every `<details>` before measuring. Tests: `scripts/tests/toc.test.js`
- Authors do nothing: write `##` / `###` headings and the build does the rest. Raise or lower the threshold only in `scripts/toc.js`

### Section links (BLO-49)
- `addSectionLinks` in `scripts/toc.js` (called in `generatePosts` after the ids) wraps every `h2` / `h3` that has an id: `<div class="section-heading section-h2|3"><h2 id="x">…</h2><a class="section-link" href="#x" aria-label="Link to section: …|本节链接：…" title="…">sketched link mark</a></div>`. The link sits beside the heading, not inside it, so the heading's accessible name stays its own text. The ids are BLO-38's and do not change
- Look (`css/style.css`, the block after the contents list): absolutely placed in the left margin and centred on the heading's first line, so headings wrap exactly as before. Mouse: shown on heading hover or keyboard focus. Touch (`hover: none`): always shown in `--ink-3`. Clay on hover and after copying. 44px hit area via `::before`
- `js/section-link.js` (deferred, added through `{{SECTION_LINK}}` on every post page since BLO-63; check-links fails a page with section links that lacks it): a plain click puts the hash in the address bar with `history.replaceState` (no jump, no extra Back step), copies `canonical + #id` (Chinese ids percent-encoded so chat apps keep the whole link), shows a small 「已复制」/ "Link copied" note for 2 s and writes the same words into a hidden `role="status"` line. Modified and middle clicks behave natively. Without JS it is an ordinary `#anchor` link
- Jump position: `.post-content :is(h2, h3)[id] { scroll-margin-top: 20px }`. The header is not sticky, so it never covers a heading
- Feeds: `feedContent` drops `<a class="section-link">…</a>`. check-feeds already fails on a leftover `<svg>`, `class` or `aria-label`
- Checks (check-links, so build / precheck / CI): every heading has an id, ids are unique, each heading has exactly one section link to its own id named in the page's language, no section link points to a missing anchor or another heading, there are no stray section links, and pages that have them load the script. Tests: `scripts/tests/section-link.test.js` (each rule broken on purpose), plus a feed case in `check-feeds.test.js`
- Posts make 7-9 first-load requests since BLO-68: page, css/post.css, 2 fonts (+ the italic core where there is italic text), favicon, section-link, copy-code only with code, figures near the first screen. search.js and lightbox.js load when the reader reaches for them. A new script on those pages must fold into an existing one or raise the budgets (check-perf, check-transfer) on purpose

### Language switch keeps the section (BLO-54)
- The post's language switch sends the reader to the same section on the other page, not to its top. Heading ids differ between languages (each comes from its own heading text), so the build pairs them: `pairSections` in `scripts/toc.js` lines up the two pages' h2 / h3 sequences (the N-th heading of one is the N-th of the other, same level) and `addSectionLinks` writes the counterpart's id on each section link as `data-pair="…"` (feeds drop the link, so it never reaches them)
- A section written in only one language goes in `UNPAIRED_SECTIONS` (`scripts/toc.js`) by its id on that page; its `data-pair` is the counterpart of the heading before it (`""` = top when it comes first). On 2026-12-03 (BLO-54) 26 of 27 posts lined up; the four English-only h3 of rag-architectures-overview were translated in BLO-58, so the list is empty and all 27 line up exactly. Delete an entry once the other language gets that section
- `js/section-link.js` (already on every post, so no extra request) sets the switch's `href` to `/other/page#<pair>` on pointer enter/down, focus, click and context menu. The switch sits only under the title, so a reader scrolls back up to reach it: the target is the section the reader last *stayed in* (view at rest 1.5 s; the section is the last heading above a quarter of the screen, or the address-bar heading when it is on screen and later, as on a short last section). Scrolling up past other sections does not change it; opening a `#section` address sets it at once. A reader still in the intro (never stayed below the first heading, or rested there 10 s) gets the plain page address, as everyone does without JS. The other page then jumps there by itself (`scroll-margin-top: 20px`)
- When the sections do not line up, the build warns and writes no `data-pair` (the switch goes to the top), and check-links (so precheck and CI) fails: counts per language, the first differing section, and a missing, wrong or dangling `data-pair` or a stale `UNPAIRED_SECTIONS` id. Fix by adding the missing heading, or by listing a one-language section. Tests: `scripts/tests/section-pairs.test.js`

### Reading progress and back to top (BLO-63)
- On post pages only, made by the first block of `js/section-link.js` (every post loads it, so no extra request; a script of its own would break check-perf's budget of 10). Without JS neither exists
- Progress bar `.read-progress`: a 3px `--clay` line fixed at the top of the screen (`aria-hidden`), drawn with `transform: scaleX(p)`, p = 0 at the top of the page and 1 when the end of the article reaches the bottom of the screen. It follows the scroll, resizes and the article growing (contents list opened; a ResizeObserver, because Safari has no scroll anchoring)
- Back to top `.to-top`: a `<button>` named 回到顶部 / Back to top (`aria-label` and `title`), a 44px paper tag with uneven corners (not round), appended last in `<main>` (after Reading on, so Tab order still goes down the page). Hidden it is `visibility: hidden`: no Tab stop, no tap target. It shows after the first screen:
  - wide screens (≥ 880px): always, 24px right of the 700px column, never on the text
  - phones: only while the reader scrolls back up (hides 3 s after the last move up, and at once on a scroll down) or once the end of the article is reached, and never where it would cover a copy button or the contents list (`AVOID` in the script)
  - a click, Enter or Space scrolls to the top (smooth; instant with `prefers-reduced-motion: reduce`, which also drops the fade) and focuses the post title (`tabindex="-1"`), so the next Tab starts from the top
- Only transform, opacity and visibility change, and both are `position: fixed`, so nothing on the page moves (CLS 0). The print block hides both; the feeds never carry them (they come from the article)
- Tests: `tests/keyboard/reading-progress.spec.js` (run by `npm run test:keyboard`), en and zh: bar values while scrolling, colour light and dark, only on posts; button shows / hides, beside the column, 44px, uneven corners, name in the page language; phones never over copy buttons or contents entries; Tab with the clay ring, Enter / Space, focus on the title; reduced motion; no layout shift with scroll anchoring off (as on iPhone); print and feeds. `scripts/tests/keyboard.test.js` breaks each part on purpose (17 breaks). check-print also checks both are hidden on paper

Gists (`src/gists/*.md`):
```yaml
---
title: Gist Title
date: 2026-01-05
excerpt: Short description
---

Brief content...
```

### Build Command

```bash
npm run build
```

This generates:
- `posts/*.html` from `src/posts/*.md`
- `index.html` with timeline entries
- `gists.html` with all gists
- `search-index.json` from all content
- `zh/posts/<slug>.html` + `zh/posts/<slug>/index.html` for every bilingual post, and `zh/index.html`, `zh/gists.html`, `zh/about.html`, `zh/projects.html` (Chinese `<main>` of about/projects is in `templates/zh/`, the rest is copied from the English file)
- `sitemap.xml` with all URLs; every page with a Chinese version is listed at both addresses, each entry carrying hreflang en / zh / x-default (English)
- `feed.xml` (English, links `?lang=en`, unchanged) and `zh/feed.xml` (Chinese, links `/zh/posts/<slug>`; guid stays the old `?lang=zh` address so readers do not re-list every post); the Chinese summary is the first prose paragraph of the `lang-zh` block
- `robots.txt` and `llms.txt`

## Conventions

### Theme (Sketchbook, since 2026-11-29)
- Warm cream paper (`--cream #faf7f0`, `--oat #efe8da`), ink text, clay accent `#d0704a` (plus sage and sky for variety)
- Source Serif 4 for headings and post body, Inter for UI; code in SF Mono / JetBrains Mono
- Hand-drawn line art: inline SVG with class `sketch`, with the wobble baked into the path coordinates (no SVG filters: they blur on mobile WebKit). Bake new doodles with `~/.local/share/blog-tools/bake-inline-sketch.js`. Rounded cards and pill buttons, no emojis
- Home page cards get a tint and doodle automatically (`CARD_TINTS` / `CARD_DOODLES` in `scripts/build.js`)
- Mobile first: check every change at 390px wide as well as desktop. Nav scrolls sideways on phones, long code scrolls inside its block, tables scroll sideways, and post images open full screen with pinch zoom on tap (see "Figure viewer")

### Night reading: dark mode (BLO-57)
- Pages follow the reader's system setting (`prefers-color-scheme: dark`); there is no switch. The dark palette is one `@media (prefers-color-scheme: dark) { :root { … } }` block right after the light `:root` in `css/style.css`: every colour the CSS uses is a variable there (also the ones that used to be inline: selection, search highlights, edge shadows, the search backdrop). A new colour goes into both blocks, never written inline
- `:root { color-scheme: light dark }` plus `<meta name="color-scheme" content="light dark">` in every `<head>` (templates and the hand-written about/projects) make the browser paint a dark canvas, scrollbars and form controls before the CSS arrives, so there is no white flash and no script. Two `<meta name="theme-color">` (light `#faf7f0`, dark `#1b1916`, each with its `media`) colour the phone's address bar; `check-meta` fails when either is missing or differs (`THEME_COLORS`)
- Figures are never recoloured (no CSS filter/invert, SVGs keep their own colours, still no dark backgrounds in SVGs: check-posts). In dark mode an SVG figure gets a light paper background (`--paper #faf7f0`), in the article and in the full-screen viewer; hand-drawn `.illustration`s also get round corners and a little padding, so the card reads as paper. Figures drawn on paper already carry it. The home doodles, the hero and the brand mark are site decoration drawn with `--ink`/`--clay`, so they follow the theme like the text; card thumbnails take `--tint` (`style="--tint:…"`, from `CARD_TINTS`) and mix it into the dark card colour
- Code: Shiki writes both `github-light` and `github-dark` (`SHIKI_THEMES` in `scripts/build.js`): each token is `style="color:<light>;--shiki-dark:<dark>"`, and the dark block switches `.shiki` to `--shiki-dark`. Colours under 4.5:1 on the code card are lifted per theme in `SHIKI_COLOR_REPLACEMENTS` (dark: comments). Feeds drop the styles, so RSS is unchanged
- `check-a11y` runs every page a second time at 390px on a touch phone in dark mode (after tapping the first copy button and section link, and with the search palette open on both home pages): axe `color-contrast`, plus `dark-widget-contrast` (the section-link note, copy button, Cancel and search highlights, which axe skips), `dark-mode-applies` and `figure-on-paper` (no filter or blend on any post image, SVGs on `--paper`)

### Date Format
- Frontmatter: `YYYY-MM-DD` (e.g., `2026-01-05`)
- Display: `Mon D, YYYY` (e.g., "Jan 5, 2026"); Chinese pages `2026 年 1 月 5 日`

### Links
- `npm run build` ends with `scripts/check-links.js` and fails on any broken internal link, anchor, image or asset (also run in CI by `.github/workflows/check-links.yml`). External links: `npm run check-links:external` (report only, not in CI)
- HTML comments (`<!-- ... -->`) are notes, not links: check-links, check-perf and check-posts skip a `src` / `href` inside one, the build leaves an `<img>` in a comment as written and keeps comment text out of the search text (`scripts/html-comments.js`, tested in `scripts/tests/check-links.test.js`)
- Post images use root-absolute paths (`/images/...`), never `../images/...`: posts are also served at `/posts/slug/`, where `../` points at `/posts/`
- A removed or renamed post keeps a redirect stub at `posts/<old>.html` and `posts/<old>/index.html` (meta refresh + canonical)

### Feeds and sitemap
- Every page's `<head>` links both feeds (`templates/*.html`, plus static `about.html` / `projects.html` by hand)
- CI validates `sitemap.xml` against `scripts/schemas/sitemap-hreflang.xsd` and checks the feeds are well-formed (xmllint)
- Full text for feed readers (BLO-41): each item has `<content:encoded>` with the article in its language as the page shows it, cleaned by `feedContent` in `scripts/build.js`: absolute addresses, no contents list / figure links / copy buttons / classes / ids / styles, code as plain `<pre><code>`, photos at their largest copy up to 1600px
- SVG figures appear in the feeds as PNG copies (`images/feed/<path>.png`, 1400px on paper `#faf7f0`): several readers' image proxies drop SVG, and a transparent SVG is dark-on-dark in a dark reader. `node scripts/feed-images.js` (part of `npm run build` and precheck) renders new or changed ones; commit `images/feed/` with the figure
- `npm run check-feeds` (in build, precheck and CI): the rules above, item text = page article text, PNGs up to date, and the W3C Feed Validator (`FEEDVALIDATOR` = a w3c/feedvalidator checkout, `FEEDVALIDATOR_PYTHON` with html5lib + rdflib; CI installs both, locally skipped when absent)
- Feed dates come from post dates, not build time, so the committed output matches a fresh build

### Share metadata (Open Graph / Twitter)
- `socialMetaTags()` in `scripts/build.js` writes meta description, og:title/description/url/type/site_name/locale, twitter:card (and article:published_time + og:locale:alternate zh_CN on posts) into posts, `index.html` and `gists.html` via `{{SOCIAL_META}}`; `about.html` / `projects.html` carry the same tags by hand
- Each language has its own address: og:url / canonical are the page's own absolute URL (`/posts/slug` or `/zh/posts/slug`), og:locale en_US or zh_CN with the other as og:locale:alternate, plus `<link rel=alternate hreflang>` en / zh / x-default. Every `<link hreflang>` in `<head>` (these and the two RSS feed links) uses the full `https://shiqimei.github.io/...` address: Lighthouse's SEO audit rejects a relative one (all posts scored 92 for `href="/feed.xml"`), and check-links fails a relative or missing href (BLO-72). The Chinese page's description is the Chinese summary, its title is `title_zh` and its card image is the Chinese card
- `scripts/check-meta.js` (`npm run check-meta`, end of `npm run build`, and CI) fails if any page lacks a tag or has a relative og:url; `--show <slug|file>` prints a page's tags
- Card summary (BLO-43, `scripts/share-text.js`): meta description = og:description = twitter:description must be at most 160 columns (a Chinese character counts 2) and end at a sentence end, not "…", because Facebook, Slack, search results and WeChat cut longer text mid-sentence. A post's summary is front matter `description` / `description_zh` when set, else as many whole sentences of the excerpt / first Chinese paragraph as fit. The home cards and feeds keep the excerpt. Posts also carry `article:tag` (topic names in the page's language) and `article:modified_time` (only from `updated:`)
- `scripts/check-share.js` also checks what platform fetchers need: share tags in `<head>` within the first 32 KB, image width/height/type/alt, twitter:image:alt, og:site_name, locales, the summary rule above, article dates = JSON-LD, and a post's `<title>` = `<og:title> - Shiqi Mei` (WeChat's card title). `npm run check-share:live` (`scripts/check-share-live.js`; the Deploy Pages workflow runs it after each deploy) fetches every sitemap address with the Facebook, X, LinkedIn, Slack, Telegram and Discord user agents and checks 200 with no redirect, tag position, absolute https og:url/og:image, and each card image 200 image/png under 5 MB at its declared size. Before that crawl, with `--since <commit>` (the workflow passes the commit before the push) or `--posts a,b`, it checks each changed post (source, built pages, cards or figures changed) in both languages: the live page is byte for byte the committed file (Pages serves them unchanged) with the front matter title, the og:image is the committed image, feed.xml / zh/feed.xml have the committed item and sitemap.xml the address. It retries every 20 s for up to 10 min (`--wait`, `--interval`) because Pages can lag, then fails listing each item still behind (BLO-55). `--posts-only` skips the crawl. A manual Deploy Pages run takes an optional `since` input
- WeChat does not read Open Graph. Without its JS-SDK (not used: it needs a verified Official Account) the chat card shows `<title>` and, depending on the client version, the meta description or the address, with a generic link icon; page images are not used as the thumbnail any more. So keep `<title>` and the Chinese description right; a hidden first image does not help
- Every page has a 1200x630 preview image (`summary_large_image`). `scripts/og-images.js` (first step of `npm run build`) draws `images/og/<slug>.png` for each post (title, doodle, byline, date) and `images/og/site.png` (home, gists, about, projects) in headless Chrome with the site fonts, no network. A post's own `ogImage` front matter wins
- The PNGs are committed with `images/og/manifest.json` (a hash of each card's inputs), so a build only redraws cards whose title, date or design changed; CI runs `npm run check-og-images`, which compares hashes without Chrome. After changing a title, run `npm run build` and commit `images/og/`
- A post with `title_zh` also gets `images/og/zh/<slug>.png`, used by its Chinese page (also when the post has a hand-drawn `ogImage`: that one is English and stays on the English page). The Chinese page's `<title>`, `<h1>`, og/twitter title, JSON-LD headline, zh feed item, zh home card and zh search result use `title_zh` too (check-meta and check-jsonld enforce it). English output never uses it.
  Chinese card text is LXGW WenKai (霞鹜文楷, SIL OFL 1.1) from the exact-pinned devDependency `lxgw-wenkai-webfont` (`scripts/og/zh-font.js`): the card page declares its unicode-range chunks and Chrome loads only the ones the title needs, so no font is committed and the build stays offline. Latin words keep Source Serif 4. Date as on the page: `2026 年 2 月 24 日`. check-posts, the build and `check-og-images` fail when a title_zh uses a character the font lacks (rare: it covers GB 18030 common characters)
- Card layout rules: WeChat crops the middle 630x630 square (keep the doodle frame inside x 285-915), X lays the title over the bottom-left (keep the bottom ~80px free of text). Chinese cards use the same layout; long titles wrap (balanced, Latin runs kept whole) and shrink to fit the left column

### Structured data (JSON-LD)
- `postJsonLd()` / `homeJsonLd()` in `scripts/build.js` append a `<script type="application/ld+json">` to `{{SOCIAL_META}}`: posts get a BlogPosting (headline, description, datePublished, inLanguage en, author, url, plus image from `ogImage`, dateModified from an optional `updated:` frontmatter date, and workTranslation to `/zh/posts/slug` when bilingual); the Chinese page gets its own BlogPosting (inLanguage zh-CN, translationOfWork back to the English page, no description: the front matter has no Chinese summary); the home page gets WebSite + Person
- Only frontmatter facts: do not add fields the frontmatter does not state. `scripts/check-jsonld.js` (`npm run check-jsonld`, end of `npm run build`, and CI) fails on invalid JSON, a missing BlogPosting, values that differ from the frontmatter, or unknown fields; `--show <slug|index>` prints the JSON

### Page speed (phones)
- Fonts are self-hosted in `fonts/` (the same Google Fonts files and subsets) with `@font-face` at the top of `css/style.css`. Do not add a Google Fonts `@import`/`<link>` back
- Latin "core" fonts (BLO-36): `fonts/source-serif-4-latin-core.woff2`, `source-serif-4-latin-italic-core.woff2` and `inter-latin-core.woff2` hold only the characters the site uses and drop the outline variations for weights below 400. The CSS only asks for 400/500/600, which they draw exactly like the full files. Each full Latin `@font-face` is followed by the same face for its core file with a smaller `unicode-range`, so the browser uses the core file and fetches the unchanged full file only for a character the core lacks. Every `<head>` preloads `source-serif-4-latin-core` and `inter-latin-core`. Why: on phones Lighthouse counts every font that finishes before a post's hero image paints, and the full files (221 KB) kept posts at 97-98
- `python3 scripts/subset-fonts.py` (needs `pip install fonttools brotli`; not part of the build) remakes the core files and their `@font-face` blocks. Run it when `npm run build` warns that a page uses a Latin character the core files lack, then build again. It must not instance or re-round the variable fonts (that moved glyphs by up to 1 unit) and must keep the `.notdef` box
- `js/search.js` loads with `defer` and fetches `search-index.json` only when the palette opens or the pointer/focus reaches the search button, not at page load
- Code blocks are highlighted at build time (Shiki pinned exactly, `github-light`, in the marked `code` renderer); `js/copy-code.js` only wires the copy buttons. No highlighting JS runs in the browser
- The build gives every post `<img>` `width`/`height` from the file (SVG viewBox or pixel size) and `decoding="async"`; the first image gets `fetchpriority="high"`, the rest `loading="lazy"`. Draw figures at least 700 wide (the column width) so those attributes never change their size
- Large photos: add a smaller copy with the same aspect ratio and a `srcset` (see `human-ai-production-era`). A raster hero also gets a phone copy about 760-800px wide (BLO-36: `-800.jpg`, `-802.jpg`, `-761.webp`), with `sizes="(min-width: 740px) 700px, calc(100vw - 40px)"`; pick a width whose height keeps the ratio to within 1e-5. Posts with a photo hero score 99 in Lighthouse, not 100: the photo itself counts toward the simulated LCP
- Photos in AVIF / WebP (BLO-62): `scripts/photos.js` (`npm run photos`; in `npm run build`, precheck's build and the dev server, before build.js) finds every JPEG / PNG / WebP photo the pages show (`<img>` / `![]()` in `src/posts/*.md`, plus `about.html` and `templates/zh/about.html`; not `images/og/`, `images/feed/` or SVGs) and writes beside each of its files (full and every srcset copy) `x.avif` (q60) and `x.webp` (q82); a `.webp` photo gets `x.jpg` (q90) instead of a WebP. Each copy is encoded from the photo's largest file at the exact size of the file it stands for. They are committed; `images/photos.json` holds a hash per copy (source bytes + size + settings), so builds encode nothing unless a photo changed, and the bytes never depend on the machine or the sharp version (sharp is a devDependency, loaded only to encode). `--check` fails without encoding; `--force` re-encodes all. A photo with an EXIF rotation is refused (AVIF/WebP copies would not turn)
- `photoPictures` in `scripts/build.js` (after `optimizeImages`, before `figureLinks`) wraps every post photo in `<picture><source type="image/avif" srcset sizes><source type="image/webp" srcset sizes><img …></picture>`: same widths and sizes in each, the `<img>` keeps width/height, loading/fetchpriority, alt, class, and points at the JPEG / PNG (`photoFormats().fallback`). `picture { display: contents }` in the CSS, so layout is unchanged. The figure link keeps `href` = the JPEG / PNG and adds `data-avif` / `data-webp` of the full file; `js/lightbox.js` swaps in the full file in the format the page shows (`currentSrc`). Feeds drop `<picture>` / `<source>` and use the JPEG / PNG (a WebP photo's `.jpg`). The about pages' portrait is written out by hand the same way. Share cards stay PNG
- `scripts/check-photos.js` (`npm run check-photos`; build, precheck item "Photos", so CI) fails on a copy missing, stale or orphaned, a photo `<img>` on a built page outside that `<picture>` (AVIF first), a source not listing the copy of every srcset file with the same widths and sizes, a copy of another size, an `<img>` pointing at AVIF / WebP, or a figure link without the full-size `data-avif` / `data-webp`. check-feeds fails on AVIF / WebP or `<picture>` in a feed; check-lightbox checks the viewer ends on the full-size AVIF; check-perf counts the AVIF copy a phone picks. Tests: `scripts/tests/check-photos.test.js`
- Home pages, first visit on a phone (BLO-65): they link `css/home.css`, not `css/style.css`; posts link `css/post.css` the same way (BLO-68: one file for every English and Chinese post page, from the union of what they can use, 8.7 instead of 15.7 KB gzipped; `postCss` in the same script). Pages that still link `css/style.css`: about, projects, gists, 404, offline. `scripts/home-css.js` (run by `scripts/build.js` after the pages) copies the rules of `css/style.css` that can match on the English or Chinese home page: every class, id and element a selector needs is in their HTML or is a word in a script they run or load later (so classes search.js adds are kept); the inside of `:not()/:is()/:where()/:has()`, attribute selectors and pseudo-classes are not required; `@font-face`, `@keyframes`, `@page` stay whole; order kept, comments dropped. 6 KB instead of 15 KB gzipped. Never edit it; change `css/style.css` and build (the rebuild-no-diff step and `scripts/tests/home-css.test.js` catch a stale copy). A class built from pieces in JS (`'is-' + state`) would be missed: name classes whole
- The home pages do not load `js/search.js` with the page: an inline loader (`SEARCH_LOADER` in `scripts/build.js`) fetches it when the pointer or focus reaches the search button, on a tap or click, or on Cmd/Ctrl+K, then opens the palette if asked. A tap before it arrives focuses an invisible `.search-focus-proxy` input inside the tap, so iPhone Safari raises the keyboard; the palette's input takes the focus over (check-search holds the file to check this). Posts use the same loader since BLO-68; other pages still load `js/search.js` with `defer`
- CI jobs of check-links.yml (BLO-70): `internal-links` (precheck and every `npm run check-*` step), `npm test (check-transfer)`, `npm test (check-offline)`, `npm test (rest)` (every other `scripts/tests/*.test.js`, by the same glob as `npm test`, so a new test file is picked up; give a test file its own matrix entry once it alone takes more than ~10 minutes) and `layout-shift`, all in parallel. No branch protection or required checks on main; Deploy Pages does not wait for them, so a red check is fixed by the next push.
- `npm run check-transfer` (`scripts/check-transfer.js`; end of `npm run build` and a CI step): opens the English and Chinese home pages, and since BLO-68 six posts (rag-architectures-overview long, tech-company-going-global-guide photo hero, let-agents-act-humans-decide short, each EN and ZH; budgets measured + 3 KB, requests exact), cold as a 390px phone, served gzipped like GitHub Pages, adds up every response (Chrome's encodedDataLength) by type and fails over the byte / request budget in `BUDGET` (after BLO-65: 109.8 / 111.5 KB in 5 requests; budget +6 KB, about 20 more post cards, no extra request). Then it compares every element's computed style with `css/home.css` / `css/post.css` and with `css/style.css` (390/1280px, light/dark, a topic picked, search open, print; on posts also the figure viewer open and the end of the article with the contents list open and back-to-top shown, on the six posts plus more until every class and element any post has is covered) and fails on any difference. `scripts/browser.js serve()` derives home.css / post.css from a `css/style.css` a check serves in place of the built one, so tests that break style.css on purpose still reach the home pages and posts. Raise a budget only on purpose, in the commit that needs it. Tests: `scripts/tests/check-transfer.test.js` (`TRANSFER_FILES` serves broken copies). Speed (BLO-70): snapshots are sent as numbered property / value lists (a long post 4 MB instead of 17 MB of JSON), the two stylesheets of a page open side by side in separate browser contexts (a second tab in one context makes the first `document.hidden`, holding back timers and animation frames) and two page settings run at once (`--look-jobs=N`); the comparison went from about 5 to 1 minute locally with the same 69540 + 9684 elements compared. Tests of a `css/home.css` break use `--only=css-home` (no post links home.css), those of `css/post.css` one post (`--pages`)
- Insert content into templates with a function (`.replace(x, () => html)`): a string replacement treats `$&`, `$$` and `` $` `` in posts as patterns
- Favicon is `favicon.png` (64px), not `avatar.png`
- `scripts/check-perf.js` (`npm run check-perf`, end of `npm run build`, and CI) enforces these rules on the built pages without network: every `<img>` has width/height matching the file's shape; only a page's first image may load eagerly; no third-party fonts/scripts/styles, CSS `@import` or blocking `<head>` scripts; `font-display: swap`; each full Latin font face followed by its core face, no preload of a full Latin file (a page using a character the core files lack only gets a warning); favicon at most 16 KB; photos wider than 1600px or over 300 KB need a same-shape smaller `srcset` copy; budgets per page (first-load requests, first-load bytes without images, first image bytes, image bytes for one language). `--report` prints each page's numbers. Raise a budget only on purpose, in the commit that needs it
- It also fails on a `<video>` or `<iframe>` without width/height (300x150 until the file arrives, then a jump; the projects video is 1716x1080 with `height: auto` in CSS), a `<picture>` `<source media>` without its own width/height, and an inline `<svg>` with neither a viewBox nor width and height (BLO-61). Tests: `scripts/tests/check-perf.test.js` (`PERF_FILES` swaps in a broken copy of a page)
- `npm run check-cls` (`scripts/check-cls.js`, its own CI job `layout-shift` in check-links.yml, not in `npm run build`: about 5 min; BLO-61): Lighthouse only measures the first screen, so this opens every page cold, English and /zh/ (posts, home and a topic-filtered home, about, projects, gists, 404 plain and at a mistyped post address) as a 390px touch phone on slow 4G (150 ms, 1.6 Mbit/s) with a 4x slower CPU, in light and in dark, scrolls it top to bottom a screen at a time, waits for everything late (lazy figures, fonts, scripts), scrolls back up, and adds up every `layout-shift` entry (only those after a tap or key are left out, and it makes none). Scroll anchoring is off (`overflow-anchor: none`), because Safari on iPhone has none and Chrome would hide a jump above the reader by scrolling along. Fails when a page's total is over 0.01 (the site measures 0; one real jump scores 0.03-0.5, see the comment at `CLS_LIMIT`), listing each shift with the elements that moved and the scroll position, and when an image, video or iframe in the page has no width/height or CSS aspect-ratio. `--only <slug>`, `--pages a,b`, `--scheme light|dark`, `--fast` (no throttling), `--json f`, `--jobs N`. A lazy figure without a size usually jumps out of view (Chrome loads lazy images well ahead of the screen), so the size rule, not the measured total, is what catches it reliably. Tests: `scripts/tests/check-cls.test.js`
- `.github/workflows/lighthouse.yml` runs Lighthouse mobile (performance and SEO) on the English and Chinese home pages, the 404 page, three posts with SVG figures (the-living-kernel, rag-architectures-overview in both languages) and the heaviest photo hero (tech-company-going-global-guide), served locally, and fails if the median of 3 runs scores below a threshold in `lighthouserc.json` (performance 95, SEO 95 since BLO-72; SEO is not judged for 404.html, `SEO_NOT_JUDGED` in the gate, because it says noindex on purpose). The gate is `scripts/lighthouse-gate.js` (lhci only collects, with the settings in `lighthouserc.json`; `lhci assert` is not used): it first runs one unscored warm-up run of every page, because the first Lighthouse run on a fresh runner is slow (stalled main thread, Total Blocking Time up to ~1 s, home page 78-93 in about a third of jobs) and so is the first run of a long Chinese post even after another page warmed up (zh rag 81-97 in 6 of 10 jobs; BLO-66), so do not cut the warm-up back to one page, and a page whose median misses gets 6 more runs and is judged on the median of all 9. Do not lower the threshold to silence a failure: a real slowdown scores low in every run and still fails (BLO-45). Its Scores step (`scripts/lighthouse-scores.js`) prints one `LH_SCORE performance=<median> url=https://shiqimei.github.io/<path>` line per page (`/index.html` shown as `/`), then each run's LCP / TBT / CLS; an outside daily check greps the run log for these lines, so keep the format (BLO-30)
- `.github/workflows/lighthouse-posts.yml` ("Lighthouse every post", daily at 09:37 UTC+8 and by hand, not on push) runs mobile Lighthouse on every English and Chinese post of the *live* site, taken from the live sitemap.xml, in 6 parallel shards. `scripts/lighthouse-posts.js rc` writes each shard's lhci config (lighthouserc.json settings, live addresses, all four categories) and `scripts/lighthouse-gate.js` runs it (`LIGHTHOUSE_RC=<file>`), so the warm-up of every page and the 9-run retest are the same as the push gate; change them there, not here. The report job (`lighthouse-posts.js report`) judges every page on its median run: performance below the threshold, SEO below its threshold (BLO-72) or CLS above 0 fails, with the metrics and audits that cost the points; accessibility and best-practices are listed but do not fail. Job summary table plus the JSON artifact `lighthouse-posts` (BLO-71)
- Language = address. English pages keep the old URLs and carry only the `lang-en` blocks; `/zh/` pages carry only the `lang-zh` blocks. `<html lang data-lang>` is set by the build. The toggle is two links (`.lang-toggle a`, same look as the old buttons). Old `?lang=zh` links: an inline `<script>` at the top of the post's `<head>` does `location.replace('/zh/posts/slug' + hash)` (GitHub Pages cannot redirect on a query string); `/zh/...?lang=en` goes back. `js/lang-toggle.js` and the saved `preferredLang` choice are gone

### Accessibility (screen readers, language, valid HTML)
- `npm run build` and CI run `npm run check-html` (html-validate, `.htmlvalidate.json`) and `npm run check-a11y` (`scripts/check-a11y.js`: axe-core in headless Chrome on every English and `/zh/` page; also opens every old `?lang=` address and fails if it does not land on the right page; fails only on the rules in its `BLOCKING` list). `npm run check-a11y:all` also lists colour contrast and other findings that would need a visual change
- Every image needs `alt`. Inside a language block, write it in that language. An image outside the blocks (hero, shared figure) gets the English `alt` plus `data-alt-zh="…"` in the source; the build puts the right one on each language's page
- The alt says in one or two sentences what the figure shows (its point, read from the figure's text and the paragraph next to it), not its title or drawing style: "GraphRAG Pipeline" is not enough. Decoration with no meaning: `alt="" role="presentation"` (the figure viewer leaves it unlinked). The full-screen viewer and the feeds carry the same alt (BLO-44)
- `npm run check-alt` (`scripts/check-alt.js`; in `npm run build` and precheck, so CI) fails on: an `<img>` with no alt; `alt=""` not marked decorative; a Chinese page or `lang=zh-CN` block whose alt has no Chinese, or an English one with Chinese; a placeholder (file name, "image", "illustration", "图片", "插图", TODO, …); an article image whose alt is shorter than 8 English words / 12 Chinese characters (a title, not an explanation); a figure on only one language page; a feed image whose alt differs from the page's; an inline `<svg>` that is neither `aria-hidden` nor named. `check-lightbox` checks the viewer's image has the figure's alt
- The build sets `<html lang>` (`en` / `zh-CN`) per page and adds `lang` to each `lang-en` / `lang-zh` block. On a `/zh/` page, links to other bilingual posts are rewritten to `/zh/posts/...`; `scripts/check-links.js` fails on a page that carries the other language's blocks or links across languages (except hreflang links)
- Keep heading levels in order (no h2 → h4) and one `<main>` per page

### Author name (BLO-50)
- The author's Chinese name is 世祺 (English: Shiqi Mei). It appears in the Chinese footer (`ZH_CHROME.footer` in `scripts/build.js`), the Chinese gists/projects descriptions, the about page avatar alt (`templates/zh/about.html`) and the Chinese site share card line (`ZH_SITE.sub` in `scripts/og-images.js`, which rerenders `images/og/zh/site.png`)
- `npm run check-author-name` (`scripts/check-author-name.js`; in `npm run build` and precheck, so CI) fails when an earlier wrong spelling of the name appears in any text file of the repo (sources, templates, scripts, docs, built pages, feeds, search index), also as HTML entities, `\u` escapes or split by a space or tag, with file:line. The wrong spelling is built from code points there, never written out; don't write it in docs either. Tests: `scripts/tests/check-author-name.test.js`

### 404 page (BLO-35)
- `404.html` is generated by `generate404` in `scripts/build.js` from `templates/404.html` (header taken from `templates/post.html`). GitHub Pages serves it, status 404, at every missing address, so every link and asset in it is root-absolute
- One page for both languages: English by default and without JS (with a 「返回中文首页」 link); an inline `<head>` script makes it Chinese (`lang`, title) when the address starts with `/zh/` or has `?lang=zh`, and the script at the end swaps text and links to their `data-zh*` values. It lists the 5 newest posts and guesses the post a mistyped or old address meant, from the post addresses and titles written into that script (it fetched `search-index.json` until BLO-61; the line then arrived late and pushed the buttons down). With JS the head script adds `html.nf-wait`, which keeps the body hidden until the end script has done both (CSS shows it after 2 s regardless), so on a slow connection the English text, or the page without the suggestion, is never painted first and then moved (the /zh/ page shifted 0.126). `noindex`, not in the sitemap or feeds
- Checks: `npm run check-404` (`scripts/check-404.js`, build and CI); check-a11y, check-overflow, check-perf and Lighthouse include it; check-links resolves its links from deep addresses and its `data-zh-href` links. `scripts/browser.js` `serve()` answers missing addresses with `404.html` like Pages

### Offline reading: service worker (BLO-64)
- Posts a reader opened still open on a weak or dead network (text, styles, every figure of that language); any other page shows `offline.html` (English, Chinese at `/zh/` addresses) with the posts saved on that device. Code: `scripts/offline.js`, worker template `templates/sw.js`, page template `templates/offline.html`; the build writes `/sw.js` and `offline.html` — never edit those two by hand
- Every page but `offline.html` and the redirect stubs gets one inline script before `</body>` (`SW_REGISTER`, CSP hash added by the build): registers `/sw.js` after `load` with `updateViaCache: 'none'`, then tells the worker the page and the files it loaded, and loads the page's lazy figures of the shown language (not with Save-Data) so the whole post is saved
- Pages: network first, saved copy after 3 s without an answer or on error, else `offline.html`. Site files (css, js, fonts, images; not `images/og`, `images/feed`, feeds, sitemap, search data, video) are cache first by exact version: `sw.js` has a manifest of every file and the start of its sha256, saves a file only when its bytes match, and a deploy that changes any file changes `sw.js`, whose new worker takes over at once and drops the files no longer listed. Installed with the shell (offline page, css, js, core fonts, favicon) and both homes; at most 60 pages and 400 files
- Pages cannot set headers: `sw.js` gets `max-age=600` like every file, but `updateViaCache: 'none'` makes the browser check it with the server on every visit
- `npm run dev` never uses it: its reload script sets `window.__blogDev`, and the dev server answers `/sw.js` with a worker that removes itself and its caches. The test server (`scripts/browser.js` `serve()`) answers `/sw.js` with a worker without a fetch handler unless `{ serviceWorker: true }`, so the other browser checks see every request
- Check: `npm run check-offline` (`scripts/check-offline.js`, build and CI): static registration and an up-to-date `sw.js`, then in Chrome reads an English and a Chinese post, stops the server (a really dead network) and opens them again, opens unread posts (offline page), a hung server (saved copy in ~3 s) and a "new deploy" (new text at once, new stylesheet swapped in). `scripts/tests/check-offline.test.js` breaks it on purpose

### Security: CSP, outside resources, CI (BLO-37)
- Pages cannot send headers, so every served page carries `<meta http-equiv="Content-Security-Policy">` and `<meta name="referrer" content="strict-origin-when-cross-origin">` right after `<meta charset>`. `secureSite()` in `scripts/security.js` writes them as the last step of `scripts/build.js`, for generated and hand-written pages alike (about, projects, redirect stubs; not the Google verification file). Never write or edit the CSP by hand: change the page, run `npm run build`
- The policy is worked out per page: `default-src 'none'`; scripts `'self'` + the sha256 of each inline `<script>` on that page (never `'unsafe-inline'`; JSON-LD is not a script); styles `'self'` + hashes of inline `<style>` and, with `'unsafe-hashes'`, of each `style=""` value (Shiki colours, some figure sizes); `img-src 'self' data:`; `font-src`/`connect-src 'self'`; `media-src 'self'` only on pages with `<video>`/`<audio>`; `base-uri 'none'`; `form-action 'none'`
- So: an inline script or style changed in a template or build.js needs a rebuild (CI's build diff and check-csp fail otherwise). A script must not `setAttribute('style', …)` or insert `style="…"` / `on…=` HTML; set `el.style.x` or toggle a class. Anything from another origin (script, style, font, image, iframe, fetch) is blocked: self-host it. If a third-party script or stylesheet is truly needed, it needs `integrity` + `crossorigin` and its origin added in `cspPolicy()`
- Links that open a new tab get `rel="noopener"` from the build; a script that sets `target="_blank"` must set `rel="noopener"` itself
- `npm run check-csp` (`scripts/check-csp.js`, end of `npm run build`, and CI): every page has one CSP meta right after charset, equal to the policy recomputed from the page, nothing unsafe; referrer meta; SRI on other-origin scripts/styles; noopener on `_blank`; every workflow has top-level `permissions:` and actions pinned to a commit SHA with a `# vX.Y.Z` comment. Then Chrome opens home, posts, gists/about/projects, the topic filter, old `?lang=` and redirect addresses and the 404 page in both languages, opens search and types a post-text word, and fails on any CSP violation or console error. `--static` skips Chrome. Tests: `scripts/tests/security.test.js`
- Browser checks that inject their own `<style>`/`<script>` (check-overflow's `addStyleTag`) must call `page.setBypassCSP(true)`; `page.evaluate` is not affected
- Workflows: top-level `permissions` is read-only (`contents: read`) or `{}` with per-job grants (Deploy Pages: build `contents: read` + `pages: read`, deploy `pages: write` + `id-token: write`). Actions are pinned to commit SHAs; Dependabot updates the SHA and the comment (see Dependencies below)
- Not possible with a meta CSP on Pages: `frame-ancestors` (clickjacking), `report-uri`/`report-to`, `sandbox`; and no HSTS/`X-Content-Type-Options` headers

### Dependencies: audit and Dependabot (BLO-77)
- `.github/workflows/dependency-audit.yml` ("Dependency audit"; push to main, pull requests, Monday 09:17 UTC+8, by hand) runs `npm run check-audit` (`scripts/check-audit.js`): `npm audit --json` on package-lock.json (nothing installed) and fails on a high or critical advisory, listing each package with its installed version, who requires it, each advisory, the first fixed version (GitHub's advisory database) and the fix (`npm audit fix`, or the upgrade npm names). Moderate and low are listed, not failing; `--level` changes that. Exit 2 when the audit cannot run (no lockfile, registry down): never a silent pass. Annotations and a job summary table on Actions
- Not a Deploy Pages gate, on purpose: it is not in `WORKFLOWS` of wait-for-checks.js, so an advisory published upstream cannot stop a post from going live. A red run is fixed by the next commit: patch / minor upgrades directly; a major only to fix the advisory and when the build output is unchanged (BLO-15's way: `npm run build`, `git status` clean)
- Tests: `scripts/tests/check-audit.test.js` runs real `npm audit` against a stand-in registry and advisory API (never the live advisory database, so npm test cannot turn red on upstream news): lodash 4.17.20 with its real high advisory fails, a critical one deep in the tree fails naming its parent, moderate passes, a broken registry or missing lockfile is exit 2. It also checks the workflow triggers, that it is not a deploy gate, and the Dependabot settings below
- `.github/dependabot.yml`: npm security updates only (`open-pull-requests-limit: 0` switches version updates off but not security ones; the week's security fixes come grouped in one PR; needs "Dependabot alerts" and "Dependabot security updates" on in the repository settings, on since BLO-77); github-actions version updates every Monday, every action in one PR, at most one open. Merge such a PR into main when Check links, Lighthouse and Dependency audit are green

### Figure viewer (BLO-39)
- The build (`figureLinks` in `scripts/build.js`) wraps every article image that has alt text in `<a class="figure-link" href="<the image file>" aria-label="View full screen: <alt>|全屏查看：<alt>">`. Images with `alt=""`, `aria-hidden="true"`, in an HTML comment or already inside a link are left alone. Without JS the link opens the file
- Posts with figures have an inline loader (`LIGHTBOX_LOADER` in `scripts/build.js`, BLO-68) that sets `aria-haspopup` on the links and fetches `js/lightbox.js` (9 KB, 3.7 KB gzipped) when the pointer is over, focus is on, or a finger touches a figure link; a click before it arrives opens the viewer when it does, a failed load opens the image file. The service worker's shell keeps it, so the viewer works offline. Posts without figures have no loader. It opens a native `<dialog>` on the cream paper: the same image fitted to the screen (a phone `srcset` copy first, then the full file), a Close button that has focus, and a hidden hint read by screen readers
- Zoom: pinch, double tap / double click, wheel or trackpad pinch, `+` `-` `0`; pan by drag or arrow keys; up to 6×. During a gesture the image is scaled with a transform, and at its end the zoom is committed to the image's real width and height, so SVGs are redrawn as vectors (never a stretched bitmap). Close: Esc, the button, a tap on the background, or Back: opening pushes a history entry, so Back closes the viewer instead of leaving the post. The fade-in only runs with `prefers-reduced-motion: no-preference`
- The script only sets `el.style` properties (allowed by the CSP) and builds its markup with `createElement`; keep it that way
- `scripts/check-lightbox.js` (`npm run check-lightbox`, end of `npm run build`, and CI): every article image is a figure link to its own file with the label in the page's language, the loader is on exactly the pages with figures and js/lightbox.js is not loaded with the page; a tap while lightbox.js is held mid-load opens the viewer when it arrives, a failed load opens the image file (`scripts/tests/check-lightbox.test.js` breaks the loader 5 ways); then in Chrome at 390px every figure in both languages opens and closes (Esc, button, background tap, Back) with the address, scroll and focus kept; pinch, `+` and double tap zoom on an SVG and a photo, with no transform scale left over. `--only <slug>`, `--static`

### Code blocks and phone reading (BLO-47)
- Every fenced code block (any language, also unknown ones) becomes `<div class="code-block"><pre>…</pre><button class="copy-btn">…</button></div>` in the marked `code` renderer. The button is written in English (`aria-label="Copy code"`, "Copy"); `localizeCopyButtons()` makes it "复制代码" / "复制" with `lang="zh-CN"` on every /zh/ page, also around the English gists. `js/copy-code.js` (external, deferred: no inline script, so the CSP stays hash-only) copies `pre.textContent`, says "Copied" / "已复制" for 2 s and puts the same in one `role="status"` line; when the clipboard is refused it selects the code ("Selected" / "已选中")
- The button is a small paper tag sitting on the card's top edge (`top: -12px`), so it never covers code; an invisible `::before` makes it a 44px tall target. Mouse screens: shown on hover / keyboard focus; touch screens: always. Do not move it back inside the code area
- Wide code scrolls inside its card; the edge shadow comes from layered `background` with `local` covers on `.shiki`/`pre` (no script). Code stays 13px on phones (SF Mono/JetBrains Mono, 1.6 line height): at 14px the share of code lines that fit a 390px screen drops from 67% to 63% (360px: 59% to 54%), so more scrolling for little gain
- Small links and buttons get a 44px hit area from a transparent `::before` (`:is(.brand, .nav-link, …)::before` near the end of `css/style.css`); add a new small control to that list instead of padding it out. Links inside running text are exempt
- English pages only: a `--flag` in a title is kept whole (`keepFlagsWhole`, `.keep-whole`); wide tables show the same edge shadow (`:root:not(:lang(zh)) .post-content table`). Chinese typography stays in `:root:lang(zh)` rules (BLO-31)
- `npm run check-code-blocks` (`scripts/check-code-blocks.js`, build and CI): static button/language/script rules on every page, then in Chrome on every page with code: shown on touch, covers no code, 44px target, scroll shadow, Tab reaches it, Enter/Space copy exactly the code with the right feedback, hidden on desktop until hover/focus, no console error or CSP violation. `npm run check-tap-targets` (`scripts/check-tap-targets.js`): every standalone link/button/summary on every page, English and Chinese, answers taps in 44×44px at 390px, with no exceptions since BLO-52 (Chinese related-post rows are 44px apart; the Chinese brand link's tap area is a ::before that leaves the link's own box alone, see css/style.css)
- `npm run check-print` (`scripts/check-print.js`, build and CI; BLO-59): printing / Save as PDF. Renders the English and /zh/ pages of four long posts (figures, code, tables, external links, contents list) with print media and a dark system setting: header, language switch, contents list, section links, copy buttons, Reading on and footer hidden (and no other button, nav or summary shows); title, date line, text, figures and code kept; external links print their address (zh: full-width brackets), site links and figure links do not; full page width, code wraps, tables fit; every text colour 4.5:1 on white, no dark background; break-inside / break-after avoid; an A4 `page.pdf()` has a sensible page count. `--pdf-dir <dir>` keeps the PDFs. The `@media print` block must stay the last rule in `css/style.css` so a dark-scheme block never reaches paper; `scripts/tests/check-print.test.js` breaks it on purpose

### Slug Conventions
- Lowercase, hyphenated: `macos-square-corners.md`
- Becomes: `posts/macos-square-corners.html`

### Git Workflow
- Always run `npm run build` before committing
- Commit and push immediately after changes
- After pushing, check: https://github.com/shiqimei/shiqimei.github.io/actions

## Key Files

| File | Purpose |
|------|---------|
| `scripts/build.js` | Main build script |
| `templates/*.html` | HTML templates |
| `src/posts/*.md` | Post source files |
| `src/gists/*.md` | Gist source files |
| `css/style.css` | All styles |
| `js/search.js` | Search functionality (⌘K) |

## Blog Post Workflow

For technical/survey blog posts, follow this workflow:

### 1. Research & Brainstorm
- Use `WebSearch` to gather current information on the topic
- Use `Task` agent (Explore) to investigate related codebases or papers
- Discuss with user to refine scope and angle

### 2. Create Outline
- Draft detailed section-by-section outline
- Identify key concepts that need visual explanation
- Get user approval before proceeding

### 3. Create SVG Figures (Critical Step)
- Create figures in `images/<post-slug>/` folder
- Figures can stay in the original style (black background, white/gray text, SF Mono). The post CSS flips any `.svg` image onto the cream paper with `invert + hue-rotate`, so don't draw new figures on a light background
- **Important**: Escape `&` as `&amp;` in SVG text elements
- Test SVGs render correctly before proceeding

### 4. Write Blog Post
- Create markdown in `src/posts/<slug>.md`
- Include bilingual content (EN in `<div class="lang-en">`, ZH in `<div class="lang-zh">`)
- Reference SVG figures with: `<img class="on-paper" src="/images/<folder>/<file>.svg" alt="<one or two sentences on what the figure shows, in the block's language>" style="width:100%;max-width:700px;margin:1.5rem 0;">`

### 5. Build & Publish
```bash
npm run precheck -- <slug>
npm run build
git add . && git commit -m "Add post: <title>" && git push
```

## Skills

- `blog-creator` - Create new blog posts (writes markdown, runs build)
- `gist-creator` - Create new gists (writes markdown, runs build)
