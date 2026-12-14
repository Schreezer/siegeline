import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TICK_RATE } from '../src/game/catalog.js'
import { stepHeroes } from '../src/game/heroes.js'
import { matchView } from '../src/game/protocol.js'
import { applyCommand, createGame, normalizeGame } from '../src/game/sim.js'
import type { GameState, Hero, Side } from '../src/game/types.js'
import {
  WARDEN_BLESSING_TICKS, WARDEN_FIRST_AT, WARDEN_GOLD, WARDEN_POINT, WARDEN_RESPAWN_TICKS, blessed, damageWarden, wardenAlive, wardenMaxHp,
} from '../src/game/warden.js'

function heroGame() {
  const state = createGame({ heroes: true, heroClasses: ['ranger', 'vanguard'] })
  for (const turrets of state.turrets) for (const turret of turrets) turret.nextAttack = 1e9
  return state
}

function hero(state: GameState, side: Side): Hero {
  const value = state.heroes?.[side]
  assert.ok(value)
  return value
}

function place(state: GameState, side: Side, x: number, z: number) {
  const value = hero(state, side)
  value.x = x
  value.z = z
  value.destination = { x, z }
  return value
}

function awaken(state: GameState) {
  state.tick = WARDEN_FIRST_AT
  stepHeroes(state)
  assert.ok(wardenAlive(state.warden))
}

test('only hero matches have a Warden, asleep until 3:00', () => {
  assert.equal(createGame().warden, null)
  const state = heroGame()
  assert.equal(wardenAlive(state.warden), false)
  state.tick = WARDEN_FIRST_AT - 1
  stepHeroes(state)
  assert.equal(wardenAlive(state.warden), false)
  awaken(state)
  assert.equal(state.warden!.hp, wardenMaxHp(WARDEN_FIRST_AT))
  const wake = state.events.find(event => event.kind === 'warden')
  assert.ok(wake?.visibleIds?.[0] && wake.visibleIds[1], 'both sides hear the Warden wake')
})

test('the Warden ignores heroes until one strikes it, then fights back', () => {
  const state = heroGame()
  awaken(state)
  const ranger = place(state, 0, WARDEN_POINT.x - 4, WARDEN_POINT.z)
  const start = ranger.hp
  for (let i = 0; i < 3 * TICK_RATE; i++) { state.tick++; stepHeroes(state) }
  assert.equal(ranger.hp, start, 'no auto-attacks either way while unprovoked')
  assert.equal(state.warden!.hp, state.warden!.maxHp)

  assert.equal(applyCommand(state, 0, { type: 'hero-attack', ...WARDEN_POINT, sequence: 1 }).ok, true)
  assert.deepEqual(ranger.focus, { type: 'warden' })
  for (let i = 0; i < 4 * TICK_RATE; i++) { state.tick++; stepHeroes(state) }
  assert.ok(state.warden!.hp < state.warden!.maxHp, 'the ranger hits it')
  assert.ok(ranger.hp < start, 'it hits back')
})

test('the Warden resets and heals when its attackers walk away', () => {
  const state = heroGame()
  awaken(state)
  place(state, 0, WARDEN_POINT.x - 4, WARDEN_POINT.z)
  damageWarden(state, new Map([[0, 200]]))
  place(state, 0, -40, 0)
  for (let i = 0; i < 12 * TICK_RATE; i++) { state.tick++; stepHeroes(state) }
  assert.equal(state.warden!.provoked, 0)
  assert.equal(state.warden!.hp, state.warden!.maxHp)
})

test('the finishing side earns the blessing, gold and a respawn timer', () => {
  const state = heroGame()
  awaken(state)
  const gold = state.players[1].gold
  damageWarden(state, new Map([[0, 50]]))
  damageWarden(state, new Map([[0, 10], [1, state.warden!.hp]]))
  assert.equal(wardenAlive(state.warden), false)
  assert.deepEqual(state.warden!.claims, [0, 1])
  assert.equal(state.players[1].gold, gold + WARDEN_GOLD)
  assert.equal(state.warden!.respawnAt, state.tick + WARDEN_RESPAWN_TICKS)
  assert.equal(blessed(state, 1), true)
  assert.equal(blessed(state, 0), false)
  const claim = state.events.at(-1)
  assert.equal(claim?.kind, 'warden')
  assert.equal(claim?.side, 1)
  assert.ok(claim?.visibleIds?.[0] && claim.visibleIds[1])
  state.tick += WARDEN_BLESSING_TICKS
  assert.equal(blessed(state, 1), false)
})

