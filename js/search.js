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
  let modal, input, results, status;

  // Initialize search
  function init() {
    createModal();
    bindEvents();
  }

  // Chinese pages (under /zh/) get Chinese wording
  const zhPage = document.documentElement.lang.startsWith('zh');
  const text = zhPage
    ? { dialog: '搜索', placeholder: '搜索…', input: '搜索文章、小记和项目', empty: '没有找到结果',
        loading: '正文还在加载，暂时只搜标题和摘要', error: '正文暂时搜不到，只搜了标题和摘要' }
    : { dialog: 'Search', placeholder: 'Search...', input: 'Search posts, gists and projects', empty: 'No results found',
        loading: 'Full text still loading: titles and summaries only for now', error: 'Full text unavailable: searched titles and summaries only' };
  const bodyLang = zhPage ? 'zh' : 'en';

  // Create modal HTML
  function createModal() {
    const modalHTML = `
      <div class="search-modal" id="searchModal" role="dialog" aria-label="${text.dialog}">
        <div class="search-backdrop"></div>
        <div class="search-container">
          <div class="search-input-wrapper">
            <svg class="search-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="8"></circle>
              <path d="M21 21l-4.35-4.35"></path>
            </svg>
            <input type="search" class="search-input" id="searchInput" placeholder="${text.placeholder}" aria-label="${text.input}" autocomplete="off">
            <kbd class="search-kbd" aria-hidden="true">ESC</kbd>
          </div>
          <div class="search-status" id="searchStatus" role="status"></div>
          <div class="search-results" id="searchResults"></div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', modalHTML);

    modal = document.getElementById('searchModal');
    input = document.getElementById('searchInput');
    results = document.getElementById('searchResults');
    status = document.getElementById('searchStatus');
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
    });

    // Click backdrop to close
    modal.querySelector('.search-backdrop').addEventListener('click', closeModal);

    // Search on input
    input.addEventListener('input', debounce(search, 150));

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
    modal.classList.add('active');
    input.value = '';
    input.focus();
    warmUp();
    renderResults(searchIndex);
    setStatus('');
    document.body.style.overflow = 'hidden';
  }

  // Close modal
  function closeModal() {
    modal.classList.remove('active');
    document.body.style.overflow = '';
  }

  // Search function: title hits first, then summary hits, then hits in the post text only
  // (those show a short passage around the hit). Same date order within each group.
  function search() {
    const query = input.value.trim();

    if (!query) {
      renderResults(searchIndex);
      setStatus('');
      return;
    }

    const q = query.toLowerCase();
    const has = s => s.toLowerCase().includes(q);
    const groups = [[], [], []];
    for (const item of searchIndex) {
      if (has(item.title) || has(item.otherTitle)) groups[0].push({ item, match: 'title' });
      else if (has(item.excerpt) || has(item.otherExcerpt)) groups[1].push({ item, match: 'summary' });
      else if (bodies && bodies[item.key] && has(bodies[item.key])) groups[2].push({ item, match: 'text', snippet: snippet(bodies[item.key], query) });
    }

    renderResults(groups.flat(), query);
    setStatus(bodyState === 'loading' || bodyState === 'idle' ? text.loading : bodyState === 'error' ? text.error : '');
  }

  function setStatus(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  // A short passage of `body` around the first hit of `query`, cut at word boundaries in English
  function snippet(body, query) {
    const m = new RegExp(escapeRegex(query), 'i').exec(body);
    if (!m) return '';
    const before = zhPage ? 24 : 50;
    const after = zhPage ? 56 : 110;
    let start = Math.max(0, m.index - before);
    let end = Math.min(body.length, m.index + m[0].length + after);
    if (!zhPage) {
      if (start > 0) {
        const space = body.indexOf(' ', start);
        if (space !== -1 && space < m.index) start = space + 1;
      }
      if (end < body.length) {
        const space = body.lastIndexOf(' ', end);
        if (space > m.index + m[0].length) end = space;
      }
    }
    return (start > 0 ? '…' : '') + body.slice(start, end) + (end < body.length ? '…' : '');
  }

  // Render results with highlighting
  function renderResults(items, query = '') {
    if (items.length === 0) {
      // Nothing yet while the index is still on its way (it is redrawn when it arrives)
      results.innerHTML = indexState === 'loading' ? '' : `<div class="search-empty">${text.empty}</div>`;
      return;
    }

    results.innerHTML = items.map((entry, index) => {
      const item = entry.item || entry;
      const below = entry.snippet
        ? `<div class="search-result-snippet">${highlight(entry.snippet, query)}</div>`
        : `<div class="search-result-excerpt">${highlight(item.excerpt, query)}</div>`;
      return `
      <a href="${escapeHtml(item.url)}" class="search-result-item${index === 0 ? ' active' : ''}"${entry.match ? ` data-match="${entry.match}"` : ''}>
        <div class="search-result-title">${highlight(item.title, query)}</div>
        ${below}
        ${item.date ? `<div class="search-result-date">${escapeHtml(item.date)}</div>` : ''}
      </a>
    `;
    }).join('');
  }

  // Highlight matching text (text is escaped; only <mark> is added)
  function highlight(text, query) {
    if (!query) return escapeHtml(text);
    return text.split(new RegExp(`(${escapeRegex(query)})`, 'gi'))
      .map((part, i) => (i % 2 ? `<mark>${escapeHtml(part)}</mark>` : escapeHtml(part)))
      .join('');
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

    items.forEach(item => item.classList.remove('active'));
    items[index]?.classList.add('active');
    items[index]?.scrollIntoView({ block: 'nearest' });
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
