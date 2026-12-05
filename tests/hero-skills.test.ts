import assert from 'node:assert/strict'
import { test } from 'node:test'
import { KEEP_X, TICK_RATE, UNIT } from '../src/game/catalog.js'
import { stepCombat } from '../src/game/combat.js'
import {
  HERO,
  HERO_DEPTH,
  HERO_XP_THRESHOLDS,
  SKILL_UNIT_LIMIT,
  ULT_UNIT_LIMIT,
  grantHeroXp,
  heroScale,
  isHeroStunned,
  stepHeroes,
} from '../src/game/heroes.js'
import { matchView } from '../src/game/protocol.js'
import { applyCommand, createGame, normalizeGame } from '../src/game/sim.js'
import type { GameState, Hero, HeroKind, Side, Unit, UnitKind } from '../src/game/types.js'
import { inVision, visionFor } from '../src/game/vision.js'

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

function stepTo(state: GameState, targetTick: number) {
  while (state.tick < targetTick) {
    state.tick++
    stepHeroes(state)
  }
}

test('windup resolves at resolveAt with area fixed at cast time, allowing dodge and caster movement unless selfRoot', () => {
  const state = heroGame('arcanist', 'ranger')
  state.tick = 10
  silenceTurrets(state)
  const arcanist = placeHero(state, 0, 0, 0)
  const ranger = placeHero(state, 1, 7.5, 0)
  arcanist.nextAttack = 999
  ranger.nextAttack = 999
  const stationary = addUnit(state, 1, 'footman', 6, { z: 0 })

  // Ember Sigil: windup 0.6s (6 ticks) -> resolves at tick 16.
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 6, z: 0 }).ok, true)
  assert.equal(arcanist.pendingCast?.resolveAt, 16)

  // Arcanist can move during non-selfRoot windup; Ranger starts inside radius 2.7 and walks out before tick 16.
  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: -5, z: 0, sequence: 1 }).ok, true)
  assert.equal(applyCommand(state, 1, { type: 'hero-move', x: 14, z: 0, sequence: 1 }).ok, true)

  for (let t = 11; t < 16; t++) {
    state.tick = t
    stepHeroes(state)
    assert.ok(arcanist.pendingCast, `should still be winding up at tick ${t}`)
    assert.equal(stationary.hp, stationary.maxHp)
  }
  assert.ok(arcanist.x < 0, 'caster moved freely during non-selfRoot windup')

  // At tick 16, windup resolves at fixed cast area (6, 0): hits stationary unit, misses dodged Ranger.
  state.tick = 16
  stepHeroes(state)
  assert.equal(arcanist.pendingCast, undefined)
  closeTo(stationary.hp, stationary.maxHp - (HERO.arcanist.skills[0].unitDamage ?? 0))
  assert.equal(ranger.hp, ranger.maxHp)

  // selfRoot prevents caster movement during Vanguard R (Bastion Challenge, 0.5s windup).
  const rootState = heroGame('vanguard', 'ranger')
  rootState.tick = 10
  silenceTurrets(rootState)
  const vanguard = setHeroLevel(rootState, 0, 4)
  placeHero(rootState, 0, 0, 0)
  placeHero(rootState, 1, 55, 0)
  assert.equal(applyCommand(rootState, 0, { type: 'hero-skill', skill: 3, x: 0, z: 0 }).ok, true)
  assert.equal(applyCommand(rootState, 0, { type: 'hero-move', x: 10, z: 0, sequence: 1 }).ok, true)
  stepTo(rootState, 14)
  assert.deepEqual({ x: vanguard.x, z: vanguard.z }, { x: 0, z: 0 }, 'selfRoot holds hero in place during windup')
  stepTo(rootState, 15)
  assert.equal(vanguard.pendingCast, undefined)
})

