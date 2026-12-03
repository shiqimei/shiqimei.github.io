// Reading time and the meta line under a post's date (BLO-46).
// The build computes it from the article as the page shows it in that language; check-post-meta.js recomputes it
// from the built page with the same functions, so a rule changed here changes both.
//
// Rule:
//   - counted: the article text of that language page (contents list, code blocks, figures and HTML comments are left out;
//     inline `code`, tables, lists and quotes count)
//   - Chinese characters (Han) at 400 a minute, every other word (Latin letters / digits, "Claude", "v2.1", "230") at 230
//     a minute. One formula for both pages, so English terms on a Chinese page and the odd Chinese word on an English page
//     are read at their own pace
//   - rounded to the nearest minute, at least 1
import { COMMENT } from './html-comments.js';

export const WORDS_PER_MINUTE = 230;
export const HAN_PER_MINUTE = 400;

const HAN = /\p{Script=Han}/gu;
const WORD = /[\p{L}\p{N}]+(?:['’.\-][\p{L}\p{N}]+)*/gu;

// The text a reader reads: drop what is not read word by word, then the tags
export function readingText(html) {
  return html
    .replace(COMMENT, ' ')
    .replace(/<nav class="toc"[\s\S]*?<\/nav>/g, ' ')
    .replace(/<(pre|svg|script|style|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&(?:#39|#x27|apos|rsquo);/gi, "'")
    .replace(/&[a-z]+;|&#x?[0-9a-f]+;/gi, ' ');
}

export function readingCounts(html) {
  const text = readingText(html);
  const han = (text.match(HAN) || []).length;
  const words = (text.replace(HAN, ' ').match(WORD) || []).length;
  return { han, words };
}

export function readingMinutes(html) {
  const { han, words } = readingCounts(html);
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE + han / HAN_PER_MINUTE));
}

export const readingLabel = (minutes, lang) => (lang === 'zh' ? `约 ${minutes} 分钟` : `${minutes} min read`);
// What the check accepts as the label of each language
export const READING_LABEL = { en: /^(\d+) min read$/, zh: /^约 (\d+) 分钟$/ };

export const updatedLabel = (formatted, lang) => (lang === 'zh' ? `${formatted}更新` : `Updated ${formatted}`);

// The updated date a page shows (BLO-58): `updated:` is a real content change to the post (both languages);
// `updated_zh:` one to the Chinese page only (e.g. sections translated later). The English page shows `updated`,
// the Chinese page the later of the two. Takes front matter values (Date or 'YYYY-MM-DD'); returns one of them or ''.
const dayOf = d => new Date(d).toISOString().slice(0, 10);
export function updatedFor(updated, updatedZh, lang) {
  const dates = [updated, lang === 'zh' ? updatedZh : null].filter(Boolean);
  if (!dates.length) return '';
  return dates.reduce((a, b) => (dayOf(b) > dayOf(a) ? b : a));
}
