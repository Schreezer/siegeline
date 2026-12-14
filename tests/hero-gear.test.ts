import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBot } from '../src/game/bot.js'
import { TICK_RATE } from '../src/game/catalog.js'
import { HERO, HERO_GEAR_SPEC, heroGearCost, heroMaxHp, heroScale, stepHeroes } from '../src/game/heroes.js'
import { matchView } from '../src/game/protocol.js'
import { applyCommand, createGame, normalizeGame } from '../src/game/sim.js'
import type { GameState, Hero, HeroKind, Side } from '../src/game/types.js'
import { isCommand } from '../src/game/validate.js'

function heroGame(kind: HeroKind = 'vanguard', opposing: HeroKind = 'ranger') {
  const state = createGame({ heroes: true, heroClasses: [kind, opposing] })
  state.players[0].gold = 2000
  state.players[1].gold = 2000
  return state
}

function hero(state: GameState, side: Side): Hero {
  const value = state.heroes?.[side]
  assert.ok(value)
  return value
}

test('hero-gear commands validate the item name and nothing else', () => {
  assert.equal(isCommand({ type: 'hero-gear', gear: 'blade' }), true)
  assert.equal(isCommand({ type: 'hero-gear', gear: 'crown' }), false)
  assert.equal(isCommand({ type: 'hero-gear', gear: 'plate', rank: 3 }), false)
})

test('gear is bought at the gate with army gold and caps at rank III', () => {
  const state = heroGame()
  const before = state.players[0].gold
  for (const cost of HERO_GEAR_SPEC.blade.costs) assert.equal(applyCommand(state, 0, { type: 'hero-gear', gear: 'blade' }).ok, true, `rank costing ${cost}`)
  const spent = HERO_GEAR_SPEC.blade.costs.reduce((sum, cost) => sum + cost, 0)
  assert.equal(state.players[0].gold, before - spent)
  assert.equal(hero(state, 0).gear?.blade, 3)
  assert.equal(heroGearCost(hero(state, 0), 'blade'), undefined)
  const capped = applyCommand(state, 0, { type: 'hero-gear', gear: 'blade' })
  assert.equal(capped.ok, false)
  assert.equal(state.events.at(-1)?.kind, 'heroGear')
})

test('the shop is closed away from the gate but open while the hero is down', () => {
  const state = heroGame()
  const value = hero(state, 0)
  value.x = 0
  const away = applyCommand(state, 0, { type: 'hero-gear', gear: 'boots' })
  assert.equal(away.ok, false)
  assert.match(away.ok ? '' : away.reason, /gate/)
  value.hp = 0
  value.respawnAt = state.tick + 10 * TICK_RATE
  assert.equal(applyCommand(state, 0, { type: 'hero-gear', gear: 'boots' }).ok, true)
})

test('gear needs the gold', () => {
  const state = heroGame()
  state.players[0].gold = HERO_GEAR_SPEC.sigil.costs[0] - 1
  const result = applyCommand(state, 0, { type: 'hero-gear', gear: 'sigil' })
  assert.equal(result.ok, false)
  assert.equal(hero(state, 0).gear, undefined)
})

test('plate raises max health and heals by the difference', () => {
  const state = heroGame()
  const value = hero(state, 0)
  value.hp = value.maxHp - 100
  const oldMax = value.maxHp
  assert.equal(applyCommand(state, 0, { type: 'hero-gear', gear: 'plate' }).ok, true)
  assert.equal(value.maxHp, heroMaxHp('vanguard', 1, { plate: 1 }))
  assert.ok(value.maxHp > oldMax)
  assert.equal(value.hp, value.maxHp - 100)
  // normalizeGame keeps gear-scaled health instead of resetting it.
  const restored = normalizeGame(structuredClone(state))
  assert.equal(hero(restored, 0).maxHp, value.maxHp)
})

test('blade, sigil and boots scale attack, skill power and speed', () => {
  const plain = heroScale({ level: 1 })
  const geared = heroScale({ level: 1, gear: { blade: 2, sigil: 1, boots: 3 } })
  assert.ok(Math.abs(geared.attack - plain.attack * (1 + 2 * HERO_GEAR_SPEC.blade.perRank)) < 1e-9)
  assert.ok(Math.abs(geared.skill - plain.skill * (1 + HERO_GEAR_SPEC.sigil.perRank)) < 1e-9)
  assert.ok(Math.abs(geared.speed - (1 + 3 * HERO_GEAR_SPEC.boots.perRank)) < 1e-9)

  const state = heroGame()
  const value = hero(state, 0)
  value.gear = { boots: 3 }
  value.x = 50
  value.destination = { x: 40, z: 0 }
  stepHeroes(state)
  const step = 50 - value.x
  assert.ok(Math.abs(step - HERO.vanguard.speed * geared.speed / TICK_RATE) < 1e-6)
})

test('bad saved gear is cleaned up', () => {
  const state = heroGame()
  hero(state, 0).gear = { blade: 9, plate: -2, boots: 1.5 } as Hero['gear']
  const restored = normalizeGame(state)
  assert.deepEqual(hero(restored, 0).gear, { blade: 3 })
})

test('the rival sees a visible hero\'s gear', () => {
  const state = heroGame()
  const rival = hero(state, 1)
  rival.gear = { blade: 2 }
  rival.x = hero(state, 0).x + 2
  const view = matchView(state, 0)
  assert.deepEqual(view.heroes?.[1]?.gear, { blade: 2 })
})

test('bots buy gear by difficulty: Recruit never, Captain up to rank II', () => {
  for (const [difficulty, cap] of [['recruit', 0], ['captain', 2]] as const) {
    const state = heroGame('vanguard', 'arcanist')
    state.players[1].gold = 5000
    const bot = createBot(difficulty, 7)
    for (let tick = 0; tick < 400; tick++) { state.tick = tick; bot(state, 1) }
    const gear = hero(state, 1).gear ?? {}
    const ranks = Object.values(gear)
    assert.ok(ranks.every(rank => (rank ?? 0) <= cap), `${difficulty}: ${JSON.stringify(gear)}`)
    if (cap === 0) assert.equal(ranks.length, 0)
    else assert.ok(gear.sigil === cap, `${difficulty} buys its main item first: ${JSON.stringify(gear)}`)
  }
})
