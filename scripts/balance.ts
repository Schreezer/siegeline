import { writeFileSync } from 'node:fs'
import { createBot } from '../src/game/bot.js'
import { DIFFICULTIES, type Difficulty } from '../src/game/difficulty.js'
import { MAX_TICKS, PHASE_NAMES, TICK_RATE } from '../src/game/catalog.js'
import { keepDamageDealt } from '../src/game/outcome.js'
import { createGame, stepGame } from '../src/game/sim.js'
import { HERO_KINDS, type HeroKind, type MatchEnd, type Pair, type Phase, type Side } from '../src/game/types.js'

type MatchWinner = 'left' | 'right' | 'draw'
interface MatchResult {
  pairing: string
  seed: number
  layout: 'varied' | 'mirrored'
  left: Difficulty
  right: Difficulty
  winner: MatchWinner
  winnerDifficulty: Difficulty | 'draw'
  durationTicks: number
  durationSeconds: number
  endPhase: Phase
  endReason: MatchEnd
  keepDamage: [number, number]
  phaseTicks: Record<Phase, number>
  turretKills: [number, number]
  keepFraction: [number, number]
  kills: [number, number]
  spawned: [number, number]
  mirrorSymmetry: number | null
  heroes: Pair<HeroKind> | null
}

interface SeriesSummary {
  pairing: string
  games: number
  wins: Record<Difficulty, number>
  draws: number
  sideWins: [number, number]
  durations: number[]
  endPhases: Record<Phase, number>
  phaseTicks: Record<Phase, number>
  turretKills: number
  mirrorScores: number[]
  matches: MatchResult[]
}

interface Options {
  seeds: number
  seedStart: number
  json: boolean
  jsonPath: string | null
  help: boolean
  heroes: boolean
}

const zeroPhases = (): Record<Phase, number> => ({ opening: 0, mid: 0, late: 0, overtime: 0, sudden: 0 })

function parseOptions(argv: string[]): Options {
  const options: Options = { seeds: 3, seedStart: 1, json: false, jsonPath: null, help: false, heroes: false }
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--heroes') options.heroes = true
    else if (arg === '--json') options.json = true
    else if (arg.startsWith('--json=')) {
      options.json = true
      options.jsonPath = arg.slice('--json='.length)
    } else if (arg.startsWith('--seeds=')) options.seeds = Math.max(1, Number.parseInt(arg.slice(8), 10) || options.seeds)
    else if (arg.startsWith('--matches=')) options.seeds = Math.max(1, Number.parseInt(arg.slice(10), 10) || options.seeds)
    else if (arg.startsWith('--seed-start=')) options.seedStart = Number.parseInt(arg.slice(13), 10) || options.seedStart
    else throw new Error(`Unknown option: ${arg}`)
  }
  return options
}

function usage() {
  console.log(`Usage: npm run balance -- [--seeds=3] [--seed-start=1] [--heroes] [--json[=path]]

Runs deterministic bot-vs-bot round robins with distinct strategy seeds in both
orientations. Same-difficulty mirror controls also run with identical seeds.
--heroes rotates classes across seeds and keeps both classes identical in mirror controls.
--json prints machine-readable output, while --json=path also writes it to a file.`)
}

function phaseTicksAfterStep(phaseTicks: Record<Phase, number>, phase: Phase, elapsed: number) {
  phaseTicks[phase] += elapsed
}

