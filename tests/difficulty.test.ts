import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBot } from '../src/game/bot.js'
import { MAX_TICKS } from '../src/game/catalog.js'
import type { Difficulty } from '../src/game/difficulty.js'
import { createGame, stepGame } from '../src/game/sim.js'

// Wins for `hard` against `easy` over the given seeds, with the harder bot on each side in turn.
function harderWins(hard: Difficulty, easy: Difficulty, seeds: number[]) {
  let wins = 0
  for (const seed of seeds) for (const hardOnLeft of [true, false]) {
    const state = createGame()
    const bots = [createBot(hardOnLeft ? hard : easy, Math.imul(seed, 15731)), createBot(hardOnLeft ? easy : hard, Math.imul(seed + 4, 789221))]
    while (state.winner === null && state.tick < MAX_TICKS + 20) {
      bots[0](state, 0)
      bots[1](state, 1)
      stepGame(state)
    }
    if (state.winner === (hardOnLeft ? 0 : 1)) wins++
  }
  return wins
}

test('warlord beats scout in a clear majority of matches on both sides', () => {
  const wins = harderWins('warlord', 'scout', [1, 2, 3, 4])
  assert.ok(wins >= 6, `warlord won ${wins} of 8 against scout`)
})
