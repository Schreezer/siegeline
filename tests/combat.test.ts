import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OVERTIME_SPEED_BOOST, TICK_RATE, UNIT } from '../src/game/catalog.js'
import { stepCombat } from '../src/game/combat.js'
import { applyCommand, createGame } from '../src/game/sim.js'
import type { GameState, Side, Unit, UnitKind } from '../src/game/types.js'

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

function closeTo(actual: number, expected: number, epsilon = .011) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
}

test('mirrored lethal attacks resolve simultaneously and credit both sides', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  addUnit(state, 0, 'footman', -.5, { hp: 10 })
  addUnit(state, 1, 'footman', .5, { hp: 10 })

  stepCombat(state)

  assert.equal(state.units.length, 0)
  assert.equal(state.players[0].stats.kills, 1)
  assert.equal(state.players[1].stats.kills, 1)
  assert.equal(state.players[0].gold, 303)
  assert.equal(state.players[1].gold, 303)
})

test('hold formations stop at midfield and recalled formations walk to their gate', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const held = addUnit(state, 0, 'footman', -5, { stance: 'hold', z: 1.3 })
  stepCombat(state)
  closeTo(held.x, -4.675)
  held.x = -.1
  stepCombat(state)
  assert.equal(held.x, 0)
  assert.equal(held.z, 1.3)

  const recalledState = createGame()
  recalledState.tick = 1
  silenceTurrets(recalledState)
  const recalled = addUnit(recalledState, 1, 'footman', 20, { stance: 'recalled' })
  stepCombat(recalledState)
  closeTo(recalled.x, 20.325)
})

test('cavalry preferentially strikes ranged enemies with a counter bonus', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  addUnit(state, 0, 'cavalry', 0)
  const footman = addUnit(state, 1, 'footman', 1.2)
  const archer = addUnit(state, 1, 'archer', 1.7)

  stepCombat(state)

  assert.equal(footman.hp, footman.maxHp)
  closeTo(archer.hp, archer.maxHp - UNIT.cavalry.damage * 1.4)
})

test('mage attacks splash nearby enemies around the primary target', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  addUnit(state, 0, 'mage', 0)
  const primary = addUnit(state, 1, 'footman', 5)
  const splash = addUnit(state, 1, 'footman', 6.4)

  stepCombat(state)

  closeTo(primary.hp, primary.maxHp - UNIT.mage.damage)
  closeTo(splash.hp, splash.maxHp - UNIT.mage.damage * .55)
})

test('healer restores the most injured allied unit in range', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const healer = addUnit(state, 0, 'healer', 1)
  const ally = addUnit(state, 0, 'footman', 0, { hp: 50, stance: 'hold' })

  stepCombat(state)

  assert.equal(ally.hp, 50 + UNIT.healer.damage)
  assert.equal(healer.nextAttack, state.tick + UNIT.healer.interval)
})

test('sapper bypasses ordinary troops, damages a structure, and is consumed by the blast', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  addUnit(state, 0, 'sapper', 15.4)
  const defender = addUnit(state, 1, 'footman', 15.7)
  const turret = state.turrets[1][0]

  stepCombat(state)

  assert.equal(defender.hp, defender.maxHp)
  closeTo(turret.hp, turret.maxHp - UNIT.sapper.damage * 1.25)
  assert.equal(state.units.some(unit => unit.kind === 'sapper'), false)
  assert.ok(state.events.some(event => event.kind === 'impact'))
})

test('ram is structure-only, survives its attack, and hits harder than ordinary troops', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  addUnit(state, 0, 'ram', 15)
  const defender = addUnit(state, 1, 'footman', 15.5)
  const turret = state.turrets[1][0]

  stepCombat(state)

  assert.equal(defender.hp, defender.maxHp)
  closeTo(turret.hp, turret.maxHp - UNIT.ram.damage * 1.25)
  assert.equal(state.units.some(unit => unit.kind === 'ram'), true)
})

test('the endgame speed boost persists into sudden death', () => {
  const state = createGame()
  state.tick = 1
  state.phase = 'sudden'
  silenceTurrets(state)
  const unit = addUnit(state, 0, 'footman', -5)

  stepCombat(state)

  closeTo(unit.x, -5 + UNIT.footman.speed * (1 + OVERTIME_SPEED_BOOST) / 10)
})

test('a sapper that sacrifices itself on a structure awards no kill or bounty', () => {
  const state = createGame()
  state.tick = 1
  addUnit(state, 0, 'sapper', 15.4)
  const turret = state.turrets[1][0]

  stepCombat(state)

  assert.equal(state.units.some(unit => unit.kind === 'sapper'), false)
  assert.ok(turret.hp < turret.maxHp)
  assert.equal(state.players[1].stats.kills, 0)
  assert.equal(state.players[1].gold, 300)
})

test('sappers and rams halt at an enemy melee frontline instead of walking through it', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const sapper = addUnit(state, 0, 'sapper', 9.8)
  const ram = addUnit(state, 0, 'ram', 9.8, { z: 1.3 })
  const blocker = addUnit(state, 1, 'footman', 11.4, { stance: 'hold' })

  stepCombat(state)

  closeTo(sapper.x, 9.9)
  closeTo(ram.x, 9.9)
  assert.equal(blocker.hp, blocker.maxHp)
})

test('only melee frontline soft-blocks siege units', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const sapper = addUnit(state, 0, 'sapper', 10)
  addUnit(state, 1, 'archer', 11.4)

  stepCombat(state)

  closeTo(sapper.x, 10 + UNIT.sapper.speed / 10)
})

