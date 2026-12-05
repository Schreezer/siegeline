import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { mergeOrders, previewOrders, pushUndo, UNDO_DEPTH } from '../src/game/orders.js'
import { applyCommand, createGame, stepGame } from '../src/game/sim.js'
import type { Condition, StandingOrders } from '../src/game/types.js'

const mageRule: Condition = { unit: 'mage', atLeast: 3, composition: { cavalry: 2 } }
const archerRule: Condition = { unit: 'archer', atLeast: 5, composition: { shieldbearer: 3 } }
const base: StandingOrders = {
  composition: { archer: 4, shieldbearer: 1 },
  posture: 'hold',
  releaseAt: 2,
  buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }],
  conditions: [mageRule],
  rebuild: [0],
}

test('a new order replaces only the fields it names', () => {
  assert.deepEqual(mergeOrders(base, { posture: 'march' }), { ...base, posture: 'march' })
  assert.deepEqual(mergeOrders(base, { composition: { footman: 3 } }), { ...base, composition: { footman: 3 } })
  assert.deepEqual(mergeOrders(base, { releaseAt: 4 }), { ...base, releaseAt: 4 })
  assert.deepEqual(mergeOrders(base, { buyQueue: [{ kind: 'upgrade', upgrade: 'weapons' }] }), {
    ...base, buyQueue: [{ kind: 'upgrade', upgrade: 'weapons' }],
  })
  assert.deepEqual(mergeOrders(base, { rebuild: [2] }), { ...base, rebuild: [2] })
})

test('rules append and deduplicate instead of wiping the standing list', () => {
  assert.deepEqual(mergeOrders(base, { conditions: [archerRule] }).conditions, [mageRule, archerRule])
  assert.deepEqual(mergeOrders(base, { conditions: [mageRule, archerRule, archerRule] }).conditions, [mageRule, archerRule])
  const four = [mageRule, archerRule, { unit: 'footman', atLeast: 4, composition: { archer: 3 } } as Condition, { unit: 'sapper', atLeast: 2, composition: { archer: 2 } } as Condition]
  const merged = mergeOrders({ conditions: four }, { conditions: [{ unit: 'ram', atLeast: 1, composition: { sapper: 2 } }] })
  assert.equal(merged.conditions?.length, 4)
  assert.equal(merged.conditions?.at(-1)?.unit, 'ram')
})

test('empty lists and explicit clears drop standing fields', () => {
  assert.equal(mergeOrders(base, { buyQueue: [] }).buyQueue?.length, 0)
  assert.equal(mergeOrders(base, { conditions: [] }).conditions, undefined)
  assert.equal(mergeOrders(base, { rebuild: [] }).rebuild?.length, 0)
  const cleared = mergeOrders(base, { posture: 'march' }, { clear: ['buyQueue', 'conditions', 'rebuild', 'releaseAt'] })
  assert.deepEqual(cleared, { composition: base.composition, posture: 'march' })
  const all = mergeOrders(base, { composition: { archer: 2 } }, { clear: ['composition', 'posture', 'releaseAt', 'buyQueue', 'conditions', 'rebuild'] })
  assert.deepEqual(all, { composition: { archer: 2 } })
})

test('replaceConditions swaps the rule list instead of appending', () => {
  assert.deepEqual(mergeOrders(base, { conditions: [archerRule] }, { replaceConditions: true }).conditions, [archerRule])
})

test('orders merge across multiple issues and undo walks the stack back', () => {
  const state = createGame()
  const player = state.players[0]
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] } }).ok)
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { posture: 'hold', releaseAt: 2 } }).ok)
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { conditions: [archerRule] } }).ok)
  assert.deepEqual(player.pendingOrders, {
    buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }], posture: 'hold', releaseAt: 2, conditions: [archerRule],
  })
  assert.ok(applyCommand(state, 0, { type: 'undo' }).ok)
  assert.deepEqual(player.pendingOrders, { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }], posture: 'hold', releaseAt: 2 })
  assert.ok(applyCommand(state, 0, { type: 'undo' }).ok)
  assert.deepEqual(player.pendingOrders, { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] })
  assert.ok(applyCommand(state, 0, { type: 'undo' }).ok)
  assert.equal(player.pendingOrders, null)
  assert.equal(applyCommand(state, 0, { type: 'undo' }).ok, false)
})

