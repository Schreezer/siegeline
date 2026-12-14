import assert from 'node:assert/strict'
import { test } from 'node:test'
import { freshMatchRecord } from '../src/client/match-stats.js'
import { scoreboardHtml } from '../src/client/scoreboard.js'
import { matchView } from '../src/game/protocol.js'
import { createGame } from '../src/game/sim.js'

test('the scoreboard shows your side in full and hides what the rival has not shown', () => {
  const state = createGame()
  state.players[0].weapons = 1
  state.players[1].weapons = 2
  state.players[1].doctrine = 'siege'
  const html = scoreboardHtml(matchView(state, 0), freshMatchRecord(), 'Recruit AI')
  assert.match(html, /<td>1 · 0<\/td><th>Weapons · Armor<\/th><td><span class="sb-unknown"/)
  assert.doesNotMatch(html, /Siege/)
  assert.match(html, /Recruit AI/)
  assert.doesNotMatch(html, /Heroes slain/)
})

test('hero matches add the hero rows', () => {
  const state = createGame({ heroes: true, heroClasses: ['ranger', 'arcanist'] })
  const html = scoreboardHtml(matchView(state, 1), freshMatchRecord(), 'Rival')
  assert.match(html, /Sera Nyx · Lv 1/)
  assert.match(html, /Heroes slain/)
})

test('the gear row lists your ranks and hides a rival hero out of sight', () => {
  const state = createGame({ heroes: true, heroClasses: ['ranger', 'arcanist'] })
  state.heroes![0].gear = { blade: 2 }
  state.heroes![1].gear = { sigil: 1 }
  const html = scoreboardHtml(matchView(state, 0), freshMatchRecord(), 'Rival')
  assert.match(html, /title="Warblade II"/)
  assert.doesNotMatch(html, /Runed Sigil/)
  assert.match(html, /<th>Gear<\/th><td><span class="sb-unknown"/)
})