test('a hero killed by the Warden pays no bounty', () => {
  const state = heroGame()
  awaken(state)
  const ranger = place(state, 0, WARDEN_POINT.x - 3, WARDEN_POINT.z)
  ranger.hp = 1
  const rivalGold = state.players[1].gold
  damageWarden(state, new Map([[0, 1]]))
  state.warden!.nextAttack = state.tick + 1
  for (let i = 0; i < 3; i++) { state.tick++; stepHeroes(state) }
  assert.equal(ranger.hp, 0)
  assert.equal(state.players[1].gold, rivalGold)
  assert.equal(state.players[1].stats.kills, 0)
})

test('players see the wake timer always and the health only in sight', () => {
  const state = heroGame()
  awaken(state)
  place(state, 0, -40, 0)
  // The outer turret overlooks the Warden; with it gone, the far side of the lane is dark.
  state.turrets[0][0].hp = 0
  const hidden = matchView(state, 0).warden
  assert.equal(hidden?.visible, false)
  assert.equal(hidden?.hp, undefined)
  assert.equal(hidden?.respawnAt, 0)
  place(state, 0, WARDEN_POINT.x - 3, WARDEN_POINT.z)
  const seen = matchView(state, 0).warden
  assert.equal(seen?.visible, true)
  assert.equal(seen?.hp, state.warden!.maxHp)
})

test('saved hero games without a Warden get one', () => {
  const state = heroGame()
  delete state.warden
  assert.ok(normalizeGame(state).warden)
})

test('ranged heroes at full reach still draw its fire', () => {
  for (const [kind, range] of [['ranger', 9.2], ['arcanist', 7.8], ['engineer', 7]] as const) {
    const state = createGame({ heroes: true, heroClasses: [kind, 'vanguard'] })
    for (const turrets of state.turrets) for (const turret of turrets) turret.nextAttack = 1e9
    awaken(state)
    // Standing at the edge of basic-attack reach, measured to the crystal's near edge.
    const shooter = place(state, 0, WARDEN_POINT.x - (range + 1.2), WARDEN_POINT.z)
    const start = shooter.hp
    assert.equal(applyCommand(state, 0, { type: 'hero-attack', ...WARDEN_POINT, sequence: 1 }).ok, true)
    for (let i = 0; i < 5 * TICK_RATE; i++) { state.tick++; stepHeroes(state) }
    assert.ok(state.warden!.hp < state.warden!.maxHp, `${kind} hits it`)
    assert.ok(shooter.hp < start, `${kind} is hit back`)
  }
})

test('pokes from beyond its reach heal away', () => {
  const state = heroGame()
  awaken(state)
  place(state, 0, WARDEN_POINT.x - 20, WARDEN_POINT.z)
  damageWarden(state, new Map([[0, 100]]))
  for (let i = 0; i < 12 * TICK_RATE; i++) { state.tick++; stepHeroes(state) }
  assert.equal(state.warden!.hp, state.warden!.maxHp)
})

test('its bolt does not reveal a rival hero in fog', () => {
  const state = heroGame()
  awaken(state)
  place(state, 0, -40, 0)
  state.turrets[0][0].hp = 0
  // A unit of ours sees the Warden but not the rival hero beside it.
  state.units.push({ id: state.nextId++, side: 0, kind: 'footman', wave: 1, x: -17, z: -9, hp: 100, maxHp: 100, nextAttack: 0, slowUntil: 0, stance: 'march' })
  const rival = place(state, 1, 6.5, -9)
  damageWarden(state, new Map([[1, 10]]))
  state.warden!.strike = { x: rival.x, z: rival.z, tick: state.tick }
  const view = matchView(state, 0)
  assert.equal(view.heroes?.[1], null)
  assert.equal(view.warden?.visible, true)
  assert.equal(view.warden?.strike, undefined)
  assert.equal(view.warden?.provoked, 0)
})