test('line shape hits units and hero inside the fixed rectangle only', () => {
  const state = heroGame('ranger', 'arcanist')
  state.tick = 10
  silenceTurrets(state)
  const ranger = placeHero(state, 0, 0, 0)
  const enemyHero = placeHero(state, 1, 11, .5)
  ranger.nextAttack = 999
  enemyHero.nextAttack = 999

  // Piercing Arrow: length 13, width 1.4 (half-width 0.7), windup 0.25s (3 ticks).
  const insideMid = addUnit(state, 1, 'footman', 6, { z: -.65 })
  const insideEnd = addUnit(state, 1, 'footman', 13, { z: .65 })
  const tooWide = addUnit(state, 1, 'footman', 6, { z: .85 })
  const tooFar = addUnit(state, 1, 'footman', 13.4, { z: 0 })
  const behind = addUnit(state, 1, 'footman', -.5, { z: 0 })

  // Aim at (4, 0) — line still extends full length 13 from origin (0, 0) along +x.
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 4, z: 0 }).ok, true)
  // Move Ranger sideways during windup; line origin must remain fixed at (0, 0).
  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: 0, z: 5, sequence: 1 }).ok, true)
  stepTo(state, 10 + Math.round(.25 * TICK_RATE))

  closeTo(insideMid.hp, insideMid.maxHp - (HERO.ranger.skills[0].unitDamage ?? 0))
  closeTo(insideEnd.hp, insideEnd.maxHp - (HERO.ranger.skills[0].unitDamage ?? 0))
  closeTo(enemyHero.hp, enemyHero.maxHp - (HERO.ranger.skills[0].heroDamage ?? 0))
  assert.equal(tooWide.hp, tooWide.maxHp)
  assert.equal(tooFar.hp, tooFar.maxHp)
  assert.equal(behind.hp, behind.maxHp)
})

test('dash moves the hero instantly on resolve, clamps to range and bounds, never creates castIntent, and is blocked by stun', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 10
  silenceTurrets(state)
  const vanguard = placeHero(state, 0, 0, 0)
  const ranger = placeHero(state, 1, 6, 0)
  vanguard.nextAttack = 999
  ranger.nextAttack = 999

  // Target far out of Shield Charge's range 6 -> clamps to (6, 0), no castIntent.
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 30, z: 0 }).ok, true)
  assert.equal(vanguard.castIntent, undefined)
  assert.equal(vanguard.pendingCast?.x, 6)
  assert.equal(vanguard.pendingCast?.z, 0)
  assert.equal(vanguard.pendingCast?.resolveAt, 11)

  stepTo(state, 11)
  assert.deepEqual({ x: vanguard.x, z: vanguard.z }, { x: 6, z: 0 })
  closeTo(ranger.hp, ranger.maxHp - (HERO.vanguard.skills[0].heroDamage ?? 0))
  assert.equal(ranger.stunUntil, 11 + Math.round(.6 * TICK_RATE))

  // Stunned Ranger cannot dash with Tumble (skill 1).
  const stunnedDash = applyCommand(state, 1, { type: 'hero-skill', skill: 1, x: 10, z: 0 })
  assert.equal(stunnedDash.ok, false)
  if (!stunnedDash.ok) assert.equal(stunnedDash.reason, 'Stunned.')

  // Blink clamps to field bounds too.
  const blinkState = heroGame('arcanist', 'ranger')
  blinkState.tick = 5
  const arcanist = placeHero(blinkState, 0, KEEP_X - 2, HERO_DEPTH - 1)
  placeHero(blinkState, 1, -55, 0)
  assert.equal(applyCommand(blinkState, 0, { type: 'hero-skill', skill: 2, x: KEEP_X, z: HERO_DEPTH }).ok, true)
  stepTo(blinkState, 6)
  assert.ok(Math.abs(arcanist.x) <= KEEP_X && Math.abs(arcanist.z) <= HERO_DEPTH)
})

