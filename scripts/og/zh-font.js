// The Chinese share-card font: LXGW WenKai (霞鹜文楷) Regular, SIL Open Font License 1.1, from the exact-pinned
// devDependency lxgw-wenkai-webfont. A hand-written kai face, so the Chinese title has the same hand-drawn feel as
// the card's doodles; Latin words in a Chinese title stay in Source Serif 4, as on the English card.
//
// The package splits the font into unicode-range woff2 chunks. The card page declares them all and Chrome only
// loads the chunks that hold the title's characters (all 27 titles need 14 of its 97 chunks), straight from
// node_modules. So no font file is committed, nothing is fetched from the network, and adding a post with new
// characters needs no extra step.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PKG = 'node_modules/lxgw-wenkai-webfont';
export const ZH_FONT_FAMILY = 'LXGW WenKai';

let cached;
export function zhFont() {
  if (cached) return cached;
  const cssFile = path.join(ROOT, PKG, 'lxgwwenkai-regular.css');
  if (!fs.existsSync(cssFile)) throw new Error(`Chinese share-card font missing (${PKG}): run npm install`);
  const raw = fs.readFileSync(cssFile, 'utf-8');
  const version = fs.readFileSync(path.join(ROOT, PKG, 'VERSION'), 'utf-8').trim();
  // Paths are made absolute on the renderer's fake origin, which answers from the repo (node_modules included)
  const css = raw.replace(/url\('\.\/files\//g, `url('/${PKG}/files/`);
  const ranges = [];
  for (const [, list] of raw.matchAll(/unicode-range:\s*([^;}]+)/g)) {
    for (const part of list.split(',')) {
      const [a, b] = part.trim().replace(/^U\+/i, '').split('-');
      ranges.push([parseInt(a, 16), parseInt(b || a, 16)]);
    }
  }
  const covers = ch => { const cp = ch.codePointAt(0); return ranges.some(([a, b]) => cp >= a && cp <= b); };
  cached = { css, version, covers };
  return cached;
}

// Characters of a Chinese title the font cannot draw (ASCII comes from the Latin fonts)
export function zhFontLacks(text) {
  const { covers } = zhFont();
  return [...new Set([...text].filter(ch => ch > '\x7e' && !covers(ch)))];
}
