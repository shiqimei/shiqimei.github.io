// The site's topics (BLO-29): the only values a post's `topics` front matter may use. The home page
// (/ and /zh/) shows them, in this order, as a filter row above the post list (/?topic=<id>), and
// "Reading on" (BLO-23) scores related posts by shared topics. Each topic has an English and a
// Chinese name. To add one: append it here with both names, then tag the posts.
export const TOPICS = [
  { id: 'claude-code', en: 'Claude Code', zh: 'Claude Code' },
  { id: 'agent-context', en: 'Agents & context', zh: '智能体与上下文' },
  { id: 'human-ai-work', en: 'Humans & AI', zh: '人与 AI' },
  { id: 'new-engine', en: 'The New Engine', zh: '新引擎' },
  { id: 'data', en: 'Data', zh: '数据' },
  { id: 'engineering', en: 'Engineering', zh: '工程实践' },
  { id: 'systems', en: 'Systems & tools', zh: '系统与工具' },
  { id: 'startup', en: 'Startups & thinking', zh: '创业与思考' },
];

export const TOPIC_IDS = TOPICS.map(t => t.id);

// Topics merged into the ones above (BLO-29), for a "did you mean" when an old name is used
export const MERGED_TOPICS = {
  debugging: 'engineering',
  networking: 'engineering',
  infrastructure: 'engineering',
  'web-terminal': 'engineering',
  macos: 'systems',
  'boot-repair': 'systems',
  'agent-products': 'startup',
  thinking: 'startup',
};

// "All" in each language, and the row's label for screen readers
export const TOPIC_UI = {
  en: { all: 'All', label: 'Topics', count: n => `${n} post${n === 1 ? '' : 's'}` },
  zh: { all: '全部', label: '主题', count: n => `${n} 篇` },
};

export const topicName = (id, lang) => (TOPICS.find(t => t.id === id) || {})[lang] || id;
