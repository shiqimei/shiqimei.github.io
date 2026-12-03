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
