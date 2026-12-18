type MobileNavOptions = {
  rootSelector: string
  toggleSelector: string
  closeSelector: string
  navSelector: string
}

function setupShellMobileNav(doc: Document, options: MobileNavOptions): () => void {
  const root = doc.querySelector<HTMLElement>(options.rootSelector)
  const toggle = doc.querySelector<HTMLButtonElement>(options.toggleSelector)
  const nav = doc.querySelector<HTMLElement>(options.navSelector)

  if (!root || !toggle) {
    return () => {}
  }

  const shell: HTMLElement = root
  const menuToggle: HTMLButtonElement = toggle
  const closeTargets = [...doc.querySelectorAll<HTMLElement>(options.closeSelector)]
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

export function setupMobileNav(doc: Document = document): () => void {
  const cleanups = [
    setupShellMobileNav(doc, {
      rootSelector: '[data-user-shell]',
      toggleSelector: '[data-nav-toggle]',
      closeSelector: '[data-nav-close]',
      navSelector: '#primary-nav',
    }),
    setupShellMobileNav(doc, {
      rootSelector: '[data-admin-shell]',
      toggleSelector: '[data-admin-nav-toggle]',
      closeSelector: '[data-admin-nav-close]',
      navSelector: '#admin-nav',
    }),
  ]
  return () => {
    for (const cleanup of cleanups) cleanup()
  }
}
