import { performance } from 'node:perf_hooks'
import { createBot } from '../src/game/bot.js'
import { MAX_TICKS, TICK_RATE } from '../src/game/catalog.js'
import type { Difficulty } from '../src/game/difficulty.js'
import { createGame, stepGame } from '../src/game/sim.js'

interface Options {
  runs: number
  seed: number
  heroes: boolean
  difficulty: Difficulty
}

function parseOptions(argv: string[]): Options {
  const options: Options = { runs: 5, seed: 1, heroes: false, difficulty: 'captain' }
  for (const arg of argv) {
    if (arg.startsWith('--runs=')) options.runs = Math.max(1, Number.parseInt(arg.slice(7), 10) || options.runs)
    else if (arg.startsWith('--seed=')) options.seed = Number.parseInt(arg.slice(7), 10) || options.seed
    else if (arg === '--heroes') options.heroes = true
    else if (arg.startsWith('--difficulty=')) options.difficulty = arg.slice(13) as Difficulty
    else throw new Error(`Unknown option: ${arg}`)
  }
  return options
}

function runMatch({ seed, heroes, difficulty }: Options) {
  const state = createGame({ heroes })
  const seedA = Math.imul(seed, 15731)
  const seedB = Math.imul(seed + 4, 789221)
  const left = createBot(difficulty, seedA)
  const right = createBot(difficulty, seedB)
  let steps = 0
  while (state.winner === null && steps < MAX_TICKS + 20) {
    left(state, 0)
    right(state, 1)
    stepGame(state)
    steps++
  }
  if (state.winner === null || !state.endReason) throw new Error(`Unfinished match for seed ${seed}`)
  return { ticks: state.tick, winner: state.winner, endReason: state.endReason, endPhase: state.phase }
}

interface Measured extends ReturnType<typeof runMatch> {
  ticksPerSecond: number
  ticksPerCpuSecond: number
}

const options = parseOptions(process.argv.slice(2))
runMatch(options)
const results: Measured[] = []
for (let run = 0; run < options.runs; run++) {
  const start = performance.now()
  const cpuStart = process.cpuUsage()
  const result = runMatch(options)
  const elapsed = (performance.now() - start) / 1000
  const cpu = process.cpuUsage(cpuStart)
  results.push({
    ...result,
    ticksPerSecond: result.ticks / elapsed,
    ticksPerCpuSecond: result.ticks / ((cpu.user + cpu.system) / 1e6),
  })
}

const first = results[0]
for (const result of results) {
  if (result.ticks !== first.ticks || result.winner !== first.winner || result.endReason !== first.endReason) {
    throw new Error('Determinism check failed: identical seeds produced different matches')
  }
}
function medianOf(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

console.log(`Benchmark: ${options.difficulty} bot vs bot · seed ${options.seed} · ${options.heroes ? 'heroes' : 'no heroes'} · ${options.runs} runs`)
console.log(`  match: ${first.ticks} ticks (${(first.ticks / TICK_RATE / 60).toFixed(1)} min) · winner ${first.winner} by ${first.endReason} in ${first.endPhase}`)
for (const [index, result] of results.entries()) {
  console.log(`  run ${index + 1}: ${Math.round(result.ticksPerSecond)} ticks/s · ${Math.round(result.ticksPerCpuSecond)} ticks/cpu-s`)
}
console.log(`  median ${Math.round(medianOf(results.map(result => result.ticksPerSecond)))} ticks/s · ${Math.round(medianOf(results.map(result => result.ticksPerCpuSecond)))} ticks/cpu-s`)
