import assert from 'node:assert/strict'
import { test } from 'node:test'
import { STRUCTURE_DAMAGE_START, TICK_RATE, UNIT } from '../src/game/catalog.js'
import { stepCombat } from '../src/game/combat.js'
import { HERO, HERO_DEPTH, HERO_KINDS, HERO_STRUCTURE_RAMP_GAIN, createHero, heroBountyGold, heroRespawnTicks, heroStructureRamp, stepHeroes } from '../src/game/heroes.js'
import { applyCommand, createGame } from '../src/game/sim.js'
import type { GameState, Hero, HeroKind, HeroSkill, Side, Unit, UnitKind } from '../src/game/types.js'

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

function resolveCast(state: GameState, side: Side = 0) {
  const caster = hero(state, side)
  const resolveAt = caster.pendingCast?.resolveAt ?? state.tick + 1
  while (state.tick < resolveAt) {
    state.tick++
    stepHeroes(state)
  }
}

test('hero catalog exposes four distinct heroes with three skills and a longer-cooldown ultimate', () => {
  assert.deepEqual([...HERO_KINDS], ['vanguard', 'ranger', 'arcanist', 'engineer'])
  for (const kind of HERO_KINDS) {
    const definition = HERO[kind]
    assert.equal(definition.skills.length, 4)
    assert.ok(definition.hp >= 500)
    assert.ok(definition.speed > 0)
    assert.ok(definition.attack.damage > 0)
    assert.ok(definition.skills.every(skill => skill.name && skill.description && skill.range >= 0 && skill.cooldown > 0))
    assert.ok(definition.skills[3].cooldown > Math.max(...definition.skills.slice(0, 3).map(skill => skill.cooldown)))
  }

  const left = createHero(0, 'vanguard')
  const right = createHero(1, 'ranger')
  assert.equal(left.x, -55)
  assert.equal(right.x, 55)
  assert.equal(left.z, 0)
  assert.equal(left.hp, HERO.vanguard.hp)
  assert.deepEqual(left.destination, { x: -55, z: 0 })
  assert.deepEqual(left.cooldowns, [0, 0, 0, 0])
  assert.equal(left.moveSequence, 0)
})

test('every hero skill is a usable cast that resolves and emits heroSkill', () => {
  for (const kind of HERO_KINDS) {
    for (const skill of [0, 1, 2, 3] as const) {
      const state = heroGame(kind)
      state.tick = 4
      const caster = placeHero(state, 0, 0)
      if (skill === 3) caster.level = 4
      placeHero(state, 1, 55)
      const result = applyCommand(state, 0, { type: 'hero-skill', skill: skill as HeroSkill, x: 0, z: 0 })
      assert.equal(result.ok, true, `${kind} skill ${skill}: ${result.ok ? '' : result.reason}`)
      assert.equal(hero(state, 0).cooldowns[skill], 4 + HERO[kind].skills[skill].cooldown * TICK_RATE)
      assert.equal(hero(state, 0).pendingCast?.skill, skill)
      resolveCast(state)
      assert.equal(hero(state, 0).pendingCast, undefined)
      assert.ok(state.events.some(event => event.kind === 'heroSkill' && event.z === 0))
    }
  }
})

test('hero commands are disabled when the match has no heroes', () => {
  const state = createGame()
  assert.equal(state.heroes, null)
  const move = applyCommand(state, 0, { type: 'hero-move', x: 0, z: 0, sequence: 1 })
  assert.equal(move.ok, false)
  stepHeroes(state)
  stepCombat(state)
  assert.equal(state.events.some(event => event.kind.startsWith('hero')), false)
})

test('a sequenced stop halts at the authoritative position and ignores older waypoints', () => {
  const state = heroGame('ranger')
  const ranger = hero(state, 0)
  const start = ranger.x
  assert.ok(applyCommand(state, 0, { type: 'hero-move', x: 0, z: 4, sequence: 1 }).ok)
  for (let tick = 0; tick < 4; tick++) stepHeroes(state)
  assert.ok(ranger.x > start)
  assert.ok(applyCommand(state, 0, { type: 'hero-stop', sequence: 2 }).ok)
  const stopped = { x: ranger.x, z: ranger.z }
  assert.deepEqual(ranger.destination, stopped)
  assert.ok(applyCommand(state, 0, { type: 'hero-move', x: 0, z: 4, sequence: 1 }).ok)
  stepHeroes(state)
  assert.deepEqual({ x: ranger.x, z: ranger.z }, stopped)
  assert.equal(ranger.moveSequence, 2)
})