test('arrow turrets prefer shieldbearers over closer fragile targets', () => {
  const state = createGame()
  state.tick = 1
  const shield = addUnit(state, 1, 'shieldbearer', -8)
  const archer = addUnit(state, 1, 'archer', -9)

  stepCombat(state)

  closeTo(shield.hp, shield.maxHp - 22 * .75)
  assert.equal(archer.hp, archer.maxHp)
})

test('frost turret slow reduces movement on the following tick', () => {
  const state = createGame()
  state.tick = 1
  state.turrets[0][0].kind = 'frost'
  const unit = addUnit(state, 1, 'footman', -8)

  stepCombat(state)
  assert.ok(unit.slowUntil > state.tick)
  const before = unit.x
  state.tick = 2
  stepCombat(state)

  closeTo(before - unit.x, UNIT.footman.speed * .58 / 10)
})

test('bombard resolves at its marked position, awards the kill, and expires', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const target = addUnit(state, 1, 'archer', 0)
  state.effects.push({ side: 0, ability: 'bombard', until: 1, x: 0 })

  stepCombat(state)

  assert.equal(state.units.includes(target), false)
  assert.equal(state.players[0].stats.kills, 1)
  assert.equal(state.players[0].gold, 303)
  assert.equal(state.effects.length, 0)
  assert.ok(state.events.some(event => event.kind === 'impact' && event.x === 0))
})

test('destroying the keep ends the battle with a victory event', () => {
  const state = createGame()
  state.tick = 16 * 60 * TICK_RATE
  silenceTurrets(state)
  state.keeps[1].hp = .5
  addUnit(state, 0, 'footman', 63.5)

  stepCombat(state)

  assert.equal(state.keeps[1].hp, 0)
  assert.equal(state.winner, 0)
  assert.ok(state.events.some(event => event.kind === 'victory' && event.side === 0))
})

test('a sapper can break a shield formation but is spent in the charge', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const sapper = addUnit(state, 0, 'sapper', 0)
  const shield = addUnit(state, 1, 'shieldbearer', 1)
  stepCombat(state)
  assert.equal(shield.hp, shield.maxHp - 124)
  assert.ok(!state.units.includes(sapper))
})

test('the losing side earns the comeback bounty when two towers behind', () => {
  const state = createGame()
  state.tick = 90
  silenceTurrets(state)
  for (const turret of state.turrets[0].slice(0, 2)) {
    turret.hp = 0
    turret.destroyedAt = 1
  }
  addUnit(state, 0, 'archer', 0)
  addUnit(state, 1, 'footman', 1, { hp: 3 })
  stepCombat(state)
  assert.equal(state.players[0].gold, 304)
})

test('rally increases movement and shortens attack cooldowns while active', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const attacker = addUnit(state, 0, 'footman', -5)
  const reserve = addUnit(state, 0, 'footman', -20, { wave: 2 })
  assert.ok(applyCommand(state, 0, { type: 'ability', ability: 'rally' }).ok)
  stepCombat(state)
  closeTo(attacker.x, -5 + UNIT.footman.speed * 1.3 / 10)
  closeTo(reserve.x, -20 + UNIT.footman.speed / 10)

  const duel = createGame()
  duel.tick = 1
  silenceTurrets(duel)
  const rallied = addUnit(duel, 0, 'footman', -.5)
  addUnit(duel, 1, 'footman', .5)
  assert.ok(applyCommand(duel, 0, { type: 'ability', ability: 'rally' }).ok)
  stepCombat(duel)
  assert.equal(rallied.nextAttack, duel.tick + 8)
})

test('attack and turret strikes expose deterministic render markers', () => {
  const state = createGame()
  state.tick = 1
  const shield = addUnit(state, 1, 'shieldbearer', -8)
  stepCombat(state)
  const turret = state.turrets[0][0]
  assert.equal(turret.strike?.tick, state.tick)
  closeTo(turret.strike?.x ?? 0, shield.x)
  assert.equal(turret.strike?.z, shield.z)
})

test('higher turret tiers gain range and damage', () => {
  const state = createGame()
  state.tick = 1
  const turret = state.turrets[0][0]
  turret.tier = 2
  const target = addUnit(state, 1, 'archer', -6)

  stepCombat(state)

  closeTo(target.hp, target.maxHp - 22 * 1.22)
})

test('mortar turrets splash clustered enemies', () => {
  const state = createGame()
  state.tick = 1
  state.turrets[0][0].nextAttack = 9999
  state.turrets[0][2].nextAttack = 9999
  const first = addUnit(state, 1, 'footman', -25)
  const second = addUnit(state, 1, 'footman', -26.4)

  stepCombat(state)

  const damaged = [first.hp, second.hp].sort((a, b) => a - b)
  closeTo(damaged[0], first.maxHp - 30)
  closeTo(damaged[1], first.maxHp - 18)
})

test('bombard also damages enemy structures in its impact radius', () => {
  const state = createGame()
  state.tick = 1
  silenceTurrets(state)
  const turret = state.turrets[1][0]
  state.effects.push({ side: 0, ability: 'bombard', until: 1, x: turret.x })

  stepCombat(state)

  closeTo(turret.hp, turret.maxHp - 170)
  assert.equal(state.effects.length, 0)
})

test('expired repair effects are cleared with other resolved combat effects', () => {
  const state = createGame()
  state.tick = 10
  state.effects.push({ side: 0, ability: 'repair', until: 10, slot: 0 })

  stepCombat(state)

  assert.equal(state.effects.length, 0)
})
