import assert from 'node:assert/strict'
import { test } from 'node:test'
import { busyMessage, takeBudget, type BudgetStore } from '../src/server/budget.js'
import { hitWindow, RATE_LIMITS } from '../src/server/client-messages.js'

test('a per-room budget allows its limit, reports the retry time, and resets after the window', () => {
  const store: BudgetStore = {}
  const now = 1_000
  for (let index = 0; index < 20; index++) assert.equal(takeBudget(store, 'general', 20, now).allowed, true)
  const denied = takeBudget(store, 'general', 20, now)
  assert.equal(denied.allowed, false)
  assert.equal(denied.retryAfterMs, 60_000)
  assert.equal(takeBudget(store, 'general', 20, now + 59_999).allowed, false)
  assert.equal(takeBudget(store, 'general', 20, now + 60_000).allowed, true)
})

test('rival and player budgets use separate keys', () => {
  const store: BudgetStore = {}
  for (let index = 0; index < 20; index++) takeBudget(store, 'general', 20, 0)
  assert.equal(takeBudget(store, 'general', 20, 0).allowed, false)
  assert.equal(takeBudget(store, 'rival', 10, 0).allowed, true)
  assert.equal(takeBudget(store, 'voice', 15, 0).allowed, true)
})

test('budget errors read as a friendly wait message', () => {
  assert.equal(busyMessage('general', 3_400), 'General is busy, try again in 4s.')
  assert.equal(busyMessage('voice', 0), 'Voice is busy, try again in 1s.')
})

test('the message cap stays above a sustained 15 move-per-second stream', () => {
  const sustained = RATE_LIMITS.moves.limit * RATE_LIMITS.messages.windowMs / RATE_LIMITS.moves.windowMs
  assert.ok(RATE_LIMITS.messages.limit > sustained)
  const messages: number[] = []
  const moves: number[] = []
  for (let step = 0; step < 75; step++) {
    const now = Math.round(step * RATE_LIMITS.moves.windowMs / RATE_LIMITS.moves.limit)
    assert.equal(hitWindow(moves, RATE_LIMITS.moves.limit, RATE_LIMITS.moves.windowMs, now), true)
    assert.equal(hitWindow(messages, RATE_LIMITS.messages.limit, RATE_LIMITS.messages.windowMs, now), true)
  }
})

test('excess moves are dropped without tripping the message cap', () => {
  const messages: number[] = []
  const moves: number[] = []
  let dropped = 0
  for (let step = 0; step < 60; step++) {
    const now = step * 10
    if (!hitWindow(moves, RATE_LIMITS.moves.limit, RATE_LIMITS.moves.windowMs, now)) dropped++
    assert.equal(hitWindow(messages, RATE_LIMITS.messages.limit, RATE_LIMITS.messages.windowMs, now), true)
  }
  assert.ok(dropped > 0)
})