test('movement acknowledges sequences, ignores stale orders, and advances at HERO speed per tick', () => {
  const state = heroGame('vanguard')
  state.tick = 1
  const vanguard = hero(state, 0)
  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: -54, z: 0, sequence: 1 }).ok, true)
  assert.equal(vanguard.moveSequence, 1)
  assert.deepEqual(vanguard.destination, { x: -54, z: 0 })

  stepHeroes(state)
  closeTo(vanguard.x, -55 + HERO.vanguard.speed / TICK_RATE)
  assert.equal(vanguard.z, 0)

  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: 0, z: 9, sequence: 1 }).ok, true)
  assert.deepEqual(vanguard.destination, { x: -54, z: 0 })
  assert.equal(vanguard.moveSequence, 1)

  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: -53, z: 4, sequence: 2 }).ok, true)
  assert.deepEqual(vanguard.destination, { x: -53, z: 4 })
  assert.equal(vanguard.moveSequence, 2)
})

test('movement and skill targets are bounded to the two-dimensional field', () => {
  const state = heroGame('ranger')
  const move = applyCommand(state, 0, { type: 'hero-move', x: 0, z: HERO_DEPTH + .1, sequence: 1 })
  assert.equal(move.ok, false)
  const skill = applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 65.1, z: 0 })
  assert.equal(skill.ok, false)
})

test('skills respect range and cooldowns and empty ground casts are still valid', () => {
  const state = heroGame('ranger')
  state.tick = 7
  const ranger = placeHero(state, 0, 0)
  const target = { x: 5, z: 4 }
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, ...target }).ok, true)
  assert.equal(ranger.cooldowns[0], 7 + HERO.ranger.skills[0].cooldown * TICK_RATE)
  assert.equal(ranger.strike, undefined)

  const whileCasting = applyCommand(state, 0, { type: 'hero-skill', skill: 1, ...target })
  assert.equal(whileCasting.ok, false)
  if (!whileCasting.ok) assert.match(whileCasting.reason, /already casting/)

  resolveCast(state)
  assert.deepEqual(ranger.strike, { ...target, tick: 7 + Math.round(.25 * TICK_RATE) })
  const again = applyCommand(state, 0, { type: 'hero-skill', skill: 0, ...target })
  assert.equal(again.ok, false)
  if (!again.ok) assert.match(again.reason, /cooldown/)

  const outOfRange = applyCommand(state, 1, { type: 'hero-skill', skill: 1, x: -20, z: 0 })
  assert.equal(outOfRange.ok, true)
  assert.deepEqual(hero(state, 1).castIntent, { skill: 1, x: -20, z: 0 })
  assert.equal(hero(state, 1).cooldowns[1], 0)
  assert.equal(hero(state, 1).pendingCast, undefined)
})

test('ranger piercing arrow uses authoritative targets and damages units in the line', () => {
  const state = heroGame('ranger')
  state.tick = 3
  placeHero(state, 0, 0).nextAttack = 999
  placeHero(state, 1, 55)
  const archer = addUnit(state, 1, 'archer', 5)
  const outside = addUnit(state, 1, 'archer', 5, { z: 2 })

  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 5, z: 0 }).ok, true)
  assert.equal(archer.hp, archer.maxHp)
  resolveCast(state)

  closeTo(archer.hp, archer.maxHp - (HERO.ranger.skills[0].unitDamage ?? 0))
  assert.equal(outside.hp, outside.maxHp)
})

