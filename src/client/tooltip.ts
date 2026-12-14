/**
 * Styled hover cards in place of the browser's slow native tooltips. Any element with a `title`
 * gets one (the title moves into the card while hovered); richer cards come from providers that
 * know the element, such as a skill or unit card. Mouse only: touch keeps its own affordances.
 */
export interface TipContent {
  title?: string
  meta?: string
  body: string
  /** A reason the control is unavailable, shown in the warning colour. */
  status?: string
  stats?: readonly (readonly [string, string])[]
}
type Provider = { selector: string; build: (element: HTMLElement, title: string) => TipContent | null }

const providers: Provider[] = []
export function registerTip(selector: string, build: Provider['build']) {
  providers.push({ selector, build })
}

const DELAY_MS = 260
let card: HTMLElement | null = null
let target: HTMLElement | null = null
let stored = ''
let timer = 0
let observer: MutationObserver | null = null

function escape(text: string) {
  return text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)
}

function content(element: HTMLElement): TipContent | null {
  for (const provider of providers) {
    if (element.matches(provider.selector)) {
      const rich = provider.build(element, stored)
      if (rich) return rich
    }
  }
  return stored ? { body: stored } : null
}

function render() {
  if (!target || !card) return
  const tip = content(target)
  if (!tip) { card.hidden = true; return }
  card.innerHTML = `${tip.title || tip.meta ? `<header>${tip.title ? `<strong>${escape(tip.title)}</strong>` : ''}${tip.meta ? `<span>${escape(tip.meta)}</span>` : ''}</header>` : ''}
    ${tip.stats?.length ? `<dl>${tip.stats.map(([label, value]) => `<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>` : ''}
    <p>${escape(tip.body)}</p>${tip.status ? `<em>${escape(tip.status)}</em>` : ''}`
  card.hidden = false
  place()
}

function place() {
  if (!target || !card) return
  const box = target.getBoundingClientRect()
  const width = card.offsetWidth
  const height = card.offsetHeight
  let left = box.left + box.width / 2 - width / 2
  left = Math.max(8, Math.min(window.innerWidth - width - 8, left))
  let top = box.top - height - 10
  if (top < 8) top = box.bottom + 10
  card.style.left = `${Math.round(left)}px`
  card.style.top = `${Math.round(Math.min(window.innerHeight - height - 8, top))}px`
}

function strip(element: HTMLElement) {
  const title = element.getAttribute('title')
  if (title !== null) {
    stored = title
    element.removeAttribute('title')
  }
}

function release() {
  window.clearTimeout(timer)
  observer?.disconnect()
  if (target && stored && !target.hasAttribute('title')) target.setAttribute('title', stored)
  target = null
  stored = ''
  if (card) card.hidden = true
}

export function installTooltips() {
  if (card || typeof document === 'undefined') return
  card = document.createElement('div')
  card.className = 'tip'
  card.hidden = true
  card.setAttribute('role', 'tooltip')
  document.body.append(card)
  observer = new MutationObserver(() => {
    if (!target) return
    // Controls rewrite their titles as the match moves; keep the card current and the native tooltip away.
    strip(target)
    if (card && !card.hidden) render()
  })
  document.addEventListener('pointerover', event => {
    if (event.pointerType !== 'mouse') return
    // Moving between the hovered control's own children keeps its card: its title is stripped while
    // hovered, so closest() would no longer find it.
    if (target && target.contains(event.target as Node)) return
    const element = (event.target as HTMLElement).closest<HTMLElement>('[title], [data-tip]')
    if (element === target) return
    release()
    if (!element) return
    target = element
    strip(element)
    observer!.observe(element, { attributes: true, attributeFilter: ['title', 'aria-disabled', 'class'] })
    timer = window.setTimeout(render, DELAY_MS)
  })
  document.addEventListener('pointerout', event => {
    if (!target) return
    const next = event.relatedTarget as Node | null
    if (next && target.contains(next)) return
    release()
  })
  document.addEventListener('pointerdown', () => { if (card) card.hidden = true }, true)
  window.addEventListener('blur', release)
}
