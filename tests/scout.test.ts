import assert from 'node:assert/strict'
import { test } from 'node:test'
import { UNIT } from '../src/game/catalog.js'
import { scoutReport } from '../src/game/scout.js'
import { createGame } from '../src/game/sim.js'
import type { GameState, Side, UnitKind } from '../src/game/types.js'

function addUnit(state: GameState, side: Side, kind: UnitKind, x: number, stance: 'march' | 'hold' = 'march') {
  state.units.push({
    id: state.nextId++, side, kind, wave: 1, x, z: 0, hp: UNIT[kind].hp, maxHp: UNIT[kind].hp,
    nextAttack: 0, slowUntil: 0, stance,
  })
}

function fixture() {
  const state = createGame()
  state.players[1].keep = 2
  state.players[1].doctrine = 'swarm'
  // Allied vision sources: midfield, each enemy turret, and the enemy Keep.
  addUnit(state, 0, 'footman', 0, 'hold')
  addUnit(state, 0, 'footman', 34)
  addUnit(state, 0, 'footman', 51)
  addUnit(state, 0, 'footman', 60)
  // Visible enemy troops, including a held midfield stack.
  addUnit(state, 1, 'archer', 5)
  addUnit(state, 1, 'archer', 6)
  addUnit(state, 1, 'footman', 4, 'hold')
  addUnit(state, 1, 'mage', 7, 'hold')
  // Hidden beyond the enemy Keep, outside every vision source.
  addUnit(state, 1, 'ram', 80)
  state.turrets[1][0].hp = 0
  state.turrets[1][0].destroyedAt = 0
  state.turrets[1][1].hp = state.turrets[1][1].maxHp * .62
  return state
}

test('the scout report reads visible counts, the midfield stack, turrets and the visible Keep', () => {
  const report = scoutReport(fixture(), 0)
  assert.match(report, /Scouts see 4 enemy troops/)
  assert.match(report, /2 archer/)
  assert.match(report, /1 footman/)
  assert.match(report, /1 mage/)
  assert.match(report, /2-strong stack holding midfield/)
  assert.match(report, /Outer down/)
  assert.match(report, /Inner at 62%/)
  assert.match(report, /They are on Keep 2/)
  assert.match(report, /counter with 1 shieldbearer to soak the archer line/)
  assert.doesNotMatch(report, /ram/i)
  assert.doesNotMatch(report, /Swarm/)
})

test('unseen enemy troops and an unseen Keep never leak into the report', () => {
  const state = createGame()
  addUnit(state, 0, 'footman', 0, 'hold')
  addUnit(state, 1, 'ram', 80)
  state.players[1].keep = 3
  const report = scoutReport(state, 0)
  assert.match(report, /No enemy troops are in sight/)
  assert.doesNotMatch(report, /ram/i)
  assert.doesNotMatch(report, /Keep 3/)
  assert.doesNotMatch(report, /Siege Ram/)
})

test('a visible keep without a visible doctrine reports only what is seen', () => {
  const state = createGame()
  addUnit(state, 0, 'footman', 60)
  state.players[1].keep = 2
  state.players[1].doctrine = 'fortress'
  const report = scoutReport(state, 0)
  assert.match(report, /They are on Keep 2/)
  assert.doesNotMatch(report, /Fortress/)
})