test('stun blocks move/attack/cast/recall, cancels intents/focus/recall, and takes max end tick without stacking', () => {
  const state = heroGame('vanguard', 'arcanist')
  state.tick = 10
  silenceTurrets(state)
  const vanguard = placeHero(state, 0, 0, 0)
  const arcanist = placeHero(state, 1, 5, 0)
  vanguard.nextAttack = 999
  arcanist.nextAttack = 999

  // Give Arcanist active castIntent, focus, and recall before getting stunned by Shield Charge.
  arcanist.castIntent = { skill: 0, x: -20, z: 0 }
  arcanist.focus = { type: 'hero' }
  arcanist.recallUntil = 50

  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 5, z: 0 }).ok, true)
  stepTo(state, 11)

  assert.equal(isHeroStunned(arcanist, 11), true)
  assert.equal(arcanist.stunUntil, 17) // 11 + 6 ticks (0.6s)
  assert.equal(arcanist.castIntent, undefined)
  assert.equal(arcanist.focus, undefined)
  assert.equal(arcanist.recallUntil, undefined)

  // Every hero command is rejected with "Stunned."
  for (const cmd of [
    { type: 'hero-move' as const, x: 10, z: 0, sequence: 1 },
    { type: 'hero-stop' as const, sequence: 1 },
    { type: 'hero-attack' as const, x: 5, z: 0, sequence: 1 },
    { type: 'hero-skill' as const, skill: 2 as const, x: 10, z: 0 },
    { type: 'hero-recall' as const },
  ]) {
    const res = applyCommand(state, 1, cmd)
    assert.equal(res.ok, false)
    if (!res.ok) assert.equal(res.reason, 'Stunned.')
  }

  // While stunned, hero does not move or basic attack.
  arcanist.destination = { x: 15, z: 0 }
  arcanist.nextAttack = 12
  const vanguardHpBefore = vanguard.hp
  stepTo(state, 12)
  assert.equal(arcanist.x, 5)
  assert.equal(vanguard.hp, vanguardHpBefore)

  // A longer stun (Bastion Challenge 1.0s = 10 ticks) extends to max end tick, does not stack additively.
  setHeroLevel(state, 0, 4)
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: 0, z: 0 }).ok, true)
  // Resolves at tick 17 (12 + 5) -> stunUntil = 27 (not 17 + 10 from leftover).
  stepTo(state, 17)
  assert.equal(arcanist.stunUntil, 27)
})

test('hero slow reduces movement speed and non-stacking slows keep max end tick and strongest factor', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 10
  silenceTurrets(state)
  const vanguard = placeHero(state, 0, 0, 0)
  const ranger = placeHero(state, 1, 2, 0)
  vanguard.nextAttack = 999
  ranger.nextAttack = 999

  // Oathbreak Slam applies heroSlow 1.5s x0.65 at resolveAt = 14 (until 29).
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 1, x: 2, z: 0 }).ok, true)
  stepTo(state, 14)
  assert.equal(ranger.slowUntil, 29)
  assert.equal(ranger.slowFactor, .65)

  assert.equal(applyCommand(state, 1, { type: 'hero-move', x: 20, z: 0, sequence: 1 }).ok, true)
  const startX = ranger.x
  stepTo(state, 15)
  closeTo(ranger.x, startX + HERO.ranger.speed * .65 / TICK_RATE)

  // Overlapping weaker slow with longer duration keeps strongest factor (0.65) and max end tick.
  state.heroZones.push({
    id: state.nextId++, side: 0, kind: 'ranger', skill: 3, x: ranger.x, z: 0,
    radius: 4, until: 50, nextPulseAt: 99, heroSlow: { factor: .7 },
  })
  stepTo(state, 16)
  assert.equal(ranger.slowFactor, .65)
  assert.equal(ranger.slowUntil, 29)

  // Overlapping stronger slow (0.6) upgrades factor to 0.6.
  state.heroZones.push({
    id: state.nextId++, side: 0, kind: 'arcanist', skill: 1, x: ranger.x, z: 0,
    radius: 4, until: 50, nextPulseAt: 99, heroSlow: { factor: .6 },
  })
  stepTo(state, 17)
  assert.equal(ranger.slowFactor, .6)
})

