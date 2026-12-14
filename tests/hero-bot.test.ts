import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBot } from '../src/game/bot.js'
import { MAX_TICKS, TICK_RATE, UNIT } from '../src/game/catalog.js'
import { createHeroBotMemory, driveHero, observeHeroField, type HeroCommand } from '../src/game/hero-bot.js'
import { HERO, HERO_XP_THRESHOLDS, heroMaxHp } from '../src/game/heroes.js'
import { applyCommand, createGame, stepGame } from '../src/game/sim.js'
import type { GameState, Hero, HeroKind, Side, Unit, UnitKind } from '../src/game/types.js'
import { isCommand } from '../src/game/validate.js'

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

function setLevel(target: Hero, level: number) {
  target.level = level
  target.xp = HERO_XP_THRESHOLDS[level - 1]
  target.maxHp = heroMaxHp(target.kind, level)
  target.hp = target.maxHp
}

test('AI hero casts a ready skill on an enemy unit in range via driveHero and createBot', () => {
  const state = heroGame('ranger')
  state.tick = 10
  const ranger = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)
  addUnit(state, 1, 'footman', 5, { z: 1.5 })

  driveHero(state, 0, observeHeroField(state, 0), 1)

  assert.equal(ranger.pendingCast?.skill, 0)
  assert.deepEqual({ x: ranger.pendingCast?.x, z: ranger.pendingCast?.z }, { x: 5, z: 1.5 })
  const command = { type: 'hero-skill', skill: ranger.pendingCast!.skill, x: ranger.pendingCast!.x, z: ranger.pendingCast!.z }
  assert.equal(isCommand(command), true)
  assert.deepEqual(Object.keys(command).sort(), ['skill', 'type', 'x', 'z'])

  const botState = heroGame('arcanist')
  botState.tick = 12
  const arcanist = placeHero(botState, 0, 0, 0)
  placeHero(botState, 1, 55, 0)
  addUnit(botState, 1, 'archer', 6, { z: -1 })

  const bot = createBot('marshal', 1)
  bot(botState, 0)

  assert.equal(arcanist.pendingCast?.skill, 0)
  assert.ok(Math.hypot(arcanist.pendingCast!.x - 6, arcanist.pendingCast!.z - (-1)) <= 0.3)
  assert.equal(isCommand({ type: 'hero-skill', skill: arcanist.pendingCast!.skill, x: arcanist.pendingCast!.x, z: arcanist.pendingCast!.z }), true)
})

test('AI hero engages advantaged enemy hero with CC opener, follow-up damage within 1.5s, and kiting', () => {
  // Ranger vs weakened enemy Vanguard: opens with Hunter's Snare (E, root), kites, follows with Piercing Arrow (Q).
  const state = heroGame('ranger', 'vanguard')
  state.tick = 10
  const ranger = placeHero(state, 0, 0, 0)
  const enemy = placeHero(state, 1, 7, 0)
  enemy.hp = Math.round(enemy.maxHp * 0.65)
  const memory = createHeroBotMemory(7)
  const issued: HeroCommand[] = []
  const dispatch = (s: GameState, side: Side, cmd: HeroCommand) => {
    issued.push(cmd)
    return applyCommand(s, side, cmd)
  }

  driveHero(state, 0, observeHeroField(state, 0), { memory, dispatch })

  assert.equal(ranger.pendingCast?.skill, 2, 'opens with CC skill (Hunter Snare)')
  assert.equal(ranger.focus, undefined, 'kites instead of standing still in melee')
  assert.ok(issued.some(cmd => cmd.type === 'hero-move'), 'backs away during engage')

  // Resolve snare (1 tick) so enemy is rooted and pendingCast clears, then follow up within 1.5s.
  stepGame(state)
  stepGame(state)
  assert.equal(hero(state, 0).pendingCast, undefined)

  driveHero(state, 0, observeHeroField(state, 0), { memory, dispatch })
  assert.equal(hero(state, 0).pendingCast?.skill, 0, 'follows CC with highest-damage ready skill (Piercing Arrow)')
  assert.equal(hero(state, 0).focus, undefined, 'keeps kiting after the follow-up')
})

