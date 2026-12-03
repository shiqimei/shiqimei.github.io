// Section links beside post headings (BLO-49). The build writes each one as a plain #anchor link
// (scripts/toc.js addSectionLinks), which is all a reader gets without JS. With JS a click puts the
// section in the address bar (no jump, no extra Back step), copies the full address and says so:
// a short note beside the mark, and the same words in a status line for screen readers.
// A middle click or a modified click still opens the link the browser's way.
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
})()