test('shield absorbs damage before hp, expires, and guard reduces incoming damage', () => {
  const state = heroGame('vanguard', 'arcanist')
  state.tick = 10
  silenceTurrets(state)
  const vanguard = setHeroLevel(state, 0, 4)
  placeHero(state, 0, 0, 0)
  const arcanist = placeHero(state, 1, 55, 0)
  vanguard.nextAttack = 999
  arcanist.nextAttack = 999

  // Guardian's Oath (E) shield scales with hero level.
  const expectedShield = Math.round((HERO.vanguard.skills[2].shield ?? 0) * heroScale(vanguard).skill * 100) / 100
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 2, x: 0, z: 0 }).ok, true)
  stepTo(state, 11)
  closeTo(vanguard.shield ?? 0, expectedShield)
  const hpBefore = vanguard.hp

  // Enemy footman hits for 18: absorbed completely by shield, HP untouched.
  const footman = addUnit(state, 1, 'footman', 1, { nextAttack: 11 })
  stepCombat(state)
  assert.equal(vanguard.hp, hpBefore)
  closeTo(vanguard.shield ?? 0, expectedShield - 18)

  // Now activate Bastion Challenge (R): guard 4s x0.6.
  footman.nextAttack = 999
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: 0, z: 0 }).ok, true)
  stepTo(state, 16)
  assert.equal(vanguard.guardFactor, .6)
  assert.equal(vanguard.guardUntil, 56)

  // Drop shield and verify guard reduces incoming damage by 40% (18 * 0.6 = 10.8).
  delete vanguard.shield
  delete vanguard.shieldUntil
  footman.nextAttack = 16
  stepCombat(state)
  closeTo(vanguard.hp, hpBefore - 18 * .6)

  // Verify shield expires when shieldUntil is reached.
  vanguard.shield = 100
  vanguard.shieldUntil = 20
  stepTo(state, 20)
  assert.equal(vanguard.shield, undefined)
  assert.equal(vanguard.shieldUntil, undefined)
})

test('taunt forces nearby enemy units and turrets in range to target the Vanguard', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 10
  const vanguard = setHeroLevel(state, 0, 4)
  // Place Vanguard near enemy Outer turret (x = 17), NOT diving behind it, with an allied shieldbearer right in front.
  placeHero(state, 0, 12, 0)
  placeHero(state, 1, 55, 0)
  vanguard.nextAttack = 999
  const alliedShield = addUnit(state, 0, 'shieldbearer', 15, { nextAttack: 999 })
  const enemyArcher = addUnit(state, 1, 'archer', 17, { nextAttack: 999 })
  const enemyTurret = state.turrets[1][0] // x = 17, arrow range 10.5 -> distance 5 <= 10.5
  enemyTurret.nextAttack = 999

  // Cast Bastion Challenge (R) -> resolves at tick 15, taunts units within 7 and turrets in range for 3.5s.
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: 0, z: 0 }).ok, true)
  stepTo(state, 15)
  assert.equal(vanguard.tauntUntil, 50)
  assert.equal(vanguard.tauntRadius, 7)

  // Both enemy archer (distance 5 <= 7, closer to shieldbearer at distance 2) and enemy turret (normally shoots shieldbearer) must hit Vanguard!
  const vanguardHpBefore = vanguard.hp
  enemyArcher.nextAttack = 15
  enemyTurret.nextAttack = 15
  stepCombat(state)
  assert.ok(vanguard.hp < vanguardHpBefore, 'Vanguard should absorb taunted attacks')
  assert.equal(alliedShield.hp, alliedShield.maxHp, 'allied shieldbearer should not be targeted while Vanguard taunts')
  assert.deepEqual(enemyArcher.strike, { x: 12, z: 0, tick: 15 })
  assert.deepEqual(enemyTurret.strike, { x: 12, z: 0, tick: 15 })
})