test('vanguard slam damages and slows while Guardian oath shields the hero and heals nearby allied units', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 2
  const vanguard = placeHero(state, 0, 0)
  vanguard.nextAttack = 999
  placeHero(state, 1, 55)
  const enemy = addUnit(state, 1, 'footman', 2)
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 1, x: 2, z: 0 }).ok, true)
  resolveCast(state)
  closeTo(enemy.hp, enemy.maxHp - (HERO.vanguard.skills[1].unitDamage ?? 0))
  assert.equal(enemy.slowUntil, state.tick + Math.round(1.6 * TICK_RATE))

  vanguard.hp = 500
  const ally = addUnit(state, 0, 'footman', -1, { hp: 50 })
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 2, x: 25, z: 5 }).ok, true)
  resolveCast(state)
  assert.equal(vanguard.shield, HERO.vanguard.skills[2].shield)
  assert.equal(ally.hp, 50 + (HERO.vanguard.skills[2].heal ?? 0))
})

test('ranger snare creates a trap zone that slows units and stuns the first enemy hero entering', () => {
  const state = heroGame('ranger', 'arcanist')
  state.tick = 1
  placeHero(state, 0, 0).nextAttack = 999
  const arcanist = placeHero(state, 1, 1)
  arcanist.nextAttack = 999
  const enemy = addUnit(state, 1, 'footman', 1.5)

  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 2, x: 1, z: 0 }).ok, true)
  resolveCast(state)

  assert.equal(state.heroZones.length, 1)
  assert.equal(arcanist.stunUntil, state.tick + Math.round((HERO.ranger.skills[2].zone?.rootOnEnter ?? 0) * TICK_RATE))
  assert.ok(enemy.slowUntil > state.tick)
})

test('engineer repairs allied turrets and deals bounded siege damage to enemy structures', () => {
  const state = heroGame('engineer')
  state.tick = 6
  placeHero(state, 0, -20)
  const ownTurret = state.turrets[0][0]
  ownTurret.hp = ownTurret.maxHp - 100
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 1, x: ownTurret.x, z: 0 }).ok, true)
  resolveCast(state)
  closeTo(ownTurret.hp, ownTurret.maxHp - 100 + (HERO.engineer.skills[1].turretRepair ?? 0))

  const enemyTurret = state.turrets[1][0]
  placeHero(state, 0, 25)
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: enemyTurret.x, z: 0 }).ok, true)
  resolveCast(state)
  closeTo(enemyTurret.hp, enemyTurret.maxHp - (HERO.engineer.skills[0].structureDamage ?? 0) * heroStructureRamp(state.tick))
})

test('hero structure damage follows the unit structure-damage ramp', () => {
  const state = heroGame('engineer')
  silenceTurrets(state)
  placeHero(state, 1, 55)
  const turret = state.turrets[1][0]

  // Before the ramp starts (6:00) hero siege keeps its full early pressure.
  state.tick = 0
  placeHero(state, 0, 25)
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: turret.x, z: 0 }).ok, true)
  resolveCast(state)
  const early = turret.maxHp - turret.hp
  const base = HERO.engineer.skills[0].structureDamage ?? 0
  closeTo(early, base * heroStructureRamp(state.tick))
  assert.equal(heroStructureRamp(6 * 60 * TICK_RATE), 1)

  // At 12:00 the ramp has reached its plateau and hero siege has scaled with it.
  state.tick = 12 * 60 * TICK_RATE
  const expectedRamp = heroStructureRamp(state.tick)
  closeTo(expectedRamp, 1 + (1.12 - STRUCTURE_DAMAGE_START) * HERO_STRUCTURE_RAMP_GAIN, .001)
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: turret.x, z: 0 }).ok, true)
  resolveCast(state)
  const late = turret.maxHp - turret.hp - early
  closeTo(late, base * expectedRamp)
  assert.ok(late > early, 'hero structure damage grows across the ramp')
})

test('hero basic attacks use deterministic closest targets and credit unit defeats', () => {
  const state = heroGame('vanguard')
  state.tick = 1
  silenceTurrets(state)
  const vanguard = placeHero(state, 0, 0)
  placeHero(state, 1, 55)
  addUnit(state, 1, 'footman', 1.5, { hp: 10 })

  stepHeroes(state)

  assert.equal(state.units.length, 0)
  assert.equal(state.players[0].stats.kills, 1)
  assert.equal(state.players[0].gold, 303)
  assert.deepEqual(vanguard.strike, { x: 1.5, z: 0, tick: 1 })
  assert.equal(vanguard.nextAttack, 1 + Math.round(HERO.vanguard.attack.interval * TICK_RATE))
})

