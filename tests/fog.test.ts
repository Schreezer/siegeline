import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBot } from '../src/game/bot.js'
import { emit, FIRST_WAVE_AT, WAVE_TICKS } from '../src/game/catalog.js'
import { matchView } from '../src/game/protocol.js'
import { focusedScoutReport } from '../src/game/scout.js'
import { applyCommand, createGame, stepGame } from '../src/game/sim.js'
import type { GameState, Side, Unit, UnitKind } from '../src/game/types.js'
import { generalSnapshot } from '../src/server/general.js'

function unit(state: GameState, side: Side, x: number, z = 0, kind: UnitKind = 'mage') {
  const result: Unit = {
    id: state.nextId++, side, kind, wave: 0, x, z, hp: 75, maxHp: 75, stance: 'hold', nextAttack: 0, slowUntil: 0,
  }
  state.units.push(result)
  return result
}

test('unseen changes to units, bases, builds, and event counts produce the same player view', () => {
  const game = createGame({ heroes: true, heroClasses: ['vanguard', 'arcanist'] })
  const changed = structuredClone(game)
  changed.players[1].composition = { mage: 4 }
  changed.players[1].keep = 3
  changed.players[1].gold = 9_999
  changed.keeps[1].hp = 688
  changed.turrets[1][2].kind = 'frost'
  changed.turrets[1][2].tier = 3
  changed.turrets[1][2].hp = 0
  changed.turrets[1][2].destroyedAt = 21
  changed.heroes![1].hp = 11
  changed.heroes![1].destination = { x: 61, z: 5 }
  unit(changed, 1, 57)
  emit(changed, 'turretDown', 'Hidden gate falls', 1, 51)
  emit(changed, 'wave', 'Hidden draft with six mages', 1, 65)
  changed.effects.push({ side: 1, ability: 'bombard', x: 57, until: 10 })
  for (const state of [game, changed]) {
    unit(state, 0, -35)
    emit(state, 'orders', 'Our first command', 0)
  }
  assert.deepEqual(matchView(game, 0), matchView(changed, 0))
  assert.deepEqual(generalSnapshot(game, 0), generalSnapshot(changed, 0))
  assert.equal(focusedScoutReport(changed, 0, 'hero'), 'The enemy hero is outside our vision.')
  const opponent = matchView(changed, 1)
  assert.equal(opponent.own.gold, 9_999)
  assert.equal(opponent.heroes?.[1]?.hp, 11)
  assert.equal(opponent.units.filter(item => item.side === 1).length, 1)
})

test('a living scout reveals nearby enemies in two dimensions and loses sight on removal', () => {
  const state = createGame({ heroes: true, heroClasses: ['ranger', 'engineer'] })
  const own = state.heroes![0]
  own.x = 48
  own.z = 5
  const seen = unit(state, 1, 46, 4)
  const hidden = unit(state, 1, 47, -30)
  state.heroes![1].x = 42
  state.heroes![1].z = 4
  state.heroes![1].destination = { x: -40, z: 1 }
  seen.strike = { x: hidden.x, z: hidden.z, tick: 4 }
  emit(state, 'heroSkill', 'Observed hero skill', 1, 43, 5)
  emit(state, 'ability', 'Unseen impact', 1, 43, -25)

  const visible = matchView(state, 0)
  assert.equal(visible.keeps[1].visible, true)
  assert.equal(visible.units.length, 1)
  assert.equal(visible.units[0].strike, undefined)
  assert.equal(visible.heroes?.[1]?.kind, 'engineer')
  assert.deepEqual(visible.heroes?.[1]?.destination, { x: 42, z: 4 })
  assert.equal(visible.events.some(event => event.text === 'Observed hero skill'), true)
  assert.equal(visible.events.some(event => event.text === 'Unseen impact'), false)
  assert.match(focusedScoutReport(state, 0, 'hero'), /engineer/)

  own.hp = 0
  assert.equal(matchView(state, 0).units.length, 0)
  assert.equal(matchView(state, 0).keeps[1].visible, false)
  assert.equal(matchView(state, 0).heroes?.[1], null)
  own.hp = own.maxHp
  own.z = -15
  assert.equal(matchView(state, 0).events.some(event => event.text === 'Unseen impact'), false, 'past unseen events stay private')
})

test('conditional formations use sightings at deployment rather than the complete field', () => {
  const state = createGame()
  state.players[0].gold = 10_000
  state.players[1].composition = {}
  const hidden = unit(state, 1, 59)
  assert.ok(applyCommand(state, 0, {
    type: 'orders',
    orders: { composition: { footman: 1 }, conditions: [{ unit: 'mage', atLeast: 1, composition: { archer: 1 } }] },
  }).ok)
  while (state.tick < FIRST_WAVE_AT) stepGame(state)
  assert.equal(state.units.find(item => item.side === 0 && item.wave === 1)?.kind, 'footman')
  hidden.x = 0
  while (state.tick < FIRST_WAVE_AT + WAVE_TICKS) stepGame(state)
  assert.equal(state.units.find(item => item.side === 0 && item.wave === 2)?.kind, 'archer')
})

test('enemy unit wave indices and hidden swap targets stay out of the opposing view', () => {
  const state = createGame({ heroes: true, heroClasses: ['ranger', 'engineer'] })
  state.heroes![0].x = 48
  state.heroes![0].z = 5
  const own = unit(state, 0, -35)
  own.wave = 3
  const enemy = unit(state, 1, 47, 4)
  enemy.wave = 7
  state.events.push({
    id: 9, tick: state.tick, kind: 'upgrade', side: 1, x: 51, z: 0,
    visibleIds: [3, 4], text: 'Gate turret refitting to frost',
  })
  state.nextVisibleEventId = [4, 5]

  const view = matchView(state, 0)
  assert.equal(view.units.find(item => item.side === 0)?.wave, 3)
  const seenEnemy = view.units.find(item => item.side === 1)
  assert.ok(seenEnemy)
  assert.equal('wave' in seenEnemy, false)
  assert.equal(view.events.find(event => event.kind === 'upgrade')?.text, 'Gate turret refitting')
  assert.equal(matchView(state, 1).events.find(event => event.kind === 'upgrade')?.text, 'Gate turret refitting to frost')
})

test('scripted rivals make the same opening choices when only unseen enemy state changes', () => {
  const base = createGame({ heroes: true })
  const changed = structuredClone(base)
  unit(changed, 1, 52, 0, 'cavalry')
  changed.turrets[1][1].hp = 0
  changed.turrets[1][1].destroyedAt = 0
  changed.heroes![1].hp = 1
  changed.players[1].gold = 15_000
  changed.players[1].keep = 3
  createBot('warlord', 42)(base, 0)
  createBot('warlord', 42)(changed, 0)
  assert.deepEqual(base.players[0], changed.players[0])
  assert.deepEqual(base.heroes?.[0], changed.heroes?.[0])
})
