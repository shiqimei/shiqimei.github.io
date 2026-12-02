// Words a Chinese share-card title must never be broken inside.
//
// The card breaks a title_zh between the words Intl.Segmenter('zh') finds (scripts/og-images.js), and ICU's
// dictionary splits some everyday and tech words: 剪|贴|板, 圆|角, 启动|盘, 智能|体, 带|宽. keepWordsTogether() puts
// U+2060 WORD JOINER between the characters of every word below (a no-break space for a space inside one), so the
// browser cannot end a line inside it, whatever ICU says. A number stays on the line of its unit (「23 秒」, 「六倍」).
// The characters are invisible and only exist in the text the card is drawn from; the page, feed and JSON-LD use
// title_zh as written.
//
// Only a title that contains one of these words changes, so adding a word redraws just those cards.
// Add a word when a card breaks inside it (npm run build prints each card's lines).
export const KEEP_WHOLE = [
  '智能体', '子智能体', '范式', '流式', '数据集', '代码库', '启动盘', 'U 盘', '翻转', '高质量', '圆角', '入职',
  '分块', '图谱', '概览', '带宽', '上传', '下载', '自举', '内核', '剪贴板', '多行',
];

const WJ = '⁠', NBSP = ' ';
const UNITS = '秒倍个次天年月日步行张篇分万亿';
// A 「系列：篇名」 title already breaks only after its colon (titleZhHtml in og-images.js tests its length)
const SERIES = /^([^\x21-\x7e：]{1,5}：)([^\x21-\x7e：]{1,6})$/;

const glue = word => [...word].map((ch, i) => (ch === ' ' ? NBSP : i && word[i - 1] !== ' ' ? WJ + ch : ch)).join('');

export function keepWordsTogether(title) {
  if (SERIES.test(title)) return title;
  let t = title;
  for (const word of [...KEEP_WHOLE].sort((a, b) => b.length - a.length)) t = t.split(word).join(glue(word));
  return t
    .replace(new RegExp(`(\\d) ?(?=[${UNITS}])`, 'g'), (m, d) => d + (m.length > 1 ? NBSP : WJ))
    .replace(/([一二两三四五六七八九十百千]+)(?=倍)/g, m => glue(m) + WJ);
}

// The title as written, for checks that look at its characters
export const withoutGlue = text => text.replace(/⁠/g, '').replace(/ /g, ' ');

// Intl.Segmenter('zh') on the title as written, with the WORD JOINERs put back into the segments: ICU skips them,
// so segmenting the glued text would read 当代码库 as 当代|码|库
const ICU_WORDS = new Intl.Segmenter('zh', { granularity: 'word' });
export const zhWords = {
  segment(text) {
    const out = [];
    let i = 0;
    for (const { segment } of ICU_WORDS.segment(text.replace(/⁠/g, ''))) {
      let s = '';
      for (const ch of segment) {
        while (text[i] === '⁠') s += text[i++];
        s += text[i++];
        if (s.at(-1) !== ch) throw new Error(`zhWords: lost track of ${JSON.stringify(text)}`);
      }
      out.push({ segment: s });
    }
    if (i < text.length && out.length) out[out.length - 1].segment += text.slice(i);
    return out;
  },
};
