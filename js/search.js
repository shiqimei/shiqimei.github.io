/*
 * Search - Command Palette
 */

(function() {
  // Search index - will be populated from posts
  const searchIndex = [];

  // Post text in the page's language (search-body-en.json / search-body-zh.json), keyed by the
  // English url in search-index.json. Fetched only when the palette opens (or the pointer reaches
  // the search button), so it never slows the first load. Until it is there, or if it fails,
  // titles and summaries are still searched and a short note says so.
  let bodies = null;
  let bodyState = 'idle'; // idle | loading | ready | error

  // DOM elements
  let modal, input, results, status, count;
  let opener = null; // what had focus before the palette opened; it gets focus back on close (BLO-60)
  let composing = false; // a Chinese/Japanese input method is composing in the search input

  // Initialize search
  function init() {
    createModal();
    bindEvents();
  }

  // Chinese pages (under /zh/) get Chinese wording
  const zhPage = document.documentElement.lang.startsWith('zh');
  const text = zhPage
    ? { dialog: '搜索', placeholder: '搜索…', input: '搜索文章、小记和项目', empty: '没有找到结果', close: '取消',
        none: q => `没有找到与「${q}」相关的内容`, list: '搜索结果',
        found: n => n ? `找到 ${n} 条结果` : '没有找到结果', hint: '试试少输几个字、换个说法，或搜英文关键词，比如 Agent、RAG。',
        other: '英文：',
        loading: '正文还在加载，暂时只搜标题和摘要', error: '正文暂时搜不到，只搜了标题和摘要' }
    : { dialog: 'Search', placeholder: 'Search...', input: 'Search posts, gists and projects', empty: 'No results found', close: 'Cancel',
        none: q => `No results for “${q}”`, list: 'Search results',
        found: n => n === 1 ? '1 result' : n ? `${n} results` : 'No results', hint: 'Try fewer or shorter words, or a different spelling.',
        other: 'Chinese: ',
        loading: 'Full text still loading: titles and summaries only for now', error: 'Full text unavailable: searched titles and summaries only' };
  const bodyLang = zhPage ? 'zh' : 'en';

  // Create modal HTML
  function createModal() {
    const modalHTML = `
      <div class="search-modal" id="searchModal" role="dialog" aria-modal="true" aria-label="${text.dialog}">
        <div class="search-backdrop"></div>
        <div class="search-container">
          <div class="search-input-wrapper">
            <svg class="search-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="8"></circle>
              <path d="M21 21l-4.35-4.35"></path>
            </svg>
            <input type="search" class="search-input" id="searchInput" placeholder="${text.placeholder}" aria-label="${text.input}" role="combobox" aria-autocomplete="list" aria-controls="searchResults" aria-expanded="false" autocomplete="off" enterkeyhint="search">
            <button type="button" class="search-close" id="searchClose"><kbd class="search-kbd" aria-hidden="true">ESC</kbd><span class="search-close-text">${text.close}</span></button>
          </div>
          <div class="search-status" id="searchStatus" role="status"></div>
          <p class="search-count" id="searchCount" role="status"></p>
          <div class="search-results" id="searchResults"></div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHTML);

    modal = document.getElementById('searchModal');
    input = document.getElementById('searchInput');
    results = document.getElementById('searchResults');
    status = document.getElementById('searchStatus');
    count = document.getElementById('searchCount');
  }

  // Fetch the post text for this page's language (again after a failure, on the next open)
  function loadBodies() {
    if (bodyState === 'loading' || bodyState === 'ready') return;
    bodyState = 'loading';
    fetch('/search-body-' + bodyLang + '.json')
      .then(res => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(data => {
        bodies = data;
        bodyState = 'ready';
      })
      .catch(err => {
        bodyState = 'error';
        console.warn('Full-text search unavailable:', err);
      })
      .then(() => {
        if (modal.classList.contains('active')) search();
      });
  }

  // Build search index from global JSON file. Fetched when the palette opens (or the pointer
  // reaches the search button), not at load: on a phone it would otherwise compete with the
  // first screen (BLO-36). Results already shown are redrawn when it arrives.
  let indexState = 'idle'; // idle | loading | ready | error
  function buildIndex() {
    if (indexState === 'loading' || indexState === 'ready') return;
    indexState = 'loading';
    // Determine base path (handle posts/ subdirectory)
    const basePath = '/';

    fetch(basePath + 'search-index.json')
      .then(res => res.json())
      .then(data => {
        // On a Chinese page (under /zh/), results open the Chinese version when there is one
        const zh = zhPage;
        data.forEach(item => {
          searchIndex.push({
            // Chinese pages show the Chinese title; either title matches a query
            title: zh && item.zhTitle ? item.zhTitle : item.title,
            otherTitle: zh && item.zhTitle ? item.title : (item.zhTitle || ''),
            // ... and the Chinese summary; either summary matches a query
            excerpt: zh && item.zhExcerpt ? item.zhExcerpt : item.excerpt,
            otherExcerpt: zh && item.zhExcerpt ? item.excerpt : (item.zhExcerpt || ''),
            date: item.date,
            key: item.url,
            url: basePath + (zh && item.zhUrl ? item.zhUrl : item.url)
          });
        });
        indexState = 'ready';
        if (modal.classList.contains('active')) search();
      })
      .catch(err => {
        indexState = 'error';
        console.error('Failed to load search index:', err);
      });
  }

  // Both files a moment before the palette opens
  function warmUp() {
    buildIndex();
    loadBodies();
  }

  // Bind keyboard and click events
  function bindEvents() {
    // Cmd/Ctrl + K to open
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        openModal();
      }
      if (e.key === 'Escape' && modal.classList.contains('active')) {
        closeModal();
      }
      // While the palette is open, Tab and Shift+Tab go round its input and close button (results are
      // picked with the arrow keys), never to the page behind it (BLO-60)
      if (e.key === 'Tab' && modal.classList.contains('active')) {
        const stops = [input, modal.querySelector('#searchClose')];
        const at = stops.indexOf(document.activeElement);
        e.preventDefault();
        stops[(at + (e.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
      }
    });

    // Click backdrop to close
    modal.querySelector('.search-backdrop').addEventListener('click', closeModal);

    // Search on input. While a Chinese/Japanese input method is still composing (pinyin letters
    // on the way to 智能体), wait for the characters instead of searching the letters.
    const later = debounce(search, 150);
    input.addEventListener('input', e => { if (!e.isComposing) later(); });
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; later(); });

    // Close button (ESC key cap on desktop, 取消 / Cancel on touch screens)
    modal.querySelector('#searchClose').addEventListener('click', closeModal);

    // Phones: keep the palette inside the part of the screen the keyboard leaves visible
    if (window.visualViewport) {
      visualViewport.addEventListener('resize', fitViewport);
      visualViewport.addEventListener('scroll', fitViewport);
    }

    // Keyboard navigation
    input.addEventListener('keydown', handleNavigation);

    // Search button click
    const searchBtn = document.getElementById('searchBtn');
    if (searchBtn) {
      searchBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openModal();
      });
      // Warm up the full-text file a moment before a click
      searchBtn.addEventListener('pointerenter', warmUp, { once: true });
      searchBtn.addEventListener('focus', warmUp, { once: true });
    }
  }

  // Open modal
  function openModal() {
    if (!modal.classList.contains('active')) opener = document.activeElement;
    modal.classList.add('active');
    input.value = '';
    input.focus();
    warmUp();
    renderResults(searchIndex);
    setStatus('');
    count.textContent = '';
    document.body.style.overflow = 'hidden';
    fitViewport();
  }

  // Close modal
  function closeModal() {
    modal.classList.remove('active');
    document.body.style.overflow = '';
    modal.style.top = modal.style.height = '';
    composing = false;
    count.textContent = '';
    // Back to where the reader was (the search button, or the 404 page's search button)
    const back = opener && opener !== document.body && document.contains(opener) ? opener : document.getElementById('searchBtn');
    opener = null;
    if (back && (modal.contains(document.activeElement) || document.activeElement === document.body)) back.focus({ preventScroll: true });
  }

  // The palette covers the visual viewport, which shrinks when the on-screen keyboard is up, so
  // the result list ends above the keyboard and scrolls there (same size as before on desktop)
  function fitViewport() {
    const vv = window.visualViewport;
    if (!vv || !modal.classList.contains('active')) return;
    modal.style.top = vv.offsetTop + 'px';
    modal.style.height = vv.height + 'px';
  }

  // ---- Matching (BLO-51) ----
  // A query is split into terms at spaces and punctuation, and where Chinese meets Latin letters
  // ("Agent架构" → agent, 架构). A post matches when every term is found in it.
  //   - Latin terms match at the start of a word (rag finds RAG and GraphRAG, not "fragile"), with a
  //     light plural/-ing/-ed trim (agents finds agent) and hyphens optional (subagents finds
  //     Sub-Agents, multi agent finds multi-agent). One- and two-letter terms match whole words.
  //   - Chinese has no spaces, so a Chinese run matches as a substring; a run of 3+ characters that
  //     is not there as a whole still matches when every character is covered by one of its
  //     two-character pieces that is (智能体架构 → 智能 能体 架构), ignoring 的/吗/呢/吧/啊.
  // Rank: posts whose terms are all in the title (this page's language), then in title + summary,
  // then in the post text, then those found only through the other language's title or summary.
  // Within a group: more and denser hits first, then the index order (newest first).
  const CJK = '぀-ヿ㐀-䶿一-鿿豈-﫿가-힯';
  const CJK_RUNS = new RegExp(`[${CJK}]+|[^${CJK}]+`, 'g');
  const IS_CJK = new RegExp(`^[${CJK}]`);
  const SEP = /[\s,，、。;；:：!！?？"'“”‘’()（）[\]【】《》〈〉<>{}/\\|·~`*=^$@%&]+/;
  const WORD = /[A-Za-z0-9À-ɏ]/;
  const STOP = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'with', 'how', 'what', 'why']);
  const FILLER = '的吗呢吧啊';
  const LEVELS = ['title', 'summary', 'text', 'other'];

  function parseQuery(raw) {
    const words = [];
    for (const piece of raw.normalize('NFKC').split(SEP)) {
      for (const run of piece.match(CJK_RUNS) || []) {
        const w = IS_CJK.test(run) ? run : run.toLowerCase().replace(/^[-‐‑_.]+|[-‐‑_.]+$/g, '');
        if (w && !words.includes(w)) words.push(w);
      }
    }
    const kept = words.filter(w => !STOP.has(w));
    return (kept.length ? kept : words).slice(0, 8).map(makeTerm);
  }

  // agents → agent, libraries → librar, scraping → scrap, connected → connect (matched as a prefix)
  function trim(w) {
    if (!/^[a-z]+$/.test(w.slice(-4))) return w;
    if (w.length > 5 && /ies$/.test(w)) return w.slice(0, -3);
    if (w.length > 4 && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && /[^siu]s$/.test(w)) return w.slice(0, -1);
    if (w.length > 6 && /ing$/.test(w)) return w.slice(0, -3);
    if (w.length > 5 && /ed$/.test(w)) return w.slice(0, -2);
    return w;
  }

  function makeTerm(w) {
    if (IS_CJK.test(w)) {
      const grams = [];
      if (w.length >= 3) for (let i = 0; i < w.length - 1; i++) grams.push(w.slice(i, i + 2));
      return { cjk: true, text: w, re: new RegExp(escapeRegex(w), 'g'), grams };
    }
    const t = trim(w);
    let src = '';
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (/[-‐‑_]/.test(c)) { if (!src.endsWith('\\s]?')) src += '[-‐‑_\\s]?'; continue; }
      if (i && /[a-z0-9]/.test(c) && /[a-z0-9]/.test(t[i - 1])) src += '[-‐‑]?';
      src += escapeRegex(c);
    }
    return { cjk: false, text: w, re: new RegExp(src, 'gi'), grams: [], whole: t.length <= 2, wordStart: WORD.test(t[0]) };
  }

  // [start, end) of the hits of a pattern in str (at most max)
  function scan(term, re, str, max) {
    const out = [];
    re.lastIndex = 0;
    let m;
    while (out.length < max && (m = re.exec(str))) {
      const i = m.index, j = i + m[0].length;
      if (j === i) { re.lastIndex = i + 1; continue; }
      if (!term.cjk) {
        const prev = str[i - 1] || ' ';
        const start = !term.wordStart || !WORD.test(prev) || (/[a-z]/.test(prev) && /[A-Z]/.test(str[i]));
        const end = !term.whole || !/[a-z0-9]/.test(str[j] || ' ');
        if (!start || !end) { re.lastIndex = i + 1; continue; }
      }
      out.push([i, j]);
    }
    return out;
  }

  // Hits of a term in str: { hits, exact }. A Chinese run that is not there as a whole falls back
  // to its two-character pieces, all close together (within a few characters of the run's length).
  function find(term, str, max = 20) {
    if (!str) return { hits: [], exact: true };
    const hits = scan(term, term.re, str, max);
    if (hits.length || !term.grams.length) return { hits, exact: true };
    const reach = term.text.length + 8;
    const anchors = [];
    for (const g of term.grams) for (let i = str.indexOf(g), n = 0; i !== -1 && n < 30; i = str.indexOf(g, i + 1), n++) anchors.push(i);
    anchors.sort((a, b) => a - b);
    const seen = new Set();
    let done = -1;
    for (const p of anchors) {
      if (p < done || seen.size >= max) continue;
      const from = Math.max(0, p - reach), part = str.slice(from, p + reach);
      const found = term.grams.map(g => part.includes(g));
      if (![...term.text].every((c, i) => FILLER.includes(c) || found[i - 1] || found[i])) continue;
      term.grams.forEach((g, i) => {
        if (found[i]) for (let k = part.indexOf(g); k !== -1; k = part.indexOf(g, k + 1)) seen.add(from + k);
      });
      done = p + reach;
    }
    return { hits: [...seen].sort((a, b) => a - b).map(i => [i, i + 2]), exact: false };
  }

  // How a post matches the terms, or null. Fields: [text, level, weight]
  function match(item, terms, phrase) {
    const fields = [
      [item.title, 0, 10], [item.excerpt, 1, 5], [bodies && bodies[item.key], 2, 1],
      [item.otherTitle, 3, 4], [item.otherExcerpt, 3, 2],
    ];
    let level = 0, score = 0;
    const levels = [];
    for (const term of terms) {
      let best = 4;
      for (const [str, lv, weight] of fields) {
        if (lv === 3 && best < 3) break; // the other language only counts when this one has nothing
        const { hits, exact } = find(term, str);
        if (!hits.length) continue;
        best = Math.min(best, lv);
        score += weight * (exact ? 1 : 0.5) * (lv === 2 ? 1 + Math.log2(hits.length) : 1);
      }
      if (best === 4) return null;
      levels.push(best);
      level = Math.max(level, best);
    }
    if (phrase) {
      if (find(phrase, item.title, 1).hits.length) score += 12;
      else if (find(phrase, item.excerpt, 1).hits.length) score += 8;
      else if (find(phrase, bodies && bodies[item.key], 1).hits.length) score += 8;
    }
    return { level, score, levels };
  }

  // Search: see the rank above. Text hits show a short passage around a word found only in the
  // text; hits through the other language show that language's title or summary.
  function search() {
    if (composing) return; // also when the index or text arrives mid-composition
    const query = input.value.trim();

    if (!query) {
      renderResults(searchIndex);
      setStatus('');
      return;
    }

    const terms = parseQuery(query);
    // Several Latin words: also look for them side by side ("multi agent" → multi-agent)
    const phrase = terms.length > 1 && terms.every(t => !t.cjk) ? makeTerm(terms.map(t => t.text).join('-')) : null;
    const found = [];
    searchIndex.forEach((item, order) => {
      const m = terms.length && match(item, terms, phrase);
      if (m) found.push({ item, order, ...m });
    });
    found.sort((a, b) => a.level - b.level || b.score - a.score || a.order - b.order);

    renderResults(found.map(f => {
      const entry = { item: f.item, match: LEVELS[f.level], terms };
      if (f.level === 2) {
        const body = bodies[f.item.key];
        const k = Math.max(0, f.levels.indexOf(2));
        const hit = (phrase && find(phrase, body, 1).hits[0]) || find(terms[k], body, 1).hits[0];
        if (hit) entry.snippet = snippet(body, hit);
      } else if (f.level === 3) {
        entry.other = terms.some(t => find(t, f.item.otherTitle, 1).hits.length) ? f.item.otherTitle : f.item.otherExcerpt;
      }
      return entry;
    }), query);
    setStatus(bodyState === 'loading' || bodyState === 'idle' ? text.loading : bodyState === 'error' ? text.error : '');
  }

  function setStatus(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  // A short passage of `body` around the hit [i, j), cut at word boundaries in English
  function snippet(body, [i, j]) {
    const before = zhPage ? 24 : 50;
    const after = zhPage ? 56 : 110;
    let start = Math.max(0, i - before);
    let end = Math.min(body.length, j + after);
    if (!zhPage) {
      if (start > 0) {
        const space = body.indexOf(' ', start);
        if (space !== -1 && space < i) start = space + 1;
      }
      if (end < body.length) {
        const space = body.lastIndexOf(' ', end);
        if (space > j) end = space;
      }
    }
    return (start > 0 ? '…' : '') + body.slice(start, end) + (end < body.length ? '…' : '');
  }

  // Render results with highlighting
  function renderResults(items, query = '') {
    // Screen readers hear how many results a query found (the list itself is not announced)
    if (query && indexState !== 'loading') {
      const said = text.found(items.length);
      if (count.textContent !== said) count.textContent = said;
    }
    const listed = items.length > 0;
    input.setAttribute('aria-expanded', String(listed));
    if (listed) {
      results.setAttribute('role', 'listbox');
      results.setAttribute('aria-label', text.list);
    } else {
      results.removeAttribute('role');
      results.removeAttribute('aria-label');
      input.removeAttribute('aria-activedescendant');
    }
    if (items.length === 0) {
      // Nothing yet while the index is still on its way (it is redrawn when it arrives)
      results.innerHTML = indexState === 'loading' ? ''
        : query ? `<div class="search-empty"><p>${escapeHtml(text.none(query))}</p><p class="search-empty-hint">${text.hint}</p></div>`
        : `<div class="search-empty">${text.empty}</div>`;
      return;
    }

    const otherLang = zhPage ? 'en' : 'zh-CN';
    results.innerHTML = items.map((entry, index) => {
      const item = entry.item || entry;
      const terms = entry.terms || [];
      const below = entry.snippet
        ? `<div class="search-result-snippet">${highlight(entry.snippet, terms)}</div>`
        : entry.other
          ? `<div class="search-result-excerpt">${text.other}<span lang="${otherLang}">${highlight(entry.other, terms)}</span></div>`
          : `<div class="search-result-excerpt">${highlight(item.excerpt, terms)}</div>`;
      return `
      <a href="${escapeHtml(item.url)}" class="search-result-item${index === 0 ? ' active' : ''}" id="searchResult${index}" role="option" aria-selected="${index === 0}" tabindex="-1"${entry.match ? ` data-match="${entry.match}"` : ''}>
        <div class="search-result-title">${highlight(item.title, terms)}</div>
        ${below}
        ${item.date ? `<div class="search-result-date">${escapeHtml(item.date)}</div>` : ''}
      </a>
    `;
    }).join('');
    input.setAttribute('aria-activedescendant', 'searchResult0');
  }

  // Mark every hit of the terms (text is escaped; only <mark> is added)
  function highlight(str, terms) {
    str = String(str || '');
    const hits = terms.flatMap(t => find(t, str, 50).hits).sort((a, b) => a[0] - b[0]);
    let html = '', at = 0;
    for (const [i, j] of hits) {
      if (j <= at) continue;
      const from = Math.max(i, at);
      html += escapeHtml(str.slice(at, from)) + `<mark>${escapeHtml(str.slice(from, j))}</mark>`;
      at = j;
    }
    return (html + escapeHtml(str.slice(at))).replace(/<\/mark><mark>/g, '');
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  // Escape regex special chars
  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Keyboard navigation
  function handleNavigation(e) {
    const items = results.querySelectorAll('.search-result-item');
    const active = results.querySelector('.search-result-item.active');
    let index = Array.from(items).indexOf(active);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      index = Math.min(index + 1, items.length - 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      index = Math.max(index - 1, 0);
    } else if (e.key === 'Enter' && active) {
      e.preventDefault();
      window.location.href = active.getAttribute('href');
      return;
    } else {
      return;
    }

    items.forEach(item => { item.classList.remove('active'); item.setAttribute('aria-selected', 'false'); });
    if (!items[index]) return;
    items[index].classList.add('active');
    items[index].setAttribute('aria-selected', 'true');
    // The input keeps focus; screen readers follow the active result through aria-activedescendant
    input.setAttribute('aria-activedescendant', items[index].id);
    items[index].scrollIntoView({ block: 'nearest' });
  }

  // Debounce helper
  function debounce(fn, delay) {
    let timeout;
    return function(...args) {
      clearTimeout(timeout);
      timeout = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  // Init on DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
