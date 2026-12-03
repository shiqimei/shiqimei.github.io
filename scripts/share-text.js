// Share-card summary rules (BLO-43), used by the build and by check-share.
//
// The meta description (also og:description and twitter:description) is what Facebook, LinkedIn, Slack,
// Telegram, Discord and search results show under the title, and what WeChat may show when it reads the page.
// Those cut it at about 160 columns (a Chinese character is 2 columns, so about 80 Chinese characters), and a
// cut summary ends mid-sentence. So a summary must fit in 160 columns and end at the end of a sentence.
//
// A post's summary is its front matter `description` (English) / `description_zh` (Chinese) when set, else the
// `excerpt` / the first Chinese paragraph. The home page cards and the feeds keep using the excerpt.

export const MAX_DESCRIPTION_COLUMNS = 160;

// East Asian wide and fullwidth characters take 2 columns, everything else 1
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;
export const columns = text => [...text].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);

// A sentence ends with . ! ? 。！？, optionally followed by closing quotes or brackets; not with an ellipsis
const SENTENCE_END = /[.!?。！？]["'”’」』）)]*$/u;
const ELLIPSIS = /(…|\.\.\.)["'”’」』）)]*$/u;

// Why a summary would read badly on a card, or '' when it is fine
export function descriptionProblem(text) {
  const t = String(text || '').trim();
  if (!t) return 'is empty';
  const n = columns(t);
  if (n > MAX_DESCRIPTION_COLUMNS) return `is ${n} columns long, over ${MAX_DESCRIPTION_COLUMNS} (Chinese characters count 2), so cards cut it off`;
  if (ELLIPSIS.test(t)) return 'ends with an ellipsis, so it reads as half a sentence';
  if (!SENTENCE_END.test(t)) return 'does not end at the end of a sentence (. ! ? 。！？)';
  return '';
}

// The longest run of whole sentences from the start of `text` that fits, or '' when even the first does not
export function fitSentences(text) {
  const t = String(text || '').trim();
  if (!descriptionProblem(t)) return t;
  // Sentence ends: . ! ? before a space or the end (so "2.0" is not one), or 。！？, with any closing quotes
  let out = '';
  for (const m of t.matchAll(/(?:[.!?]["'”’」』）)]*(?=\s|$)|[。！？]["'”’」』）)]*)/gu)) {
    const prefix = t.slice(0, m.index + m[0].length).trim();
    if (columns(prefix) > MAX_DESCRIPTION_COLUMNS) break;
    if (!descriptionProblem(prefix)) out = prefix;
  }
  return out;
}
