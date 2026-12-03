// The author's Chinese name is 世祺 (BLO-50). An earlier change wrote it with two other characters (U+77F3 U+7426) in
// the Chinese footer, the about page's avatar alt, the Chinese site share card and page descriptions. This check fails
// when that wrong name appears anywhere in the repository: Markdown sources, templates, scripts, docs and every built
// file (pages, feeds, search index, sitemap, llms.txt). It also finds it written as decimal or hex HTML entities or as
// JSON/JS \u escapes, and with a space or tag between the two characters.
// Share images are pixels, so it cannot read them: og-images.js --check fails when a card no longer matches its text.
// This file builds the name from code points only, so it passes its own check.
//
// Usage: node scripts/check-author-name.js [--root DIR]   (npm run check-author-name; part of npm run build and precheck)
// Exit code 0 when the name is nowhere, 1 otherwise, with file:line for each place.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const RIGHT_NAME = '世祺';
export const WRONG_NAME = String.fromCodePoint(0x77f3, 0x7426);

const SKIP_DIRS = new Set(['node_modules', '.git', '.lighthouseci', '_site']);
const MAX_BYTES = 8 * 1024 * 1024;

// One pattern per way the two characters can be written; each character on its own, then the pair with at most a
// space or an inline tag between them
const CHAR = cp => `(?:${String.fromCodePoint(cp)}|&#${cp};|&#x0*${cp.toString(16)};|\\\\u${cp.toString(16)})`;
const WRONG_RE = new RegExp(`${CHAR(0x77f3)}(?:\\s|<[^>]{0,40}>){0,2}${CHAR(0x7426)}`, 'gi');

export function findWrongName(text) {
  const hits = [];
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const m of line.matchAll(WRONG_RE)) hits.push({ line: i + 1, col: m.index + 1, match: m[0] });
  });
  return hits;
}

function* walk(root, dir = root) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* walk(root, path.join(dir, e.name));
    } else if (e.isFile()) yield path.join(dir, e.name);
  }
}

export function checkAuthorName(root) {
  const problems = [];
  let files = 0;
  for (const file of walk(root)) {
    const buf = fs.readFileSync(file);
    if (buf.length > MAX_BYTES || buf.includes(0)) continue; // binary: images, fonts, video
    files++;
    for (const h of findWrongName(buf.toString('utf-8'))) {
      problems.push(`${path.relative(root, file)}:${h.line}:${h.col}: wrong Chinese name "${h.match}" for the author; write ${RIGHT_NAME}`);
    }
  }
  return { problems, files };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--root');
  const root = i > 0 ? path.resolve(process.argv[i + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { problems, files } = checkAuthorName(root);
  if (problems.length) {
    for (const p of problems) console.error(p);
    console.error(`Author name: ${problems.length} place(s) with the wrong Chinese name; the author is ${RIGHT_NAME} (Shiqi Mei). Fix the source (Markdown, template or script), rebuild, and commit the built files`);
    process.exit(1);
  }
  console.log(`Author name: ${files} text files checked, no wrong Chinese name for the author`);
}
