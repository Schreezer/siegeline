// Training Grounds controller: lobby nudge, lesson picker, saved stars and the
// bridge between main.ts's local clock and the in-match lesson runner.
import { LESSONS, lessonById } from '../game/training.js'
import type { Lesson, LessonId } from '../game/training.js'
import type { Command, GameState, HeroKind } from '../game/types.js'
import type { SoundController } from './sound.js'
import { createTrainingRunner } from './training-runner.js'
import type { TrainingRunner } from './training-runner.js'
import './training.css'

const PROGRESS_KEY = 'siegeline.training.progress'

interface StoredProgress {
  stars: Record<string, number>
  unlockAll: boolean
}

const HERO_LABELS: Record<HeroKind, string> = {
  vanguard: 'Vanguard',
  ranger: 'Ranger',
  arcanist: 'Arcanist',
  engineer: 'Engineer',
}

// localStorage can throw in private browsing; keep a session copy either way.
let memory: StoredProgress = { stars: {}, unlockAll: false }

function validStars(value: unknown): value is 1 | 2 | 3 {
  return value === 1 || value === 2 || value === 3
}

function loadProgress(): StoredProgress {
  try {
    const raw = globalThis.localStorage?.getItem(PROGRESS_KEY)
    if (!raw) return memory
    const parsed = JSON.parse(raw) as Partial<StoredProgress>
    const stars: Record<string, number> = {}
    if (parsed.stars && typeof parsed.stars === 'object') {
      for (const [id, value] of Object.entries(parsed.stars)) if (validStars(value)) stars[id] = value
    }
    memory = { stars, unlockAll: parsed.unlockAll === true }
  } catch { /* Storage unavailable: the session copy still works. */ }
  return memory
}

function saveProgress(progress: StoredProgress) {
  memory = progress
  try { globalThis.localStorage?.setItem(PROGRESS_KEY, JSON.stringify(progress)) } catch { /* Storage unavailable. */ }
}

export function bestStars(id: LessonId): number {
  return loadProgress().stars[id] ?? 0
}

function everCleared() {
  const progress = loadProgress()
  return LESSONS.some(lesson => (progress.stars[lesson.id] ?? 0) > 0)
}

export function totalStars() {
  const progress = loadProgress()
  return LESSONS.reduce((sum, lesson) => sum + (progress.stars[lesson.id] ?? 0), 0)
}

function recordClear(id: LessonId, stars: 1 | 2 | 3) {
  const progress = loadProgress()
  const previous = progress.stars[id] ?? 0
  if (stars <= previous) return false
  saveProgress({ ...progress, stars: { ...progress.stars, [id]: Math.max(previous, stars) } })
  return true
}

function unlockAll(): boolean {
  return loadProgress().unlockAll
}

function setUnlockAll(value: boolean) {
  saveProgress({ ...loadProgress(), unlockAll: value })
}

function lessonUnlocked(index: number) {
  if (index === 0 || unlockAll()) return true
  const previous = LESSONS[index - 1]
  return previous ? (loadProgress().stars[previous.id] ?? 0) > 0 : false
}

function nextLesson(lesson: Lesson): Lesson | null {
  const index = LESSONS.findIndex(item => item.id === lesson.id)
  return index >= 0 ? LESSONS[index + 1] ?? null : null
}

export interface TrainingDeps {
  /** The battlefield element the tracker mounts inside. */
  host: HTMLElement
  sound: SoundController
  /** Ease the arena camera to a battlefield point. */
  focus(point: { x: number; z?: number }): void
  /** Bring a step's anchor into view (phone drawers, console tabs). */
  reveal?(anchor: HTMLElement): void
  /** Start the local lesson clock in main.ts. */
  launch(lesson: Lesson, retries: number): void
  /** Return to the lobby and reopen the picker. */
  exit(): void
}

export interface TrainingController {
  openPicker(): void
  /** Called by main.ts when the local lesson game is ready. */
  begin(lesson: Lesson, retries?: number): void
  /** An accepted player command, for LessonContext. */
  command(command: Command, state: GameState): void
  /** A client-only action, such as 'scout'. */
  signal(name: string, state: GameState): void
  /** Called after every stepGame tick. */
  tick(state: GameState): void
  paused(): boolean
  active(): boolean
  stop(): void
  refreshNudge(): void
}