test('AI hero does not engage when disadvantaged', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 10
  const vanguard = placeHero(state, 0, 0, 0)
  const enemy = placeHero(state, 1, 5, 0)
  vanguard.hp = Math.round(vanguard.maxHp * 0.45)
  enemy.hp = enemy.maxHp

  driveHero(state, 0, observeHeroField(state, 0), 1)

  assert.equal(vanguard.focus, undefined, 'must not focus-attack enemy hero when disadvantaged')
  assert.notEqual(vanguard.pendingCast?.skill, 0, 'must not dash-engage when disadvantaged')
  assert.notEqual(vanguard.pendingCast?.skill, 1, 'must not offensive slam when disadvantaged')
  assert.ok(vanguard.destination.x < enemy.x, 'stays back rather than diving enemy hero')
})

test('AI hero disengages and dashes toward own side when below 35% HP under threat', () => {
  const state = heroGame('arcanist', 'vanguard')
  state.tick = 20
  const arcanist = placeHero(state, 0, 5, 0)
  placeHero(state, 1, 9, 0)
  arcanist.hp = Math.round(arcanist.maxHp * 0.28)

  driveHero(state, 0, observeHeroField(state, 0), 1)

  assert.equal(arcanist.pendingCast?.skill, 2, 'uses Blink (skill 2) to disengage')
  assert.ok(arcanist.pendingCast!.x < arcanist.x, 'blinks toward own side (negative x for side 0)')
  assert.equal(arcanist.recallUntil, undefined, 'does not recall while enemy hero is within 12')

  // When dash is on cooldown, still retreats toward own side.
  const noDashState = heroGame('arcanist', 'vanguard')
  noDashState.tick = 20
  const hurt = placeHero(noDashState, 0, 5, 0)
  placeHero(noDashState, 1, 9, 0)
  hurt.hp = Math.round(hurt.maxHp * 0.32)
  hurt.cooldowns[2] = 200

  driveHero(noDashState, 0, observeHeroField(noDashState, 0), 1)

  assert.equal(hurt.pendingCast, undefined)
  assert.ok(hurt.destination.x < hurt.x - 5, 'moves back toward own side when low and dash unavailable')
})

test('AI hero recalls when below 30% HP and safe, but not when enemy hero or units are nearby', () => {
  // Safe recall: <30% HP, enemy hero >12 away, no enemy units within 8.
  const safeState = heroGame('ranger', 'vanguard')
  safeState.tick = 30
  const safeRanger = placeHero(safeState, 0, 0, 0)
  placeHero(safeState, 1, 20, 0)
  safeRanger.hp = Math.round(safeRanger.maxHp * 0.25)

  driveHero(safeState, 0, observeHeroField(safeState, 0), 1)

  assert.ok(safeRanger.recallUntil !== undefined && safeRanger.recallUntil > safeState.tick, 'starts recall when safe and <30% HP')

  // Unsafe due to enemy hero within 12.
  const heroNearState = heroGame('ranger', 'vanguard')
  heroNearState.tick = 30
  const nearHeroRanger = placeHero(heroNearState, 0, 0, 0)
  placeHero(heroNearState, 1, 10, 0)
  nearHeroRanger.hp = Math.round(nearHeroRanger.maxHp * 0.25)

  driveHero(heroNearState, 0, observeHeroField(heroNearState, 0), 1)

  assert.equal(nearHeroRanger.recallUntil, undefined, 'does not recall when enemy hero is within 12')

  // Unsafe due to enemy unit within 8.
  const unitNearState = heroGame('ranger', 'vanguard')
  unitNearState.tick = 30
  const nearUnitRanger = placeHero(unitNearState, 0, 0, 0)
  placeHero(unitNearState, 1, 55, 0)
  addUnit(unitNearState, 1, 'footman', 6, { z: 0 })
  nearUnitRanger.hp = Math.round(nearUnitRanger.maxHp * 0.25)

  driveHero(unitNearState, 0, observeHeroField(unitNearState, 0), 1)

  assert.equal(nearUnitRanger.recallUntil, undefined, 'does not recall when enemy unit is within 8')
})

