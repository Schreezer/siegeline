import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TICK_RATE, UNIT, unitCost } from '../src/game/catalog.js'
import { stepCombat } from '../src/game/combat.js'
import { driveHero } from '../src/game/hero-bot.js'
import {
  HERO,
  HERO_MAX_LEVEL,
  HERO_PASSIVE_XP_PER_SEC,
  HERO_ULT_UNLOCK_LEVEL,
  HERO_UNIT_XP_FACTOR,
  HERO_XP_RADIUS,
  HERO_XP_THRESHOLDS,
  grantHeroXp,
  heroBountyGold,
  heroKillXp,
  heroMaxHp,
  heroRespawnTicks,
  heroScale,
  stepHeroes,
} from '../src/game/heroes.js'
import { matchView } from '../src/game/protocol.js'
import { applyCommand, createGame, normalizeGame } from '../src/game/sim.js'
import type { GameState, Hero, HeroKind, Side, Unit, UnitKind } from '../src/game/types.js'
import { generalSnapshot } from '../src/server/general.js'

function addUnit(state: GameState, side: Side, kind: UnitKind, x: number, overrides: Partial<Unit> = {}) {
  const hp = UNIT[kind].hp
  const unit: Unit = {
    id: state.nextId++, side, kind, wave: 1, x, z: 0, hp, maxHp: hp,
    nextAttack: state.tick, slowUntil: 0, stance: 'march', ...overrides,
  }
  state.units.push(unit)
  return unit
}

function heroGame(kind: HeroKind = 'vanguard', opposing: HeroKind = 'ranger') {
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

function silenceTurrets(state: GameState) {
  for (const turrets of state.turrets) for (const turret of turrets) turret.nextAttack = 9999
}

function closeTo(actual: number, expected: number, epsilon = .011) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
}

function setHeroLevel(state: GameState, side: Side, level: number) {
  const value = hero(state, side)
  grantHeroXp(state, value, HERO_XP_THRESHOLDS[level - 1] - value.xp)
  assert.equal(value.level, level)
  return value
}

test('XP from nearby enemy unit deaths is awarded only within 15 and only to living heroes', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 1
  silenceTurrets(state)
  const left = placeHero(state, 0, 0, 0)
  const right = placeHero(state, 1, 55, 0)

  // Enemy unit within 15 killed by allied unit awards XP even though hero did not strike it.
  assert.equal(HERO_XP_RADIUS, 15)
  addUnit(state, 0, 'footman', 12, { nextAttack: 1 })
  addUnit(state, 1, 'archer', 13, { hp: 1, nextAttack: 999 })
  // Enemy unit beyond 15 (distance 15.5) gives no XP to left hero.
  addUnit(state, 0, 'footman', 14.5, { nextAttack: 1 })
  addUnit(state, 1, 'footman', 15.5, { hp: 1, nextAttack: 999 })

  stepCombat(state)

  const expectedArcherXp = Math.round(unitCost('archer', null, 'opening') * HERO_UNIT_XP_FACTOR * 100) / 100
  closeTo(left.xp, expectedArcherXp)
  assert.equal(right.xp, 0)

  // Dead hero within 15 gets no XP.
  left.hp = 0
  left.respawnAt = 999
  const xpBeforeDead = left.xp
  addUnit(state, 0, 'footman', 2, { nextAttack: 1 })
  addUnit(state, 1, 'footman', 3, { hp: 1, nextAttack: 999 })
  stepCombat(state)
  assert.equal(left.xp, xpBeforeDead)
})

test('killing the enemy hero awards 80 + 25 * victimLevel XP and 30 + 8 * victimLevel gold', () => {
  const state = heroGame('ranger', 'vanguard')
  state.tick = 10
  silenceTurrets(state)
  const killer = placeHero(state, 0, 0, 0)
  const victim = setHeroLevel(state, 1, 5)
  placeHero(state, 1, 4, 0)
  victim.hp = 10
  victim.nextAttack = 999
  const goldBefore = state.players[0].gold

  stepHeroes(state)

  assert.equal(victim.hp, 0)
  assert.equal(heroBountyGold(5), 30 + 8 * 5)
  assert.equal(heroKillXp(5), 80 + 25 * 5)
  assert.equal(state.players[0].gold, goldBefore + 70)
  // Killer gained heroKillXp(5) = 205 plus 1 tick of passive trickle (0.1) in stepHeroes.
  closeTo(killer.xp, 205 + HERO_PASSIVE_XP_PER_SEC / TICK_RATE)
  assert.equal(killer.level, 2)
  assert.equal(victim.respawnAt, 10 + heroRespawnTicks(5))
  assert.equal(heroRespawnTicks(5), Math.round((8 + 2.4 * 4) * TICK_RATE))
})

