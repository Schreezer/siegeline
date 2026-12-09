// Training Grounds: short scripted lessons played in the local sim.
// The contract between lesson content (src/game) and the lesson runner (src/client).
// Everything here is pure and deterministic so lessons can be tested headlessly.
import { createGame } from './sim.js'
import type { Command, GameState, HeroKind, Side } from './types.js'

export type LessonId = string

// Everything the runner knows that a step predicate may need beyond the state.
export interface LessonContext {
  // Player (side 0) commands accepted by applyCommand since the lesson started, oldest first.
  commands: Command[]
  // Same list, but only those accepted since the current step became active.
  stepCommands: Command[]
  lessonStartTick: number
  stepStartTick: number
}

export interface LessonStep {
  id: string
  // Short imperative for the objective tracker, e.g. "Add 2 archers to your wave".
  objective: string
  // One or two plain sentences that teach why. Shown on the coach card.
  coach: string
  // Optional CSS selector the runner spotlights (must exist in the match HUD).
  anchor?: string
  // Optional battlefield point the camera eases to when the step starts.
  focus?: { x: number; z?: number }
  // true: the sim waits on this card until the player presses "Got it" (no objective to do).
  // false/absent: the sim runs and the step completes when done() returns true.
  read?: boolean
  done?(state: GameState, ctx: LessonContext): boolean
}

export interface Lesson {
  id: LessonId
  title: string
  // One sentence for the lesson picker.
  blurb: string
  // Rough minutes, for the picker.
  minutes: number
  heroes: false | HeroKind
  // Called once on a fresh createGame() result before the first tick: gold, keep tier,
  // turrets, pre-placed units, enemy keep HP, wave timer, etc.
  setup(state: GameState): void
  // Called every tick for side 1 instead of the normal bot. Scripted, deterministic.
  enemy(state: GameState, side: Side): void
  steps: LessonStep[]
  // Lesson fails when this returns a reason (e.g. "Your Keep fell"). Optional.
  failed?(state: GameState, ctx: LessonContext): string | null
}

export function createLessonGame(lesson: Lesson): GameState {
  const state = createGame({ heroes: Boolean(lesson.heroes), heroClasses: [lesson.heroes || 'vanguard', 'vanguard'] })
  lesson.setup(state)
  return state
}

// Stars: 3 for a clean clear, fewer when the player needed retries or lost a lot of Keep.
export function lessonStars(result: { keepFraction: number; retries: number }): 1 | 2 | 3 {
  if (result.retries === 0 && result.keepFraction >= .75) return 3
  if (result.retries <= 1 && result.keepFraction >= .4) return 2
  return 1
}

// Minimal example lesson so the runner can be built before the real content lands.
// The real lessons replace LESSONS; keep this shape.
const passive = () => undefined
export const LESSONS: Lesson[] = [
  {
    id: 'first-wave',
    title: 'Your first wave',
    blurb: 'Pick units, send them down the lane, watch them fight.',
    minutes: 2,
    heroes: false,
    setup(state) {
      state.players[0].gold = 200
    },
    enemy: passive,
    steps: [
      {
        id: 'welcome',
        objective: 'Meet your Keep',
        coach: 'This is your Keep. If it falls, you lose. Every few seconds it sends a wave of soldiers down the lane.',
        read: true,
        focus: { x: -60 },
      },
      {
        id: 'add-footman',
        objective: 'Add a footman to your wave',
        coach: 'Tap + on the Footman card. Footmen are cheap front-line fighters.',
        anchor: '.slc-unit[data-unit="footman"]',
        done: state => (state.players[0].composition.footman ?? 0) >= 1,
      },
    ],
  },
]

export const lessonById = (id: LessonId) => LESSONS.find(lesson => lesson.id === id)