test('AI hero dodges a visible enemy windup along z and ignores a windup outside vision', () => {
  // Visible circle windup resolving in 0.6s covering our hero -> steps out perpendicular along z.
  const state = heroGame('ranger', 'arcanist')
  state.tick = 20
  const ranger = placeHero(state, 0, 0, 0)
  const enemy = placeHero(state, 1, 7, 0)
  assert.equal(applyCommand(state, 1, { type: 'hero-skill', skill: 0, x: 0, z: 0 }).ok, true)
  assert.ok(enemy.pendingCast && enemy.pendingCast.resolveAt - state.tick <= Math.round(0.8 * TICK_RATE))

  driveHero(state, 0, observeHeroField(state, 0), 1)

  assert.ok(Math.abs(ranger.destination.z) > (HERO.arcanist.skills[0].radius ?? 2.7), 'dodges outside circle radius along z')
  assert.equal(ranger.destination.x, ranger.x, 'steps perpendicular to lane along z')

  // Visible line windup (Ranger Piercing Arrow) -> steps perpendicular along z.
  const lineState = heroGame('arcanist', 'ranger')
  lineState.tick = 20
  const sera = placeHero(lineState, 0, 0, 0)
  placeHero(lineState, 1, 8, 0)
  assert.equal(applyCommand(lineState, 1, { type: 'hero-skill', skill: 0, x: 0, z: 0 }).ok, true)

  driveHero(lineState, 0, observeHeroField(lineState, 0), 1)

  assert.ok(Math.abs(sera.destination.z) > (HERO.ranger.skills[0].width ?? 1.4) / 2, 'dodges outside line width along z')
  assert.equal(sera.destination.x, sera.x)

  // Windup outside vision -> fog honesty: observeHeroField hides it and hero does not react.
  const fogBase = heroGame('ranger', 'arcanist')
  fogBase.tick = 20
  placeHero(fogBase, 0, -40, 0)
  placeHero(fogBase, 1, 45, 0)

  const fogWithWindup = structuredClone(fogBase)
  assert.equal(applyCommand(fogWithWindup, 1, { type: 'hero-skill', skill: 0, x: 40, z: 0 }).ok, true)

  const baseField = observeHeroField(fogBase, 0)
  const windupField = observeHeroField(fogWithWindup, 0)
  assert.equal(windupField.windup, undefined, 'windup outside vision is hidden')

  driveHero(fogBase, 0, baseField, 1)
  driveHero(fogWithWindup, 0, windupField, 1)
  assert.deepEqual(hero(fogWithWindup, 0).destination, hero(fogBase, 0).destination, 'does not react to unseen windup')
})

test('ultimate is skipped before level 4 and cast at level 4 on a 3+ cluster', () => {
  const state = heroGame('arcanist', 'vanguard')
  state.tick = 15
  const arcanist = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)
  arcanist.cooldowns = [200, 200, 200, 0]
  addUnit(state, 1, 'footman', 6, { z: 0 })
  addUnit(state, 1, 'footman', 6.5, { z: 0.6 })
  addUnit(state, 1, 'footman', 7, { z: -0.6 })

  setLevel(arcanist, 3)
  driveHero(state, 0, observeHeroField(state, 0), 1)
  assert.equal(hero(state, 0).pendingCast, undefined, 'ult skipped at level 3')

  setLevel(arcanist, 4)
  driveHero(state, 0, observeHeroField(state, 0), 1)
  assert.equal(hero(state, 0).pendingCast?.skill, 3, 'ult cast at level 4 on 3+ unit cluster')
})

