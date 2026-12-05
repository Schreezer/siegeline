import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ABILITY, FIRST_WAVE_AT, OVERTIME_AT, REBUILD_HEALTH, ENDGAME_BOMBARD_COOLDOWN, TICK_RATE, UNIT } from '../src/game/catalog.js'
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
  assert.ok(Math.abs(state.players[0].gold - 307.92) < 1e-6)
  assert.ok(applyCommand(state, 0, { type: 'release' }).ok)
  assert.ok(state.units.every(unit => unit.stance === 'march'))
  advance(state, 2 * TICK_RATE)
  assert.ok(Math.abs(state.players[0].gold - 316.92) < 1e-6)
})
test('recall only converts held formations and leaves its cooldown untouched when none remain', () => {
  const state = createGame()
  const unit = holding(state, 1)
  state.units.push(unit)
  assert.ok(applyCommand(state, 0, { type: 'ability', ability: 'recall' }).ok)
  assert.equal(unit.stance, 'recalled')
  const cooldown = state.players[0].cooldowns.recall
  assert.equal(cooldown, ABILITY.recall.cooldown)
  state.tick = cooldown
  const second = applyCommand(state, 0, { type: 'ability', ability: 'recall' })
  assert.equal(second.ok, false)
  assert.equal(state.players[0].cooldowns.recall, cooldown)
})
test('rebuild safety counts enemies hidden by fog, not only visible ones', () => {
  const state = createGame()
  const turret = state.turrets[0][0]
  turret.hp = 0
  turret.destroyedAt = 0
  state.tick = 45 * TICK_RATE
  state.units.push({ ...holding(state, 1), side: 1, x: -8 })
  const rebuild = { type: 'purchase', purchase: { kind: 'rebuild', slot: 0 } }
  assert.equal(applyCommand(state, 0, rebuild).ok, false)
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
  assert.equal(turret.hp, turret.maxHp * REBUILD_HEALTH)
  turret.hp = 0
  turret.destroyedAt = state.tick - 50 * TICK_RATE
  state.tick = OVERTIME_AT - 1
  stepGame(state)
  assert.equal(applyCommand(state, 0, rebuild).ok, false)
})

test('overtime accelerates attacks on structures and reduces turret repair', () => {
  function exchange(tick: number) {
    const state = createGame()
    state.tick = tick - 1
    state.nextWaveAt = tick + 10 * TICK_RATE
    stepGame(state)
    const target = state.turrets[1][0]
    const repaired = state.turrets[0][0]
    repaired.hp = repaired.maxHp / 2
    const beforeRepair = repaired.hp
    assert.ok(applyCommand(state, 0, { type: 'ability', ability: 'bombard', x: target.x }).ok)
    assert.ok(applyCommand(state, 0, { type: 'ability', ability: 'repair', slot: 0 }).ok)
    advance(state, tick + 8 * TICK_RATE)
    return {
      cooldown: state.players[0].cooldowns.bombard - tick,
      damage: target.maxHp - target.hp,
      repaired: repaired.hp - beforeRepair,
    }
  }

  const opening = exchange(1)
  const overtime = exchange(OVERTIME_AT)
  assert.equal(opening.cooldown, ABILITY.bombard.cooldown)
  assert.equal(overtime.cooldown, ENDGAME_BOMBARD_COOLDOWN)
  assert.equal(opening.damage, 170)
  assert.equal(overtime.damage, 607.5)
  assert.ok(overtime.repaired < opening.repaired)
})