test('mirrored lethal hero attacks resolve simultaneously', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 1
  silenceTurrets(state)
  placeHero(state, 0, 0).hp = 10
  placeHero(state, 1, 1).hp = 10

  stepHeroes(state)

  assert.equal(hero(state, 0).hp, 0)
  assert.equal(hero(state, 1).hp, 0)
  assert.equal(hero(state, 0).respawnAt, 1 + heroRespawnTicks(1))
  assert.equal(hero(state, 1).respawnAt, 1 + heroRespawnTicks(1))
  assert.equal(state.players[0].stats.kills, 1)
  assert.equal(state.players[1].stats.kills, 1)
})

test('units attack heroes, defeat them, and record bounty, kill, and respawn state', () => {
  const state = heroGame('vanguard')
  state.tick = 1
  silenceTurrets(state)
  const vanguard = placeHero(state, 0, 0)
  vanguard.hp = 18
  const footman = addUnit(state, 1, 'footman', 1)
  const before = footman.x

  stepCombat(state)

  assert.equal(footman.x, before)
  assert.equal(vanguard.hp, 0)
  assert.equal(vanguard.respawnAt, 1 + heroRespawnTicks(1))
  assert.equal(state.players[1].stats.kills, 1)
  assert.equal(state.players[1].gold, 300 + heroBountyGold(1))
  assert.deepEqual(footman.strike, { x: 0, z: 0, tick: 1 })
  assert.ok(state.events.some(event => event.kind === 'heroDown' && event.side === 0 && event.x === 0 && event.z === 0))
})

test('dead heroes respawn at their gate with full health and a respawn event', () => {
  const state = heroGame('vanguard')
  const vanguard = placeHero(state, 0, 12, 8)
  vanguard.hp = 0
  vanguard.respawnAt = 5
  state.tick = 5

  stepHeroes(state)

  assert.equal(vanguard.hp, vanguard.maxHp)
  assert.deepEqual({ x: vanguard.x, z: vanguard.z }, { x: -55, z: 0 })
  assert.deepEqual(vanguard.destination, { x: -55, z: 0 })
  assert.equal(vanguard.respawnAt, 0)
  assert.ok(state.events.some(event => event.kind === 'heroRespawn' && event.side === 0 && event.x === -55))
})

test('turrets prioritize a diving hero over shielded units and deal increased hero damage', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 1
  const diving = placeHero(state, 1, -19)
  const shield = addUnit(state, 1, 'shieldbearer', -18)
  const turret = state.turrets[0][0]

  stepCombat(state)

  closeTo(diving.hp, diving.maxHp - 58.3)
  assert.equal(shield.hp, shield.maxHp)
  assert.deepEqual(turret.strike, { x: -19, z: 0, tick: 1 })
})

test('bombard includes heroes in its authoritative ground area', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 1
  silenceTurrets(state)
  const ranger = placeHero(state, 1, 1, 1)
  state.effects.push({ side: 0, ability: 'bombard', until: 1, x: 0 })

  stepCombat(state)

  assert.ok(ranger.hp < ranger.maxHp)
})

test('engineer structure damage uses combat resolution and can end the game through the keep', () => {
  const state = heroGame('engineer')
  state.tick = 16 * 60 * TICK_RATE
  placeHero(state, 0, 56).level = 4
  state.keeps[1].hp = .5
  const gate = state.turrets[1][2]

  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: 65, z: 0 }).ok, true)
  assert.equal(state.keeps[1].hp, .5)
  resolveCast(state)
  assert.equal(state.keeps[1].hp, .5, 'the gate protects the Keep from hero damage')
  gate.hp = 0
  gate.destroyedAt = state.tick
  state.tick = hero(state, 0).cooldowns[3]
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 3, x: 65, z: 0 }).ok, true)
  resolveCast(state)

  assert.equal(state.keeps[1].hp, 0)
  assert.equal(state.winner, 0)
  assert.equal(state.endReason, 'keep')
  assert.ok(state.events.some(event => event.kind === 'victory' && event.side === 0))
})