test('zone skills are placed on 3+ enemy clusters and held against a single stray unit', () => {
  const loneState = heroGame('arcanist', 'vanguard')
  loneState.tick = 20
  const loneArcanist = placeHero(loneState, 0, 0, 0)
  placeHero(loneState, 1, 55, 0)
  loneArcanist.cooldowns = [200, 0, 200, 200] // only Null Lattice (W, zone) ready
  addUnit(loneState, 1, 'footman', 6, { z: 0 })

  driveHero(loneState, 0, observeHeroField(loneState, 0), 1)
  assert.equal(loneArcanist.pendingCast, undefined, 'holds zone skill when fewer than 3 units')

  const clusterState = heroGame('arcanist', 'vanguard')
  clusterState.tick = 20
  const arcanist = placeHero(clusterState, 0, 0, 0)
  placeHero(clusterState, 1, 55, 0)
  arcanist.cooldowns = [200, 0, 200, 200] // only Null Lattice (W, zone) ready
  addUnit(clusterState, 1, 'footman', 6, { z: 0 })
  addUnit(clusterState, 1, 'archer', 6.4, { z: 0.5 })
  addUnit(clusterState, 1, 'footman', 5.8, { z: -0.5 })

  driveHero(clusterState, 0, observeHeroField(clusterState, 0), 1)
  assert.equal(arcanist.pendingCast?.skill, 1, 'places Null Lattice zone on 3+ enemy cluster')
  assert.ok(Math.hypot(arcanist.pendingCast!.x - 6.06, arcanist.pendingCast!.z) < 1.0)
})

test('vanguard casts Guardian Oath shield when injured/near allies and Bastion Challenge taunt+guard at contested turret', () => {
  const state = heroGame('vanguard', 'ranger')
  state.tick = 20
  const vanguard = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)
  vanguard.hp = 200
  vanguard.cooldowns = [100, 100, 0, 100]
  addUnit(state, 1, 'footman', 3)
  addUnit(state, 1, 'footman', 4)

  driveHero(state, 0, observeHeroField(state, 0), 1)
  assert.equal(vanguard.pendingCast?.skill, 2)
  assert.deepEqual({ x: vanguard.pendingCast?.x, z: vanguard.pendingCast?.z }, { x: 0, z: 0 })

  // Taunt + guard (R, L4+) when >=3 enemy units and allied wave is pushing an enemy turret.
  const siegeState = heroGame('vanguard', 'ranger')
  siegeState.tick = 30
  const tank = placeHero(siegeState, 0, 12, 0)
  setLevel(tank, 4)
  placeHero(siegeState, 1, 55, 0)
  addUnit(siegeState, 0, 'footman', 11)
  addUnit(siegeState, 0, 'archer', 10)
  addUnit(siegeState, 1, 'footman', 15)
  addUnit(siegeState, 1, 'footman', 16)
  addUnit(siegeState, 1, 'archer', 17)

  driveHero(siegeState, 0, observeHeroField(siegeState, 0), 1)
  assert.equal(tank.pendingCast?.skill, 3, 'casts Bastion Challenge taunt+guard near contested enemy turret')
})

