export function setupMobileNav(doc: Document = document): () => void {
  const root = doc.querySelector<HTMLElement>('[data-user-shell]')
  const toggle = doc.querySelector<HTMLButtonElement>('[data-nav-toggle]')
  const nav = doc.querySelector<HTMLElement>('#primary-nav')

  if (!root || !toggle) {
    return () => {}
  }

  const shell: HTMLElement = root
  const menuToggle: HTMLButtonElement = toggle
  const closeTargets = [...doc.querySelectorAll<HTMLElement>('[data-nav-close]')]
  const closeButton = shell.querySelector<HTMLElement>('.nav-drawer-close')

  const isOpen = () => shell.hasAttribute('data-nav-open')

  function setOpen(open: boolean) {
    shell.toggleAttribute('data-nav-open', open)
    menuToggle.setAttribute('aria-expanded', String(open))
    menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu')

    if (open) {
      closeButton?.focus()
    } else {
      menuToggle.focus()
    }
  }

  function handleToggle() {
    setOpen(!isOpen())
  }

  function handleClose() {
    if (isOpen()) {
      setOpen(false)
    }
  }

  function handleNavClick(event: Event) {
    const target = event.target as Element | null
    if (target?.closest?.('a')) {
      setOpen(false)
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && isOpen()) {
      event.preventDefault()
      setOpen(false)
    }
  }

  menuToggle.addEventListener('click', handleToggle)
  for (const target of closeTargets) {
    target.addEventListener('click', handleClose)
  }
  nav?.addEventListener('click', handleNavClick)
  doc.addEventListener('keydown', handleKeydown)

  return () => {
    menuToggle.removeEventListener('click', handleToggle)
    for (const target of closeTargets) {
      target.removeEventListener('click', handleClose)
    }
    nav?.removeEventListener('click', handleNavClick)
    doc.removeEventListener('keydown', handleKeydown)
  }
}
