// Reading progress and back to top on post pages (BLO-63). They live in this file because every post loads it:
// a script of their own would be one more first-load request (check-perf's budget of 10 is already used).
// A thin clay bar at the top of the screen shows how much of the article is behind the reader. After the first
// screen a "Back to top" button appears. Beside the text on wide screens it is always there; on phones, where
// it would sit on the text, it shows only while the reader scrolls back up (for 3 s after the last move up)
// or has reached the end of the article, and never over a code copy button or the contents list.
// Both are fixed and only move by transform / opacity, so nothing on the page shifts (CLS 0). Without JS
// neither exists; the print block in css/style.css hides them and the feeds never carry them.
(() => {
  const article = document.querySelector('main article')
  const main = article && article.closest('main')
  if (!article || !article.querySelector('.post-content')) return
  const zh = document.documentElement.lang.toLowerCase().startsWith('zh')
  const LABEL = zh ? '回到顶部' : 'Back to top'
  const beside = window.matchMedia('(min-width: 880px)') // room beside the 700px column (css/style.css .to-top)
  const still = window.matchMedia('(prefers-reduced-motion: reduce)')
  const UP_MS = 3000
  const AVOID = '.copy-btn, .toc summary, .toc a' // never covered on phones

  const bar = document.createElement('div')
  bar.className = 'read-progress'
  bar.setAttribute('aria-hidden', 'true')
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'to-top'
  btn.setAttribute('aria-label', LABEL)
  btn.title = LABEL
  btn.innerHTML = '<svg viewBox="0 0 22 22" aria-hidden="true"><path d="M11.1 18.6l-.2-14.1"/><path d="M5.4 10.2l5.6-5.9 5.7 5.7"/></svg>'
  // Last in <main>, after "Reading on": Tab reaches it when the reader is done, and the order still goes down the page
  main.append(btn)
  document.body.append(bar)

  let lastY = window.scrollY
  let up = false
  let upTimer
  let frame = 0

  // Whether the button, where it sits, would cover a copy button or the contents list
  function covers() {
    const r = btn.getBoundingClientRect()
    for (const el of document.querySelectorAll(AVOID)) {
      const b = el.getBoundingClientRect()
      if (!b.width || b.bottom < r.top - 16 || b.top > r.bottom + 16 || b.right < r.left - 12 || b.left > r.right + 12) continue
      return true
    }
    return false
  }

  function update() {
    frame = 0
    const y = window.scrollY
    const h = window.innerHeight
    // 0 at the top, 1 when the end of the article reaches the bottom of the screen
    const end = article.getBoundingClientRect().bottom + y - h
    const p = y >= end - 1 ? 1 : Math.max(0, y / end) // scroll positions are whole pixels, the end often is not
    bar.style.transform = `scaleX(${p})`

    if (y < lastY - 1) {
      up = true
      clearTimeout(upTimer)
      upTimer = setTimeout(() => { up = false; schedule() }, UP_MS)
    } else if (y > lastY + 1) {
      up = false
      clearTimeout(upTimer)
    }
    lastY = y

    let show = y > h && (beside.matches || up || p >= 1)
    if (show && !beside.matches && covers()) show = false
    if (document.activeElement === btn) show = true // never hide what has keyboard focus
    btn.classList.toggle('shown', show)
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update)
  }

  btn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: still.matches ? 'auto' : 'smooth' })
    // Focus goes to the title, so the next Tab continues from the top, not from the end of the page
    const title = article.querySelector('h1')
    if (title) {
      title.tabIndex = -1
      title.focus({ preventScroll: true })
    }
    up = false
    schedule()
  })
  btn.addEventListener('blur', schedule)
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', schedule)
  // The article grows when the contents list opens or a figure loads
  if ('ResizeObserver' in window) new ResizeObserver(schedule).observe(article)
  update()
})();  // the semicolon keeps the next block from being read as a call of this one

