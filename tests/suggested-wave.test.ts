import assert from 'node:assert/strict'
import { test } from 'node:test'
import { UNIT, UNIT_KINDS, compositionCost, compositionSlots, waveSlots } from '../src/game/catalog.js'
import { suggestWave, waveBudget, waveLabel } from '../src/client/suggested-wave.js'
import type { Composition, Tier } from '../src/game/types.js'

const base = { doctrine: null, phase: 'opening' as const, gold: 300, income: 9 }

function check(keep: Tier, composition: Composition) {
  assert.ok(compositionSlots(composition) <= waveSlots(keep), `keep ${keep} wave exceeds slots`)
  for (const kind of UNIT_KINDS) {
    if ((composition[kind] ?? 0) > 0) assert.ok(UNIT[kind].tier <= keep, `${kind} is locked at keep ${keep}`)
  }
  assert.ok(compositionSlots(composition) > 0, 'wave should never be empty')
}

test('suggested wave fits the opening keep and income', () => {
  const composition = suggestWave({ ...base, keep: 1 })
  assert.deepEqual(composition, { footman: 2, shieldbearer: 1, archer: 2 })
  assert.equal(compositionSlots(composition), 6)
  assert.equal(compositionCost(composition, null, 'opening'), 84)
  check(1, composition)
})

test('suggested wave scales with keep tiers', () => {
  const two = suggestWave({ ...base, keep: 2 })
  assert.equal(compositionSlots(two), 9)
  assert.equal(compositionCost(two, null, 'opening'), 135)
  check(2, two)

  const three = suggestWave({ ...base, keep: 3 })
  assert.equal(three.ram, 1)
  assert.equal(compositionSlots(three), 12)
  check(3, three)
})

test('suggested wave trims to a thin income', () => {
  const composition = suggestWave({ ...base, keep: 2, income: 4, gold: 0 })
  assert.ok(compositionCost(composition, null, 'opening') <= waveBudget({ income: 4, gold: 0, phase: 'opening' }))
  assert.equal(composition.footman, 2)
  assert.equal(composition.shieldbearer, 1)
  assert.equal(composition.cavalry, undefined)
  check(2, composition)
})

test('suggested wave keeps at least one front-line unit when income collapses', () => {
  const composition = suggestWave({ ...base, keep: 3, income: .4, gold: 0 })
  assert.deepEqual(composition, { footman: 1 })
  check(3, composition)
})

test('suggested wave honours doctrine discounts and overtime costs', () => {
  const swarm = suggestWave({ ...base, keep: 1, doctrine: 'swarm' })
  assert.equal(compositionCost(swarm, 'swarm', 'opening'), 72)
  const overtime = suggestWave({ ...base, keep: 1, phase: 'overtime' })
  assert.ok(compositionCost(overtime, null, 'overtime') < 84)
  assert.equal(waveBudget({ income: 9, gold: 0, phase: 'overtime' }), 90)
  assert.equal(waveBudget({ income: 9, gold: 135, phase: 'opening' }), 135)
  assert.equal(waveBudget({ income: 9, gold: 1000, phase: 'opening' }), 202.5)
})

test('suggested wave is deterministic and labelled', () => {
  const first = suggestWave({ ...base, keep: 2 })
  const second = suggestWave({ ...base, keep: 2 })
  assert.deepEqual(first, second)
  assert.equal(waveLabel(first), '2 Footman · 1 Shieldbearer · 2 Archer · 1 Sapper · 1 Cavalry')
})
