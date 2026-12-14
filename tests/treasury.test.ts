import assert from 'node:assert/strict'
import { test } from 'node:test'
import { goldNudge, treasuryState } from '../src/client/treasury.js'

test('treasury folds income, wave cost and upkeep into one line', () => {
  const treasury = treasuryState({ income: 8.46, waveCost: 84, heldWaves: 1, gold: 300 })
  assert.equal(treasury.summary, '+8.5/s · wave 84g · 1 held · income −10%')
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
  assert.equal(treasury.summary, '+7/s · wave 59g · 2 held · income −20%')
  assert.equal(treasury.shortfall, 0)
})

test('goldNudge points at empty slots or the Keep only when gold is piling up', () => {
  const base = { gold: 2000, waveCost: 113, usedSlots: 6, capacity: 12, unitCost: 14, keepCost: 660 }
  assert.equal(goldNudge(base), '6 of 12 slots empty — add units or press Suggested wave')
  assert.equal(goldNudge({ ...base, usedSlots: 12 }), 'Gold is piling up — upgrade your Keep for more wave slots')
  assert.equal(goldNudge({ ...base, usedSlots: 12, keepCost: null, forgeCost: 170 }), 'Gold is piling up — buy Weapons or Armor in the Keep tab')
  assert.equal(goldNudge({ ...base, usedSlots: 12, keepCost: 3000, forgeCost: 170 }), 'Gold is piling up — buy Weapons or Armor in the Keep tab')
  assert.equal(goldNudge({ ...base, usedSlots: 12, keepCost: null, forgeCost: null }), 'Gold is piling up — upgrade turrets in Defenses, or hold waves and release them together')
  assert.equal(goldNudge({ ...base, gold: 600, usedSlots: 12, keepCost: null, forgeCost: null }), null)
  assert.equal(goldNudge({ ...base, usedSlots: 12, keepCost: 3000 }), null)
  assert.equal(goldNudge({ ...base, gold: 300 }), null)
  assert.equal(goldNudge({ ...base, gold: 200, waveCost: 80 }), null)
  assert.equal(goldNudge({ ...base, gold: 500, waveCost: 300 }), null)
})

test('treasury caps upkeep at the real income loss', () => {
  const treasury = treasuryState({ income: 0, waveCost: 113, heldWaves: 30, gold: 300 })
  assert.equal(treasury.summary, '+0/s · wave 113g · 30 held · income −100%')
})
