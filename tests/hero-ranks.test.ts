import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBot } from '../src/game/bot.js'
import { TICK_RATE } from '../src/game/catalog.js'
import { HERO, HERO_XP_THRESHOLDS, SKILL_POINT_AUTO_TICKS, grantHeroXp, skillCooldown, skillRank, skillRankPower, stepHeroes } from '../src/game/heroes.js'
import { matchView } from '../src/game/protocol.js'
import { applyCommand, createGame, normalizeGame } from '../src/game/sim.js'
import { isCommand } from '../src/game/validate.js'

function game() {
  return createGame({ heroes: true, heroClasses: ['arcanist', 'vanguard'] })
}

test('hero-rank commands name Q, W or E only', () => {
  assert.equal(isCommand({ type: 'hero-rank', skill: 0 }), true)
  assert.equal(isCommand({ type: 'hero-rank', skill: 3 }), false)
  assert.equal(isCommand({ type: 'hero-rank', skill: 1, extra: 1 }), false)
})

test('each level brings a point that ranks a skill up to 4', () => {
  const state = game()
  const hero = state.heroes![0]
  assert.equal(applyCommand(state, 0, { type: 'hero-rank', skill: 0 }).ok, false, 'no points at level 1')
  grantHeroXp(state, hero, HERO_XP_THRESHOLDS[3])
  assert.equal(hero.level, 4)
  assert.equal(hero.points, 3)
  for (let i = 0; i < 3; i++) assert.equal(applyCommand(state, 0, { type: 'hero-rank', skill: 0 }).ok, true)
  assert.equal(skillRank(hero, 0), 4)
  assert.equal(hero.points, undefined)
  grantHeroXp(state, hero, HERO_XP_THRESHOLDS[4] - hero.xp)
  assert.equal(applyCommand(state, 0, { type: 'hero-rank', skill: 0 }).ok, false, 'already at rank 4')
  hero.hp = 0
  hero.respawnAt = state.tick + 100
  assert.equal(applyCommand(state, 0, { type: 'hero-rank', skill: 1 }).ok, true, 'points can be spent while down')
})

test('ranks raise skill power and shorten cooldowns; the ultimate ranks with level', () => {
  const base = { kind: 'arcanist' as const, level: 1 }
  assert.equal(skillRankPower({ ...base, ranks: [1, 1, 1] }, 0), 1)
  assert.ok(skillRankPower({ ...base, ranks: [4, 1, 1] }, 0) > 1.15)
  assert.ok(skillCooldown({ ...base, ranks: [4, 1, 1] }, 0) < HERO.arcanist.skills[0].cooldown)
  assert.equal(skillRank({ level: 3 }, 3), 0)
  assert.equal(skillRank({ level: 4 }, 3), 1)
  assert.equal(skillRank({ level: 7 }, 3), 2)
  assert.equal(skillRank({ level: 10 }, 3), 3)

  const state = game()
  const hero = state.heroes![0]
  hero.ranks = [4, 1, 1]
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: hero.x + 3, z: 0 }).ok, true)
  assert.equal(hero.cooldowns[0] - state.tick, Math.round(skillCooldown(hero, 0) * TICK_RATE))
})

test('an unspent point is spent for the player after a while', () => {
  const state = game()
  const hero = state.heroes![0]
  grantHeroXp(state, hero, HERO_XP_THRESHOLDS[1])
  assert.equal(hero.points, 1)
  state.tick += SKILL_POINT_AUTO_TICKS - 1
  stepHeroes(state)
  assert.equal(hero.points, 1)
  state.tick += 1
  stepHeroes(state)
  assert.equal(hero.points, undefined)
  assert.equal(skillRank(hero, 0), 2, 'the Arcanist ranks Q first')
})

test('bots spend points at once, and the rival never sees your ranks', () => {
  const state = game()
  const rival = state.heroes![1]
  grantHeroXp(state, rival, HERO_XP_THRESHOLDS[2])
  createBot('captain', 3)(state, 1)
  assert.equal(rival.points, undefined)
  assert.equal(skillRank(rival, 1), 3, 'the Vanguard ranks W first')
  rival.x = state.heroes![0].x + 2
  const view = matchView(state, 0).heroes?.[1]
  assert.ok(view)
  assert.equal(view.ranks, undefined)
  assert.equal(view.points, undefined)
})

test('bad saved ranks are dropped', () => {
  const state = game()
  state.heroes![0].ranks = [9, 1, 1]
  state.heroes![0].points = -1
  const restored = normalizeGame(state)
  assert.equal(restored.heroes![0].ranks, undefined)
  assert.equal(restored.heroes![0].points, undefined)
})

test('heroes saved before ranks existed get the points their level earned', () => {
  const state = game()
  const hero = state.heroes![0]
  hero.level = 6
  hero.xp = HERO_XP_THRESHOLDS[5]
  delete hero.points
  delete hero.ranks
  normalizeGame(state)
  assert.equal(hero.points, 5)
})
