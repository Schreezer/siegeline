import { HOLD_UPKEEP } from '../game/catalog.js'
export interface TutorialStep {
  id: string
  title: string
  body: string
  anchor: string
  advanceOn?: readonly string[]
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: 'wave',
    title: 'This is your wave',
    body: 'It repeats every 15 seconds. Every unit in the draft is paid for again when the wave arrives. The battle waits while this guide is open.',
    anchor: '.next-wave',
  },
  {
    id: 'units',
    title: 'Add units with + or keys 1–8',
    body: 'Every unit costs gold and fills wave slots. Remove with − to make room, or press Suggested wave to fill the draft for your Keep tier.',
    anchor: '.slc-panel-army .slc-unit',
    advanceOn: ['composition'],
  },
  {
    id: 'hold',
    title: 'Hold stacks waves at midfield',
    body: `Hold keeps arriving waves at midfield; Release sends every held wave together. Each held wave costs ${Math.round(HOLD_UPKEEP * 100)}% of income.`,
    anchor: '.slc-posture',
    advanceOn: ['posture', 'release'],
  },
  {
    id: 'keep',
    title: 'Upgrade your Keep to unlock troops',
    body: 'Keep tiers add wave slots and unlock cavalry, mages, healers and the siege ram.',
    anchor: '.slc-tab[data-tab="keep"]',
    advanceOn: ['keep'],
  },
]

const SEEN_KEY = 'siegeline.tutorial.seen'
// Storage can throw in private browsing. Remember a dismissal for this page
// session so the tutorial cannot restart itself on the next render.
let seenThisSession = false

export function tutorialSeen() {
  if (seenThisSession) return true
  try { return localStorage.getItem(SEEN_KEY) === '1' } catch { return false }
}

export function markTutorialSeen() {
  seenThisSession = true
  try { localStorage.setItem(SEEN_KEY, '1') } catch { /* Storage unavailable. */ }
}

export interface TutorialHandle {
  start(force?: boolean): void
  stop(): void
  signal(action: string): void
  active(): boolean
}

export function createTutorial(onFinish?: () => void): TutorialHandle {
  let overlay: HTMLElement | null = null
  let ring: HTMLElement | null = null
  let card: HTMLElement | null = null
  let stepIndex = 0
  let running = false
  let frame = 0

  function build() {
    if (overlay) return
    overlay = document.createElement('div')
    overlay.className = 'coach'
    overlay.hidden = true
    overlay.innerHTML = `
      <div class="coach-ring" aria-hidden="true"></div>
      <section class="coach-card" role="dialog" aria-labelledby="coach-title" aria-describedby="coach-body">
        <span class="eyebrow" data-coach-progress></span>
        <h2 id="coach-title"></h2>
        <p id="coach-body"></p>
        <div class="coach-actions">
          <button type="button" class="utility" data-coach-skip>Skip</button>
          <button type="button" class="primary" data-coach-next>Next <span aria-hidden="true">→</span></button>
        </div>
      </section>`
    document.body.append(overlay)
    ring = overlay.querySelector('.coach-ring')
    card = overlay.querySelector('.coach-card')
    overlay.querySelector('[data-coach-skip]')!.addEventListener('click', stop)
    overlay.querySelector('[data-coach-next]')!.addEventListener('click', next)
  }

  function anchorRect(step: TutorialStep) {
    const anchor = document.querySelector<HTMLElement>(step.anchor)
    if (!anchor) return null
    const rect = anchor.getBoundingClientRect()
    return rect.width && rect.height ? rect : null
  }

  function place() {
    if (!running || !ring || !card) return
    const step = TUTORIAL_STEPS[stepIndex]
    const rect = anchorRect(step)
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const cardWidth = Math.min(330, viewportWidth - 24)
    card.style.width = `${cardWidth}px`
    if (rect) {
      const pad = 5
      ring.hidden = false
      ring.style.left = `${Math.max(0, rect.left - pad)}px`
      ring.style.top = `${Math.max(0, rect.top - pad)}px`
      ring.style.width = `${Math.min(viewportWidth, rect.width + pad * 2)}px`
      ring.style.height = `${Math.min(viewportHeight, rect.height + pad * 2)}px`
    } else {
      ring.hidden = true
      ring.style.width = ring.style.height = '0px'
    }
    const cardHeight = card.offsetHeight || 170
    const gap = 14
    let top = rect ? rect.bottom + gap : (viewportHeight - cardHeight) / 2
    if (rect && top + cardHeight > viewportHeight - 10) top = rect.top - cardHeight - gap
    if (top < 10) top = Math.max(10, viewportHeight - cardHeight - 10)
    const left = rect
      ? Math.min(Math.max(12, rect.left + rect.width / 2 - cardWidth / 2), viewportWidth - cardWidth - 12)
      : (viewportWidth - cardWidth) / 2
    card.style.left = `${left}px`
    card.style.top = `${top}px`
  }

  function track() {
    if (!running) return
    place()
    frame = requestAnimationFrame(track)
  }

  function show(index: number) {
    if (!overlay || !card) return
    stepIndex = index
    const step = TUTORIAL_STEPS[stepIndex]
    overlay.querySelector('[data-coach-progress]')!.textContent = `STEP ${stepIndex + 1} OF ${TUTORIAL_STEPS.length}`
    overlay.querySelector('#coach-title')!.textContent = step.title
    overlay.querySelector('#coach-body')!.textContent = step.body
    overlay.querySelector<HTMLElement>('[data-coach-next]')!.textContent = stepIndex === TUTORIAL_STEPS.length - 1 ? 'Got it' : 'Next →'
    document.querySelector(step.anchor)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    place()
  }

  function next() {
    if (!running) return
    if (stepIndex >= TUTORIAL_STEPS.length - 1) {
      stop()
      return
    }
    show(stepIndex + 1)
  }

  function stop() {
    if (!running) return
    running = false
    markTutorialSeen()
    cancelAnimationFrame(frame)
    if (overlay) overlay.hidden = true
    window.removeEventListener('resize', place)
    document.removeEventListener('keydown', onKey, true)
    onFinish?.()
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === 'Escape' && running) {
      event.preventDefault()
      stop()
    }
  }

  function start(force = false) {
    if (running || !force && tutorialSeen()) return
    build()
    running = true
    if (overlay) overlay.hidden = false
    window.addEventListener('resize', place)
    document.addEventListener('keydown', onKey, true)
    show(0)
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(track)
  }

  return {
    start,
    stop,
    signal(action: string) {
      if (!running) return
      if (TUTORIAL_STEPS[stepIndex].advanceOn?.includes(action)) next()
    },
    active: () => running,
  }
}
