import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBot } from '../src/game/bot.js'
import { UNIT, otherSide } from '../src/game/catalog.js'
import { driveHero } from '../src/game/hero-bot.js'
import { createGame } from '../src/game/sim.js'
import type { GameState, Hero, HeroKind, Side, Unit, UnitKind } from '../src/game/types.js'
import { isCommand } from '../src/game/validate.js'
import { inVision, visibleEnemies, visionFor } from '../src/game/vision.js'

function addUnit(state: GameState, side: Side, kind: UnitKind, x: number, overrides: Partial<Unit> = {}) {
  const hp = UNIT[kind].hp
  const unit: Unit = {
    id: state.nextId++, side, kind, wave: 1, x, z: 0, hp, maxHp: hp,
    nextAttack: state.tick, slowUntil: 0, stance: 'march', ...overrides,
  }
  state.units.push(unit)
  return unit
}

function heroGame(kind: HeroKind, opposing: HeroKind = 'vanguard') {
  return createGame({ heroes: true, heroClasses: [kind, opposing] })
}

function hero(state: GameState, side: Side): Hero {
  const value = state.heroes?.[side]
  assert.ok(value)
  return value
}

function placeHero(state: GameState, side: Side, x: number, z = 0) {
  const value = hero(state, side)
  value.x = x
  value.z = z
  value.destination = { x, z }
  return value
}

function observeField(state: GameState, side: Side) {
  const vision = visionFor(state, side)
  const enemy = otherSide(side)
  const enemyHero = state.heroes?.[enemy]
  return {
    units: visibleEnemies(state, side, vision),
    turrets: state.turrets[enemy].filter(turret => inVision(vision, turret.x)).map(turret => ({ ...turret })),
    keep: inVision(vision, state.keeps[enemy].x) ? { ...state.keeps[enemy] } : undefined,
    hero: enemyHero && enemyHero.hp > 0 && inVision(vision, enemyHero.x, enemyHero.z)
      ? { x: enemyHero.x, z: enemyHero.z, kind: enemyHero.kind, hp: enemyHero.hp, maxHp: enemyHero.maxHp } : undefined,
  }
}

test('AI hero casts a ready skill on an enemy unit in range via driveHero and createBot', () => {
  const state = heroGame('ranger')
  state.tick = 10
  const ranger = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)
  addUnit(state, 1, 'footman', 5, { z: 1.5 })

  driveHero(state, 0, observeField(state, 0), 1)

  assert.deepEqual(ranger.pendingCast, { skill: 0, x: 5, z: 1.5 })
  const command = { type: 'hero-skill', ...ranger.pendingCast }
  assert.equal(isCommand(command), true)
  assert.deepEqual(Object.keys(command).sort(), ['skill', 'type', 'x', 'z'])

  const botState = heroGame('arcanist')
  botState.tick = 12
  const arcanist = placeHero(botState, 0, 0, 0)
  placeHero(botState, 1, 55, 0)
  addUnit(botState, 1, 'archer', 6, { z: -1 })

  const bot = createBot('marshal', 1)
  bot(botState, 0)

  assert.deepEqual(arcanist.pendingCast, { skill: 0, x: 6, z: -1 })
  assert.equal(isCommand({ type: 'hero-skill', ...arcanist.pendingCast }), true)
})

test('AI hero casts on an observed enemy hero and issues a valid isCommand payload', () => {
  const state = heroGame('ranger', 'arcanist')
  state.tick = 10
  const ranger = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 6, 2)

  driveHero(state, 0, observeField(state, 0), 1)

  assert.deepEqual(ranger.pendingCast, { skill: 0, x: 6, z: 2 })
  const command = { type: 'hero-skill', ...ranger.pendingCast }
  assert.equal(isCommand(command), true)
  assert.deepEqual(Object.keys(command).sort(), ['skill', 'type', 'x', 'z'])

  const unit = addUnit(state, 1, 'footman', 4)
  assert.equal(isCommand({ type: 'hero-skill', ...unit, skill: 0 }), false)
})

test('vanguard casts Guardian Oath (skill 2) when injured or near injured allies, including while retreating', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 20
  const vanguard = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)
  vanguard.hp = 200
  addUnit(state, 1, 'footman', 3)
  addUnit(state, 1, 'footman', 4)

  driveHero(state, 0, observeField(state, 0), 1)

  assert.deepEqual(vanguard.pendingCast, { skill: 2, x: 0, z: 0 })
  const retreatCommand = { type: 'hero-skill', ...vanguard.pendingCast }
  assert.equal(isCommand(retreatCommand), true)
  assert.deepEqual(Object.keys(retreatCommand).sort(), ['skill', 'type', 'x', 'z'])

  const allyState = heroGame('vanguard', 'ranger')
  allyState.tick = 20
  const healthyVanguard = placeHero(allyState, 0, 0, 0)
  placeHero(allyState, 1, 55, 0)
  healthyVanguard.cooldowns = [100, 100, 0, 100]
  addUnit(allyState, 0, 'shieldbearer', 3, { hp: 150, z: 1 })

  driveHero(allyState, 0, observeField(allyState, 0), 1)

  assert.deepEqual(healthyVanguard.pendingCast, { skill: 2, x: 3, z: 1 })
  assert.equal(isCommand({ type: 'hero-skill', ...healthyVanguard.pendingCast }), true)
})

test('engineer casts Field Repair (skill 1) on injured self/allies and damaged allied turrets', () => {
  const state = heroGame('engineer', 'vanguard')
  state.tick = 20
  const engineer = placeHero(state, 0, -20, 0)
  placeHero(state, 1, 55, 0)
  const turret = state.turrets[0][0]
  turret.hp = turret.maxHp - 100

  driveHero(state, 0, observeField(state, 0), 1)

  assert.deepEqual(engineer.pendingCast, { skill: 1, x: turret.x, z: 0 })
  const turretCommand = { type: 'hero-skill', ...engineer.pendingCast }
  assert.equal(isCommand(turretCommand), true)
  assert.deepEqual(Object.keys(turretCommand).sort(), ['skill', 'type', 'x', 'z'])

  const healState = heroGame('engineer', 'vanguard')
  healState.tick = 20
  const hurtEngineer = placeHero(healState, 0, 0, 0)
  placeHero(healState, 1, 55, 0)
  hurtEngineer.hp = 150
  addUnit(healState, 1, 'footman', 4)
  addUnit(healState, 1, 'footman', 5)

  driveHero(healState, 0, observeField(healState, 0), 1)

  assert.deepEqual(hurtEngineer.pendingCast, { skill: 1, x: 0, z: 0 })
  assert.equal(isCommand({ type: 'hero-skill', ...hurtEngineer.pendingCast }), true)
})
