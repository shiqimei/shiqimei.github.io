# shiqimei.github.io

Personal blog and portfolio site for Shiqi Mei.

https://shiqimei.github.io

## Writing a post

中文说明（命令、必填字段、照片、常见报错）：[写一篇新文章.md](写一篇新文章.md)

```bash
npm ci
npm run new-post -- my-post-slug --title "My title" --title-zh "我的标题" --topics claude-code
npm run dev -- my-post-slug        # live preview: open the English and Chinese addresses it prints, save, they reload
# fill the TODOs in src/posts/my-post-slug.md (English and Chinese in the same file), figures in images/my-post-slug/
npm run precheck -- my-post-slug   # can it be published? ✓/✗ per item, file:line and how to fix
npm run build
```

`npm run dev [-- <slug>] [--port N] [--host H]` serves the site at http://localhost:4000 (next free port if taken) and on the local network
(it prints the address for a phone on the same Wi-Fi; `--host 127.0.0.1` keeps it on this computer). Saving anything under `src/`, `templates/`, `css/`, `js/`,
`images/`, `scripts/` or `fonts/` (or `about.html` / `projects.html`) rebuilds the site in about 1 second, the same steps as `npm run build` minus the checks,
and reloads only the open tabs whose page changed (a style, script or figure change reloads every tab). Problems `npm run precheck` would report on the
post you saved are printed in the terminal, without stopping the preview. The reload script is added only to pages as they are served, never to the files.

`npm run precheck [-- <slug> ...] [--external]` builds the post and runs the same checks as CI on it: both languages with title, title_zh, excerpt and date;
English and Chinese share cards; figures without filters or a black background; internal links and anchors; no half-width “” or （） in Chinese text;
share tags, JSON-LD, hreflang, sitemap and feeds. Without a slug it checks the posts changed against main (new files and figures included).
`--external` also checks the post's external links online (off by default). Exit code 0 means ready to push. CI runs `npm run precheck -- --all --no-build`.

`npm run new-post -- <slug> [--title …] [--title-zh …] [--date YYYY-MM-DD] [--topics a,b] [--excerpt …]` writes the bilingual template and checks it.
Topics are the home page filters: `npm run new-post -- --topics` lists them (the template lists them too); the list lives in `scripts/topics.js`.
Figures are hand-drawn SVG on paper: no black background, no SVG or CSS filters. Details in CLAUDE.md, "Adding Content".
