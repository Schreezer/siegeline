// The in-match half of Training Grounds: objective tracker, spotlight coach,
// star screen and the step state machine. The lobby picker lives in training.ts.
//
// Everything the lesson content touches comes through src/game/training.ts, so
// this module only knows LessonStep shapes, never a particular lesson.
import { lessonStars } from '../game/training.js'
import { holdEnemyKeep, nextStepIndex } from '../game/training-run.js'
import type { Lesson, LessonContext, LessonStep } from '../game/training.js'
import type { Command, GameState } from '../game/types.js'
import type { SoundController } from './sound.js'
import { pickCardTop } from './tutorial.js'

export interface TrainingRunnerCallbacks {
  /** Move on to the next lesson in the course. */
  next(): void
  /** Play this lesson again from the star screen. */
  replay(): void
  /** Failed attempt: play again and count the retry. */
  retry(): void
  /** Close the lesson and return to the training picker. */
  exit(): void
  /** Stars for a lesson from an earlier session. */
  bestStars(lessonId: string): number
  /** Persist a new best result. */
  saveStars(lessonId: string, stars: 1 | 2 | 3): void
  /** Lesson id after this one, or null for the final lesson. */
  nextLessonId(lessonId: string): string | null
  /** Ease the camera to a battlefield point. */
  focus(point: { x: number; z?: number }): void
  /** Bring a step's anchor into view: open the drawer or tab that holds it. */
  reveal?(anchor: HTMLElement): void
  sound: Pick<SoundController, 'play'>
}

export interface TrainingRunner {
  readonly lesson: Lesson
  /** Player (side 0) command accepted by applyCommand. */
  command(command: Command, state: GameState): void
  /** A client-only action the sim never sees, such as 'scout'. */
  signal(name: string, state: GameState): void
  /** Called after each stepGame() tick while the lesson is running. */
  tick(state: GameState): void
  /** True while the sim should hold: a read card is open or the lesson is over. */
  paused(): boolean
  over(): boolean
  /** Remove every node and timer this runner owns. */
  destroy(): void
}

// One step of the advance rule, shared with the headless lesson tests so the
// client and the tests can never disagree about when a step is done.
export function advanceStep(steps: readonly LessonStep[], index: number, state: GameState, ctx: LessonContext): number {
  return nextStepIndex({ steps }, state, ctx, index)
}

interface CoachParts {
  overlay: HTMLDivElement
  card: HTMLElement
  spot: HTMLElement
  eyebrow: HTMLElement
  title: HTMLElement
  copy: HTMLElement
  action: HTMLButtonElement
}