test('passive XP trickles at 1 XP/sec while alive and stops while dead', () => {
  const state = heroGame('vanguard', 'ranger')
  silenceTurrets(state)
  const aliveHero = placeHero(state, 0, -55, 0)
  const deadHero = placeHero(state, 1, 55, 0)
  deadHero.hp = 0
  deadHero.respawnAt = 9999

  for (let i = 0; i < TICK_RATE * 5; i++) {
    state.tick++
    stepHeroes(state)
  }

  closeTo(aliveHero.xp, 5 * HERO_PASSIVE_XP_PER_SEC)
  assert.equal(deadHero.xp, 0)
})

test('level thresholds advance levels monotonically and cap at level 10', () => {
  const state = heroGame('arcanist')
  const arcanist = hero(state, 0)
  assert.equal(arcanist.level, 1)
  assert.equal(arcanist.xp, 0)
  assert.equal(HERO_XP_THRESHOLDS.length, HERO_MAX_LEVEL)

  for (let target = 2; target <= HERO_MAX_LEVEL; target++) {
    const threshold = HERO_XP_THRESHOLDS[target - 1]
    grantHeroXp(state, arcanist, threshold - arcanist.xp - .1)
    assert.equal(arcanist.level, target - 1)
    grantHeroXp(state, arcanist, .1)
    assert.equal(arcanist.level, target)
  }

  const maxCap = HERO_XP_THRESHOLDS[HERO_MAX_LEVEL - 1]
  grantHeroXp(state, arcanist, 5000)
  assert.equal(arcanist.level, HERO_MAX_LEVEL)
  assert.equal(arcanist.xp, maxCap)
})

test('level-up raises maxHp and current hp by the same delta and scales basic, skill damage, heals, and turret repair', () => {
  const state = heroGame('engineer', 'vanguard')
  state.tick = 5
  silenceTurrets(state)
  const engineer = placeHero(state, 0, -20, 0)
  engineer.hp = 300
  const baseMax = engineer.maxHp

  // Level up from 1 to 5 (+12% maxHp, +8% basic); skills grow with their ranks instead.
  setHeroLevel(state, 0, 5)
  const scale = heroScale(engineer)
  closeTo(scale.hp, 1.12)
  closeTo(scale.attack, 1.08)
  closeTo(scale.skill, 1)
  const expectedMax = heroMaxHp('engineer', 5)
  const delta = expectedMax - baseMax
  assert.equal(engineer.maxHp, expectedMax)
  closeTo(engineer.hp, 300 + delta)

  // Scaled heal, turret repair, and self shield.
  const repair = HERO.engineer.skills[1]
  const ally = addUnit(state, 0, 'shieldbearer', -18, { hp: 100 })
  const turret = state.turrets[0][0]
  turret.hp = turret.maxHp - 200
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 1, x: turret.x, z: 0 }).ok, true)
  state.tick++
  stepHeroes(state)
  const expectedHeal = Math.round((repair.heal ?? 0) * scale.skill * 100) / 100
  const expectedRepair = Math.round((repair.turretRepair ?? 0) * scale.skill * 100) / 100
  const expectedShield = Math.round((repair.shield ?? 0) * scale.skill * 100) / 100
  closeTo(ally.hp, 100 + expectedHeal)
  closeTo(turret.hp, turret.maxHp - 200 + expectedRepair)
  closeTo(engineer.shield ?? 0, expectedShield)

  // Scaled basic attack damage.
  placeHero(state, 0, 0, 0)
  engineer.nextAttack = state.tick + 1
  const targetHero = placeHero(state, 1, 4, 0)
  targetHero.nextAttack = 999
  const victimHp = targetHero.hp
  state.tick++
  stepHeroes(state)
  closeTo(targetHero.hp, victimHp - Math.round(HERO.engineer.attack.damage * scale.attack * 100) / 100)

  // Scaled skill unit & hero damage.
  const shrapnel = HERO.engineer.skills[0]
  const enemyUnit = addUnit(state, 1, 'shieldbearer', 4, { nextAttack: 999 })
  const victimHp2 = targetHero.hp
  engineer.nextAttack = 999
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 4, z: 0 }).ok, true)
  const resolveAt = engineer.pendingCast!.resolveAt
  while (state.tick < resolveAt) {
    state.tick++
    stepHeroes(state)
  }
  closeTo(enemyUnit.hp, enemyUnit.maxHp - Math.round((shrapnel.unitDamage ?? 0) * scale.skill * 100) / 100)
  closeTo(targetHero.hp, victimHp2 - Math.round((shrapnel.heroDamage ?? 0) * scale.skill * 100) / 100)
})