test('empower boosts only the next basic attack within the window', () => {
  const state = heroGame('ranger', 'vanguard')
  state.tick = 10
  silenceTurrets(state)
  const ranger = placeHero(state, 0, 0, 0)
  const enemy = placeHero(state, 1, 5, 0)
  enemy.nextAttack = 999

  // Cast Tumble (W): dash + empower next basic for 3s.
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 1, x: 1, z: 0 }).ok, true)
  stepTo(state, 11)
  assert.equal(ranger.empowerBonus, HERO.ranger.skills[1].empower?.bonus)
  assert.equal(ranger.empowerUntil, 41)

  // First basic attack is empowered and consumes the buff.
  ranger.nextAttack = 12
  const hpBefore1 = enemy.hp
  stepTo(state, 12)
  closeTo(enemy.hp, hpBefore1 - HERO.ranger.attack.damage * (1 + (HERO.ranger.skills[1].empower?.bonus ?? 0)))
  assert.equal(ranger.empowerUntil, undefined)
  assert.equal(ranger.empowerBonus, undefined)

  // Second basic attack deals normal damage.
  ranger.nextAttack = 13
  const hpBefore2 = enemy.hp
  stepTo(state, 13)
  closeTo(enemy.hp, hpBefore2 - HERO.ranger.attack.damage)
})

test('zones pulse per second, slow, root-on-enter once, sentry hits single nearest, provide vision, and expire', () => {
  // 1. Null Lattice: 4s zone, 4 pulses of 10 unit / 14 hero per second, slowUnits, heroSlow 0.6, expires at T+40.
  const state = heroGame('arcanist', 'vanguard')
  state.tick = 10
  silenceTurrets(state)
  const arcanist = placeHero(state, 0, 0, 0)
  const vanguard = placeHero(state, 1, 5, 0)
  arcanist.nextAttack = 999
  vanguard.nextAttack = 999
  const unit = addUnit(state, 1, 'shieldbearer', 5, { nextAttack: 999 })

  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 1, x: 5, z: 0 }).ok, true)
  stepTo(state, 11) // Zone placed at tick 11: until = 51, nextPulseAt = 21.
  assert.equal(state.heroZones.length, 1)
  assert.ok(unit.slowUntil > 11)
  assert.equal(vanguard.slowFactor, .6)
  assert.equal(unit.hp, unit.maxHp, 'no pulse before 1s elapses')

  // Pulse 1 at tick 21, Pulse 2 at 31, Pulse 3 at 41, Pulse 4 at 51 + expires at 51.
  const lattice = HERO.arcanist.skills[1].zone?.pulse
  stepTo(state, 21)
  closeTo(unit.hp, unit.maxHp - (lattice?.unitDamage ?? 0))
  closeTo(vanguard.hp, vanguard.maxHp - (lattice?.heroDamage ?? 0))
  stepTo(state, 51)
  closeTo(unit.hp, unit.maxHp - 4 * (lattice?.unitDamage ?? 0))
  closeTo(vanguard.hp, vanguard.maxHp - 4 * (lattice?.heroDamage ?? 0))
  assert.equal(state.heroZones.length, 0, 'zone expires after 4s')

  // 2. Hunter's Snare: rootOnEnter stuns first enemy hero entering ONCE, provides vision radius 6, expires at 6s.
  const snareState = heroGame('ranger', 'vanguard')
  snareState.tick = 10
  silenceTurrets(snareState)
  const ranger = placeHero(snareState, 0, 15, 0)
  const foe = placeHero(snareState, 1, 35, 0)
  ranger.nextAttack = 999
  foe.nextAttack = 999
  assert.equal(applyCommand(snareState, 0, { type: 'hero-skill', skill: 2, x: 24, z: 0 }).ok, true)
  stepTo(snareState, 11) // Zone at (24, 0), radius 2.2, vision 6, until 71.
  assert.equal(snareState.heroZones.length, 1)

  // Move Ranger far back so only the snare zone provides vision around (24, 0) (turret vision ends at x=6).
  placeHero(snareState, 0, -55, 0)
  const vis = visionFor(snareState, 0)
  assert.equal(inVision(vis, 29, 0), true, 'zone vision 6 reveals (29, 0)')
  assert.equal(inVision(vis, 31, 0), false, 'beyond zone vision 6 stays fogged')

  // Enemy hero enters snare -> stunned once for the snare's root duration.
  placeHero(snareState, 1, 24, 0)
  stepTo(snareState, 12)
  assert.equal(foe.stunUntil, 12 + Math.round((HERO.ranger.skills[2].zone?.rootOnEnter ?? 0) * TICK_RATE))
  assert.equal(snareState.heroZones[0].rooted, true)

  // Enemy hero leaves, stun ends, re-enters -> NOT stunned a second time!
  placeHero(snareState, 1, 35, 0)
  stepTo(snareState, 28)
  assert.equal(isHeroStunned(foe, 28), false)
  placeHero(snareState, 1, 24, 0)
  stepTo(snareState, 29)
  assert.equal(isHeroStunned(foe, 29), false, 'rootOnEnter triggers only once')

  // Snare expires at tick 71 and vision disappears.
  stepTo(snareState, 71)
  assert.equal(snareState.heroZones.length, 0)

  // 3. Sentry Post: hits only the single nearest enemy per second, scales with level, provides vision 8.
  const sentryState = heroGame('engineer', 'vanguard')
  sentryState.tick = 10
  silenceTurrets(sentryState)
  const eng = setHeroLevel(sentryState, 0, 5) // skill scale 1.12 -> 9 * 1.12 = 10.08
  placeHero(sentryState, 0, 0, 0)
  placeHero(sentryState, 1, 55, 0)
  eng.nextAttack = 999
  const nearUnit = addUnit(sentryState, 1, 'shieldbearer', 5, { nextAttack: 999 })
  const farUnit = addUnit(sentryState, 1, 'shieldbearer', 8, { nextAttack: 999 })

  assert.equal(applyCommand(sentryState, 0, { type: 'hero-skill', skill: 2, x: 4, z: 0 }).ok, true)
  stepTo(sentryState, 11) // Zone at (4, 0), radius 6, vision 8, until 91, nextPulseAt 21.
  stepTo(sentryState, 21)
  const expectedSentry = Math.round((HERO.engineer.skills[2].zone?.pulse?.unitDamage ?? 0) * heroScale(eng).skill * 100) / 100
  closeTo(nearUnit.hp, nearUnit.maxHp - expectedSentry)
  assert.equal(farUnit.hp, farUnit.maxHp, 'sentry hits only the single nearest enemy')
  stepTo(sentryState, 91)
  assert.equal(sentryState.heroZones.length, 0)
})

