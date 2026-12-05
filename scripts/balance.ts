import { writeFileSync } from 'node:fs'
import { createBot } from '../src/game/bot.js'
import { DIFFICULTIES, type Difficulty } from '../src/game/difficulty.js'
import { MAX_TICKS, PHASE_NAMES, SIDES, TICK_RATE, otherSide } from '../src/game/catalog.js'
import { HERO, heroBountyGold, heroScale, pointInLine } from '../src/game/heroes.js'
import { keepDamageDealt } from '../src/game/outcome.js'
import { createGame, stepGame } from '../src/game/sim.js'
import { HERO_KINDS, type HeroKind, type HeroPendingCast, type HeroPoint, type MatchEnd, type Pair, type Phase, type Side } from '../src/game/types.js'

const EPSILON = .0001
const LEVEL_CHECK_5M = 5 * 60 * TICK_RATE
const LEVEL_CHECK_12M = 12 * 60 * TICK_RATE

type MatchWinner = 'left' | 'right' | 'draw'
type HeroControl = 'none' | 'idle' | null

interface HeroMatchMetrics {
  casts: [number, number]
  basicAttacks: [number, number]
  deaths: [number, number]
  deadPercent: [number, number]
  heroKills: [number, number]
  bountyGold: [number, number]
  levelAt5m: [number | null, number | null]
  levelAt12m: [number | null, number | null]
  levelAtEnd: [number, number]
}

interface HeroSideSummary {
  castsPerMin: number
  basicAttacksPerMin: number
  deathsPerGame: number
  deadPercent: number
  heroKillsPerGame: number
  bountyGoldPerGame: number
  medianLevel5m: number | null
  medianLevel12m: number | null
  medianLevelEnd: number
}

interface HeroClassSummary extends HeroSideSummary {
  games: number
  variedWins: number
  variedDecisive: number
  variedWinRate: number | null
}

interface HeroSummary {
  overall: HeroSideSummary
  left: HeroSideSummary
  right: HeroSideSummary
  byClass: Record<HeroKind, HeroClassSummary>
  sideWins: { left: number; right: number; draws: number }
  equalDifficultySideWins: { left: number; right: number; draws: number }
}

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
  heroMetrics?: HeroMatchMetrics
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
  heroControl: HeroControl
}

const zeroPhases = (): Record<Phase, number> => ({ opening: 0, mid: 0, late: 0, overtime: 0, sudden: 0 })

function parseOptions(argv: string[]): Options {
  const options: Options = { seeds: 3, seedStart: 1, json: false, jsonPath: null, help: false, heroes: false, heroControl: null }
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') options.help = true
    else if (arg === '--heroes') options.heroes = true
    else if (arg.startsWith('--hero-control=')) {
      const value = arg.slice('--hero-control='.length)
      if (value !== 'none' && value !== 'idle') throw new Error(`Invalid --hero-control value: ${value} (expected none or idle)`)
      options.heroControl = value
    } else if (arg === '--json') options.json = true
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
  console.log(`Usage: npm run balance -- [--seeds=3] [--seed-start=1] [--heroes] [--hero-control=none|idle] [--json[=path]]

Runs deterministic bot-vs-bot round robins with distinct strategy seeds in both
orientations. Same-difficulty mirror controls also run with identical seeds.
--heroes rotates classes across seeds and keeps both classes identical in mirror controls.
--hero-control=none|idle disables the right-side hero in hero mode to measure hero value.
--json prints machine-readable output, while --json=path also writes it to a file.`)
}

function phaseTicksAfterStep(phaseTicks: Record<Phase, number>, phase: Phase, elapsed: number) {
  phaseTicks[phase] += elapsed
}

const HERO_PAIRS: ReadonlyArray<readonly [HeroKind, HeroKind]> = [
  ['vanguard', 'ranger'], ['arcanist', 'engineer'],
  ['ranger', 'vanguard'], ['engineer', 'arcanist'],
  ['vanguard', 'arcanist'], ['ranger', 'engineer'],
  ['arcanist', 'vanguard'], ['engineer', 'ranger'],
  ['vanguard', 'engineer'], ['ranger', 'arcanist'],
  ['engineer', 'vanguard'], ['arcanist', 'ranger'],
]

