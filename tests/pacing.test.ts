import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  KEEP_VULNERABILITY_START,
  STRUCTURE_DAMAGE_END,
  STRUCTURE_DAMAGE_START,
  TICK_RATE,
  TURRET_KILL_REWARD,
  UNIT,
  keepVulnerability,
  KEEP_VULNERABILITY_FLOOR,
  turretInvestedCost,
  unitCost,
  unitStructureDamage,
} from '../src/game/catalog.js'
import { stepCombat } from '../src/game/combat.js'
import { createGame } from '../src/game/sim.js'
import type { GameState, Side, Unit, UnitKind } from '../src/game/types.js'

const MINUTE = 60 * TICK_RATE

function closeTo(actual: number, expected: number, epsilon = .011) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
}

function addUnit(state: GameState, side: Side, kind: UnitKind, x: number, overrides: Partial<Unit> = {}) {
  const hp = UNIT[kind].hp
  const unit: Unit = {
    id: state.nextId++, side, kind, wave: 1, x, z: 0, hp, maxHp: hp,
    nextAttack: state.tick, slowUntil: 0, stance: 'march', ...overrides,
  }
  state.units.push(unit)
  return unit
}

function silenceTurrets(state: GameState) {
  for (const turrets of state.turrets) for (const turret of turrets) turret.nextAttack = 9999
}

test('structure damage and keep vulnerability ramp smoothly instead of stepping at phase changes', () => {
  assert.equal(unitStructureDamage(0), STRUCTURE_DAMAGE_START)
  closeTo(unitStructureDamage(6 * MINUTE), STRUCTURE_DAMAGE_START)
  closeTo(unitStructureDamage(12 * MINUTE), STRUCTURE_DAMAGE_END)
  assert.equal(keepVulnerability(0), KEEP_VULNERABILITY_FLOOR)
  closeTo(keepVulnerability(8 * MINUTE), KEEP_VULNERABILITY_FLOOR)
  closeTo(keepVulnerability(10 * MINUTE), KEEP_VULNERABILITY_START)
  assert.equal(keepVulnerability(15 * MINUTE), 1)

  for (let minute = 0; minute < 20; minute++) {
    const structureStep = unitStructureDamage((minute + 1) * MINUTE) - unitStructureDamage(minute * MINUTE)
    assert.ok(structureStep >= -1e-9, `structure damage fell at minute ${minute + 1}`)
    assert.ok(structureStep <= .13, `structure damage jumped ${structureStep.toFixed(4)} at minute ${minute + 1}`)
    const keepStep = keepVulnerability((minute + 1) * MINUTE) - keepVulnerability(minute * MINUTE)
    assert.ok(keepStep >= -1e-9, `keep vulnerability fell at minute ${minute + 1}`)
    assert.ok(keepStep <= .16, `keep vulnerability jumped ${keepStep.toFixed(4)} at minute ${minute + 1}`)
  }

  assert.ok(keepVulnerability(9 * MINUTE) < .22, 'the early Keep should not be rushable before ten minutes')
})

test('destroying a turret pays about half of its invested cost', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const turret = state.turrets[1][0]
  turret.hp = .5
  addUnit(state, 0, 'sapper', 15.4)

  stepCombat(state)

  assert.equal(turret.destroyedAt, 1)
  assert.equal(state.players[0].stats.turretKills, 1)
  assert.equal(state.players[0].gold, 300 + Math.ceil(turretInvestedCost('arrow', 1) * TURRET_KILL_REWARD))
})

test('an upgraded turret pays a larger reward based on its total invested cost', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const turret = state.turrets[1][0]
  turret.tier = 2
  turret.hp = .5
  addUnit(state, 0, 'sapper', 15.4)

  stepCombat(state)

  assert.ok(turretInvestedCost('arrow', 2) > turretInvestedCost('arrow', 1))
  assert.equal(state.players[0].gold, 300 + Math.ceil(turretInvestedCost('arrow', 2) * TURRET_KILL_REWARD))
})

test('the comeback bounty still multiplies the larger turret reward', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  for (const turret of state.turrets[0].slice(0, 2)) {
    turret.hp = 0
    turret.destroyedAt = 1
  }
  const turret = state.turrets[1][0]
  turret.hp = .5
  addUnit(state, 0, 'sapper', 15.4)

  stepCombat(state)

  assert.equal(state.players[0].gold, 300 + Math.ceil(turretInvestedCost('arrow', 1) * TURRET_KILL_REWARD * 1.25))
})

test('siege doctrine makes sappers cheaper and stronger against structures at Keep II', () => {
  assert.equal(unitCost('sapper', null), 21)
  assert.equal(unitCost('sapper', 'siege'), 16)

  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  state.players[0].doctrine = 'siege'
  addUnit(state, 0, 'sapper', 15.4)
  const turret = state.turrets[1][0]

  stepCombat(state)

  closeTo(turret.hp, turret.maxHp - UNIT.sapper.damage * 1.25 * 1.2)
})
