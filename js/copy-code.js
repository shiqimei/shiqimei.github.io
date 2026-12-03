// Copy buttons on code blocks (highlighting is done at build time)
document.querySelectorAll('.code-block').forEach(container => {
  const btn = container.querySelector('.copy-btn')
  const code = container.querySelector('pre').textContent
  btn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(code)
    btn.querySelector('.copy-text').textContent = 'Copied!'
    btn.classList.add('copied')
    setTimeout(() => {
      btn.querySelector('.copy-text').textContent = 'Copy'
      btn.classList.remove('copied')
    }, 2000)
  })
})
