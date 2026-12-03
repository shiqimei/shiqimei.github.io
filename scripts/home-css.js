// css/home.css: the part of css/style.css the home pages can use (BLO-65); css/post.css the same for posts (BLO-68). The English and Chinese
// home pages link it in place of css/style.css, so a reader's first visit downloads about 6 KB of
// CSS instead of 15 KB (gzipped). Written by scripts/build.js after the pages; never edit it by hand:
// change css/style.css and build.
//
// A rule is kept when one of its selectors could match on a home page: every class, id and element
// name it requires is in the home pages' HTML or in the scripts those pages run (search.js builds the
// palette from strings; any word in a script counts, so a class added at runtime is kept, also in a
// script an inline one loads later, like the search loader's js/search.js). The
// contents of :not() :is() :where() :has(), attribute selectors and pseudo-classes are not required,
// so :hover, :focus-visible, [data-topic] and dark-mode rules stay. @font-face, @keyframes and @page
// are kept whole; @media / @supports keep the rules inside that could match. Kept rules are copied
// byte for byte in their original order (comments dropped), so the cascade on the home pages is the
// same as with css/style.css; scripts/check-transfer.js and its test compare the two in Chrome.
import fs from 'fs';
import path from 'path';

export const HOME_PAGES = ['index.html', 'zh/index.html'];
export const HOME_CSS = 'css/home.css';
const HEADER = '/* Made by scripts/build.js from css/style.css: the rules the home pages can use (BLO-65). Do not edit; change css/style.css and build. */\n';

// Split CSS into top-level items: { type: 'rule', prelude, body, text } | { type: 'at', name, prelude, body|null, text }.
// Comments are dropped; strings and nested blocks are respected.
export function parseCss(css) {
  const items = [];
  let i = 0;
  const n = css.length;
  let prelude = '';
  const skipString = q => { i++; while (i < n && css[i] !== q) { if (css[i] === '\\') i++; i++; } i++; };
  while (i < n) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (c === '"' || c === "'") { const s = i; skipString(c); prelude += css.slice(s, i); continue; }
    if (c === ';' && prelude.trim().startsWith('@')) {
      items.push({ type: 'at', name: prelude.trim().match(/^@([\w-]+)/)[1], prelude: prelude.trim(), body: null, text: prelude.trim() + ';' });
      prelude = ''; i++; continue;
    }
    if (c === '{') {
      // find the matching close brace
      let depth = 1;
      const bodyStart = ++i;
      while (i < n && depth) {
        const d = css[i];
        if (d === '/' && css[i + 1] === '*') { const end = css.indexOf('*/', i + 2); i = end < 0 ? n : end + 2; continue; }
        if (d === '"' || d === "'") { skipString(d); continue; }
        if (d === '{') depth++;
        else if (d === '}') depth--;
        i++;
      }
      const body = css.slice(bodyStart, i - 1);
      const p = prelude.trim();
      if (p.startsWith('@')) items.push({ type: 'at', name: p.match(/^@([\w-]+)/)[1], prelude: p, body, text: `${p} {${stripComments(body)}}` });
      else items.push({ type: 'rule', prelude: p, body, text: `${p} {${stripComments(body)}}` });
      prelude = '';
      continue;
    }
    prelude += c;
    i++;
  }
  return items;
}

function stripComments(text) {
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i + 2); i = end < 0 ? text.length : end + 2; continue; }
    if (c === '"' || c === "'") {
      const s = i++;
      while (i < text.length && text[i] !== c) { if (text[i] === '\\') i++; i++; }
      out += text.slice(s, ++i);
      continue;
    }
    out += c; i++;
  }
  return out;
}

