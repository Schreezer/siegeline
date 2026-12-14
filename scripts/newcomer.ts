// How beginner-style players fare against the easy bots. "idle" never touches the console; "hinted"
// follows the in-game nudges a few seconds late: Suggested wave, Keep upgrades when gold piles up,
// and a mine when it is cheap relative to the treasury.
// Usage: npx tsx scripts/newcomer.ts [--seeds=24] [--levels=recruit,scout] [--heroes]
import { createBot } from '../src/game/bot.js'
import { MAX_TICKS, TICK_RATE, compositionCost, compositionSlots, incomeAfterUpkeep, upgradeCost, waveSlots } from '../src/game/catalog.js'
import { isDifficulty, type Difficulty } from '../src/game/difficulty.js'
import { applyCommand, createGame, stepGame } from '../src/game/sim.js'
import { HERO_KINDS, type GameState, type Side } from '../src/game/types.js'
import { suggestWave } from '../src/client/suggested-wave.js'

const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.split('=')[1]
const seeds = Number(arg('seeds') ?? 24)
const levels = (arg('levels') ?? 'recruit,scout').split(',').filter(isDifficulty) as Difficulty[]
// With --heroes both sides get a hero; the scripted beginner's hero stays at the gate (a pessimistic case).
const heroes = process.argv.includes('--heroes')

type Player = (state: GameState, side: Side) => void
const idle: Player = () => {}
function hinted(): Player {
  let next = 0
  return (state, side) => {
    if (state.tick < next) return
    next = state.tick + 6 * TICK_RATE
    const player = state.players[side]
    const keepCost = upgradeCost(player, 'keep')
    const waveCost = compositionCost(player.composition, player.doctrine, state.phase)
    if (keepCost !== undefined && player.gold >= keepCost && player.gold >= waveCost * 2) {
      applyCommand(state, side, { type: 'purchase', purchase: { kind: 'upgrade', upgrade: 'keep' } })
    }
    const full = compositionSlots(player.composition) >= waveSlots(player.keep)
    for (const forge of ['weapons', 'armor'] as const) {
      const cost = upgradeCost(player, forge)
      if (full && player[forge] < player.keep && cost !== undefined && player.gold >= cost + waveCost * 2 && (keepCost === undefined || player.gold < keepCost)) {
        applyCommand(state, side, { type: 'purchase', purchase: { kind: 'upgrade', upgrade: forge } })
      }
    }
    const mineCost = upgradeCost(player, 'mine')
    if (mineCost !== undefined && player.gold >= mineCost * 2.5) applyCommand(state, side, { type: 'purchase', purchase: { kind: 'upgrade', upgrade: 'mine' } })
    if (compositionSlots(player.composition) < waveSlots(player.keep)) {
      const composition = suggestWave({ keep: player.keep, doctrine: player.doctrine, phase: state.phase, gold: player.gold, income: incomeAfterUpkeep(player.mine, 0) })
      applyCommand(state, side, { type: 'composition', composition })
    }
  }
}

function play(level: Difficulty, seed: number, make: () => Player, side: Side) {
  const state = createGame(heroes ? { heroes: true, heroClasses: [HERO_KINDS[seed % 4], HERO_KINDS[(seed >> 2) % 4]] } : {})
  const human = make()
  const bot = createBot(level, Math.imul(seed, 2654435761))
  while (state.winner === null && state.tick < MAX_TICKS + 20) {
    human(state, side)
    bot(state, side === 0 ? 1 : 0)
    stepGame(state)
  }
  return { won: state.winner === side, minute: state.tick / TICK_RATE / 60 }
}

for (const level of levels) {
  for (const [name, make] of [['idle', () => idle], ['hinted', hinted]] as const) {
    const results = Array.from({ length: seeds }, (_, index) => play(level, index + 1, make, (index % 2) as Side))
    const wins = results.filter(result => result.won).length
    const minutes = results.map(result => result.minute).sort((a, b) => a - b)
    const median = minutes[Math.floor(minutes.length / 2)]
    const mmss = (m: number) => { const total = Math.round(m * 60); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}` }
    console.log(`${level.padEnd(8)} ${name.padEnd(7)} wins ${String(wins).padStart(2)}/${seeds}  median end ${mmss(median)}  earliest ${mmss(minutes[0])}`)
  }
}
