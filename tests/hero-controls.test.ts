import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TICK_RATE, UNIT } from '../src/game/catalog.js'
import { stepCombat } from '../src/game/combat.js'
import { HERO, HERO_HASTE_MULTIPLIER, HERO_RECALL_TICKS, stepHeroes } from '../src/game/heroes.js'
import { matchView } from '../src/game/protocol.js'
import { applyCommand, createGame, normalizeGame } from '../src/game/sim.js'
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

function silenceTurrets(state: GameState) {
  for (const turrets of state.turrets) for (const turret of turrets) turret.nextAttack = 9999
}

function closeTo(actual: number, expected: number, epsilon = .011) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
}

test('walk-to-cast walks toward target, converts to pendingCast in range, and starts cooldown only then', () => {
  const state = heroGame('vanguard')
  state.tick = 10
  silenceTurrets(state)
  const vanguard = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)

  // Skill 1 (Oathbreak Slam) range is 3; target is at x = 6 (3 units out of range).
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 1, x: 6, z: 0 }).ok, true)
  assert.deepEqual(vanguard.castIntent, { skill: 1, x: 6, z: 0 })
  assert.deepEqual(vanguard.destination, { x: 6, z: 0 })
  assert.equal(vanguard.pendingCast, undefined)
  assert.equal(vanguard.cooldowns[1], 0)

  // Walk until in range; cooldown must remain 0 until conversion tick.
  let convertedAt = 0
  for (let i = 0; i < 20; i++) {
    state.tick++
    stepHeroes(state)
    if (vanguard.pendingCast) {
      convertedAt = state.tick
      break
    }
    assert.equal(vanguard.cooldowns[1], 0)
    assert.ok(vanguard.castIntent)
  }
  assert.ok(convertedAt > 10)
  assert.equal(vanguard.castIntent, undefined)
  const pending = hero(state, 0).pendingCast
  assert.ok(pending)
  assert.equal(pending.skill, 1)
  assert.equal(pending.x, 6)
  assert.equal(pending.z, 0)
  assert.equal(vanguard.cooldowns[1], convertedAt + HERO.vanguard.skills[1].cooldown * TICK_RATE)
  assert.deepEqual(vanguard.destination, { x: vanguard.x, z: vanguard.z })

  // Step through windup until resolveAt.
  const resolveAt = pending.resolveAt
  while (state.tick < resolveAt) {
    state.tick++
    stepHeroes(state)
  }
  assert.equal(vanguard.pendingCast, undefined)
  assert.ok(state.events.some(event => event.kind === 'heroSkill' && event.side === 0 && event.x === 6))
})

test('castIntent is cancelled by move, stop, attack, recall, another skill, or death', () => {
  const state = heroGame('arcanist')
  state.tick = 5
  silenceTurrets(state)
  const arcanist = placeHero(state, 0, 0, 0)
  placeHero(state, 1, 55, 0)

  const arm = () => {
    assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 0, x: 15, z: 0 }).ok, true)
    assert.ok(arcanist.castIntent)
  }

  arm()
  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: -5, z: 0, sequence: 1 }).ok, true)
  assert.equal(arcanist.castIntent, undefined)

  arm()
  // Stale move sequence must not cancel intent.
  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: -5, z: 0, sequence: 1 }).ok, true)
  assert.ok(arcanist.castIntent)
  assert.equal(applyCommand(state, 0, { type: 'hero-stop', sequence: 2 }).ok, true)
  assert.equal(arcanist.castIntent, undefined)

  arm()
  assert.equal(applyCommand(state, 0, { type: 'hero-attack', x: 10, z: 0, sequence: 3 }).ok, true)
  assert.equal(arcanist.castIntent, undefined)

  arm()
  assert.equal(applyCommand(state, 0, { type: 'hero-recall' }).ok, true)
  assert.equal(arcanist.castIntent, undefined)

  arm()
  assert.equal(applyCommand(state, 0, { type: 'hero-skill', skill: 1, x: 20, z: 0 }).ok, true)
  assert.deepEqual(arcanist.castIntent, { skill: 1, x: 20, z: 0 })

  // Death cancels castIntent.
  arcanist.hp = 10
  addUnit(state, 1, 'footman', 1)
  stepCombat(state)
  assert.equal(arcanist.hp, 0)
  assert.equal(arcanist.castIntent, undefined)
})