function runMatch(left: Difficulty, right: Difficulty, seed: number, heroes: boolean, reversed = false, mirrored = false): MatchResult {
  const heroA = HERO_KINDS[(seed >>> 0) % HERO_KINDS.length]
  const heroB = mirrored ? heroA : HERO_KINDS[((seed + Math.floor(seed / 4) + 1) >>> 0) % HERO_KINDS.length]
  const heroClasses: Pair<HeroKind> = reversed ? [heroB, heroA] : [heroA, heroB]
  const state = createGame({ heroes, heroClasses })
  const seedA = Math.imul(seed, 15731)
  const seedB = mirrored ? seedA : Math.imul(seed + 4, 789221)
  const leftBot = createBot(left, reversed ? seedB : seedA)
  const rightBot = createBot(right, reversed ? seedA : seedB)
  const phaseTicks = zeroPhases()
  let steps = 0
  while (state.winner === null && steps < MAX_TICKS + 20) {
    const before = state.tick
    leftBot(state, 0)
    rightBot(state, 1)
    stepGame(state)
    phaseTicksAfterStep(phaseTicks, state.phase, Math.max(1, state.tick - before))
    steps++
  }
  if (state.winner === null || !state.endReason) throw new Error(`Unfinished match for seed ${seed}`)

  const winner: MatchWinner = state.winner === 0 ? 'left' : state.winner === 1 ? 'right' : 'draw'
  const keepFraction: [number, number] = [
    state.keeps[0].hp / state.keeps[0].maxHp,
    state.keeps[1].hp / state.keeps[1].maxHp,
  ]
  const turretKills: [number, number] = [state.players[0].stats.turretKills, state.players[1].stats.turretKills]
  const hpSymmetry = 1 - Math.abs(keepFraction[0] - keepFraction[1])
  const killSymmetry = 1 - Math.min(1, Math.abs(turretKills[0] - turretKills[1]) / 3)
  return {
    pairing: pairName(left, right),
    seed,
    heroes: heroes ? heroClasses : null,
    layout: mirrored ? 'mirrored' : 'varied',
    left,
    right,
    winner,
    winnerDifficulty: winner === 'draw' ? 'draw' : winner === 'left' ? left : right,
    durationTicks: state.tick,
    durationSeconds: state.tick / TICK_RATE,
    endPhase: state.phase,
    endReason: state.endReason,
    keepDamage: [keepDamageDealt(state, 0), keepDamageDealt(state, 1)],
    phaseTicks,
    turretKills,
    keepFraction,
    kills: [state.players[0].stats.kills, state.players[1].stats.kills],
    spawned: [state.players[0].stats.spawned, state.players[1].stats.spawned],
    mirrorSymmetry: mirrored ? hpSymmetry * .72 + killSymmetry * .28 : null,
  }
}

function pairName(a: Difficulty, b: Difficulty) {
  return DIFFICULTIES.indexOf(a) <= DIFFICULTIES.indexOf(b) ? `${a} vs ${b}` : `${b} vs ${a}`
}

function roundRobin({ seeds, seedStart, heroes }: Options) {
  const matches: MatchResult[] = []
  for (let leftIndex = 0; leftIndex < DIFFICULTIES.length; leftIndex++) {
    const left = DIFFICULTIES[leftIndex]
    for (let rightIndex = leftIndex; rightIndex < DIFFICULTIES.length; rightIndex++) {
      const right = DIFFICULTIES[rightIndex]
      for (let index = 0; index < seeds; index++) {
        const seed = seedStart + index
        matches.push(runMatch(left, right, seed, heroes), runMatch(right, left, seed, heroes, true))
        if (left === right) matches.push(runMatch(left, right, seed, heroes, false, true))
      }
    }
  }
  return matches
}

function summarize(matches: MatchResult[]) {
  const summaries = new Map<string, SeriesSummary>()
  for (const match of matches) {
    let summary = summaries.get(match.pairing)
    if (!summary) {
      summary = {
        pairing: match.pairing,
        games: 0,
        wins: Object.fromEntries(DIFFICULTIES.map(level => [level, 0])) as Record<Difficulty, number>,
        draws: 0,
        sideWins: [0, 0],
        durations: [],
        endPhases: zeroPhases(),
        phaseTicks: zeroPhases(),
        turretKills: 0,
        mirrorScores: [],
        matches: [],
      }
      summaries.set(match.pairing, summary)
    }
    summary.games++
    if (match.winnerDifficulty === 'draw') summary.draws++
    else summary.wins[match.winnerDifficulty]++
    if (match.winner === 'left') summary.sideWins[0]++
    else if (match.winner === 'right') summary.sideWins[1]++
    summary.durations.push(match.durationSeconds)
    summary.endPhases[match.endPhase]++
    for (const phase of Object.keys(summary.phaseTicks) as Phase[]) summary.phaseTicks[phase] += match.phaseTicks[phase]
    summary.turretKills += match.turretKills[0] + match.turretKills[1]
    if (match.mirrorSymmetry !== null) summary.mirrorScores.push(match.mirrorSymmetry)
    summary.matches.push(match)
  }
  return [...summaries.values()]
}

function percent(part: number, total: number) {
  return total ? `${Math.round(part * 100 / total)}%` : '0%'
}

