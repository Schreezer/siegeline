import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TICK_RATE, UNIT_KINDS } from '../src/game/catalog.js'
import { LESSONS, createLessonGame, lessonById } from '../src/game/training.js'
import { advanceLesson, createLessonRun, holdEnemyKeep, lessonCommand, lessonSignal, nextStepIndex, stepLesson, type LessonRun } from '../src/game/training-run.js'
import type { Command, Composition, GameState } from '../src/game/types.js'

type Student = (state: GameState, stepId: string) => Command[]

function composition(state: GameState, next: Composition): Command[] {
  const current = state.players[0].composition
  if (UNIT_KINDS.every(kind => (current[kind] ?? 0) === (next[kind] ?? 0))) return []
  return [{ type: 'composition', composition: next }]
}

const upgrade = (state: GameState, kind: 'keep' | 'mine'): Command[] =>
  [{ type: 'purchase', purchase: { kind: 'upgrade', upgrade: kind } }]
const buy = (purchase: Extract<Command, { type: 'purchase' }>['purchase']): Command[] =>
  [{ type: 'purchase', purchase }]
const ability = (kind: 'rally' | 'bombard' | 'repair' | 'recall', extra: { x?: number; slot?: 0 | 1 | 2 } = {}): Command[] =>
  [{ type: 'ability', ability: kind, ...extra }]

// A scripted "good student": for each step it does what the coach card asks for.
const STUDENTS: Record<string, Student> = {
  'first-wave': (state, step) => {
    if (step === 'add-footman') return composition(state, { footman: 2 })
    if (step === 'add-archer') return composition(state, { footman: 2, archer: 1 })
    return []
  },
  'gold-and-keep': (state, step) => {
    if (step === 'upgrade-keep') return upgrade(state, 'keep')
    if (step === 'fill-slots') return composition(state, { footman: 4, archer: 3, shieldbearer: 1 })
    if (step === 'buy-mine') return upgrade(state, 'mine')
    return []
  },
  defenses: (state, step) => {
    if (step === 'rebuild-outer') return buy({ kind: 'rebuild', slot: 0 })
    if (step === 'upgrade-inner') return buy({ kind: 'turret-upgrade', slot: 1 })
    if (step === 'swap-gate') return buy({ kind: 'swap', slot: 2, turret: 'frost' })
    if (step === 'repair-inner') return ability('repair', { slot: 1 })
    return []
  },
  counters: (state, step) => {
    if (step === 'answer-cavalry') return composition(state, { footman: 1, archer: 1, shieldbearer: 2 })
    if (step === 'answer-archers') return composition(state, { footman: 1, archer: 1, shieldbearer: 2, cavalry: 2 })
    if (step === 'answer-clump') return composition(state, { footman: 1, archer: 1, shieldbearer: 2, cavalry: 2, mage: 1 })
    return []
  },
  'hold-and-release': (state, step) => {
    if (step === 'set-hold') return [{ type: 'posture', posture: 'hold' }]
    if (step === 'release') return [{ type: 'release' }]
    if (step === 'break-turret') return [{ type: 'posture', posture: 'march' }]
    return []
  },
  abilities: (_state, step) => {
    if (step === 'rally') return ability('rally')
    if (step === 'bombard') return ability('bombard', { x: 7 })
    if (step === 'recall') return ability('recall')
    if (step === 'repair') return ability('repair', { slot: 1 })
    return []
  },
  heroes: (_state, step) => {
    if (step === 'move') return [{ type: 'hero-move', x: -40, z: 0, sequence: 1 }]
    if (step === 'attack') return [{ type: 'hero-attack', x: -44, z: 0, sequence: 2 }]
    if (step === 'skill') return [{ type: 'hero-skill', skill: 0, x: -44, z: 0 }]
    if (step === 'recall') return [{ type: 'hero-recall' }]
    return []
  },
  'final-exam': (state, step) => {
    if (step === 'upgrade-keep') return upgrade(state, 'keep')
    if (step === 'fill-slots') return composition(state, { footman: 4, archer: 3, shieldbearer: 1 })
    if (step === 'buy-mine') return upgrade(state, 'mine')
    return []
  },
}

const budget = (lessonId: string) => {
  const lesson = lessonById(lessonId)!
  return lesson.minutes * 60 * TICK_RATE
}

// Plays a lesson as a good student. Returns the run and how many ticks it took.
function play(lessonId: string, maxTicks = budget(lessonId)): { run: LessonRun; ticks: number } {
  const run = createLessonRun(lessonById(lessonId)!)
  const student = STUDENTS[lessonId]
  let ticks = 0
  while (!run.complete && run.failed === null && run.state.winner === null && ticks < maxTicks) {
    const step = run.lesson.steps[run.stepIndex]
    if (!step) break
    if (step.read) {
      advanceLesson(run, true)
      continue
    }
    for (const command of student(run.state, step.id)) lessonCommand(run, command)
    if (step.id === 'scout') lessonSignal(run, 'scout')
    stepLesson(run)
    ticks++
  }
  return { run, ticks }
}

function idle(lessonId: string, maxTicks = budget(lessonId)): LessonRun {
  const run = createLessonRun(lessonById(lessonId)!)
  let ticks = 0
  let reads = 0
  while (!run.complete && run.failed === null && run.state.winner === null && ticks < maxTicks) {
    const step = run.lesson.steps[run.stepIndex]
    if (!step) break
    if (step.read) {
      if (reads++ > 12) break
      advanceLesson(run, true)
      continue
    }
    assert.equal(step.done?.(run.state, run.ctx), false, `${lessonId}/${step.id} must not complete on its own`)
    stepLesson(run)
    ticks++
  }
  return run
}