test('skill unit caps enforce 3 for basic skills and 5 for ultimates', () => {
  const state = heroGame('arcanist', 'vanguard')
  state.tick = 10
  silenceTurrets(state)
  const arcanist = setHeroLevel(state, 0, 4)
  placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)
  arcanist.nextAttack = 999

  // Spawn 16 enemy shieldbearers inside target radius at x = 6.
  const units: Unit[] = []
  for (let i = 0; i < 16; i++) {
    units.push(addUnit(state, 1, 'shieldbearer', 6 + i * .05, { nextAttack: 999 }))
  }

  // Basic skill Q (Ember Sigil) caps at 3 units.
  assert.equal(SKILL_UNIT_LIMIT, 3)
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 6, z: 0 }).ok, true)
  stepTo(state, 16)
  assert.equal(units.filter(u => u.hp < u.maxHp).length, 3)

  // Reset HP; Ultimate R (Starfall) caps at 5 units.
  for (const u of units) u.hp = u.maxHp
  assert.equal(ULT_UNIT_LIMIT, 5)
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: 6, z: 0 }).ok, true)
  stepTo(state, 28)
  assert.equal(units.filter(u => u.hp < u.maxHp).length, 5)
})

test('self-cast skills ignore target point, centre on hero, and never create castIntent', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 10
  silenceTurrets(state)
  const vanguard = setHeroLevel(state, 0, 4)
  placeHero(state, 0, -5, 2)
  placeHero(state, 1, 55, 0)

  // Cast E (Guardian's Oath, range 0) with a far target point (50, -8) -> ignores target, centres on (-5, 2), no castIntent.
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 2, x: 50, z: -8 }).ok, true)
  assert.equal(vanguard.castIntent, undefined)
  assert.equal(vanguard.pendingCast?.x, -5)
  assert.equal(vanguard.pendingCast?.z, 2)
  stepTo(state, 11)
  assert.ok((vanguard.shield ?? 0) > 0)

  // Cast R (Bastion Challenge, range 0) with a far target point -> centres on (-5, 2), no castIntent.
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: 60, z: 9 }).ok, true)
  assert.equal(vanguard.castIntent, undefined)
  assert.equal(vanguard.pendingCast?.x, -5)
  assert.equal(vanguard.pendingCast?.z, 2)
})