test('ultimate is locked before level 4 with exact message, unlocked at level 4, and skipped by AI hero before level 4', () => {
  const state = heroGame('arcanist', 'vanguard')
  state.tick = 10
  const arcanist = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)

  for (const lvl of [1, 2, 3]) {
    if (lvl > arcanist.level) setHeroLevel(state, 0, lvl)
    const blocked = applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: 4, z: 0 })
    assert.equal(blocked.ok, false)
    if (!blocked.ok) assert.equal(blocked.reason, `Unlocks at level ${HERO_ULT_UNLOCK_LEVEL}.`)
    assert.equal(arcanist.pendingCast, undefined)
    assert.equal(arcanist.castIntent, undefined)
    assert.equal(arcanist.cooldowns[3], 0)
  }

  // AI hero skips locked ult when Q/W/E are on cooldown.
  arcanist.cooldowns = [999, 999, 999, 0]
  const clump = [
    addUnit(state, 1, 'footman', 4, { z: 0 }),
    addUnit(state, 1, 'footman', 4.5, { z: .5 }),
    addUnit(state, 1, 'footman', 5, { z: -.5 }),
  ]
  driveHero(state, 0, { units: clump, turrets: [] }, 1)
  assert.equal(arcanist.pendingCast, undefined)

  // At level 4, both direct cast and AI cast succeed.
  setHeroLevel(state, 0, 4)
  driveHero(state, 0, { units: clump, turrets: [] }, 1)
  assert.equal(hero(state, 0).pendingCast?.skill, 3)
})

test('respawn time and bounty formulas scale with hero level', () => {
  assert.equal(heroRespawnTicks(1), Math.round(8 * TICK_RATE))
  assert.equal(heroRespawnTicks(4), Math.round((8 + 2.4 * 3) * TICK_RATE))
  assert.equal(heroRespawnTicks(10), Math.round((8 + 2.4 * 9) * TICK_RATE))
  assert.equal(heroBountyGold(1), 38)
  assert.equal(heroBountyGold(4), 62)
  assert.equal(heroBountyGold(10), 110)
})

test('heroLevel event is private to its owner even when the enemy has direct vision', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 10
  placeHero(state, 0, 0, 0)
  placeHero(state, 1, 2, 0) // Direct vision over side 0 hero

  setHeroLevel(state, 0, 2)

  const levelEvents = state.events.filter(event => event.kind === 'heroLevel' && event.side === 0)
  assert.equal(levelEvents.length, 1)
  assert.equal(levelEvents[0].text, 'Level 2')
  assert.ok((levelEvents[0].visibleIds?.[0] ?? 0) > 0)
  assert.equal(levelEvents[0].visibleIds?.[1], 0)

  const ownView = matchView(state, 0)
  const enemyView = matchView(state, 1)
  assert.equal(ownView.events.some(event => event.kind === 'heroLevel' && event.text === 'Level 2'), true)
  assert.equal(enemyView.events.some(event => event.kind === 'heroLevel'), false)
})

test('matchView and generalSnapshot expose enemy hero level only when visible and hide enemy XP', () => {
  const state = heroGame('ranger', 'arcanist')
  placeHero(state, 0, 0, 0)
  const enemy = setHeroLevel(state, 1, 6)
  grantHeroXp(state, enemy, 50)
  placeHero(state, 1, 55, 0) // In fog

  const fogView = matchView(state, 0)
  assert.equal(fogView.heroes?.[1], null)
  assert.equal(generalSnapshot(state, 0).enemy.hero, null)

  placeHero(state, 1, 8, 0) // Now visible
  const seenView = matchView(state, 0)
  assert.equal(seenView.heroes?.[1]?.level, 6)
  assert.equal(seenView.heroes?.[1]?.xp, 0)
  assert.equal(generalSnapshot(state, 0).enemy.hero?.level, 6)
  assert.equal(generalSnapshot(state, 0).own.hero?.level, 1)
})

test('normalizeGame defaults missing level/xp on legacy heroes and fixes maxHp consistently', () => {
  const state = heroGame('vanguard', 'ranger')
  const legacy = state.heroes![0] as unknown as Record<string, unknown>
  delete legacy.level
  delete legacy.xp
  delete legacy.lastHurtAt

  // Second hero has level 5 but stale L1 maxHp.
  const stale = state.heroes![1]
  stale.level = 5
  delete (stale as unknown as Record<string, unknown>).xp
  stale.maxHp = HERO.ranger.hp
  stale.hp = 400

  normalizeGame(state)

  assert.equal(state.heroes![0].level, 1)
  assert.equal(state.heroes![0].xp, 0)
  assert.equal(state.heroes![0].maxHp, HERO.vanguard.hp)
  assert.equal(state.heroes![0].lastHurtAt, 0)

  const expectedMax = heroMaxHp('ranger', 5)
  assert.equal(state.heroes![1].level, 5)
  assert.equal(state.heroes![1].xp, HERO_XP_THRESHOLDS[4])
  assert.equal(state.heroes![1].maxHp, expectedMax)
  closeTo(state.heroes![1].hp, 400 + (expectedMax - HERO.ranger.hp))
})