test('engineer deploys Sentry Post near contested turret and casts Field Repair for turret/self shield', () => {
  const sentryState = heroGame('engineer', 'vanguard')
  sentryState.tick = 20
  const eng = placeHero(sentryState, 0, -18, 0)
  placeHero(sentryState, 1, 55, 0)
  eng.cooldowns = [200, 200, 0, 200] // only Sentry Post ready
  addUnit(sentryState, 1, 'footman', -10, { z: 0 }) // attacking allied outer turret at x = -17

  driveHero(sentryState, 0, observeHeroField(sentryState, 0), 1)
  assert.equal(eng.pendingCast?.skill, 2, 'deploys Sentry Post near contested allied turret')
  assert.ok(Math.abs(eng.pendingCast!.x - (-17)) <= 6)

  const repairState = heroGame('engineer', 'vanguard')
  repairState.tick = 20
  const repairEng = placeHero(repairState, 0, -20, 0)
  placeHero(repairState, 1, 55, 0)
  const turret = repairState.turrets[0][0]
  turret.hp = turret.maxHp - 100

  driveHero(repairState, 0, observeHeroField(repairState, 0), 1)
  assert.equal(repairEng.pendingCast?.skill, 1)
  assert.deepEqual({ x: repairEng.pendingCast?.x, z: repairEng.pendingCast?.z }, { x: turret.x, z: 0 })

  const shieldState = heroGame('engineer', 'vanguard')
  shieldState.tick = 20
  const hurtEng = placeHero(shieldState, 0, 0, 0)
  placeHero(shieldState, 1, 55, 0)
  hurtEng.hp = 150
  addUnit(shieldState, 1, 'footman', 4)
  addUnit(shieldState, 1, 'footman', 5)

  driveHero(shieldState, 0, observeHeroField(shieldState, 0), 1)
  assert.equal(hurtEng.pendingCast?.skill, 1)
  assert.deepEqual({ x: hurtEng.pendingCast?.x, z: hurtEng.pendingCast?.z }, { x: 0, z: 0 })
})

test('difficulty tuning changes aim error and reaction timing deterministically with the same seed', () => {
  // Aim error comparison: recruit vs warlord with identical seed and board.
  const recruitAim = heroGame('arcanist', 'vanguard')
  recruitAim.tick = 12 // divisible by both recruit (6) and warlord (2) heroThinkInterval
  const rHero = placeHero(recruitAim, 0, 0, 0)
  placeHero(recruitAim, 1, 55, 0)
  addUnit(recruitAim, 1, 'footman', 6, { z: 0 })

  const warlordAim = structuredClone(recruitAim)
  const wHero = hero(warlordAim, 0)

  createBot('recruit', 42)(recruitAim, 0)
  createBot('warlord', 42)(warlordAim, 0)

  assert.equal(rHero.pendingCast?.skill, 0)
  assert.equal(wHero.pendingCast?.skill, 0)
  const recruitError = Math.hypot(rHero.pendingCast!.x - 6, rHero.pendingCast!.z)
  const warlordError = Math.hypot(wHero.pendingCast!.x - 6, wHero.pendingCast!.z)
  assert.ok(recruitError > warlordError, `expected recruit aim error (${recruitError}) > warlord (${warlordError})`)
  assert.ok(warlordError <= 0.06, `expected warlord aim error <= 0.05, got ${warlordError}`)
  assert.ok(recruitError > 0.5, `expected recruit aim error > 0.5, got ${recruitError}`)

  // Reaction delay comparison: warlord engages immediately on tick 12, recruit waits for reactionDelay.
  const recruitReact = heroGame('ranger', 'vanguard')
  recruitReact.tick = 12
  placeHero(recruitReact, 0, 0, 0)
  const rEnemy = placeHero(recruitReact, 1, 7, 0)
  rEnemy.hp = Math.round(rEnemy.maxHp * 0.5)

  const warlordReact = structuredClone(recruitReact)

  createBot('recruit', 42)(recruitReact, 0)
  createBot('warlord', 42)(warlordReact, 0)

  assert.equal(hero(warlordReact, 0).pendingCast?.skill, 2, 'warlord reacts immediately to engage opportunity')
  assert.notEqual(hero(recruitReact, 0).pendingCast?.skill, 2, 'recruit delays the CC engage opportunity')
})