// Split a selector list at top-level commas
export function splitSelectors(list) {
  const out = [];
  let depth = 0, cur = '';
  for (const c of list) {
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (c === ',' && !depth) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// What a selector requires: classes, ids and element names outside functional pseudo-classes and attribute selectors
export function requirements(selector) {
  let s = '';
  let depth = 0;
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === '[' || c === '(') { depth++; continue; }
    if (c === ']' || c === ')') { depth--; continue; }
    if (!depth) s += c;
  }
  // drop pseudo-classes / elements (their argument is already gone)
  s = s.replace(/::?[\w-]+/g, ' ');
  const classes = [...s.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map(m => m[1]);
  const ids = [...s.matchAll(/#(-?[_a-zA-Z][\w-]*)/g)].map(m => m[1]);
  const tags = [...s.replace(/[.#]-?[_a-zA-Z][\w-]*/g, ' ').matchAll(/(?:^|[\s>+~])([a-zA-Z][\w-]*)/g)].map(m => m[1].toLowerCase());
  return { classes, ids, tags };
}

export function couldMatch(selector, vocab) {
  const r = requirements(selector);
  return r.classes.every(c => vocab.classes.has(c)) && r.ids.every(c => vocab.ids.has(c)) && r.tags.every(t => vocab.tags.has(t));
}

// Keep the items that could match; returns the CSS text
export function pruneCss(css, vocab) {
  const keep = items => {
    const out = [];
    for (const it of items) {
      if (it.type === 'rule') {
        if (splitSelectors(it.prelude).some(sel => couldMatch(sel, vocab))) out.push(it.text);
      } else if (it.body !== null && /^(media|supports|layer|container|scope)$/.test(it.name)) {
        const inner = keep(parseCss(it.body));
        if (inner.length) out.push(`${it.prelude} {\n${inner.map(t => '  ' + t).join('\n')}\n}`);
      } else {
        out.push(it.text); // @font-face, @keyframes, @page, @import (check-perf forbids it), @charset
      }
    }
    return out;
  };
  return keep(parseCss(css)).join('\n') + '\n';
}

// Classes, ids and element names a set of pages can have: from their HTML, and every word in the
// scripts they run (inline and same-origin files), which covers markup and classes added by JS
export function vocabulary(root, pages) {
  const vocab = { classes: new Set(), ids: new Set(), tags: new Set(['html', 'body', 'head']) };
  const words = text => { for (const [w] of text.matchAll(/[A-Za-z_][\w-]*/g)) { vocab.classes.add(w); vocab.ids.add(w); vocab.tags.add(w.toLowerCase()); } };
  for (const page of pages) {
    const html = fs.readFileSync(path.join(root, page), 'utf-8');
    for (const [, v] of html.matchAll(/\sclass="([^"]*)"/g)) for (const c of v.split(/\s+/)) if (c) vocab.classes.add(c);
    for (const [, v] of html.matchAll(/\sid="([^"]*)"/g)) vocab.ids.add(v);
    for (const [, t] of html.matchAll(/<([a-zA-Z][\w-]*)/g)) vocab.tags.add(t.toLowerCase());
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const src = (m[1].match(/\ssrc="([^"]+)"/) || [])[1];
      if (src && !/^(https?:)?\/\//.test(src)) {
        const file = path.join(root, src.startsWith('/') ? src.slice(1) : path.posix.join(path.posix.dirname(page), src));
        if (fs.existsSync(file)) words(fs.readFileSync(file, 'utf-8'));
      } else if (!/application\/ld\+json/.test(m[1])) {
        words(m[2]);
        // A script an inline one loads later (the home pages' search loader: '/js/search.js')
        for (const [, js] of m[2].matchAll(/['"`]\/?(js\/[\w.-]+\.js)['"`]/g)) {
          if (fs.existsSync(path.join(root, js))) words(fs.readFileSync(path.join(root, js), 'utf-8'));
        }
      }
    }
  }
  return vocab;
}

export function homeCss(root, css = fs.readFileSync(path.join(root, 'css/style.css'), 'utf-8')) {
  return HEADER + pruneCss(css, vocabulary(root, HOME_PAGES));
}

export function writeHomeCss(root) {
  const out = homeCss(root);
  const file = path.join(root, HOME_CSS);
  // Only when it changed: the dev server watches css/, and rewriting the same bytes would start another build, forever
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf-8') !== out) fs.writeFileSync(file, out);
  return out;
}

// css/post.css (BLO-68): the same for the post pages, English and Chinese. One file for every post (the union of
// what all of them can use), so a reader going from post to post downloads it once. A post page is a file in posts/
// or zh/posts/ built from templates/post.html (the redirect stubs of renamed posts are not).
export const POST_CSS = 'css/post.css';
const POST_HEADER = '/* Made by scripts/build.js from css/style.css: the rules the post pages can use (BLO-68). Do not edit; change css/style.css and build. */\n';
export function postPages(root) {
  const out = [];
  for (const dir of ['posts', 'zh/posts']) {
    if (!fs.existsSync(path.join(root, dir))) continue;
    for (const f of fs.readdirSync(path.join(root, dir)).sort()) {
      const rel = `${dir}/${f}`;
      if (f.endsWith('.html') && fs.readFileSync(path.join(root, rel), 'utf-8').includes(`href="/${POST_CSS}"`)) out.push(rel);
    }
  }
  return out;
}

export function postCss(root, css = fs.readFileSync(path.join(root, 'css/style.css'), 'utf-8')) {
  return POST_HEADER + pruneCss(css, vocabulary(root, postPages(root)));
}

export function writePostCss(root) {
  const out = postCss(root);
  const file = path.join(root, POST_CSS);
  // Only when it changed, as writeHomeCss (the dev server watches css/)
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf-8') !== out) fs.writeFileSync(file, out);
  return out;
}
