import { HOLD_UPKEEP } from '../game/catalog.js'
export interface TutorialStep {
  id: string
  title: string
  body: string
  anchor: string
  advanceOn?: readonly string[]
  /** Title on touch screens, where there are no number keys. */
  touchTitle?: string
  /** Element the card must not cover, because the text refers to it. */
  avoid?: string
}

export const GENERAL_STEP: TutorialStep = {
  id: 'general',
  title: 'Order the general in plain English',
  body: 'Type or speak an order such as "build more archers" or "hold until three waves then push", then press Send.',
  anchor: '.slc-aiform',
}

/** The steps to show now: the general step only when its order box is on screen. */
export function activeSteps(general: boolean): readonly TutorialStep[] {
  return general ? [...TUTORIAL_STEPS, GENERAL_STEP] : TUTORIAL_STEPS
}

/** Pick a card top that stays on screen and clears `avoid`, preferring the earlier candidates. */
export function pickCardTop(candidates: readonly number[], cardHeight: number, viewportHeight: number, avoid: { top: number; bottom: number } | null): number {
  const fits = (top: number) => top >= 10 && top + cardHeight <= viewportHeight - 10
  const clear = (top: number) => !avoid || top + cardHeight <= avoid.top || top >= avoid.bottom
  return candidates.find(top => fits(top) && clear(top))
    ?? candidates.find(fits)
    ?? Math.max(10, viewportHeight - cardHeight - 10)
}

export interface CardRect { left: number; top: number; right: number; bottom: number }

/**
 * Card position for a short, wide screen (a phone held sideways), where there is no room above or below
 * the highlighted control: beside it, centered on it, and clear of `avoid`. Null when neither side fits.
 */
export function pickCardBeside(anchor: CardRect, cardWidth: number, cardHeight: number, viewport: { width: number; height: number }, avoid: CardRect | null): { left: number; top: number } | null {
  const gap = 14
  const top = Math.min(Math.max(10, (anchor.top + anchor.bottom) / 2 - cardHeight / 2), viewport.height - cardHeight - 10)
  const clear = (left: number) => !avoid || left + cardWidth <= avoid.left || left >= avoid.right || top + cardHeight <= avoid.top || top >= avoid.bottom
  const fits = (left: number) => left >= 10 && left + cardWidth <= viewport.width - 10
  const left = [anchor.right + gap, anchor.left - cardWidth - gap].find(candidate => fits(candidate) && clear(candidate))
  return left === undefined ? null : { left, top }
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
    touchTitle: 'Add units with +',
    body: 'Every unit costs gold and fills wave slots. Remove with − to make room, or press Suggested wave to fill the draft for your Keep tier.',
    anchor: '.slc-panel-army .slc-unit',
    avoid: '.slc-suggest',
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
  /** Runs `beforeStep` again for the current step, after the layout changed under it. */
  refresh(): void
}

export interface TutorialOptions {
  /** Called as each step opens, so the host can reveal the control the step points at (a drawer, a tab). */
  beforeStep?: (step: TutorialStep) => void
}

const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

export function createTutorial(onFinish?: () => void, options: TutorialOptions = {}): TutorialHandle {
  let overlay: HTMLElement | null = null
  let ring: HTMLElement | null = null
  let card: HTMLElement | null = null
  let stepIndex = 0
  let steps = TUTORIAL_STEPS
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
    const step = steps[stepIndex]
    const rect = anchorRect(step)
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const compact = viewportHeight < 480
    const cardWidth = Math.min(compact ? 290 : 330, viewportWidth - 24)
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
    const avoid = step.avoid ? document.querySelector<HTMLElement>(step.avoid)?.getBoundingClientRect() ?? null : null
    // A short screen has no room above or below the control, so the card goes beside it when it can.
    const beside = rect && compact
      ? pickCardBeside(rect, cardWidth, cardHeight, { width: viewportWidth, height: viewportHeight }, avoid)
      : null
    const top = beside ? beside.top : rect
      ? pickCardTop([rect.bottom + gap, rect.top - cardHeight - gap, 10], cardHeight, viewportHeight, avoid)
      : (viewportHeight - cardHeight) / 2
    const left = beside ? beside.left : rect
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
    const step = steps[stepIndex]
    overlay.querySelector('[data-coach-progress]')!.textContent = `STEP ${stepIndex + 1} OF ${steps.length}`
    overlay.querySelector('#coach-title')!.textContent = coarse() && step.touchTitle ? step.touchTitle : step.title
    overlay.querySelector('#coach-body')!.textContent = step.body
    overlay.querySelector<HTMLElement>('[data-coach-next]')!.textContent = stepIndex === steps.length - 1 ? 'Got it' : 'Next →'
    options.beforeStep?.(step)
    document.querySelector(step.anchor)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    place()
  }

  function next() {
    if (!running) return
    if (stepIndex >= steps.length - 1) {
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
    const order = document.querySelector<HTMLElement>(GENERAL_STEP.anchor)
    steps = activeSteps(Boolean(order && order.getBoundingClientRect().width))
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
      if (steps[stepIndex].advanceOn?.includes(action)) next()
    },
    active: () => running,
    refresh() {
      if (!running) return
      options.beforeStep?.(steps[stepIndex])
      place()
    },
  }
}