test('hero-attack picks visible enemy hero or unit, ignores fogged targets, chases, focuses over closer units, and clears on death', () => {
  const state = heroGame('ranger', 'arcanist')
  state.tick = 10
  silenceTurrets(state)
  const ranger = placeHero(state, 0, 0, 0)
  const enemyHero = placeHero(state, 1, 55, 0)

  // Enemy hero in fog (distance 55 > vision 19): hero-attack falls back to hero-move, no focus.
  assert.equal(applyCommand(state, 0, { type: 'hero-attack', x: 55, z: 0, sequence: 1 }).ok, true)
  assert.equal(ranger.focus, undefined)
  assert.deepEqual(ranger.destination, { x: 55, z: 0 })
  assert.equal(ranger.moveSequence, 1)

  // Stale sequence ignored.
  const closer = addUnit(state, 1, 'footman', 4, { z: 0 })
  assert.equal(applyCommand(state, 0, { type: 'hero-attack', x: 4, z: 0, sequence: 1 }).ok, true)
  assert.equal(ranger.focus, undefined)

  // Focus a visible enemy unit further away (x=11, out of ranger's 9.2 range) while closer unit is at x=4.
  const farUnit = addUnit(state, 1, 'archer', 11, { z: 0, hp: 50 })
  assert.equal(applyCommand(state, 0, { type: 'hero-attack', x: 12, z: 0, sequence: 2 }).ok, true)
  assert.deepEqual(ranger.focus, { type: 'unit', id: farUnit.id })
  assert.deepEqual(ranger.destination, { x: 11, z: 0 })

  // Step until ranger walks into range (9.2) and attacks farUnit instead of closer footman.
  for (let i = 0; i < 8; i++) {
    state.tick++
    stepHeroes(state)
    if (farUnit.hp < 50) break
  }
  assert.ok(farUnit.hp < 50, 'focused far unit should take damage')
  assert.equal(closer.hp, closer.maxHp, 'closer unfocused unit should not be attacked')
  assert.deepEqual(ranger.destination, { x: ranger.x, z: ranger.z }, 'hero stops moving once in range of focus target')

  // Kill the focused unit; focus clears automatically.
  farUnit.hp = 1
  ranger.nextAttack = state.tick + 1
  state.tick++
  stepHeroes(state)
  assert.equal(ranger.focus, undefined)

  // Visible enemy hero within 2.2 takes priority over unit near click point.
  placeHero(state, 1, 7, 0)
  addUnit(state, 1, 'footman', 7.2, { z: 0 })
  assert.equal(applyCommand(state, 0, { type: 'hero-attack', x: 8.5, z: 0, sequence: 3 }).ok, true)
  assert.deepEqual(ranger.focus, { type: 'hero' })

  // If enemy hero leaves vision, focus clears and hero stops.
  enemyHero.x = 55
  enemyHero.destination = { x: 55, z: 0 }
  state.tick++
  stepHeroes(state)
  assert.equal(ranger.focus, undefined)
  assert.deepEqual(ranger.destination, { x: ranger.x, z: ranger.z })
})

test('heroes regenerate 8%/s within 16 units of own Keep and 1%/s elsewhere after 5s out of combat', () => {
  const state = heroGame('vanguard')
  silenceTurrets(state)
  const vanguard = placeHero(state, 0, -50, 0) // 15 units from Keep at -65 (<= 16)
  placeHero(state, 1, 55, 0)
  vanguard.hp = 500
  vanguard.lastHurtAt = 100
  state.tick = 100

  // At base: regens 8% maxHp/s even when hurt this tick.
  state.tick++
  stepHeroes(state)
  closeTo(vanguard.hp, 500 + vanguard.maxHp * .08 / TICK_RATE)

  // Away from base (x = 0): no regen before 5s (50 ticks) since lastHurtAt.
  placeHero(state, 0, 0, 0)
  vanguard.hp = 500
  vanguard.lastHurtAt = 100
  state.tick = 149
  stepHeroes(state)
  assert.equal(vanguard.hp, 500)

  // At tick 150 (50 ticks since lastHurtAt): regens 1% maxHp/s.
  state.tick = 150
  stepHeroes(state)
  closeTo(vanguard.hp, 500 + vanguard.maxHp * .01 / TICK_RATE)

  // Taking damage in combat updates lastHurtAt and pauses out-of-combat regen.
  addUnit(state, 1, 'footman', 1)
  stepCombat(state)
  assert.equal(vanguard.lastHurtAt, 150)
  const hpAfterHit = vanguard.hp
  state.units = []
  state.tick = 151
  stepHeroes(state)
  assert.equal(vanguard.hp, hpAfterHit)
})

