// Headless lesson driver. The client runner can use the same functions so the lessons
// advanced in tests and in the browser follow one code path.
import { applyCommand, stepGame } from './sim.js'
import { createLessonGame, type Lesson, type LessonContext } from './training.js'
import type { Command, CommandResult, GameState } from './types.js'

export interface LessonRun {
  lesson: Lesson
  state: GameState
  ctx: LessonContext
  stepIndex: number
  // Reason from lesson.failed(), once the Keep falls. Null while the lesson is healthy.
  failed: string | null
  // True after the last step completes.
  complete: boolean
}

export function createLessonRun(lesson: Lesson): LessonRun {
  const state = createLessonGame(lesson)
  return {
    lesson,
    state,
    stepIndex: 0,
    ctx: { commands: [], stepCommands: [], lessonStartTick: state.tick, stepStartTick: state.tick },
    failed: null,
    complete: false,
  }
}

// Apply a player (side 0) command and remember it when the sim accepts it.
export function lessonCommand(run: LessonRun, command: Command): CommandResult {
  const result = applyCommand(run.state, 0, command)
  if (result.ok) {
    run.ctx.commands.push(command)
    run.ctx.stepCommands.push(command)
  }
  return result
}

// Pure: the index the lesson should be on after checking the current step.
// Read steps never advance without an explicit "Got it", so they are left alone here.
export function nextStepIndex(lesson: { readonly steps: readonly Lesson['steps'][number][] }, state: GameState, ctx: LessonContext, stepIndex: number): number {
  const step = lesson.steps[stepIndex]
  if (!step || step.read) return stepIndex
  return step.done?.(state, ctx) ? stepIndex + 1 : stepIndex
}

// Advance the current step when it is done. `skipRead` is the runner's "Got it" button.
export function advanceLesson(run: LessonRun, skipRead = false): boolean {
  if (run.complete || run.failed !== null) return false
  const step = run.lesson.steps[run.stepIndex]
  if (!step) {
    run.complete = true
    return false
  }
  const finished = step.read ? skipRead : (step.done?.(run.state, run.ctx) ?? false)
  if (!finished) return false
  run.stepIndex++
  if (run.stepIndex >= run.lesson.steps.length) {
    run.complete = true
    return true
  }
  run.ctx.stepCommands = []
  run.ctx.stepStartTick = run.state.tick
  return true
}

// One tick of the lesson: the scripted enemy acts, the sim steps, failure is checked,
// then any newly finished steps advance. Read steps need advanceLesson(run, true).
export function stepLesson(run: LessonRun, skipRead = false): void {
  if (run.complete || run.failed !== null || run.state.winner !== null) return
  run.lesson.enemy(run.state, 1)
  stepGame(run.state)
  const reason = run.lesson.failed?.(run.state, run.ctx) ?? null
  if (reason) {
    run.failed = reason
    return
  }
  let advanced = true
  while (advanced) {
    advanced = advanceLesson(run, skipRead)
    if (!advanced) break
    if (run.lesson.steps[run.stepIndex]?.read && !skipRead) break
  }
}