test('matchView exposes enemy windup, status booleans, and zones only inside vision without leaking cooldowns/intents', () => {
  const state = heroGame('arcanist', 'ranger')
  state.tick = 10
  silenceTurrets(state)
  const left = placeHero(state, 0, 0, 0)
  const right = placeHero(state, 1, 12, 0) // Visible to side 0 (distance 12 <= 19)
  left.nextAttack = 999
  right.nextAttack = 999

  // Right hero casts Piercing Arrow (line windup toward x = 0) and has statuses & cooldowns.
  assert.equal(applyCommand(state, 1, { type: 'hero-skill', skill: 0, x: 0, z: 0 }).ok, true)
  right.stunUntil = 25
  right.slowUntil = 30
  right.slowFactor = .6
  right.shield = 100
  right.shieldUntil = 40

  // Place one enemy zone inside side 0 vision (x = 8) and one outside side 0 vision (x = 40).
  state.heroZones.push(
    { id: state.nextId++, side: 1, kind: 'ranger', skill: 2, x: 8, z: 0, radius: 2.2, until: 70, nextPulseAt: 20 },
    { id: state.nextId++, side: 1, kind: 'ranger', skill: 2, x: 40, z: 0, radius: 2.2, until: 70, nextPulseAt: 20 },
  )

  const view0 = matchView(state, 0)
  const seenEnemy = view0.heroes?.[1]
  assert.ok(seenEnemy)
  assert.equal(seenEnemy.windup?.shape, 'line')
  assert.equal(seenEnemy.windup?.skill, 0)
  assert.equal(seenEnemy.windup?.originX, 12)
  assert.equal(seenEnemy.stunned, true)
  assert.equal(seenEnemy.slowed, true)
  assert.equal(seenEnemy.shielded, true)
  // Does not leak raw timers, shield values, or cooldowns.
  assert.deepEqual(seenEnemy.cooldowns, [0, 0, 0, 0])
  assert.equal(seenEnemy.stunUntil, undefined)
  assert.equal(seenEnemy.slowUntil, undefined)
  assert.equal(seenEnemy.shield, undefined)
  assert.equal(seenEnemy.castIntent, undefined)
  // Only the in-vision enemy zone is exposed.
  assert.equal(view0.heroZones.length, 1)
  assert.equal(view0.heroZones[0].x, 8)

  // Enemy circle windup outside vision is hidden even when enemy hero itself is at edge of vision.
  right.x = 18
  right.pendingCast = { skill: 3, x: 30, z: 0, originX: 18, originZ: 0, resolveAt: 20 }
  const hiddenWindupView = matchView(state, 0)
  assert.ok(hiddenWindupView.heroes?.[1])
  assert.equal(hiddenWindupView.heroes?.[1]?.windup, undefined)

  // Own hero always sees its own windup and zones regardless of fog.
  const view1 = matchView(state, 1)
  assert.equal(view1.heroes?.[1]?.windup?.skill, 3)
  assert.equal(view1.heroZones.length, 2)
})

