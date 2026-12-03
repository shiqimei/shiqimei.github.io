// Contents list for long posts (BLO-38). Shared by scripts/build.js (writes it) and scripts/check-links.js (checks it).
//
// Every h2 and h3 in a post gets an id made from its own text (in that page's language), so its address stays the
// same as long as the heading does. A post gets a contents list when it is long enough to need one: at least
// TOC_MIN_SECTIONS headings (h2 + h3) and TOC_MIN_WORDS words on its English page. Both language pages of a post
// follow the English page's count, so a post has a list in both languages or in neither.
// The list is plain HTML at the top of the article: <nav> + <details>, closed until the reader opens it, no script.
import { COMMENT, blankComments } from './html-comments.js';

export const TOC_MIN_SECTIONS = 4;
// 2026-12-03, counted by countWords: the 27 posts had up to 703 words (3-7 screens on a 390px phone)
// or at least 857 (7-30 screens), with nothing in between; 800 splits them there (16 posts get a list)
export const TOC_MIN_WORDS = 800;

export const TOC_COPY = {
  en: { label: 'Contents', count: n => `${n} sections` },
  zh: { label: '目录', count: n => `共 ${n} 节` },
};

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#039': "'", '#39': "'", nbsp: ' ' };
export const decodeEntities = s => s.replace(/&(amp|lt|gt|quot|#0?39|nbsp);/g, (_, e) => ENTITIES[e]);
export const headingText = inner => decodeEntities(inner.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// "Why `rsync` -z isn't enough" -> "why-rsync-z-isnt-enough"; "三、为什么要分层？" -> "三为什么要分层"
export function slugify(text) {
  const slug = text.toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

// Words a reader scrolls through (code included), counted the same way on every page
export function countWords(html) {
  const text = decodeEntities(blankComments(html).replace(/<[^>]+>/g, ' '));
  const latin = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).filter(w => !/\p{Script=Han}/u.test(w)).length;
  const han = (text.match(/\p{Script=Han}/gu) || []).length;
  return latin + Math.round(han / 1.8); // about 1.8 Chinese characters per English word on this site's pages
}

export const needsToc = (headings, words) => headings.length >= TOC_MIN_SECTIONS && words >= TOC_MIN_WORDS;

// Give every h2 / h3 outside HTML comments a unique id. `reserved` holds ids the rest of the page already uses.
// A heading that already has an id keeps it. Returns the new html and the headings in page order.
export function addHeadingIds(html, reserved = new Set()) {
  const used = new Set(reserved);
  const headings = [];
  const parts = [];
  let last = 0;
  // Only touch text between comments
  for (const c of [...html.matchAll(COMMENT), { index: html.length, 0: '' }]) {
    parts.push(html.slice(last, c.index).replace(/<h([23])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g, (m, level, attrs = '', inner) => {
      const own = attrs.match(/\sid="([^"]*)"/);
      const text = headingText(inner);
      let id = own ? own[1] : slugify(text);
      if (!own) {
        for (let n = 2, base = id; used.has(id); n++) id = `${base}-${n}`;
      }
      used.add(id);
      headings.push({ level: Number(level), id, text });
      return own ? m : `<h${level} id="${id}"${attrs}>${inner}</h${level}>`;
    }));
    parts.push(c[0]);
    last = c.index + c[0].length;
  }
  return { html: parts.join(''), headings };
}

// <nav class="toc"> with a closed <details>: h2 entries, each with its h3 entries nested under it
export function tocBlock(headings, lang) {
  const t = TOC_COPY[lang];
  const sections = headings.filter(h => h.level === 2).length || headings.length;
  const item = h => `<a href="#${escapeHtml(h.id)}">${escapeHtml(h.text)}</a>`;
  let out = '';
  let open = false; // inside an h2's nested list
  for (const h of headings) {
    if (h.level === 3 && out) {
      out += open ? '' : '\n            <ol>';
      out += `\n              <li>${item(h)}</li>`;
      open = true;
      continue;
    }
    if (out) out += open ? '\n            </ol>\n          </li>' : '</li>';
    out += `\n          <li>${item(h)}`;
    open = false;
  }
  out += open ? '\n            </ol>\n          </li>' : '</li>';
  return `<nav class="toc" aria-label="${t.label}">
      <details>
        <summary><span class="toc-label">${t.label}</span> <span class="toc-count">${t.count(sections)}</span></summary>
        <ol>${out}
        </ol>
      </details>
    </nav>
    `;
}

// Section links (BLO-49). Every h2 / h3 that has an id gets a quiet link to itself, so a reader can share one
// section: <div class="section-heading"><h2 id="x">…</h2><a class="section-link" href="#x" …>mark</a></div>.
// The link sits beside the heading, not inside it, so the heading's own name stays its text for screen readers.
// Without JS it is a plain #anchor link; js/section-link.js copies the full address and says so.
// The feeds drop it (feedContent in scripts/build.js); scripts/check-links.js checks every heading has exactly one,
// pointing at its own id.
export const SECTION_LINK_COPY = {
  en: { label: text => `Link to section: ${text}`, title: 'Copy link to this section' },
  zh: { label: text => `本节链接：${text}`, title: '复制本节链接' },
};
// A small hand-drawn chain link: two loose loops, drawn like the site's other sketch marks
export const SECTION_LINK_MARK = '<svg class="section-link-mark" viewBox="0 0 20 20" aria-hidden="true">'
  + '<path d="M8.6 11.5c-1.1-1.2-1-2.9.2-4l2.4-2.3c1.2-1.1 3-1.1 4.1.1 1.1 1.2 1 2.9-.1 4l-1.3 1.3"/>'
  + '<path d="M11.5 8.6c1.1 1.2 1 2.9-.2 4l-2.4 2.3c-1.2 1.1-3 1.1-4.1-.1-1.1-1.2-1-2.9.1-4l1.3-1.3"/></svg>';

export function addSectionLinks(html, lang) {
  const t = SECTION_LINK_COPY[lang];
  const parts = [];
  let last = 0;
  for (const c of [...html.matchAll(COMMENT), { index: html.length, 0: '' }]) {
    parts.push(html.slice(last, c.index).replace(/<h([23])(\s[^>]*)?>([\s\S]*?)<\/h\1>/g, (m, level, attrs = '', inner) => {
      const id = attrs.match(/\sid="([^"]*)"/)?.[1];
      if (!id) return m;
      return `<div class="section-heading section-h${level}">${m}<a class="section-link" href="#${id}" `
        + `aria-label="${escapeHtml(t.label(headingText(inner)))}" title="${t.title}">${SECTION_LINK_MARK}</a></div>`;
    }));
    parts.push(c[0]);
    last = c.index + c[0].length;
  }
  return parts.join('');
}