export function createTraining(deps: TrainingDeps): TrainingController {
  let runner: TrainingRunner | null = null

  function begin(lesson: Lesson, retries = 0) {
    runner?.destroy()
    runner = createTrainingRunner(lesson, deps.host, {
      next() {
        const next = nextLesson(lesson)
        if (next) deps.launch(next, 0)
        else deps.exit()
      },
      replay: () => deps.launch(lesson, 0),
      retry: () => deps.launch(lesson, retries + 1),
      exit: deps.exit,
      bestStars,
      saveStars: (id, stars) => {
        if (!recordClear(id, stars)) return
        lobby.refreshNudge()
        picker.refreshIfOpen()
      },
      nextLessonId: id => {
        const target = lessonById(id)
        return target ? nextLesson(target)?.id ?? null : null
      },
      focus: deps.focus,
      reveal: deps.reveal,
      sound: deps.sound,
    }, retries)
    deps.sound.play('click')
  }

  function stop() {
    runner?.destroy()
    runner = null
  }

  // ---- Lobby nudge -------------------------------------------------------

  const lobby = {
    refreshNudge() {
      const nudge = document.getElementById('training-nudge')
      if (nudge) nudge.hidden = everCleared()
    },
  }

  // ---- Lesson picker -----------------------------------------------------

  let dialog: HTMLDialogElement | null = null
  let built = false

  function buildDialog() {
    if (built) return
    dialog = document.createElement('dialog')
    dialog.className = 'training-picker'
    dialog.id = 'training-picker'
    dialog.setAttribute('aria-labelledby', 'tp-heading')
    dialog.innerHTML = `
      <form method="dialog" class="tp-close"><button type="submit" class="utility" aria-label="Close training">×</button></form>
      <header class="tp-head">
        <span class="eyebrow">TRAINING GROUNDS</span>
        <h2 id="tp-heading">Choose a lesson</h2>
        <p class="tp-summary" role="status"></p>
      </header>
      <div class="tp-meta-row">
        <div class="tp-total">
          <span class="tp-total-stars" aria-hidden="true"></span>
          <span class="tp-total-label"></span>
        </div>
        <label class="tp-unlock"><input type="checkbox"> Unlock all lessons</label>
      </div>
      <ol class="tp-list"></ol>
      <p class="tp-foot">Lessons run locally. Nothing here touches your online record.</p>`
    document.body.append(dialog)
    const unlock = dialog.querySelector<HTMLInputElement>('.tp-unlock input')!
    unlock.addEventListener('change', () => {
      setUnlockAll(unlock.checked)
      renderList()
    })
    dialog.querySelector<HTMLButtonElement>('.tp-close button')!.addEventListener('click', () => dialog?.close())
    // Clicking the dimmed backdrop closes the sheet; clicks on the sheet do not.
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return
      const rect = dialog!.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog?.close()
    })
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const buttons = [...dialog!.querySelectorAll<HTMLButtonElement>('.tp-lesson:not([disabled])')]
      if (!buttons.length) return
      event.preventDefault()
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = buttons[(Math.max(0, at) + step + buttons.length) % buttons.length]
      next.focus()
    })
    built = true
  }

  function renderList() {
    if (!dialog) return
    const progress = loadProgress()
    const cleared = LESSONS.filter(lesson => (progress.stars[lesson.id] ?? 0) > 0).length
    const stars = totalStars()
    dialog.querySelector<HTMLElement>('.tp-summary')!.textContent = cleared === 0
      ? 'Short battles that teach one idea each. Start at the top.'
      : `${cleared} of ${LESSONS.length} lessons cleared · ${stars} of ${LESSONS.length * 3} stars earned`
    const total = dialog.querySelector<HTMLElement>('.tp-total-stars')!
    total.innerHTML = [0, 1, 2].map(() => '<i></i>').join('')
    total.className = `tp-total-stars${stars >= LESSONS.length * 3 ? ' is-full' : ''}`
    dialog.querySelector<HTMLElement>('.tp-total-label')!.textContent = `${stars}/${LESSONS.length * 3}`
    dialog.querySelector<HTMLInputElement>('.tp-unlock input')!.checked = unlockAll()
    const list = dialog.querySelector<HTMLOListElement>('.tp-list')!
    list.replaceChildren()
    LESSONS.forEach((lesson, index) => {
      const unlocked = lessonUnlocked(index)
      const earned = progress.stars[lesson.id] ?? 0
      const item = document.createElement('li')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `tp-lesson${unlocked ? '' : ' is-locked'}${earned ? ' is-cleared' : ''}`
      button.dataset.lesson = lesson.id
      button.disabled = !unlocked
      if (unlocked) button.addEventListener('click', () => start(lesson))
      const hero = lesson.heroes ? HERO_LABELS[lesson.heroes] : null
      const lockCopy = index > 0 ? `Clear “${LESSONS[index - 1]?.title ?? 'the lesson before'}” to unlock.` : ''
      button.innerHTML = `
        <span class="tp-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>
        <span class="tp-main">
          <span class="tp-title"></span>
          <span class="tp-blurb"></span>
          <span class="tp-tags">
            <span class="tp-time">${lesson.minutes} min</span>
            ${hero ? `<span class="tp-hero">${hero} hero</span>` : ''}
            ${unlocked ? '' : `<span class="tp-lock">Locked · ${lockCopy}</span>`}
          </span>
        </span>
        <span class="tp-stars" role="img" aria-label="${earned} of 3 stars">
          ${[0, 1, 2].map(slot => `<i class="${slot < earned ? 'earned' : ''}">${slot < earned ? '★' : '☆'}</i>`).join('')}
        </span>`
      button.querySelector<HTMLElement>('.tp-title')!.textContent = lesson.title
      button.querySelector<HTMLElement>('.tp-blurb')!.textContent = lesson.blurb
      item.append(button)
      list.append(item)
    })
  }

  function start(lesson: Lesson) {
    dialog?.close()
    deps.launch(lesson, 0)
  }

  const picker = {
    open() {
      buildDialog()
      renderList()
      if (!dialog) return
      if (!dialog.open) dialog.showModal()
      dialog.querySelector<HTMLButtonElement>('.tp-lesson:not([disabled])')?.focus({ preventScroll: true })
    },
    refreshIfOpen() {
      if (dialog?.open) renderList()
    },
  }

  lobby.refreshNudge()

  return {
    openPicker: () => picker.open(),
    begin,
    command: (command, state) => runner?.command(command, state),
    signal: (name, state) => runner?.signal(name, state),
    tick: state => runner?.tick(state),
    paused: () => runner?.paused() ?? false,
    active: () => runner !== null,
    stop,
    refreshNudge: lobby.refreshNudge,
  }
}