test('recall channels for 4s without moving/attacking, teleports to spawn with haste, and cancels on damage', () => {
  const state = heroGame('vanguard', 'ranger')
  silenceTurrets(state)
  state.tick = 20
  const vanguard = placeHero(state, 0, 5, 3)
  placeHero(state, 1, 55, 0)
  const enemy = addUnit(state, 1, 'footman', 6, { z: 3, nextAttack: 9999 })

  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: 20, z: 3, sequence: 1 }).ok, true)
  assert.equal(applyCommand(state, 0, { type: 'hero-recall' }).ok, true)
  assert.equal(vanguard.recallUntil, 20 + HERO_RECALL_TICKS)
  assert.deepEqual(vanguard.destination, { x: 5, z: 3 })

  // During channel: hero does not move or basic-attack adjacent unit.
  for (let i = 1; i < HERO_RECALL_TICKS; i++) {
    state.tick++
    stepHeroes(state)
    assert.deepEqual({ x: vanguard.x, z: vanguard.z }, { x: 5, z: 3 })
    assert.equal(enemy.hp, enemy.maxHp)
  }

  // On completion tick: teleports to spawn, grants haste, emits own-side heroRecall event.
  state.tick++
  stepHeroes(state)
  assert.deepEqual({ x: vanguard.x, z: vanguard.z }, { x: -55, z: 0 })
  assert.equal(vanguard.recallUntil, undefined)
  assert.equal(vanguard.hasteUntil, state.tick + 8 * TICK_RATE)
  const recallEvent = state.events.find(event => event.kind === 'heroRecall' && event.side === 0)
  assert.ok(recallEvent)
  assert.equal(recallEvent.visibleIds?.[0] ? true : false, true)
  assert.equal(recallEvent.visibleIds?.[1], 0)

  // Taking damage cancels an active recall.
  placeHero(state, 0, 0, 0)
  assert.equal(applyCommand(state, 0, { type: 'hero-recall' }).ok, true)
  assert.ok(vanguard.recallUntil !== undefined)
  addUnit(state, 1, 'footman', 1, { nextAttack: state.tick })
  stepCombat(state)
  assert.equal(vanguard.recallUntil, undefined)
})

test('respawn haste speeds movement by 40% and clears early when taking or dealing damage', () => {
  const state = heroGame('vanguard', 'ranger')
  silenceTurrets(state)
  const vanguard = placeHero(state, 0, 10, 0)
  placeHero(state, 1, 55, 0)
  vanguard.hp = 0
  vanguard.respawnAt = 30
  state.tick = 30

  stepHeroes(state)
  assert.equal(vanguard.hp, vanguard.maxHp)
  assert.equal(vanguard.hasteUntil, 30 + 8 * TICK_RATE)

  // Moves 40% faster than base speed.
  assert.equal(applyCommand(state, 0, { type: 'hero-move', x: 0, z: 0, sequence: 1 }).ok, true)
  state.tick++
  stepHeroes(state)
  closeTo(vanguard.x, -55 + HERO.vanguard.speed * HERO_HASTE_MULTIPLIER / TICK_RATE)

  // Taking damage clears haste early.
  addUnit(state, 1, 'footman', vanguard.x + 1, { nextAttack: state.tick })
  stepCombat(state)
  assert.equal(vanguard.hasteUntil, undefined)

  // Dealing damage clears haste early too.
  vanguard.hasteUntil = state.tick + 50
  vanguard.nextAttack = state.tick + 1
  state.tick++
  stepHeroes(state)
  assert.equal(vanguard.hasteUntil, undefined)
})

test('isCommand validates hero-attack and hero-recall and rejects extra keys', () => {
  assert.equal(isCommand({ type: 'hero-attack', x: 10, z: -2, sequence: 1 }), true)
  assert.equal(isCommand({ type: 'hero-attack', x: 10, z: -2, sequence: 1, extra: true }), false)
  assert.equal(isCommand({ type: 'hero-attack', x: 70, z: 0, sequence: 1 }), false)
  assert.equal(isCommand({ type: 'hero-attack', x: 0, z: 0, sequence: 0 }), false)

  assert.equal(isCommand({ type: 'hero-recall' }), true)
  assert.equal(isCommand({ type: 'hero-recall', sequence: 1 }), false)
  assert.equal(isCommand({ type: 'hero-recall', x: 0 }), false)
})