// Section links beside post headings (BLO-49). The build writes each one as a plain #anchor link
// (scripts/toc.js addSectionLinks), which is all a reader gets without JS. With JS a click puts the
// section in the address bar (no jump, no extra Back step), copies the full address and says so:
// a short note beside the mark, and the same words in a status line for screen readers.
// A middle click or a modified click still opens the link the browser's way.
//
// It also points the post's language switch at the section being read (BLO-54). Each section link carries
// data-pair, the id of the same section on the other language page (scripts/toc.js pairSections). When the
// switch is about to be used (pointer over or down, focus, click, context menu), its href gets the #id of
// the section the reader last stayed in. A reader who has not gone past the intro gets the page's plain
// address, as everyone does without JS.
(() => {
  const links = document.querySelectorAll('a.section-link')
  if (!links.length) return
  const zh = document.documentElement.lang.toLowerCase().startsWith('zh')
  const COPIED = zh ? '已复制' : 'Link copied'
  const FAILED = zh ? '复制失败，请从地址栏复制' : 'Could not copy: use the address bar'

  const status = document.createElement('p')
  status.className = 'section-link-status'
  status.setAttribute('role', 'status')
  document.body.append(status)

  // The page's own public address, so a link copied from /posts/x.html or /posts/x/ is the one shared everywhere else
  const canonical = document.querySelector('link[rel="canonical"]')
  const base = canonical ? canonical.href : location.origin + location.pathname

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Older browsers, or a page not served over https
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.className = 'section-link-status'
      document.body.append(area)
      area.select()
      let ok = false
      try { ok = document.execCommand('copy') } catch { ok = false }
      area.remove()
      return ok
    }
  }

  let timer
  function tell(link, text, ok) {
    clearTimeout(timer)
    document.querySelectorAll('.section-link-tip').forEach(t => t.remove())
    document.querySelectorAll('a.section-link.copied').forEach(l => l.classList.remove('copied'))
    const tip = document.createElement('span')
    tip.className = 'section-link-tip'
    tip.setAttribute('aria-hidden', 'true') // the status line below is what screen readers hear
    tip.textContent = text
    link.after(tip)
    if (ok) link.classList.add('copied')
    // Empty first, so the same words said twice in a row are announced again
    status.textContent = ''
    setTimeout(() => { status.textContent = text }, 50)
    timer = setTimeout(() => {
      tip.remove()
      link.classList.remove('copied')
      status.textContent = ''
    }, 2000)
  }

  links.forEach(link => link.addEventListener('click', async e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    const hash = link.getAttribute('href')
    history.replaceState(history.state, '', hash)
    const ok = await copy(new URL(hash, base).href)
    tell(link, ok ? COPIED : FAILED, ok)
  }))

  // Language switch: same section on the other page
  const other = document.querySelector('#langToggle a:not([aria-current])')
  if (!other) return
  const page = other.getAttribute('href').split('#')[0]
  const sections = [...links]
    .filter(l => l.hasAttribute('data-pair'))
    .map(l => ({ heading: l.previousElementSibling, pair: l.getAttribute('data-pair') }))
    .filter(s => s.heading)
  if (!sections.length) return

  // The heading in the address bar (opened from a section link, or picked in the contents list)
  function named() {
    let id = ''
    try { id = decodeURIComponent(location.hash.slice(1)) } catch { id = '' }
    return (id && sections.find(s => s.heading.id === id)) || null
  }
  // The section on screen: the last heading above the reading line, a quarter down the screen (a heading
  // jumped to sits 20px from the top). The one in the address bar wins when it is on screen and later, as
  // on a last section too short to scroll to the top. Nothing at the very top or above the first heading.
  function onScreen() {
    if (window.scrollY < 40) return null
    const line = window.innerHeight / 4
    let found = null
    for (const s of sections) {
      if (s.heading.getBoundingClientRect().top <= line) found = s
      else break
    }
    const hash = named()
    if (hash && sections.indexOf(hash) > sections.indexOf(found)) {
      const top = hash.heading.getBoundingClientRect().top
      if (top >= 0 && top < window.innerHeight) found = hash
    }
    return found
  }

  // The switch sits under the title, so a reader scrolls back up to reach it. What counts is the section
  // they last stayed in: the view rested there READ_MS. Scrolling up past other sections to the switch does
  // not change it; resting in the intro above the first heading for INTRO_MS clears it (back at the start).
  const READ_MS = 1500
  const INTRO_MS = 10000
  let reading = named()
  let still
  function settle() {
    const s = onScreen()
    if (s) reading = s
    else still = setTimeout(() => { if (!onScreen()) reading = null }, INTRO_MS - READ_MS)
  }
  window.addEventListener('scroll', () => {
    clearTimeout(still)
    still = setTimeout(settle, READ_MS)
  }, { passive: true })
  window.addEventListener('hashchange', () => { reading = named() || reading })

  function aim() {
    const s = onScreen() || reading
    other.href = s && s.pair ? `${page}#${encodeURIComponent(s.pair)}` : page
  }
  for (const type of ['pointerenter', 'pointerdown', 'focus', 'click', 'contextmenu']) {
    other.addEventListener(type, aim)
  }
})()