test('normalizeGame defaults missing heroZones and legacy pendingCast fields', () => {
  const state = heroGame('arcanist', 'ranger')
  state.tick = 25
  delete (state as unknown as Record<string, unknown>).heroZones
  state.heroes![0].pendingCast = { skill: 0, x: 5, z: 0 } as unknown as Hero['pendingCast']

  normalizeGame(state)

  assert.deepEqual(state.heroZones, [])
  assert.equal(state.heroes![0].pendingCast?.originX, state.heroes![0].x)
  assert.equal(state.heroes![0].pendingCast?.originZ, state.heroes![0].z)
  assert.equal(state.heroes![0].pendingCast?.resolveAt, 25)
})

test('heroSkill events carry the skill index in state and matchView', () => {
  const state = heroGame('ranger', 'vanguard')
  state.tick = 10
  silenceTurrets(state)
  const ranger = setHeroLevel(state, 0, 4)
  placeHero(state, 0, 0, 0)
  placeHero(state, 1, 8, 0) // Visible to side 0 and sees side 0
  ranger.nextAttack = 999
  hero(state, 1).nextAttack = 999

  for (const skill of [0, 1, 2, 3] as const) {
    ranger.cooldowns = [0, 0, 0, 0]
    assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill, x: 4, z: 0 }).ok, true)
    const resolveAt = ranger.pendingCast!.resolveAt
    stepTo(state, resolveAt)
    const rawEvent = state.events.findLast(event => event.kind === 'heroSkill')
    assert.ok(rawEvent)
    assert.equal(rawEvent.skill, skill)
    assert.equal(rawEvent.side, 0)

    const ownView = matchView(state, 0)
    assert.equal(ownView.events.findLast(event => event.kind === 'heroSkill')?.skill, skill)
    const enemyView = matchView(state, 1)
    assert.equal(enemyView.events.findLast(event => event.kind === 'heroSkill')?.skill, skill)
  }
})

test('matchView exposes HeroView.taunting for own and visible enemy only without leaking timers', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 10
  silenceTurrets(state)
  const vanguard = setHeroLevel(state, 0, 4)
  placeHero(state, 0, -25, 0) // Outside enemy outer turret vision
  const ranger = placeHero(state, 1, -15, 0) // Within hero vision (10 <= 19)
  vanguard.nextAttack = 999
  ranger.nextAttack = 999

  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: -25, z: 0 }).ok, true)
  stepTo(state, 15) // Bastion Challenge resolves: tauntUntil = 50, tauntRadius = 7

  const ownView = matchView(state, 0)
  assert.equal(ownView.heroes?.[0]?.taunting, true)

  const enemyView = matchView(state, 1)
  assert.equal(enemyView.heroes?.[0]?.taunting, true)
  assert.equal(enemyView.heroes?.[0]?.tauntUntil, undefined)
  assert.equal(enemyView.heroes?.[0]?.tauntRadius, undefined)

  // Move enemy far away so Vanguard is in fog: enemy view hides Vanguard completely.
  placeHero(state, 1, 55, 0)
  const foggedView = matchView(state, 1)
  assert.equal(foggedView.heroes?.[0], null)

  // After taunt expires, taunting is no longer set on either view.
  placeHero(state, 1, -15, 0)
  stepTo(state, 50)
  assert.equal(matchView(state, 0).heroes?.[0]?.taunting, undefined)
  assert.equal(matchView(state, 1).heroes?.[0]?.taunting, undefined)
})

test('heroDown event includes bounty gold when an enemy hero is slain', () => {
  const state = heroGame('arcanist', 'ranger')
  state.tick = 10
  silenceTurrets(state)
  const arcanist = placeHero(state, 0, 0, 0)
  const ranger = setHeroLevel(state, 1, 4) // Bounty = 30 + 8 * 4 = 62
  placeHero(state, 1, 5, 0)
  ranger.hp = 20
  arcanist.nextAttack = 999
  ranger.nextAttack = 999

  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 5, z: 0 }).ok, true)
  stepTo(state, 16)
  const down = state.events.findLast(event => event.kind === 'heroDown')
  assert.ok(down)
  assert.equal(down.side, 1)
  assert.match(down.text, /\(\+62g\)/)
})