test('normalizeGame upgrades legacy persisted states lacking new required hero fields', () => {
  const state = heroGame('vanguard', 'ranger')
  // Simulate a persisted state saved before Step 2 without lastHurtAt.
  delete (state.heroes![0] as unknown as Record<string, unknown>).lastHurtAt
  delete (state.heroes![1] as unknown as Record<string, unknown>).lastHurtAt

  normalizeGame(state)

  assert.equal(state.heroes![0].lastHurtAt, 0)
  assert.equal(state.heroes![1].lastHurtAt, 0)
})

test('matchView exposes focusPoint/castIntent only to owner and recalling to viewers who see the hero', () => {
  const state = heroGame('ranger', 'vanguard')
  state.tick = 15
  silenceTurrets(state)
  const left = placeHero(state, 0, 0, 0)
  const right = placeHero(state, 1, 8, 2)
  const enemyUnit = addUnit(state, 1, 'footman', 6, { z: 1 })

  // Left focuses visible enemy unit and right starts recalling + has castIntent/cooldowns.
  assert.equal(applyCommand(state, 0, { type: 'hero-attack', x: 6, z: 1, sequence: 1 }).ok, true)
  assert.equal(applyCommand(state, 1, { type: 'hero-skill', skill: 1, x: -40, z: 0 }).ok, true)
  right.cooldowns[0] = 99
  right.recallUntil = state.tick + 20

  const leftView = matchView(state, 0)
  // Own hero gets focusPoint (and hides raw focus), enemy hero gets recalling: true only.
  assert.deepEqual(leftView.heroes?.[0]?.focusPoint, { x: 6, z: 1 })
  assert.equal('focus' in (leftView.heroes?.[0] ?? {}), false)
  assert.equal(leftView.heroes?.[1]?.recalling, true)
  assert.equal(leftView.heroes?.[1]?.castIntent, undefined)
  assert.equal(leftView.heroes?.[1]?.focusPoint, undefined)
  assert.equal(leftView.heroes?.[1]?.recallUntil, undefined)
  assert.deepEqual(leftView.heroes?.[1]?.cooldowns, [0, 0, 0, 0])

  // If focused unit moves into fog, own view omits focusPoint.
  enemyUnit.x = 55
  const foggedView = matchView(state, 0)
  assert.equal(foggedView.heroes?.[0]?.focusPoint, undefined)

  // Right view sees own castIntent, does not see left's focus/castIntent.
  left.castIntent = { skill: 2, x: 25, z: 0 }
  const rightView = matchView(state, 1)
  assert.deepEqual(rightView.heroes?.[1]?.castIntent, { skill: 1, x: -40, z: 0 })
  assert.equal(rightView.heroes?.[0]?.castIntent, undefined)
  assert.equal(rightView.heroes?.[0]?.focusPoint, undefined)
  assert.equal(rightView.heroes?.[0]?.recalling, undefined)

  // Enemy hero in fog is completely hidden even when recalling.
  right.x = 55
  assert.equal(matchView(state, 0).heroes?.[1], null)
})

test('Flash blinks up to its range, then waits out its cooldown', async () => {
  const { FLASH_COOLDOWN_TICKS, FLASH_RANGE } = await import('../src/game/heroes.js')
  const state = heroGame('ranger')
  const ranger = placeHero(state, 0, -20, 0)
  assert.equal(isCommand({ type: 'hero-flash', x: 0, z: 0 }), true)
  assert.equal(isCommand({ type: 'hero-flash', x: 0 }), false)
  assert.equal(applyCommand(state, 0, { type: 'hero-flash', x: 0, z: 0 }).ok, true)
  assert.equal(ranger.x, -20 + FLASH_RANGE)
  assert.deepEqual(ranger.destination, { x: ranger.x, z: 0 }, 'a standing hero stays where it lands')
  assert.equal(state.events.at(-1)?.kind, 'heroFlash')
  const again = applyCommand(state, 0, { type: 'hero-flash', x: 0, z: 0 })
  assert.equal(again.ok, false)
  state.tick += FLASH_COOLDOWN_TICKS
  assert.equal(applyCommand(state, 0, { type: 'hero-flash', x: ranger.x, z: 3 }).ok, true)
  assert.equal(ranger.z, 3)
})