function duration(seconds: number) {
  const rounded = Math.round(seconds)
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`
}

function phaseText(phases: Record<Phase, number>) {
  const total = Object.values(phases).reduce((sum, value) => sum + value, 0)
  return (Object.keys(phases) as Phase[])
    .map(phase => `${PHASE_NAMES[phase]} ${percent(phases[phase], total)}`)
    .join(' / ')
}

function matchEndings(matches: MatchResult[]) {
  const beforeOvertime = matches.filter(match => ['opening', 'mid', 'late'].includes(match.endPhase)).length
  const overtime = matches.filter(match => match.endPhase === 'overtime').length
  const suddenDeath = matches.filter(match => match.endPhase === 'sudden' && match.endReason !== 'tiebreak').length
  const tiebreak = matches.filter(match => match.endReason === 'tiebreak')
  return `${beforeOvertime} before 20:00 · ${overtime} in overtime · ${suddenDeath} in sudden death · ${tiebreak.length} by tiebreak (${tiebreak.filter(match => match.winner === 'draw').length} exact ties)`
}

function printText(summaries: SeriesSummary[], matches: MatchResult[], options: Options) {
  const orientedGames = matches.length
  console.log(`Siegeline scripted-bot balance · seeds ${options.seedStart}..${options.seedStart + options.seeds - 1} · ${orientedGames} oriented matches`)
  for (const summary of summaries) {
    const meanDuration = summary.durations.reduce((sum, value) => sum + value, 0) / summary.games
    const record = DIFFICULTIES
      .filter(difficulty => summary.pairing.includes(difficulty))
      .map(difficulty => `${difficulty} ${summary.wins[difficulty]}`)
      .join(' · ')
    const meanTurretKills = summary.turretKills / (summary.games * 2)
    const mirror = summary.mirrorScores.length
      ? summary.mirrorScores.reduce((sum, value) => sum + value, 0) / summary.mirrorScores.length
      : null
    console.log(`\n${summary.pairing}`)
    console.log(`  record: ${record} · draws ${summary.draws} · mean duration ${duration(meanDuration)} · mean turret kills/player ${meanTurretKills.toFixed(2)}`)
    console.log(`  end phases: ${phaseText(summary.endPhases)}`)
    console.log(`  time in phase: ${phaseText(summary.phaseTicks)}`)
    console.log(`  mirrored symmetry: ${mirror === null ? 'n/a' : mirror.toFixed(3)} · side wins ${summary.sideWins[0]}/${summary.sideWins[1]}`)
  }
  const decisive = matches.filter(match => match.winner !== 'draw')
  const side0 = decisive.filter(match => match.winner === 'left').length
  const mirrorScores = matches.flatMap(match => match.mirrorSymmetry === null ? [] : [match.mirrorSymmetry])
  const meanMirror = mirrorScores.length ? mirrorScores.reduce((sum, value) => sum + value, 0) / mirrorScores.length : null
  const varied = matches.filter(match => match.layout === 'varied')
  const times = varied.map(match => match.durationSeconds).sort((a, b) => a - b)
  const median = (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2
  const inTarget = varied.filter(match => match.durationSeconds >= 900 && match.durationSeconds <= 1500).length
  console.log(`\nVaried strategies: ${varied.length} matches · ${varied.filter(match => match.winner !== 'draw').length} decisive · median ${duration(median)} · ${inTarget} in 15–25m`)
  console.log(`  ${matchEndings(varied)}`)
  const controls = matches.filter(match => match.layout === 'mirrored')
  console.log(`Identical-strategy controls: ${controls.length} matches · ${matchEndings(controls)}`)
  console.log(`Overall side symmetry: left/side-0 won ${percent(side0, decisive.length)} of decisive matches; mean mirror similarity ${meanMirror === null ? 'n/a' : meanMirror.toFixed(3)}`)
}

function main() {
  const options = parseOptions(process.argv.slice(2))
  if (options.help) {
    usage()
    return
  }
  const matches = roundRobin(options)
  const summaries = summarize(matches)
  const payload = {
    options: { seeds: options.seeds, seedStart: options.seedStart, heroes: options.heroes },
    matches,
    series: summaries.map(({ matches: _matches, ...summary }) => summary),
  }
  if (options.jsonPath) writeFileSync(options.jsonPath, `${JSON.stringify(payload, null, 2)}\n`)
  if (options.json && !options.jsonPath) console.log(JSON.stringify(payload, null, 2))
  else printText(summaries, matches, options)
  if (options.jsonPath) console.log(`\nJSON written to ${options.jsonPath}`)
}

main()
