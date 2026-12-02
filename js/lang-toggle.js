// Language Toggle for bilingual posts
(function() {
  const toggle = document.getElementById('langToggle');
  const langEn = document.querySelectorAll('.lang-en');
  const langZh = document.querySelectorAll('.lang-zh');

  // Only show toggle if there's bilingual content
  if (langEn.length === 0 && langZh.length === 0) {
    return;
  }

  // Images shown in both languages carry the English alt plus data-alt-zh
  const sharedImages = document.querySelectorAll('img[data-alt-zh]');
  sharedImages.forEach(img => { img.dataset.altEn = img.getAttribute('alt') || ''; });

  // Show the toggle
  toggle.classList.add('visible');

  // Check for ?lang=zh or ?lang=en query parameter
  const urlParams = new URLSearchParams(window.location.search);
  const queryLang = urlParams.get('lang');

  // If query param exists and is valid, use it and update localStorage
  let initialLang;
  if (queryLang === 'zh' || queryLang === 'en') {
    initialLang = queryLang;
    localStorage.setItem('preferredLang', queryLang);
  } else {
    // Otherwise use saved preference or default to 'en'
    initialLang = localStorage.getItem('preferredLang') === 'zh' ? 'zh' : 'en';
  }

  // Set initial state
  setLanguage(initialLang);

  // Add click handlers
  toggle.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      const lang = btn.dataset.lang;
      setLanguage(lang);
      localStorage.setItem('preferredLang', lang);

      // Update URL query parameter
      const url = new URL(window.location);
      url.searchParams.set('lang', lang);
      window.history.replaceState({}, '', url);
    });
  });

  function setLanguage(lang) {
    // Screen readers and the browser (hyphenation, fonts, translate) read the page language from <html lang>
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    // Shows the matching blocks (CSS); first set by the inline script in <head>
    document.documentElement.setAttribute('data-lang', lang);

    // Update button states
    toggle.querySelectorAll('button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.lang === lang);
      btn.setAttribute('aria-pressed', String(btn.dataset.lang === lang));
    });

    sharedImages.forEach(img => {
      img.setAttribute('alt', lang === 'zh' ? img.dataset.altZh : img.dataset.altEn);
    });

    // Show/hide content
    langEn.forEach(el => el.classList.toggle('active', lang === 'en'));
    langZh.forEach(el => el.classList.toggle('active', lang === 'zh'));
  }
})();