test('lesson ids and step contracts are stable', () => {
  const ids = LESSONS.map(lesson => lesson.id)
  assert.equal(new Set(ids).size, ids.length, 'lesson ids are unique')
  for (const lesson of LESSONS) {
    assert.match(lesson.id, /^[a-z]+(-[a-z]+)*$/)
    assert.ok(lesson.title.length > 0 && lesson.blurb.length > 0)
    assert.ok(lesson.minutes >= 2 && lesson.minutes <= 4, `${lesson.id} should last 2 to 4 minutes`)
    assert.ok(lesson.steps.length >= 3 && lesson.steps.length <= 7, `${lesson.id} has 3 to 7 steps`)
    assert.equal(new Set(lesson.steps.map(step => step.id)).size, lesson.steps.length, `${lesson.id} step ids are unique`)
    for (const step of lesson.steps) {
      assert.match(step.id, /^[a-z]+(-[a-z]+)*$/)
      assert.ok(step.objective.length > 0)
      assert.ok(step.coach.length > 0)
      if (step.anchor !== undefined) assert.ok(step.anchor.trim().length > 0, `${lesson.id}/${step.id} anchor is a selector`)
      if (!step.read) assert.equal(typeof step.done, 'function', `${lesson.id}/${step.id} needs done()`)
      if (step.read) assert.equal(step.done, undefined)
    }
    if (lesson.heroes !== false) assert.equal(lesson.heroes, 'ranger')
  }
  assert.deepEqual(LESSONS.map(lesson => lesson.id), [
    'first-wave', 'gold-and-keep', 'defenses', 'counters', 'hold-and-release', 'abilities', 'heroes', 'final-exam',
  ])
})

for (const lesson of LESSONS) {
  test(`${lesson.id}: a competent student clears every step`, () => {
    const { run, ticks } = play(lesson.id)
    assert.equal(run.failed, null)
    assert.equal(run.complete, true, `finished at step ${run.stepIndex} after ${ticks} ticks (budget ${budget(lesson.id)})`)
    assert.equal(run.stepIndex, lesson.steps.length)
    assert.ok(ticks <= budget(lesson.id), `${lesson.id} took ${ticks} ticks, budget ${budget(lesson.id)}`)
    const last = lesson.steps[lesson.steps.length - 1]
    // Lessons that end on the enemy Keep must actually take it, not just time out.
    if (last.id === 'break-keep' || last.id === 'finish') assert.equal(run.state.winner, 0)
  })

  test(`${lesson.id}: idling cannot complete a step or steal a win`, () => {
    const run = idle(lesson.id)
    const firstActionable = lesson.steps.findIndex(step => !step.read)
    assert.ok(run.stepIndex <= firstActionable, `idle reached step ${run.stepIndex}`)
    assert.notEqual(run.state.winner, 0)
  })
}

test('lessons replay identically from the same inputs', () => {
  for (const lesson of LESSONS) {
    const a = play(lesson.id)
    const b = play(lesson.id)
    assert.equal(a.ticks, b.ticks, `${lesson.id} tick count`)
    assert.equal(JSON.stringify(a.run.state), JSON.stringify(b.run.state), `${lesson.id} final state`)
  }
})

test('nextStepIndex only advances a finished, non-read step', () => {
  const lesson = lessonById('first-wave')!
  const run = createLessonRun(lesson)
  const stepIndex = run.stepIndex
  assert.equal(nextStepIndex(lesson, run.state, run.ctx, stepIndex), stepIndex)
  lessonCommand(run, { type: 'composition', composition: { footman: 2 } })
  advanceLesson(run, true) // skip the welcome card
  const addFootman = run.stepIndex
  lessonCommand(run, { type: 'composition', composition: { footman: 2, archer: 1 } })
  assert.equal(nextStepIndex(lesson, run.state, run.ctx, addFootman), addFootman + 1)
  const read = lesson.steps.findIndex(step => step.read)
  assert.equal(nextStepIndex(lesson, run.state, run.ctx, read), read)
})

test('lessonById finds every lesson and nothing else', () => {
  for (const lesson of LESSONS) assert.equal(lessonById(lesson.id), lesson)
  assert.equal(lessonById('no-such-lesson'), undefined)
})

test('every lesson starts on a fresh 0:00 clock, with staged structures worn down instead', () => {
  for (const lesson of LESSONS) {
    const state = createLessonGame(lesson)
    assert.equal(state.tick, 0, lesson.id)
    assert.equal(state.phase, 'opening', lesson.id)
    for (const keep of state.keeps) assert.ok(keep.hp > 0 && keep.hp <= keep.maxHp, lesson.id)
  }
})

test('the enemy Keep holds on a sliver until the last step is current', () => {
  const lesson = lessonById('first-wave')!
  const state = createLessonGame(lesson)
  state.keeps[1].hp = 0
  state.winner = 0
  state.endReason = 'keep'
  assert.equal(holdEnemyKeep(lesson, state, 1), true)
  assert.equal(state.winner, null)
  assert.ok(state.keeps[1].hp > 0)
  state.keeps[1].hp = 0
  state.winner = 0
  assert.equal(holdEnemyKeep(lesson, state, lesson.steps.length - 1), false)
  assert.equal(state.winner, 0)
})

test('the scout step waits for the Scout button, not the card', () => {
  const run = createLessonRun(lessonById('counters')!)
  while (run.lesson.steps[run.stepIndex]?.id !== 'scout') advanceLesson(run, true)
  for (let tick = 0; tick < 30; tick++) stepLesson(run)
  assert.equal(run.lesson.steps[run.stepIndex].id, 'scout')
  lessonSignal(run, 'scout')
  advanceLesson(run)
  assert.notEqual(run.lesson.steps[run.stepIndex]?.id, 'scout')
})