function runMatch(
  left: Difficulty,
  right: Difficulty,
  seed: number,
  heroes: boolean,
  heroControl: HeroControl = null,
  reversed = false,
  mirrored = false,
  heroPairIndex = seed,
): MatchResult {
  const [pairA, pairB] = HERO_PAIRS[((heroPairIndex >>> 0) % HERO_PAIRS.length)]
  const heroA = mirrored ? HERO_KINDS[((heroPairIndex >>> 0) % HERO_KINDS.length)] : pairA
  const heroB = mirrored ? heroA : pairB
  const heroClasses: Pair<HeroKind> = reversed ? [heroB, heroA] : [heroA, heroB]
  const state = createGame({ heroes, heroClasses })
  const rightSpawn: HeroPoint | null = state.heroes ? { x: state.heroes[1].x, z: state.heroes[1].z } : null
  if (state.heroes && heroControl === 'none') {
    state.heroes[1].hp = 0
    state.heroes[1].respawnAt = 0
  }
  const seedA = Math.imul(seed, 15731)
  const seedB = mirrored ? seedA : Math.imul(seed + 4, 789221)
  const leftBot = createBot(left, reversed ? seedB : seedA)
  const rightBot = createBot(right, reversed ? seedA : seedB)
  const phaseTicks = zeroPhases()
  const casts: [number, number] = [0, 0]
  const basicAttacks: [number, number] = [0, 0]
  const deaths: [number, number] = [0, 0]
  const deadTicks: [number, number] = [0, 0]
  const heroKills: [number, number] = [0, 0]
  const bountyGold: [number, number] = [0, 0]
  let levelAt5m: [number | null, number | null] = [null, null]
  let levelAt12m: [number | null, number | null] = [null, null]
  let steps = 0
  while (state.winner === null && steps < MAX_TICKS + 20) {
    const before = state.tick
    leftBot(state, 0)
    rightBot(state, 1)
    if (state.heroes && heroControl === 'idle' && rightSpawn) {
      delete state.heroes[1].pendingCast
      state.heroes[1].destination = { ...rightSpawn }
    }
    const prevAlive: [boolean, boolean] = state.heroes ? [state.heroes[0].hp > 0, state.heroes[1].hp > 0] : [false, false]
    const prevHp: [number, number] = state.heroes ? [state.heroes[0].hp, state.heroes[1].hp] : [0, 0]
    const prevLevel: [number, number] = state.heroes ? [state.heroes[0].level, state.heroes[1].level] : [1, 1]
    const prevPos: [HeroPoint, HeroPoint] = state.heroes
      ? [{ x: state.heroes[0].x, z: state.heroes[0].z }, { x: state.heroes[1].x, z: state.heroes[1].z }]
      : [{ x: 0, z: 0 }, { x: 0, z: 0 }]
    const prevNextAttack: [number, number] = state.heroes ? [state.heroes[0].nextAttack, state.heroes[1].nextAttack] : [0, 0]
    const prevEmpower: [number, number] = state.heroes
      ? [
          state.heroes[0].empowerUntil && state.heroes[0].empowerUntil > before ? (state.heroes[0].empowerBonus ?? 0) : 0,
          state.heroes[1].empowerUntil && state.heroes[1].empowerUntil > before ? (state.heroes[1].empowerBonus ?? 0) : 0,
        ]
      : [0, 0]
    const nextTick = before + 1
    const resolving: [HeroPendingCast | null, HeroPendingCast | null] = state.heroes
      ? [
          prevAlive[0] && state.heroes[0].pendingCast && state.heroes[0].pendingCast.resolveAt <= nextTick ? { ...state.heroes[0].pendingCast } : null,
          prevAlive[1] && state.heroes[1].pendingCast && state.heroes[1].pendingCast.resolveAt <= nextTick ? { ...state.heroes[1].pendingCast } : null,
        ]
      : [null, null]
    if (state.heroes) {
      for (const side of SIDES) if (resolving[side]) casts[side]++
    }
    stepGame(state)
    const elapsed = Math.max(1, state.tick - before)
    phaseTicksAfterStep(phaseTicks, state.phase, elapsed)
    if (state.heroes) {
      const tick = state.tick
      if (levelAt5m[0] === null && tick >= LEVEL_CHECK_5M) levelAt5m = [state.heroes[0].level, state.heroes[1].level]
      if (levelAt12m[0] === null && tick >= LEVEL_CHECK_12M) levelAt12m = [state.heroes[0].level, state.heroes[1].level]
      const didBasicAttack: [boolean, boolean] = [false, false]
      for (const side of SIDES) {
        const hero = state.heroes[side]
        const interval = Math.max(1, Math.round(HERO[hero.kind].attack.interval * TICK_RATE))
        const attacked = !resolving[side] && (
          (hero.hp > 0 && hero.strike?.tick === tick) ||
          (prevAlive[side] && hero.hp <= 0 && prevNextAttack[side] <= tick && hero.nextAttack === tick + interval)
        )
        if (attacked) {
          didBasicAttack[side] = true
          basicAttacks[side]++
        }
        if (hero.hp <= 0) deadTicks[side] += elapsed
      }
      for (const side of SIDES) {
        const hero = state.heroes[side]
        if (!prevAlive[side] || hero.hp > 0) continue
        const other = otherSide(side)
        deaths[side]++
        bountyGold[other] += heroBountyGold(prevLevel[side])
        const effectiveHp = prevHp[side]
        const killer = state.heroes[other]
        const killerCast = resolving[other]
        let killedByHero = false
        if (killerCast) {
          const spec = HERO[killer.kind].skills[killerCast.skill]
          const scaledDamage = spec.heroDamage !== undefined ? spec.heroDamage * heroScale({ level: prevLevel[other] }).skill : 0
          const hit = spec.shape === 'line'
            ? pointInLine({ x: killerCast.originX, z: killerCast.originZ }, killerCast, other, spec.length ?? spec.range, spec.width ?? 1.4, prevPos[side]).hit
            : Math.hypot(prevPos[side].x - killerCast.x, prevPos[side].z - killerCast.z) <= (spec.radius ?? 0) + EPSILON
          if (scaledDamage > 0 && hit && effectiveHp <= scaledDamage + EPSILON) {
            killedByHero = true
          }
        } else if (didBasicAttack[other]) {
          const atk = HERO[killer.kind].attack
          const scaledAttack = atk.damage * heroScale({ level: prevLevel[other] }).attack * (1 + prevEmpower[other])
          const hitVictim = killer.hp > 0
            ? killer.strike?.tick === tick && Math.abs(killer.strike.x - hero.x) <= EPSILON && Math.abs(killer.strike.z - hero.z) <= EPSILON
            : Math.hypot(killer.x - hero.x, killer.z - hero.z) <= atk.range + EPSILON
          if (hitVictim && effectiveHp <= scaledAttack + EPSILON) killedByHero = true
        }
        if (killedByHero) heroKills[other]++
      }
    }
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
  const heroMetrics: HeroMatchMetrics | undefined = heroes && state.heroes ? {
    casts,
    basicAttacks,
    deaths,
    deadPercent: [
      Math.round(deadTicks[0] * 10000 / Math.max(1, state.tick)) / 100,
      Math.round(deadTicks[1] * 10000 / Math.max(1, state.tick)) / 100,
    ],
    heroKills,
    bountyGold,
    levelAt5m,
    levelAt12m,
    levelAtEnd: [state.heroes[0].level, state.heroes[1].level],
  } : undefined
  return {
    pairing: pairName(left, right),
    seed,
    heroes: heroes ? heroClasses : null,
    ...(heroMetrics ? { heroMetrics } : {}),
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

function roundRobin({ seeds, seedStart, heroes, heroControl }: Options) {
  const matches: MatchResult[] = []
  let variedPairIndex = 0
  let mirroredPairIndex = 0
  for (let leftIndex = 0; leftIndex < DIFFICULTIES.length; leftIndex++) {
    const left = DIFFICULTIES[leftIndex]
    for (let rightIndex = leftIndex; rightIndex < DIFFICULTIES.length; rightIndex++) {
      const right = DIFFICULTIES[rightIndex]
      for (let index = 0; index < seeds; index++) {
        const seed = seedStart + index
        const pairIndex = variedPairIndex++
        matches.push(
          runMatch(left, right, seed, heroes, heroControl, false, false, pairIndex),
          runMatch(right, left, seed, heroes, heroControl, true, false, pairIndex),
        )
        if (left === right) {
          matches.push(runMatch(left, right, seed, heroes, heroControl, false, true, mirroredPairIndex++))
        }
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

function medianOf(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function averageHeroGroup(entries: Array<{ match: MatchResult; side: Side }>): HeroSideSummary {
  const games = entries.length
  if (!games) {
    return {
      castsPerMin: 0, basicAttacksPerMin: 0, deathsPerGame: 0, deadPercent: 0, heroKillsPerGame: 0, bountyGoldPerGame: 0,
      medianLevel5m: null, medianLevel12m: null, medianLevelEnd: 0,
    }
  }
  let totalMinutes = 0
  let casts = 0
  let basicAttacks = 0
  let deaths = 0
  let deadPercent = 0
  let heroKills = 0
  let bountyGold = 0
  const levels5m: number[] = []
  const levels12m: number[] = []
  const levelsEnd: number[] = []
  for (const { match, side } of entries) {
    const metrics = match.heroMetrics
    if (!metrics) continue
    totalMinutes += match.durationSeconds / 60
    casts += metrics.casts[side]
    basicAttacks += metrics.basicAttacks[side]
    deaths += metrics.deaths[side]
    deadPercent += metrics.deadPercent[side]
    heroKills += metrics.heroKills[side]
    bountyGold += metrics.bountyGold[side]
    if (metrics.levelAt5m[side] !== null) levels5m.push(metrics.levelAt5m[side]!)
    if (metrics.levelAt12m[side] !== null) levels12m.push(metrics.levelAt12m[side]!)
    levelsEnd.push(metrics.levelAtEnd[side])
  }
  const round2 = (value: number) => Math.round(value * 100) / 100
  return {
    castsPerMin: totalMinutes ? round2(casts / totalMinutes) : 0,
    basicAttacksPerMin: totalMinutes ? round2(basicAttacks / totalMinutes) : 0,
    deathsPerGame: round2(deaths / games),
    deadPercent: round2(deadPercent / games),
    heroKillsPerGame: round2(heroKills / games),
    bountyGoldPerGame: round2(bountyGold / games),
    medianLevel5m: medianOf(levels5m),
    medianLevel12m: medianOf(levels12m),
    medianLevelEnd: medianOf(levelsEnd) ?? 0,
  }
}

function summarizeHeroes(matches: MatchResult[]): HeroSummary | null {
  const heroMatches = matches.filter(match => match.heroes && match.heroMetrics)
  if (!heroMatches.length) return null
  const leftEntries = heroMatches.map(match => ({ match, side: 0 as Side }))
  const rightEntries = heroMatches.map(match => ({ match, side: 1 as Side }))
  const allEntries = [...leftEntries, ...rightEntries]
  const byClass = Object.fromEntries(HERO_KINDS.map(kind => {
    const entries = allEntries.filter(({ match, side }) => match.heroes?.[side] === kind)
    const variedEntries = entries.filter(({ match }) => match.layout === 'varied' && match.winner !== 'draw')
    const variedWins = variedEntries.filter(({ match, side }) => match.winner === (side === 0 ? 'left' : 'right')).length
    const variedDecisive = variedEntries.length
    const variedWinRate = variedDecisive ? Math.round(variedWins * 1000 / variedDecisive) / 10 : null
    return [kind, { games: entries.length, variedWins, variedDecisive, variedWinRate, ...averageHeroGroup(entries) }]
  })) as Record<HeroKind, HeroClassSummary>
  const sideWins = {
    left: heroMatches.filter(match => match.winner === 'left').length,
    right: heroMatches.filter(match => match.winner === 'right').length,
    draws: heroMatches.filter(match => match.winner === 'draw').length,
  }
  const equalMatches = heroMatches.filter(match => match.left === match.right)
  const equalDifficultySideWins = {
    left: equalMatches.filter(match => match.winner === 'left').length,
    right: equalMatches.filter(match => match.winner === 'right').length,
    draws: equalMatches.filter(match => match.winner === 'draw').length,
  }
  return {
    overall: averageHeroGroup(allEntries),
    left: averageHeroGroup(leftEntries),
    right: averageHeroGroup(rightEntries),
    byClass,
    sideWins,
    equalDifficultySideWins,
  }
}

function printText(summaries: SeriesSummary[], matches: MatchResult[], options: Options, heroSummary: HeroSummary | null) {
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
  if (heroSummary) {
    const fmtLevel = (value: number | null) => value === null ? 'n/a' : Number.isInteger(value) ? `L${value}` : `L${value.toFixed(1)}`
    const fmtWin = (value: number | null) => value === null ? 'n/a' : `${value.toFixed(1)}%`
    console.log(`\nHero summary (${matches.length} matches${options.heroControl ? ` · right hero control: ${options.heroControl}` : ''}):`)
    console.log(`  ${'group'.padEnd(10)} ${'win%'.padStart(7)} ${'casts/m'.padStart(8)} ${'atks/m'.padStart(8)} ${'deaths/g'.padStart(9)} ${'% dead'.padStart(7)} ${'heroK/g'.padStart(8)} ${'bounty/g'.padStart(9)} ${'L@5m'.padStart(6)} ${'L@12m'.padStart(6)} ${'L@end'.padStart(6)}`)
    const row = (label: string, stats: HeroSideSummary, winRate: number | null = null) =>
      `  ${label.padEnd(10)} ${fmtWin(winRate).padStart(7)} ${stats.castsPerMin.toFixed(2).padStart(8)} ${stats.basicAttacksPerMin.toFixed(2).padStart(8)} ${stats.deathsPerGame.toFixed(2).padStart(9)} ${(stats.deadPercent.toFixed(1) + '%').padStart(7)} ${stats.heroKillsPerGame.toFixed(2).padStart(8)} ${stats.bountyGoldPerGame.toFixed(1).padStart(9)} ${fmtLevel(stats.medianLevel5m).padStart(6)} ${fmtLevel(stats.medianLevel12m).padStart(6)} ${fmtLevel(stats.medianLevelEnd).padStart(6)}`
    console.log(row('all', heroSummary.overall))
    console.log(row('left', heroSummary.left))
    console.log(row('right', heroSummary.right))
    for (const kind of HERO_KINDS) console.log(row(kind, heroSummary.byClass[kind], heroSummary.byClass[kind].variedWinRate))
    if (options.heroControl) {
      const { left, right, draws } = heroSummary.sideWins
      const eq = heroSummary.equalDifficultySideWins
      console.log(`Hero control (${options.heroControl}, right disabled): left wins ${left} · right wins ${right} · draws ${draws} (left ${percent(left, left + right)} of decisive; equal-difficulty ${eq.left}/${eq.left + eq.right} = ${percent(eq.left, eq.left + eq.right)})`)
    }
  }
}

function main() {
  const options = parseOptions(process.argv.slice(2))
  if (options.help) {
    usage()
    return
  }
  const matches = roundRobin(options)
  const summaries = summarize(matches)
  const heroSummary = options.heroes ? summarizeHeroes(matches) : null
  const payload = {
    options: {
      seeds: options.seeds,
      seedStart: options.seedStart,
      heroes: options.heroes,
      ...(options.heroControl ? { heroControl: options.heroControl } : {}),
    },
    matches,
    series: summaries.map(({ matches: _matches, ...summary }) => summary),
    ...(heroSummary ? { heroSummary } : {}),
  }
  if (options.jsonPath) writeFileSync(options.jsonPath, `${JSON.stringify(payload, null, 2)}\n`)
  if (options.json && !options.jsonPath) console.log(JSON.stringify(payload, null, 2))
  else printText(summaries, matches, options, heroSummary)
  if (options.jsonPath) console.log(`\nJSON written to ${options.jsonPath}`)
}

main()