export function createTrainingRunner(lesson: Lesson, host: HTMLElement, options: TrainingRunnerCallbacks, retries = 0): TrainingRunner {
  const steps = lesson.steps
  const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

  let index = 0
  let over = false
  let readOpen = false
  let finishedStars: 1 | 2 | 3 | null = null
  let lastState: GameState | undefined
  let stepStartTick = 0
  let commands: Command[] = []
  let stepCommands: Command[] = []
  let flashTimer = 0
  let pulseTimer = 0
  let frame = 0

  const tracker = buildTracker()
  host.append(tracker.root)
  const coach = buildCoach()
  document.body.append(coach.overlay)

  let stepSignals: string[] = []
  function context(): LessonContext {
    return { commands, stepCommands, stepSignals, lessonStartTick: 0, stepStartTick }
  }

  // ---- Objective tracker -------------------------------------------------

  function buildTracker() {
    const root = document.createElement('aside')
    root.className = 'training-tracker'
    root.setAttribute('aria-label', 'Lesson objective')
    root.innerHTML = `
      <button type="button" class="tr-head" aria-expanded="true">
        <span class="tr-heading"><span class="tr-kicker">TRAINING</span><span class="tr-title"></span></span>
        <span class="tr-step"></span>
        <span class="tr-chevron" aria-hidden="true"></span>
      </button>
      <div class="tr-body">
        <p class="tr-objective"><span class="tr-tick" aria-hidden="true">›</span><span class="tr-objective-text"></span></p>
        <div class="tr-progress" role="progressbar" aria-label="Lesson progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>
        <button type="button" class="tr-show" aria-label="Show the lesson card again" title="Show the lesson card again">?</button>
      </div>
      <div class="tr-flash" role="status" hidden></div>`
    const head = root.querySelector<HTMLButtonElement>('.tr-head')!
    const title = root.querySelector<HTMLElement>('.tr-title')!
    const step = root.querySelector<HTMLElement>('.tr-step')!
    const objective = root.querySelector<HTMLElement>('.tr-objective-text')!
    const bar = root.querySelector<HTMLElement>('.tr-progress')!
    const fill = root.querySelector<HTMLElement>('.tr-progress i')!
    const flash = root.querySelector<HTMLElement>('.tr-flash')!
    title.textContent = lesson.title
    head.addEventListener('click', () => {
      const open = root.classList.toggle('open')
      head.setAttribute('aria-expanded', String(open))
    })
    root.querySelector<HTMLButtonElement>('.tr-show')!.addEventListener('click', () => {
      const step = steps[index]
      if (!over && step) {
        root.classList.add('open')
        head.setAttribute('aria-expanded', 'true')
        showCoach(step)
      }
    })
    return { root, head, step, objective, bar, fill, flash }
  }

  function updateTracker(completed?: string) {
    const step = steps[index]
    tracker.step.textContent = step ? `Step ${index + 1} of ${steps.length}` : 'Complete'
    tracker.objective.textContent = step?.objective ?? 'Lesson complete'
    const percent = Math.round(Math.min(index, steps.length) / Math.max(1, steps.length) * 100)
    tracker.bar.setAttribute('aria-valuenow', String(percent))
    tracker.fill.style.width = `${percent}%`
    tracker.root.classList.toggle('is-read', Boolean(step?.read))
    if (completed) {
      tracker.flash.textContent = `✓ ${completed}`
      tracker.flash.hidden = false
      tracker.root.classList.remove('just-completed')
      // Restart the pop even when two steps resolve in the same tick.
      void tracker.root.offsetWidth
      tracker.root.classList.add('just-completed')
      window.clearTimeout(flashTimer)
      flashTimer = window.setTimeout(() => {
        tracker.flash.hidden = true
        tracker.root.classList.remove('just-completed')
      }, reducedMotion() ? 900 : 1400)
    }
  }

  // ---- Coach card --------------------------------------------------------

  function buildCoach(): CoachParts {
    const overlay = document.createElement('div')
    overlay.className = 'training-coach'
    overlay.hidden = true
    overlay.innerHTML = `
      <div class="training-spot" aria-hidden="true"></div>
      <section class="training-card" role="dialog" aria-labelledby="training-card-title" aria-describedby="training-card-copy">
        <span class="training-card-eyebrow"></span>
        <h2 id="training-card-title"></h2>
        <p id="training-card-copy"></p>
        <div class="training-card-actions"><button type="button" class="primary training-got-it">Got it</button></div>
      </section>`
    document.body.append(overlay)
    const card = overlay.querySelector<HTMLElement>('.training-card')!
    const spot = overlay.querySelector<HTMLElement>('.training-spot')!
    const eyebrow = overlay.querySelector<HTMLElement>('.training-card-eyebrow')!
    const title = overlay.querySelector<HTMLElement>('#training-card-title')!
    const copy = overlay.querySelector<HTMLElement>('#training-card-copy')!
    const action = overlay.querySelector<HTMLButtonElement>('.training-got-it')!
    action.addEventListener('click', acknowledge)
    document.addEventListener('keydown', onCoachKey, true)
    window.addEventListener('resize', placeCard)
    return { overlay, card, spot, eyebrow, title, copy, action }
  }

  function onCoachKey(event: KeyboardEvent) {
    if (coach.overlay.hidden || event.key !== 'Escape') return
    event.preventDefault()
    // Escape must never strand a paused read step without its card.
    if (readOpen) acknowledge()
    else hideCoach()
  }

  function showCoach(step: LessonStep) {
    coach.eyebrow.textContent = `STEP ${index + 1} OF ${steps.length} · ${step.read ? 'READ' : 'LIVE'}`
    coach.title.textContent = step.objective
    coach.copy.textContent = step.coach
    coach.action.textContent = 'Got it'
    coach.overlay.hidden = false
    coach.overlay.classList.toggle('is-read', Boolean(step.read))
    coach.overlay.classList.remove('is-shown')
    void coach.overlay.offsetWidth
    coach.overlay.classList.add('is-shown')
    if (step.anchor) {
      const anchor = document.querySelector<HTMLElement>(step.anchor)
      if (anchor) options.reveal?.(anchor)
      anchor?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
    }
    placeCard()
    if (!frame) frame = requestAnimationFrame(track)
    // A read step is the only one that owns the clock, so it may take focus.
    if (step.read) window.setTimeout(() => coach.action.focus({ preventScroll: true }), 40)
  }

  function hideCoach() {
    coach.overlay.hidden = true
    coach.overlay.classList.remove('is-shown')
    coach.spot.style.width = coach.spot.style.height = '0px'
    if (frame) { cancelAnimationFrame(frame); frame = 0 }
  }

  function track() {
    if (coach.overlay.hidden) { frame = 0; return }
    placeCard()
    frame = requestAnimationFrame(track)
  }

  function placeCard() {
    if (coach.overlay.hidden) return
    const step = steps[index]
    if (!step) return
    const viewportWidth = window.innerWidth
    const viewportHeight = window.innerHeight
    const width = Math.min(offsetWidth(), viewportWidth - 24)
    coach.card.style.width = `${width}px`
    const anchor = step.anchor ? document.querySelector<HTMLElement>(step.anchor) : null
    const rect = anchor ? anchor.getBoundingClientRect() : null
    const visible = rect && rect.width > 0 && rect.height > 0 ? rect : null
    if (visible) {
      const pad = 5
      coach.spot.hidden = false
      coach.spot.style.left = `${Math.max(0, visible.left - pad)}px`
      coach.spot.style.top = `${Math.max(0, visible.top - pad)}px`
      coach.spot.style.width = `${Math.min(viewportWidth, visible.width + pad * 2)}px`
      coach.spot.style.height = `${Math.min(viewportHeight, visible.height + pad * 2)}px`
    } else {
      coach.spot.hidden = true
      coach.spot.style.width = coach.spot.style.height = '0px'
    }
    const cardHeight = coach.card.offsetHeight || 190
    const gap = 14
    const top = visible
      ? pickCardTop([visible.bottom + gap, visible.top - cardHeight - gap, viewportHeight - cardHeight - 12, 12], cardHeight, viewportHeight, null)
      : Math.min(Math.max(12, (viewportHeight - cardHeight) / 2), viewportHeight - cardHeight - 12)
    const left = visible
      ? Math.min(Math.max(12, visible.left + visible.width / 2 - width / 2), viewportWidth - width - 12)
      : (viewportWidth - width) / 2
    coach.card.style.left = `${left}px`
    coach.card.style.top = `${Math.max(12, top)}px`
  }

  function offsetWidth() {
    return coarse() && window.innerWidth < 900 ? Math.min(330, window.innerWidth - 32) : 360
  }

  // ---- Step machine ------------------------------------------------------

  function acknowledge() {
    if (over) return
    hideCoach()
    if (readOpen) {
      readOpen = false
      advanceTo(index + 1, lastState)
    }
  }

  function advanceTo(next: number, state: GameState | undefined, completed?: string) {
    const done = completed ?? steps[index]?.objective
    index = next
    stepStartTick = state?.tick ?? lastState?.tick ?? stepStartTick
    stepCommands = []
    stepSignals = []
    if (done) {
      updateTracker(done)
      options.sound.play('upgrade')
      // A compact chip pulses so the change is noticed even when collapsed.
      tracker.root.classList.remove('pulse')
      void tracker.root.offsetWidth
      tracker.root.classList.add('pulse')
      window.clearTimeout(pulseTimer)
      pulseTimer = window.setTimeout(() => tracker.root.classList.remove('pulse'), reducedMotion() ? 200 : 1100)
    }
    if (index >= steps.length) {
      finish(true)
      return
    }
    updateTracker()
    const step = steps[index]
    if (step.focus) options.focus(step.focus)
    showCoach(step)
    if (step.read) readOpen = true
  }

  function tick(state: GameState) {
    lastState = state
    if (over || readOpen) return
    holdEnemyKeep(lesson, state, index)
    const fail = lesson.failed?.(state, context())
    if (fail) return finish(false, fail)
    if (state.winner !== null) {
      if (state.winner === 0) return finish(true)
      return finish(false, state.winner === 'draw' ? 'The lesson ended in a draw.' : 'Your Keep fell.')
    }
    check(state)
  }

  // Advance through every step that is already done. advanceTo() clears the step's
  // commands and signals, so a chained step only counts what happens after it starts.
  function check(state: GameState) {
    while (!over && index < steps.length) {
      const step = steps[index]
      if (!step || step.read) break
      const next = advanceStep(steps, index, state, context())
      if (next === index) break
      advanceTo(next, state, step.objective)
      if (readOpen) break
    }
  }

  // ---- End screen --------------------------------------------------------

  function finish(success: boolean, reason = '') {
    if (over) return
    over = true
    readOpen = false
    hideCoach()
    tracker.root.hidden = true
    const state = lastState
    const keepFraction = state ? Math.max(0, state.keeps[0].hp / state.keeps[0].maxHp) : 1
    if (success) {
      const stars = finishedStars ?? lessonStars({ keepFraction, retries })
      finishedStars = stars
      const previous = options.bestStars(lesson.id)
      options.saveStars(lesson.id, stars)
      options.sound.play('level-up')
      showEndScreen(true, { stars, keepFraction, previous })
    } else {
      options.sound.play('defeat')
      showEndScreen(false, { reason: reason || 'The lesson ended.', keepFraction })
    }
  }

  function showEndScreen(success: boolean, result: { stars?: 1 | 2 | 3; keepFraction: number; previous?: number; reason?: string }) {
    const nextId = success ? options.nextLessonId(lesson.id) : null
    const end = document.createElement('div')
    end.className = `training-end ${success ? 'is-win' : 'is-loss'}`
    end.innerHTML = `
      <div class="te-sparks" aria-hidden="true">${'<i></i>'.repeat(10)}</div>
      <section class="te-panel" role="dialog" aria-modal="true" aria-labelledby="te-title">
        <span class="te-eyebrow"></span>
        <h2 id="te-title"></h2>
        <div class="te-stars" role="img"></div>
        <p class="te-copy"></p>
        <div class="te-stats"></div>
        <div class="te-actions">
          <button type="button" class="primary te-primary"></button>
          <button type="button" class="secondary te-replay" hidden>Replay</button>
          <button type="button" class="secondary te-exit">Back to Training</button>
        </div>
      </section>`
    const eyebrow = end.querySelector<HTMLElement>('.te-eyebrow')!
    const title = end.querySelector<HTMLElement>('#te-title')!
    const stars = end.querySelector<HTMLElement>('.te-stars')!
    const copy = end.querySelector<HTMLElement>('.te-copy')!
    const stats = end.querySelector<HTMLElement>('.te-stats')!
    const primary = end.querySelector<HTMLButtonElement>('.te-primary')!
    const replay = end.querySelector<HTMLButtonElement>('.te-replay')!
    const exit = end.querySelector<HTMLButtonElement>('.te-exit')!
    title.textContent = lesson.title
    if (success) {
      const earned = result.stars ?? 3
      eyebrow.textContent = result.previous !== undefined && earned > result.previous && result.previous > 0 ? 'NEW BEST · LESSON COMPLETE' : 'LESSON COMPLETE'
      stars.innerHTML = [0, 1, 2].map(slot => `<span class="te-star${slot < earned ? ' earned' : ''}" style="--i:${slot}">${slot < earned ? '★' : '☆'}</span>`).join('')
      stars.setAttribute('aria-label', `${earned} of 3 stars`)
      const verdict = earned === 3 ? 'A clean clear. The field is yours.' : earned === 2 ? 'A solid clear.' : 'Lesson cleared.'
      copy.textContent = earned === 3 ? verdict : `${verdict} Three stars means a first-try clear with your Keep above 75%.`
      primary.textContent = nextId ? 'Next lesson' : 'Back to Training'
      // The last lesson's primary button already leads back to the picker.
      exit.hidden = !nextId
      replay.hidden = false
      stats.innerHTML = `
        <div><dt>Keep</dt><dd>${Math.round(result.keepFraction * 100)}%</dd></div>
        <div><dt>Retries</dt><dd>${retries}</dd></div>
        <div><dt>Stars</dt><dd>${earned}/3</dd></div>`
    } else {
      eyebrow.textContent = 'LESSON FAILED'
      stars.innerHTML = '<span class="te-star failed">✕</span>'
      stars.setAttribute('aria-label', 'Lesson failed')
      copy.textContent = result.reason ?? 'The lesson ended.'
      primary.textContent = 'Try again'
      stats.innerHTML = `<div><dt>Keep</dt><dd>${Math.round(result.keepFraction * 100)}%</dd></div>`
    }
    document.body.append(end)
    const close = () => end.remove()
    primary.addEventListener('click', () => {
      close()
      if (!success) options.retry()
      else if (nextId) options.next()
      else options.exit()
    })
    replay.addEventListener('click', () => { close(); options.replay() })
    exit.addEventListener('click', () => { close(); options.exit() })
    window.setTimeout(() => primary.focus({ preventScroll: true }), 60)
  }

  // ---- Lifecycle ---------------------------------------------------------

  function destroy() {
    window.clearTimeout(flashTimer)
    window.clearTimeout(pulseTimer)
    if (frame) cancelAnimationFrame(frame)
    document.removeEventListener('keydown', onCoachKey, true)
    window.removeEventListener('resize', placeCard)
    coach.overlay.remove()
    tracker.root.remove()
    document.querySelectorAll('.training-end').forEach(node => node.remove())
  }

  // A compact tracker is a chip until the player opens it.
  if (coarse() || window.innerWidth < 760) tracker.root.classList.remove('open')
  else tracker.root.classList.add('open')
  tracker.head.setAttribute('aria-expanded', String(tracker.root.classList.contains('open')))

  updateTracker()
  const first = steps[0]
  if (first) {
    if (first.focus) options.focus(first.focus)
    if (first.read) readOpen = true
    showCoach(first)
  } else {
    finish(true)
  }

  return {
    lesson,
    command(command, state) {
      if (over) return
      commands.push(command)
      stepCommands.push(command)
      lastState = state
      // The clock may be held by a coach card, so check the step right away.
      if (!readOpen) check(state)
    },
    signal(name, state) {
      if (over) return
      stepSignals.push(name)
      lastState = state
      if (!readOpen) check(state)
    },
    tick,
    // Any open coach card holds the battle, like the first-match guide does.
    paused: () => over || readOpen || !coach.overlay.hidden,
    over: () => over,
    destroy,
  }
}
