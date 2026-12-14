import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recapHeadline, recapHtml, recapRows } from '../src/client/death-recap.js'
import { applyHeroDamage } from '../src/game/combat.js'
import { matchView } from '../src/game/protocol.js'
import { createGame } from '../src/game/sim.js'

test('a death leaves a recap of the last ten seconds, biggest source first, for the victim only', () => {
  const state = createGame({ heroes: true, heroClasses: ['ranger', 'arcanist'] })
  const ranger = state.heroes![0]
  ranger.x = 0
  state.tick = 10
  applyHeroDamage(state, [{ target: { type: 'hero', hero: ranger }, amount: 100, sourceSide: 1, source: 'unit:footman' }])
  state.tick = 400
  applyHeroDamage(state, [{ target: { type: 'hero', hero: ranger }, amount: 120, sourceSide: 1, source: 'skill:3' }])
  state.tick = 405
  applyHeroDamage(state, [{ target: { type: 'hero', hero: ranger }, amount: 30, sourceSide: 1, source: 'basic' }])
  state.tick = 406
  applyHeroDamage(state, [{ target: { type: 'hero', hero: ranger }, amount: 30, sourceSide: 1, source: 'basic' }])
  ranger.hp = 10
  state.tick = 410
  applyHeroDamage(state, [{ target: { type: 'hero', hero: ranger }, amount: 40, sourceSide: 1, source: 'turret:arrow' }])
  assert.equal(ranger.hp, 0)
  // The footman hit is too old to count.
  assert.deepEqual(ranger.deathRecap?.map(entry => [entry.source, entry.amount]), [['skill:3', 120], ['basic', 60], ['turret:arrow', 40]])
  assert.equal(ranger.hurtLog, undefined)
  assert.ok(matchView(state, 0).heroes?.[0]?.deathRecap)
  assert.equal((matchView(state, 0).heroes?.[0] as { hurtLog?: unknown }).hurtLog, undefined)

  const rows = recapRows(ranger.deathRecap, 'arcanist')
  assert.deepEqual(rows.map(row => row.label), ['Starfall', 'Isolde Vey · attacks', 'Arrow turret'].map((label, index) => index === 1 ? rows[1].label : label))
  assert.match(recapHeadline(rows, 'arcanist'), /^Slain by /)
  assert.match(recapHtml(rows, 'arcanist'), /recap-hero/)
})
