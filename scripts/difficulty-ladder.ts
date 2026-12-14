// Difficulty ladder: each harder bot against each easier one, on both sides, over many seeds.
// Hero mode rotates through every ordered class pairing so classes don't decide the result.
// Usage: npx tsx scripts/difficulty-ladder.ts [--seeds=12] [--seed-start=1] [--mode=army|heroes|both]
import { createBot } from '../src/game/bot.js'
import { DIFFICULTIES, type Difficulty } from '../src/game/difficulty.js'
import { MAX_TICKS } from '../src/game/catalog.js'
import { createGame, stepGame } from '../src/game/sim.js'
import { HERO_KINDS, type HeroKind } from '../src/game/types.js'

const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.split('=')[1]
const seeds = Number(arg('seeds') ?? 12)
const seedStart = Number(arg('seed-start') ?? 1)
const mode = arg('mode') ?? 'both'
if (!['army', 'heroes', 'both'].includes(mode)) throw new Error(`Unknown mode ${mode}`)
const modes = mode === 'both' ? [false, true] : [mode === 'heroes']
const PAIRS: [HeroKind, HeroKind][] = HERO_KINDS.flatMap(a => HERO_KINDS.map(b => [a, b] as [HeroKind, HeroKind]))

function play(left: Difficulty, right: Difficulty, seed: number, heroes: boolean) {
  const heroClasses = PAIRS[seed % PAIRS.length]
  const state = createGame({ heroes, heroClasses })
  const bots = [createBot(left, Math.imul(seed, 15731)), createBot(right, Math.imul(seed + 4, 789221))]
  while (state.winner === null && state.tick < MAX_TICKS + 20) {
    bots[0](state, 0)
    bots[1](state, 1)
    stepGame(state)
  }
  return state.winner
}

for (const heroes of modes) {
  console.log(`\n${heroes ? 'Heroes' : 'Army only'} · seeds ${seedStart}..${seedStart + seeds - 1} · both sides`)
  console.log(`  ${'harder vs easier'.padEnd(20)} harder wins`)
  let total = 0, upsets = 0
  for (let i = 0; i < DIFFICULTIES.length; i++) for (let j = i + 1; j < DIFFICULTIES.length; j++) {
    const easy = DIFFICULTIES[i], hard = DIFFICULTIES[j]
    let hardWins = 0, decided = 0
    for (let seed = seedStart; seed < seedStart + seeds; seed++) {
      // Hard on the left, then hard on the right, with the same seed pair.
      const a = play(hard, easy, seed, heroes)
      if (a === 0 || a === 1) { decided++; if (a === 0) hardWins++ }
      const b = play(easy, hard, seed, heroes)
      if (b === 0 || b === 1) { decided++; if (b === 1) hardWins++ }
    }
    total += decided
    upsets += decided - hardWins
    const pct = 100 * hardWins / Math.max(1, decided)
    const flag = pct < 55 ? '  << inverted or flat' : ''
    console.log(`  ${`${hard} vs ${easy}`.padEnd(20)} ${pct.toFixed(0).padStart(3)}%  (${hardWins}/${decided})${flag}`)
  }
  console.log(`  overall harder side ${(100 * (total - upsets) / Math.max(1, total)).toFixed(1)}% of ${total} decided`)
}
