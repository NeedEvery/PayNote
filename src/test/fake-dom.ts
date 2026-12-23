type Listener = (event?: unknown) => void

function dataKeyForAttribute(attribute: string): string | undefined {
  if (!attribute.startsWith('data-')) {
    return undefined
  }

  return attribute
    .slice(5)
    .replace(/-([a-z])/g, (_found, letter: string) => letter.toUpperCase())
}

function matchesSelector(element: FakeElement, selector: string): boolean {
  const checked = selector.endsWith(':checked')
  if (checked) {
    selector = selector.slice(0, -':checked'.length)
  }

  const match = /^\[([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector)

  if (!match) {
    return false
  }

  const attribute = match[1] ?? ''
  const value = match[2]
  const dataKey = dataKeyForAttribute(attribute)

  const matches = dataKey && dataKey in element.dataset
    ? value === undefined || element.dataset[dataKey] === value
    : element.attributes.has(attribute) &&
      (value === undefined || element.attributes.get(attribute) === value)

  return checked ? matches && element.checked : matches
}

function collectDescendants(
  roots: readonly FakeElement[],
  includeRoots: boolean,
): FakeElement[] {
  const elements: FakeElement[] = []

  const visit = (element: FakeElement) => {
    elements.push(element)

    for (const child of element.children) {
      visit(child)
    }
  }

  for (const root of roots) {
    if (includeRoots) {
      visit(root)
    } else {
      for (const child of root.children) {
        visit(child)
      }
    }
  }

  return elements
}

export class FakeElement {
  readonly attributes = new Map<string, string>()
  readonly children: FakeElement[] = []
  readonly dataset: Record<string, string> = {}
  readonly listeners = new Map<string, Set<Listener>>()
  checked = false
  className = ''
  disabled = false
  focused = false
  hidden = false
  innerHTML = ''
  maxLength = 0
  min = ''
  parent: FakeElement | null = null
  placeholder = ''
  readOnly = false
  step = ''
  readonly style: Record<string, string> = {}
  tagName = 'DIV'
  textContent = ''
  type = ''
  value = ''

  constructor(dataset: Record<string, string> = {}, attributes: Record<string, string> = {}) {
    Object.assign(this.dataset, dataset)

    for (const [name, value] of Object.entries(attributes)) {
      this.setAttribute(name, value)
    }
  }

  get previousElementSibling(): FakeElement | null {
    if (!this.parent) {
      return null
    }

    const index = this.parent.children.indexOf(this)
    return index > 0 ? (this.parent.children[index - 1] ?? null) : null
  }

  get nextElementSibling(): FakeElement | null {
    if (!this.parent) {
      return null
    }

    const index = this.parent.children.indexOf(this)
    return index >= 0 ? (this.parent.children[index + 1] ?? null) : null
  }

  setAttribute(name: string, value: string) {
    const dataKey = dataKeyForAttribute(name)
    if (dataKey) {
      this.dataset[dataKey] = value
      return
    }
    this.attributes.set(name, value)
  }

  getAttribute(name: string) {
    const dataKey = dataKeyForAttribute(name)
    if (dataKey && dataKey in this.dataset) {
      return this.dataset[dataKey] ?? null
    }
    return this.attributes.get(name) ?? null
  }

  removeAttribute(name: string) {
    const dataKey = dataKeyForAttribute(name)
    if (dataKey) {
      delete this.dataset[dataKey]
      return
    }
    this.attributes.delete(name)
  }

  append(...nodes: Array<FakeElement | string>) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this.textContent += node
      } else {
        node.parent = this
        this.children.push(node)
        this.textContent += node.textContent
      }
    }
  }

  replaceChildren(...nodes: Array<FakeElement | string>) {
    for (const child of this.children) {
      child.parent = null
    }

    this.children.length = 0
    this.textContent = ''
    this.append(...nodes)
  }

  remove() {
    if (!this.parent) {
      return
    }

    const index = this.parent.children.indexOf(this)

    if (index >= 0) {
      this.parent.children.splice(index, 1)
    }

    this.parent = null
  }

  querySelectorAll(selector: string): FakeElement[] {
    return collectDescendants([this], false).filter((element) =>
      matchesSelector(element, selector),
    )
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null
  }

  closest(selector: string): FakeElement | null {
    let current: FakeElement | null = this
    while (current) {
      if (matchesSelector(current, selector)) return current
      current = current.parent
    }
    return null
  }

  addEventListener(type: string, listener: Listener) {
    const listeners = this.listeners.get(type) ?? new Set<Listener>()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener)
  }

  dispatch(type: string, event?: unknown) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }

  click() {
    this.dispatch('click')
  }

  focus() {
    this.focused = true
  }
}

export class FakeWindow {
  readonly location = { hash: '' }
  private readonly listeners = new Map<string, Set<Listener>>()

  setInterval(_callback: Listener, _delay: number) {
    return 0
  }

  clearInterval(_timer: number) {}

  addEventListener(type: string, listener: Listener) {
    const listeners = this.listeners.get(type) ?? new Set<Listener>()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener)
  }

  dispatch(type: string, event?: unknown) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }

  dispatchEvent(event: { type: string }) {
    this.dispatch(event.type, event)
  }
}

export class FakeDocument {
  readonly defaultView: FakeWindow
  readonly documentElement = new FakeElement()
  readonly elements: FakeElement[] = []
  private readonly listeners = new Map<string, Set<Listener>>()
  title = ''
  visibilityState = 'visible'

  constructor(defaultView: FakeWindow) {
    this.defaultView = defaultView
  }

  add(element: FakeElement) {
    this.elements.push(element)
    return element
  }

  querySelectorAll(selector: string): FakeElement[] {
    return collectDescendants(this.elements, true).filter((element) =>
      matchesSelector(element, selector),
    )
  }

  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0] ?? null
  }

  createElement(tag: string) {
    const element = new FakeElement()
    element.tagName = tag.toUpperCase()
    return element
  }

  createElementNS(_namespace: string, tag: string) {
    const element = new FakeElement()
    element.tagName = tag.toUpperCase()
    return element
  }

  addEventListener(type: string, listener: Listener) {
    const listeners = this.listeners.get(type) ?? new Set<Listener>()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener)
  }

  dispatch(type: string, event?: unknown) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }
}
