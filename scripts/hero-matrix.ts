// Class balance at equal difficulty: every ordered hero pairing, both sides, several bot seeds.
// Usage: npx tsx scripts/hero-matrix.ts [--seeds=4] [--levels=captain,marshal,warlord]
import { createBot } from '../src/game/bot.js'
import { DIFFICULTIES, type Difficulty } from '../src/game/difficulty.js'
import { MAX_TICKS } from '../src/game/catalog.js'
import { createGame, stepGame } from '../src/game/sim.js'
import { HERO_KINDS, type HeroKind } from '../src/game/types.js'

const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.split('=')[1]
const seeds = Number(arg('seeds') ?? 4)
const levels = (arg('levels')?.split(',') ?? ['captain', 'marshal', 'warlord']) as Difficulty[]
for (const level of levels) if (!DIFFICULTIES.includes(level)) throw new Error(`Unknown level ${level}`)

function play(level: Difficulty, seed: number, left: HeroKind, right: HeroKind) {
  const state = createGame({ heroes: true, heroClasses: [left, right] })
  const bots = [createBot(level, Math.imul(seed, 15731)), createBot(level, Math.imul(seed + 4, 789221))]
  while (state.winner === null && state.tick < MAX_TICKS + 20) {
    bots[0](state, 0)
    bots[1](state, 1)
    stepGame(state)
  }
  return { winner: state.winner, minutes: state.tick / 600 }
}

const wins = new Map<HeroKind, number>(HERO_KINDS.map(kind => [kind, 0]))
const games = new Map<HeroKind, number>(HERO_KINDS.map(kind => [kind, 0]))
const pair = new Map<string, [number, number]>()
const durations: number[] = []
for (const level of levels) for (let seed = 1; seed <= seeds; seed++) for (const a of HERO_KINDS) for (const b of HERO_KINDS) {
  if (a === b) continue
  const { winner, minutes } = play(level, seed, a, b)
  durations.push(minutes)
  if (winner !== 0 && winner !== 1) continue
  const won = winner === 0 ? a : b
  wins.set(won, wins.get(won)! + 1)
  games.set(a, games.get(a)! + 1)
  games.set(b, games.get(b)! + 1)
  const key = [a, b].sort().join(' vs ')
  const record = pair.get(key) ?? [0, 0]
  record[won === [a, b].sort()[0] ? 0 : 1]++
  pair.set(key, record)
}
durations.sort((x, y) => x - y)
const median = durations[Math.floor(durations.length / 2)]
console.log(`levels ${levels.join(',')} · seeds ${seeds} · ${durations.length} games · median ${Math.floor(median)}:${String(Math.round(median % 1 * 60)).padStart(2, '0')} · before 20:00 ${durations.filter(d => d < 20).length}`)
for (const kind of HERO_KINDS) console.log(`  ${kind.padEnd(9)} ${(100 * wins.get(kind)! / Math.max(1, games.get(kind)!)).toFixed(1)}%  (${wins.get(kind)}/${games.get(kind)})`)
for (const [key, [x, y]] of [...pair].sort()) console.log(`  ${key.padEnd(22)} ${x}-${y}`)
