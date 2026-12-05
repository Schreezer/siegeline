import assert from 'node:assert/strict'
import { test } from 'node:test'
import { treasuryState } from '../src/client/treasury.js'

test('treasury folds income, wave cost and upkeep into one line', () => {
  const treasury = treasuryState({ income: 8.46, waveCost: 84, heldWaves: 1, gold: 300 })
  assert.equal(treasury.summary, '+8.5/s · wave 84g · upkeep −10%')
  assert.equal(treasury.shortfall, 0)
  assert.equal(treasury.warning, null)
})

test('treasury drops upkeep when nothing is holding', () => {
  const treasury = treasuryState({ income: 9, waveCost: 84, heldWaves: 0, gold: 300 })
  assert.equal(treasury.summary, '+9/s · wave 84g')
  assert.equal(treasury.upkeep, null)
})

test('treasury warns in gold shortfalls the sim actually applies', () => {
  const treasury = treasuryState({ income: 9, waveCost: 84, heldWaves: 0, gold: 50 })
  assert.equal(treasury.shortfall, 34)
  assert.equal(treasury.warning, 'Short 34g · the next wave deploys partly empty')
})

test('treasury counts fractional income and gold against the wave', () => {
  const treasury = treasuryState({ income: 7.02, waveCost: 59.4, heldWaves: 2, gold: 59.5 })
  assert.equal(treasury.summary, '+7/s · wave 59g · upkeep −20%')
  assert.equal(treasury.shortfall, 0)
})
