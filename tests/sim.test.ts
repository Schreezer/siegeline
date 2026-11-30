import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FIRST_WAVE_AT, SUDDEN_AT, TICK_RATE, UNIT } from '../src/game/catalog.js'
import { applyCommand, createGame, stepGame } from '../src/game/sim.js'
import type { GameState, Unit } from '../src/game/types.js'

function advance(state: GameState, until: number) {
  while (state.tick < until && state.winner === null) stepGame(state)
}
function holding(state: GameState, wave: number): Unit {
  return { id: state.nextId++, side: 0, kind: 'footman', wave, x: 0, z: 0, hp: UNIT.footman.hp, maxHp: UNIT.footman.hp, nextAttack: 0, slowUntil: 0, stance: 'hold' }
}

test('a replay of accepted changes produces the same fixed-tick state', () => {
  function run() {
    const state = createGame()
    applyCommand(state, 0, { type: 'composition', composition: { archer: 4, shieldbearer: 1 } })
    advance(state, FIRST_WAVE_AT)
    applyCommand(state, 0, { type: 'purchase', purchase: { kind: 'upgrade', upgrade: 'mine' } })
    advance(state, 2500)
    return state
  }
  assert.deepEqual(run(), run())
})
test('standing orders apply starting at deployment and can be undone across a boundary', () => {
  const state = createGame()
  const before = { ...state.players[0].composition }
  const order = { composition: { archer: 4, shieldbearer: 1 }, posture: 'hold' }
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: order }).ok)
  assert.deepEqual(state.players[0].composition, before)
  advance(state, FIRST_WAVE_AT - 1)
  assert.equal(state.units.length, 0)
  stepGame(state)
  assert.deepEqual(state.players[0].composition, order.composition)
  assert.equal(state.units.filter(unit => unit.side === 0 && unit.kind === 'archer').length, 4)
  assert.ok(state.units.filter(unit => unit.side === 0).every(unit => unit.stance === 'hold'))
  assert.ok(applyCommand(state, 0, { type: 'undo' }).ok)
  assert.deepEqual(state.players[0].composition, before)
  assert.equal(state.players[0].posture, 'march')
})
test('malformed commands and locked or over-cap compositions leave state intact', () => {
  const state = createGame()
  const before = structuredClone(state)
  for (const command of [
    { type: 'composition', composition: { archers: 3 } },
    { type: 'composition', composition: { ram: 1 } },
    { type: 'composition', composition: { shieldbearer: 4 } },
    { type: 'ability', ability: 'bombard', x: Infinity },
    { type: 'orders', orders: { conditions: [{ unit: 'mage', atLeast: 0, composition: { footman: 2 } }] } },
  ]) assert.equal(applyCommand(state, 0, command).ok, false)
  assert.deepEqual(state, before)
})
test('midfield stacks reduce passive income and release the whole stack', () => {
  const state = createGame()
  state.units.push(holding(state, 1), holding(state, 2))
  advance(state, TICK_RATE)
  assert.ok(Math.abs(state.players[0].gold - 306.4) < 1e-6)
  assert.ok(applyCommand(state, 0, { type: 'release' }).ok)
  assert.ok(state.units.every(unit => unit.stance === 'march'))
  advance(state, 2 * TICK_RATE)
  assert.ok(Math.abs(state.players[0].gold - 314.4) < 1e-6)
})
test('turret swaps complete after the refit and rebuilds require a safe cooldown', () => {
  const state = createGame()
  const turret = state.turrets[0][0]
  assert.ok(applyCommand(state, 0, { type: 'purchase', purchase: { kind: 'swap', slot: 0, turret: 'frost' } }).ok)
  advance(state, 15 * TICK_RATE - 1)
  assert.equal(turret.kind, 'arrow')
  stepGame(state)
  assert.equal(turret.kind, 'frost')
  turret.hp = 0
  turret.destroyedAt = state.tick
  const rebuild = { type: 'purchase', purchase: { kind: 'rebuild', slot: 0 } }
  assert.equal(applyCommand(state, 0, rebuild).ok, false)
  state.tick += 45 * TICK_RATE
  state.units = [{ ...holding(state, 1), side: 1, x: turret.x }]
  assert.equal(applyCommand(state, 0, rebuild).ok, false)
  state.units = []
  assert.ok(applyCommand(state, 0, rebuild).ok)
  turret.hp = 0
  turret.destroyedAt = state.tick - 50 * TICK_RATE
  state.tick = SUDDEN_AT - 1
  stepGame(state)
  assert.equal(applyCommand(state, 0, rebuild).ok, false)
})
