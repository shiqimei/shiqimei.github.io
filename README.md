# shiqimei.github.io

Personal blog and portfolio site for Shiqi Mei.

https://shiqimei.github.io

## Writing a post

```bash
npm ci
npm run new-post -- my-post-slug --title "My title" --title-zh "我的标题" --topics claude-code
# fill the TODOs in src/posts/my-post-slug.md (English and Chinese in the same file), figures in images/my-post-slug/
npm run precheck -- my-post-slug   # can it be published? ✓/✗ per item, file:line and how to fix
npm run build
```

`npm run precheck [-- <slug> ...] [--external]` builds the post and runs the same checks as CI on it: both languages with title, title_zh, excerpt and date;
English and Chinese share cards; figures without filters or a black background; internal links and anchors; no half-width “” or （） in Chinese text;
share tags, JSON-LD, hreflang, sitemap and feeds. Without a slug it checks the posts changed against main (new files and figures included).
`--external` also checks the post's external links online (off by default). Exit code 0 means ready to push. CI runs `npm run precheck -- --all --no-build`.

`npm run new-post -- <slug> [--title …] [--title-zh …] [--date YYYY-MM-DD] [--topics a,b] [--excerpt …]` writes the bilingual template and checks it.
Topics are the home page filters: `npm run new-post -- --topics` lists them (the template lists them too); the list lives in `scripts/topics.js`.
Figures are hand-drawn SVG on paper: no black background, no SVG or CSS filters. Details in CLAUDE.md, "Adding Content".
