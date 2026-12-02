# shiqimei.github.io

Personal blog and portfolio site for Shiqi Mei.

https://shiqimei.github.io

## Writing a post

```bash
npm ci
npm run new-post -- my-post-slug --title "My title" --title-zh "我的标题" --topics claude-code
# fill the TODOs in src/posts/my-post-slug.md (English and Chinese in the same file), figures in images/my-post-slug/
npm run check-posts -- my-post-slug
npm run build
```

`npm run new-post -- <slug> [--title …] [--title-zh …] [--date YYYY-MM-DD] [--topics a,b] [--excerpt …]` writes the bilingual template and checks it.
Topics are the home page filters: `npm run new-post -- --topics` lists them (the template lists them too); the list lives in `scripts/topics.js`.
Figures are hand-drawn SVG on paper: no black background, no SVG or CSS filters. Details in CLAUDE.md, "Adding Content".
