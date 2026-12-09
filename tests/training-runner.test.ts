import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advanceStep } from '../src/client/training-runner.js'
import type { LessonContext, LessonStep } from '../src/game/training.js'
import type { Command, GameState } from '../src/game/types.js'

const state = { tick: 120 } as GameState
const ctx: LessonContext = { commands: [], stepCommands: [], lessonStartTick: 0, stepStartTick: 100 }

const step = (overrides: Partial<LessonStep>): LessonStep => ({ id: 'step', objective: 'Do the thing', coach: 'Because.', ...overrides })

test('a read step waits for the player instead of auto-advancing', () => {
  const steps = [step({ read: true, done: () => true })]
  assert.equal(advanceStep(steps, 0, state, ctx), 0)
})

test('a step without a done predicate cannot auto-advance', () => {
  assert.equal(advanceStep([step({})], 0, state, ctx), 0)
})

test('an unfinished step stays current', () => {
  assert.equal(advanceStep([step({ done: () => false })], 0, state, ctx), 0)
})

test('a finished step moves the cursor forward', () => {
  const steps = [step({ done: () => true }), step({ id: 'next' })]
  assert.equal(advanceStep(steps, 0, state, ctx), 1)
})

test('a finished last step moves past the list', () => {
  const steps = [step({ done: () => true })]
  assert.equal(advanceStep(steps, 0, state, ctx), 1)
})

test('an empty or finished cursor stays put', () => {
  assert.equal(advanceStep([], 0, state, ctx), 0)
  assert.equal(advanceStep([step({})], 4, state, ctx), 4)
})

test('the runner passes the live state and step context to done()', () => {
  const commands: Command[] = [{ type: 'composition', composition: { footman: 1 } }]
  const live: LessonContext = { ...ctx, commands, stepCommands: commands }
  let seen: LessonContext | undefined
  const steps = [step({
    done: (matchState, stepCtx) => {
      seen = stepCtx
      return matchState.tick === 120 && stepCtx.commands.length === 1
    },
  })]
  assert.equal(advanceStep(steps, 0, state, live), 1)
  assert.equal(seen, live)
})
