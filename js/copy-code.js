// Copy buttons on code blocks (highlighting is done at build time; the build writes each button in its
// page's language). A press copies the block's text and the button says "Copied" / "已复制" for two seconds;
// screen readers hear the same through one status line. If the clipboard is not available the code is
// selected instead, so the reader can copy it by hand (BLO-47).
(() => {
  const blocks = document.querySelectorAll('.code-block')
  if (!blocks.length) return
  const zh = /^zh\b/i.test(document.documentElement.lang)
  const say = zh
    ? { copied: '已复制', selected: '已选中', copiedLong: '代码已复制', selectedLong: '无法自动复制，代码已选中，请手动复制' }
    : { copied: 'Copied', selected: 'Selected', copiedLong: 'Code copied', selectedLong: 'Could not copy automatically. The code is selected, copy it by hand.' }

  const status = document.createElement('span')
  status.className = 'copy-status'
  status.setAttribute('role', 'status')
  document.body.appendChild(status)

  const selectCode = code => {
    const range = document.createRange()
    range.selectNodeContents(code)
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
  }

  const copy = async code => {
    try {
      await navigator.clipboard.writeText(code.textContent)
      return true
    } catch (e) {
      // Older browsers or a denied permission: the selection fallback
      selectCode(code)
      try { if (document.execCommand('copy')) { getSelection().removeAllRanges(); return true } } catch (e2) {}
      return false
    }
  }

  blocks.forEach(block => {
    const btn = block.querySelector('.copy-btn')
    const code = block.querySelector('pre')
    if (!btn || !code) return
    const text = btn.querySelector('.copy-text')
    const label = btn.getAttribute('aria-label')
    const idle = text.textContent
    let timer
    btn.addEventListener('click', async () => {
      const ok = await copy(code)
      clearTimeout(timer)
      text.textContent = ok ? say.copied : say.selected
      btn.setAttribute('aria-label', ok ? say.copied : say.selected)
      btn.classList.add('copied')
      status.textContent = ''
      requestAnimationFrame(() => { status.textContent = ok ? say.copiedLong : say.selectedLong })
      timer = setTimeout(() => {
        text.textContent = idle
        btn.setAttribute('aria-label', label)
        btn.classList.remove('copied')
        status.textContent = ''
      }, 2000)
    })
  })
})()