test('the undo stack keeps the last five orders', () => {
  const state = createGame()
  const player = state.players[0]
  for (let index = 0; index < UNDO_DEPTH + 1; index++) {
    assert.ok(applyCommand(state, 0, { type: 'orders', orders: { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] } }).ok)
  }
  assert.equal(player.undoStack.length, UNDO_DEPTH)
  for (let index = 0; index < UNDO_DEPTH; index++) assert.ok(applyCommand(state, 0, { type: 'undo' }).ok)
  assert.equal(applyCommand(state, 0, { type: 'undo' }).ok, false)
  assert.deepEqual(player.pendingOrders, { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] })
})

test('explicit clears flow through the command boundary', () => {
  const state = createGame()
  const player = state.players[0]
  assert.ok(applyCommand(state, 0, {
    type: 'orders',
    orders: { posture: 'hold', releaseAt: 2, buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }], conditions: [archerRule], rebuild: [0] },
  }).ok)
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { buyQueue: [], conditions: [], rebuild: [] } }).ok)
  assert.deepEqual(player.pendingOrders, { posture: 'hold', releaseAt: 2, buyQueue: [], rebuild: [] })
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { posture: 'march' }, clear: ['releaseAt', 'buyQueue', 'conditions', 'rebuild'] }).ok)
  assert.deepEqual(player.pendingOrders, { posture: 'march' })
})

test('the order module stays deterministic', async () => {
  const source = await readFile(new URL('../src/game/orders.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /Math\.random|Date\.now/)
})

test('pushUndo caps the stack without mutating the input', () => {
  const snapshot = { orders: {}, pendingOrders: null, composition: {}, posture: 'march' as const }
  const stack = Array.from({ length: UNDO_DEPTH }, () => snapshot)
  const next = pushUndo(stack, { ...snapshot, posture: 'hold' })
  assert.equal(stack.length, UNDO_DEPTH)
  assert.equal(next.length, UNDO_DEPTH)
  assert.equal(next.at(-1)?.posture, 'hold')
})

test('a queued order does not revert a manual draft change made after the last wave', () => {
  const state = createGame()
  const player = state.players[0]
  player.gold = 3000
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { composition: { footman: 4, archer: 2 } } }).ok)
  while (state.wave < 1) stepGame(state)
  assert.ok(applyCommand(state, 0, { type: 'composition', composition: { archer: 5 } }).ok)
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] } }).ok)
  const wave = state.wave
  while (state.wave === wave) stepGame(state)
  assert.deepEqual(player.composition, { archer: 5 })
})

test('a queued order does not re-buy upgrades the live queue already bought', () => {
  const state = createGame()
  const player = state.players[0]
  player.gold = 3000
  const queue = [{ kind: 'upgrade', upgrade: 'mine' }, { kind: 'upgrade', upgrade: 'mine' }, { kind: 'upgrade', upgrade: 'weapons' }] as const
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { buyQueue: [...queue] } }).ok)
  while (state.wave < 1) stepGame(state)
  stepGame(state)
  assert.equal(player.mine, 1)
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { posture: 'hold' } }).ok)
  const wave = state.wave
  while (state.wave === wave) stepGame(state)
  for (let tick = 0; tick < 50; tick++) stepGame(state)
  assert.equal(player.mine, 2)
  assert.equal(player.weapons, 1)
})

test('previewOrders shows the plan as it will stand after the next deployment', () => {
  const state = createGame()
  const player = state.players[0]
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { posture: 'hold', buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] } }).ok)
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { releaseAt: 2 } }).ok)
  assert.deepEqual(previewOrders(player), { posture: 'hold', releaseAt: 2, buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] })
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: {}, clear: ['buyQueue'] }).ok)
  assert.equal(previewOrders(player).buyQueue, undefined)
})
