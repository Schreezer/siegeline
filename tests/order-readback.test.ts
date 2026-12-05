import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compositionCost, compositionSlots, waveSlots } from '../src/game/catalog.js'
import { readback } from '../src/server/order-readback.js'
import type { StandingOrders } from '../src/game/types.js'

test('the readback states slot use, per-wave cost and the next-wave ETA', () => {
  const orders: StandingOrders = { composition: { archer: 4, shieldbearer: 1 }, posture: 'hold', releaseAt: 2 }
  const line = readback(orders, { keep: 1, doctrine: null, phase: 'opening', secondsUntilWave: 8 })
  assert.match(line, /Next wave in 8s/)
  assert.match(line, new RegExp(`${compositionSlots(orders.composition!)}/${waveSlots(1)} slots`))
  assert.match(line, new RegExp(`${compositionCost(orders.composition!, null, 'opening')}g/wave`))
  assert.match(line, /4 Archer, 1 Shieldbearer/)
  assert.match(line, /hold at midfield/)
  assert.match(line, /release at 2 held formations/)
})

test('the readback names the standing fields a new order replaced or dropped', () => {
  const previous: StandingOrders = {
    composition: { footman: 2, archer: 2 },
    posture: 'hold',
    buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }, { kind: 'upgrade', upgrade: 'weapons' }],
    conditions: [{ unit: 'mage', atLeast: 3, composition: { cavalry: 2 } }],
    rebuild: [0],
  }
  const replaced = readback({
    composition: { archer: 4 },
    buyQueue: [{ kind: 'upgrade', upgrade: 'armor' }],
  }, { keep: 1, previous, secondsUntilWave: 4 })
  assert.match(replaced, /Changed: replaced the draft, replaced the buy queue with 1 step, dropped 1 rule, dropped the rebuild list\./)

  const dropped = readback({ conditions: [] }, { keep: 1, previous, secondsUntilWave: 4 })
  assert.match(dropped, /dropped 1 rule/)
  assert.match(dropped, /clear standing instructions|dropped/)
})

test('a merge that keeps the queue reports no replacement', () => {
  const previous: StandingOrders = { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }], conditions: [{ unit: 'mage', atLeast: 3, composition: { cavalry: 2 } }] }
  const merged: StandingOrders = { ...previous, posture: 'march' }
  const line = readback(merged, { keep: 1, previous, secondsUntilWave: 6 })
  assert.doesNotMatch(line, /Changed:/)
  assert.match(line, /march through midfield/)
})

test('an empty buy queue and rebuild list are called out', () => {
  const line = readback({ buyQueue: [], rebuild: [] }, { keep: 1 })
  assert.match(line, /clear the buy queue/)
  assert.match(line, /clear the rebuild list/)
})