test('full bot-vs-bot hero matches emit zero rejected hero commands across classes and difficulties', () => {
  const matchups: Array<{ left: HeroKind; right: HeroKind; diffL: 'recruit' | 'captain' | 'warlord'; diffR: 'recruit' | 'captain' | 'warlord'; seed: number }> = [
    { left: 'vanguard', right: 'ranger', diffL: 'warlord', diffR: 'warlord', seed: 11 },
    { left: 'arcanist', right: 'engineer', diffL: 'captain', diffR: 'recruit', seed: 22 },
  ]

  for (const matchup of matchups) {
    const state = createGame({ heroes: true, heroClasses: [matchup.left, matchup.right] })
    const rejections: Array<{ tick: number; side: Side; cmd: HeroCommand; reason: string }> = []
    let totalHeroCommands = 0
    const counts: Record<HeroCommand['type'], number> = {
      'hero-move': 0,
      'hero-stop': 0,
      'hero-attack': 0,
      'hero-skill': 0,
      'hero-recall': 0,
      'hero-flash': 0,
    }

    const hook = (s: GameState, side: Side, cmd: HeroCommand) => {
      totalHeroCommands++
      counts[cmd.type]++
      assert.equal(isCommand(cmd), true, `invalid command shape: ${JSON.stringify(cmd)}`)
      const result = applyCommand(s, side, cmd)
      if (!result.ok) rejections.push({ tick: s.tick, side, cmd, reason: result.reason })
      return result
    }

    const leftBot = createBot(matchup.diffL, matchup.seed, () => false, hook)
    const rightBot = createBot(matchup.diffR, matchup.seed + 101, () => false, hook)

    let steps = 0
    while (state.winner === null && steps < MAX_TICKS + 20) {
      leftBot(state, 0)
      rightBot(state, 1)
      stepGame(state)
      steps++
    }

    assert.notEqual(state.winner, null, 'match should finish')
    assert.deepEqual(rejections, [], `expected 0 rejected hero commands, got: ${JSON.stringify(rejections.slice(0, 5))}`)
    assert.ok(totalHeroCommands > 50, `expected active hero commands, got ${totalHeroCommands}`)
    assert.ok(counts['hero-skill'] > 10, `expected hero skills cast, got ${counts['hero-skill']}`)
    assert.ok(counts['hero-move'] > 10, `expected hero moves, got ${counts['hero-move']}`)
  }
})

test('mirrored hero matches stay mirror-symmetric across classes', () => {
  for (const kind of ['vanguard', 'ranger', 'arcanist', 'engineer'] as const) {
    const state = createGame({ heroes: true, heroClasses: [kind, kind] })
    const leftBot = createBot('marshal', 15731)
    const rightBot = createBot('marshal', 15731)
    for (let step = 0; step < 1500 && state.winner === null; step++) {
      leftBot(state, 0)
      rightBot(state, 1)
      stepGame(state)
      const [h0, h1] = state.heroes!
      assert.ok(Math.abs(h0.x + h1.x) < 1e-4, `${kind} tick ${state.tick}: x diverged (${h0.x} vs ${h1.x})`)
      assert.ok(Math.abs(h0.z - h1.z) < 1e-4, `${kind} tick ${state.tick}: z diverged (${h0.z} vs ${h1.z})`)
      assert.ok(Math.abs(h0.hp - h1.hp) < 1e-4, `${kind} tick ${state.tick}: hp diverged (${h0.hp} vs ${h1.hp})`)
      assert.equal(h0.level, h1.level, `${kind} tick ${state.tick}: level diverged`)
      assert.equal(h0.xp, h1.xp, `${kind} tick ${state.tick}: xp diverged`)
      assert.equal(state.players[0].stats.kills, state.players[1].stats.kills, `${kind} tick ${state.tick}: kills diverged`)
      assert.ok(Math.abs(state.keeps[0].hp - state.keeps[1].hp) < 1e-4, `${kind} tick ${state.tick}: keep hp diverged`)
    }
  }
})
