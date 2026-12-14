import {
  ABILITY, GATE_X, KEEP_X, SLOTS, TICK_RATE, TURRET_X, UNIT, UNIT_KINDS, WAVE_TICKS, baseIncome, compositionCost, compositionSlots,
  direction, isEndgame, isRamReady, otherSide, ramWaveInterval, rebuildCost, rebuildTicks, swapCost, turretSafe, turretUpgradeCost, unitCost, upgradeCost, waveSlots, waveTicks,
} from './catalog.js'
import { applyCommand, compositionError, heldWaveCount } from './sim.js'
import type { Difficulty } from './difficulty.js'
import type { Composition, Doctrine, GameState, HeroGear, HeroKind, Phase, Player, Purchase, Side, Turret, TurretKind, TurretSlot, UnitKind } from './types.js'
import { inVision, visibleEnemies, visionFor } from './vision.js'
import { gearRank, heroAtShop, heroGearCost, suggestedRank } from './heroes.js'
import { createHeroBotMemory, driveHero, observeHeroField, type HeroBotMemory, type HeroCommandDispatcher } from './hero-bot.js'

type Archetype = 'swarm' | 'siege' | 'fortress'
type Counts = Record<UnitKind, number>

interface Tuning {
  thinkInterval: number
  adaptation: number
  anticipation: number
  variationWaves: number
  draftFill: number
  noise: number
  reserve: number
  tech: number
  openingUpgradeDelay: number
  economyFloor?: number
  hold: number
  minCompWaves: number
  repairAt: number
  bombardScore: number
  supportSieges?: boolean
  rallyUnits: number
  swapDelay: number
  defense: number
  /** Strategic judgement when picking a plan (see pickArchetype); not monotone at the bottom because match length also had to stay put. */
  insight: number
  heroThinkInterval: number
  heroReactionDelay: number
  heroAimError: number
  heroDodgeChance: number
  /** Beginner pacing: ticks between voluntary purchases (rebuilds excepted). */
  purchaseGap?: number
  /** Highest Keep tier this level builds toward. */
  maxKeep?: number
  /** Whether this level commits to a doctrine and refits its turrets. */
  doctrines?: boolean
  turretUpgrades?: boolean
  /** Highest Weapons and Armor level this level buys. */
  maxForge?: number
  /** Highest gear rank the bot buys for its hero (default 3). */
  heroGear?: number
  /** Whether the hero contests the Warden (default true). */
  heroObjectives?: boolean
}

interface Memory {
  seed: number
  hero: HeroBotMemory
  archetype: Archetype
  aggression: number
  economy: number
  nextThink: number
  preparedForWave: number
  lastCompositionWave: number
  stackGoal: number
  stackBlockedUntilWave: number
  holdSince: number
  pushUntil: number
  observedWave: number
  observedRoster: Counts
  turretSignal: string
  turretSignalSince: number
  lastSwapAt: number
  lastRecallAt: number
  lastPurchaseAt: number
}

const TUNING: Record<Difficulty, Tuning> = {
  recruit: {
    thinkInterval: 55, adaptation: .18, anticipation: .1, variationWaves: 3, draftFill: .65,
    noise: .58, reserve: 115, tech: -.42, openingUpgradeDelay: 5, hold: .15, minCompWaves: 4,
    repairAt: .25, bombardScore: 155, rallyUnits: 10, swapDelay: 140 * TICK_RATE, defense: .24,
    insight: -.3, heroThinkInterval: 6, heroReactionDelay: 6, heroAimError: 2.0, heroDodgeChance: .15,
    purchaseGap: 90 * TICK_RATE, maxKeep: 2, doctrines: false, turretUpgrades: false, maxForge: 1, heroGear: 0, heroObjectives: false,
  },
  scout: {
    thinkInterval: 34, adaptation: .42, anticipation: .25, variationWaves: 2, draftFill: .7,
    noise: .44, reserve: 72, tech: -.15, openingUpgradeDelay: 2, hold: .35, minCompWaves: 3,
    repairAt: .42, bombardScore: 93, rallyUnits: 8, swapDelay: 80 * TICK_RATE, defense: .45,
    insight: -.6, heroThinkInterval: 5, heroReactionDelay: 4, heroAimError: 1.25, heroDodgeChance: .35,
    purchaseGap: 75 * TICK_RATE, maxForge: 2, maxKeep: 2, heroGear: 1, heroObjectives: false,
  },
  captain: {
    thinkInterval: 20, adaptation: .6, anticipation: .4, variationWaves: 2, draftFill: 1,
    noise: .25, reserve: 42, tech: 0, openingUpgradeDelay: 0, hold: .65, minCompWaves: 2,
    repairAt: .62, bombardScore: 63, rallyUnits: 6, swapDelay: 50 * TICK_RATE, defense: .72,
    insight: .1, heroThinkInterval: 4, heroReactionDelay: 2, heroAimError: .65, heroDodgeChance: .5, heroGear: 2,
  },
  marshal: {
    thinkInterval: 10, adaptation: .6, anticipation: .4, variationWaves: 1, draftFill: 1,
    noise: .12, reserve: 22, tech: .18, openingUpgradeDelay: 0, hold: .9, minCompWaves: 1,
    repairAt: .76, bombardScore: 43, rallyUnits: 5, swapDelay: 32 * TICK_RATE, defense: 1,
    insight: 1.3, heroThinkInterval: 3, heroReactionDelay: 1, heroAimError: .25, heroDodgeChance: .65,
  },
  warlord: {
    thinkInterval: 5, adaptation: .6, anticipation: .4, variationWaves: 1, draftFill: 1,
    noise: .03, reserve: 12, tech: .4, openingUpgradeDelay: -1, economyFloor: .58, hold: .88, minCompWaves: 1,
    repairAt: .84, bombardScore: 34, supportSieges: true, rallyUnits: 4, swapDelay: 20 * TICK_RATE, defense: 1.15,
    insight: 3, heroThinkInterval: 2, heroReactionDelay: 0, heroAimError: .05, heroDodgeChance: .7,
  },
}

const BASE_WEIGHTS: Record<Archetype, Counts> = {
  swarm: { footman: 1.22, archer: 1.16, shieldbearer: .7, cavalry: 1.02, mage: .68, healer: .58, sapper: .48, ram: .34 },
  siege: { footman: .8, archer: .86, shieldbearer: 1.05, cavalry: .66, mage: .92, healer: .76, sapper: 1.12, ram: 1.3 },
  fortress: { footman: .9, archer: 1.12, shieldbearer: 1.26, cavalry: .64, mage: 1.02, healer: .86, sapper: .46, ram: .32 },
}

const DIMINISHING: Counts = { footman: .78, archer: .8, shieldbearer: .82, cavalry: .76, mage: .74, healer: .48, sapper: .68, ram: .28 }
const ZERO: Counts = { footman: 0, archer: 0, shieldbearer: 0, cavalry: 0, mage: 0, healer: 0, sapper: 0, ram: 0 }

function hash01(seed: number, ...values: (string | number)[]) {
  let h = (seed >>> 0) ^ 0x9e3779b9
  for (const value of values) {
    const text = String(value)
    for (let index = 0; index < text.length; index++) {
      h ^= text.charCodeAt(index)
      h = Math.imul(h, 16777619)
    }
    h ^= h >>> 13
    h = Math.imul(h, 2246822519)
  }
  h ^= h >>> 16
  h = Math.imul(h, 2246822507)
  h ^= h >>> 13
  h = Math.imul(h, 3266489909)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

// In bot-vs-bot play fortress outplays swarm and swarm outplays siege, and that choice decides most matches, so
// picking the plan that holds up is part of skill. Each plan's chance is weighted by its edge scaled by the level's
// insight: 0 is a blind draw, positive favours fortress, negative favours siege (a novice's weak pick).
const ARCHETYPE_EDGE: Record<Archetype, number> = { fortress: 1.2, swarm: .5, siege: -1.2 }
function pickArchetype(seed: number, insight: number): Archetype {
  const kinds: Archetype[] = ['swarm', 'siege', 'fortress']
  const weights = kinds.map(kind => Math.exp(ARCHETYPE_EDGE[kind] * insight))
  let roll = hash01(seed, 'archetype') * weights.reduce((a, b) => a + b, 0)
  for (let index = 0; index < kinds.length; index++) {
    roll -= weights[index]
    if (roll < 0) return kinds[index]
  }
  return 'swarm'
}

function compositionKey(composition: Composition) {
  return UNIT_KINDS.map(kind => `${kind}:${composition[kind] ?? 0}`).join('|')
}

function sustainedCompositionCost(composition: Composition, doctrine: Doctrine | null, phase: Phase) {
  const total = compositionCost(composition, doctrine, phase)
  const rams = composition.ram ?? 0
  if (!rams) return total
  const interval = ramWaveInterval(doctrine, phase)
  return total - rams * unitCost('ram', doctrine, phase) * (1 - 1 / interval)
}

function observeFormation(state: GameState, side: Side, memory: Memory) {
  const enemies = enemyUnits(state, side)
  const wave = enemies.reduce((newest, unit) => Math.max(newest, unit.wave), -1)
  if (wave < memory.observedWave || wave < 0) {
    if (state.wave - memory.observedWave > 4) memory.observedRoster = { ...ZERO }
    return
  }
  const seen = { ...ZERO }
  for (const unit of enemies) if (unit.wave === wave) seen[unit.kind]++
  if (wave === memory.observedWave)
    for (const kind of UNIT_KINDS) seen[kind] = Math.max(seen[kind], memory.observedRoster[kind])
  memory.observedWave = wave
  memory.observedRoster = seen
}

function enemyCounts(state: GameState, side: Side, memory: Memory, anticipation: number): Counts {
  const counts = { ...ZERO }
  for (const unit of enemyUnits(state, side)) counts[unit.kind] += 1
  for (const kind of UNIT_KINDS) counts[kind] += memory.observedRoster[kind] * anticipation
  return counts
}

function ownUnits(state: GameState, side: Side) {
  return state.units.filter(unit => unit.side === side)
}

function observe(state: GameState, side: Side) {
  const vision = visionFor(state, side)
  const enemy = otherSide(side)
  const base = {
    units: visibleEnemies(state, side, vision).map(unit => ({ ...unit })),
    turrets: state.turrets[enemy].filter(turret => inVision(vision, turret.x)).map(turret => ({ ...turret })),
    keep: inVision(vision, state.keeps[enemy].x) ? { ...state.keeps[enemy] } : undefined,
  }
  const heroField = observeHeroField(state, side, vision, base)
  return { tick: state.tick, ...base, hero: heroField.hero, heroField }
}

const observations = new WeakMap<GameState, [ReturnType<typeof observe>, ReturnType<typeof observe>]>()
function observation(state: GameState, side: Side) {
  let sides = observations.get(state)
  if (sides?.[0].tick !== state.tick) {
    sides = [observe(state, 0), observe(state, 1)]
    observations.set(state, sides)
  }
  return sides[side]
}

function enemyUnits(state: GameState, side: Side) {
  return observation(state, side).units
}

function pressureScore(state: GameState, side: Side) {
  const dir = direction(side)
  let score = 0
  for (const unit of enemyUnits(state, side)) {
    const progress = unit.x * dir
    if (progress < 3) score += unitCost(unit.kind, null) * (1 + Math.max(0, -progress) / 42)
  }
  return score
}

function defensiveEmergency(state: GameState, side: Side) {
  const dir = direction(side)
  const gateProgress = -GATE_X + 5
  const nearGate = enemyUnits(state, side).some(unit => unit.x * dir < gateProgress)
  const keepHurt = state.keeps[side].hp < state.keeps[side].maxHp * .72
  const forwardDown = state.turrets[side][0].destroyedAt !== null && state.turrets[side][1].destroyedAt !== null
  return nearGate || (keepHurt && pressureScore(state, side) > 40) || forwardDown
}

function addCounter(weights: Counts, enemy: Counts, amount: number) {
  const add = (kind: UnitKind, value: number) => { weights[kind] += value * amount }
  add('archer', enemy.footman * .34)
  add('mage', enemy.footman * .2 + enemy.shieldbearer * .43 + enemy.ram * .18)
  add('cavalry', enemy.archer * .48 + enemy.mage * .62 + enemy.healer * .28 + enemy.sapper * .2)
  add('shieldbearer', enemy.cavalry * 1.16 + enemy.footman * .08)
  add('sapper', enemy.shieldbearer * .22 + enemy.ram * .18)
  add('archer', enemy.sapper * .3 + enemy.ram * .32 + enemy.cavalry * .1)
  add('footman', enemy.cavalry * .12)
}

function compositionWeights(state: GameState, side: Side, memory: Memory, tuning: Tuning) {
  const player = state.players[side]
  const weights = { ...BASE_WEIGHTS[memory.archetype] }
  addCounter(weights, enemyCounts(state, side, memory, tuning.anticipation), tuning.adaptation)

  const field = observation(state, side)
  const enemyTurrets = 3 - field.turrets.filter(turret => turret.destroyedAt !== null).length
  if (field.hero?.kind === 'vanguard') weights.mage += .28 * tuning.adaptation
  else if (field.hero && field.hero.kind !== 'engineer') weights.cavalry += .25 * tuning.adaptation
  if (state.phase !== 'opening' && enemyTurrets) {
    weights.sapper += (.18 + enemyTurrets * .1) * tuning.adaptation
    weights.ram += (.16 + enemyTurrets * .12) * tuning.adaptation
  }
  if (state.phase === 'late' || isEndgame(state.phase)) {
    weights.sapper += .24
    weights.ram += .3
    weights.healer += .12
  }
  if (defensiveEmergency(state, side)) {
    weights.ram *= .25
    weights.sapper *= .5
    weights.footman += .34 * tuning.defense
    weights.archer += .28 * tuning.defense
    weights.shieldbearer += .32 * tuning.defense
  }
  if (player.doctrine === 'swarm') {
    weights.footman *= 1.16
    weights.archer *= 1.16
  }
  if (player.doctrine === 'siege') {
    weights.ram *= isRamReady(player, state.nextWaveAt) ? 1.28 : 1.08
    weights.sapper *= 1.1
  }

  const incomePerWave = baseIncome(player.mine) * waveTicks(state.phase) / TICK_RATE
  const currentCost = sustainedCompositionCost(player.composition, player.doctrine, state.phase)
  const stressed = player.gold < Math.max(70, currentCost * .48) || currentCost > incomePerWave + 17
  if (stressed) for (const kind of UNIT_KINDS) {
    const cost = unitCost(kind, player.doctrine)
    weights[kind] *= cost > 32 ? .48 : cost > 20 ? .72 : 1.14
  }

  const waveBand = Math.floor(state.wave / tuning.variationWaves)
  for (const kind of UNIT_KINDS) {
    const jitter = 1 + (hash01(memory.seed, 'comp', kind, waveBand) - .5) * (tuning.noise + .18)
    weights[kind] = Math.max(.03, weights[kind] * jitter)
  }
  return weights
}


function buildComposition(state: GameState, side: Side, memory: Memory, tuning: Tuning): Composition {
  const player = state.players[side]
  const slots = Math.floor(waveSlots(player.keep) * tuning.draftFill)
  const incomePerWave = baseIncome(player.mine) * waveTicks(state.phase) / TICK_RATE
  const bountyAllowance = memory.archetype === 'fortress' ? 8 : memory.aggression * (12 + tuning.adaptation * 17)
  const budgetFactor = .72 + memory.aggression * .08 + (memory.archetype === 'swarm' ? .05 : 0) - (memory.archetype === 'fortress' ? .03 : 0)
  const stockpileAllowance = Math.min(65, Math.max(0, player.gold - 160) * .08)
  const lateAllowance = state.phase === 'late' || isEndgame(state.phase) ? 17 : 0
  const budget = incomePerWave * budgetFactor + (bountyAllowance + stockpileAllowance + lateAllowance) * waveTicks(state.phase) / WAVE_TICKS
  const weights = compositionWeights(state, side, memory, tuning)
  const dynamic = { ...weights }
  const composition: Composition = {}
  const maxima: Counts = { footman: 4, archer: 4, shieldbearer: 2, cavalry: 2, mage: 2, healer: 2, sapper: 2, ram: 1 }
  const wantsRam = player.keep >= 3 && isRamReady(player, state.nextWaveAt) && (memory.archetype === 'siege' || state.phase !== 'opening' || memory.aggression > .58)
  const reserveRamSlots = wantsRam ? UNIT.ram.slots : 0
  let usedSlots = 0
  let cost = 0

  const addUnit = (kind: UnitKind) => {
    composition[kind] = (composition[kind] ?? 0) + 1
    usedSlots += UNIT[kind].slots
    cost += unitCost(kind, player.doctrine, state.phase)
    dynamic[kind] *= DIMINISHING[kind]
  }

  if (slots >= 6 && memory.archetype !== 'swarm') {
    addUnit('shieldbearer')
    dynamic.shieldbearer *= .42
    if (memory.archetype === 'siege' && usedSlots < slots) addUnit('sapper')
  } else if (memory.archetype === 'swarm') {
    addUnit('footman')
    dynamic.footman *= .72
  }

  for (let iteration = 0; iteration < 24; iteration++) {
    let best: UnitKind | undefined
    let bestScore = -Infinity
    for (const kind of UNIT_KINDS) {
      const definition = UNIT[kind]
      if (definition.tier > player.keep) continue
      if ((composition[kind] ?? 0) >= maxima[kind]) continue
      const slotLimit = kind === 'ram' ? slots : slots - reserveRamSlots
      if (usedSlots + definition.slots > slotLimit) continue
      if (cost + unitCost(kind, player.doctrine, state.phase) > budget && usedSlots > 0) continue
      const score = dynamic[kind] / definition.slots
      if (score > bestScore) {
        bestScore = score
        best = kind
      }
    }
    if (!best) break
    addUnit(best)
    if (usedSlots >= slots - reserveRamSlots) break
  }

  if (wantsRam && (composition.ram ?? 0) === 0 && usedSlots + UNIT.ram.slots <= slots) addUnit('ram')
  if ((composition.sapper ?? 0) === 0 && memory.archetype === 'siege' && player.keep >= 1 && state.phase !== 'opening' && usedSlots < slots) addUnit('sapper')

  const frontline = (composition.footman ?? 0) + (composition.shieldbearer ?? 0) * 2 + (composition.cavalry ?? 0) + (composition.ram ?? 0) * 2
  if (frontline < Math.max(1, Math.floor(slots * .28)) && usedSlots < slots) addUnit('footman')
  const ranged = (composition.archer ?? 0) + (composition.mage ?? 0)
  if (!ranged && usedSlots < slots && UNIT.archer.tier <= player.keep) composition.archer = (composition.archer ?? 0) + 1
  if (!compositionError(player, composition) && compositionSlots(composition) <= slots) return composition
  return { footman: Math.min(2, slots), archer: slots >= 4 ? 1 : 0, shieldbearer: slots >= 6 ? 1 : 0 }
}

function affordable(state: GameState, side: Side, cost: number, tuning: Tuning) {
  const player = state.players[side]
  const secondsToWave = Math.max(0, state.nextWaveAt - state.tick) / TICK_RATE
  const expectedIncome = baseIncome(player.mine) * secondsToWave
  const waveNeed = sustainedCompositionCost(player.composition, player.doctrine, state.phase)
  const reserve = Math.max(0, waveNeed - expectedIncome) + tuning.reserve
  return player.gold - cost >= reserve
}

function buy(state: GameState, side: Side, purchase: Purchase, tuning: Tuning, cost: number) {
  if (!affordable(state, side, cost, tuning)) return false
  return applyCommand(state, side, { type: 'purchase', purchase }).ok
}

function upgradeAvailable(player: Player, upgrade: 'keep' | 'mine' | 'weapons' | 'armor') {
  const cost = upgradeCost(player, upgrade)
  return cost !== undefined && (upgrade === 'keep' || upgrade === 'mine' || player[upgrade] < player.keep) ? cost : undefined
}

function rebuildDefense(state: GameState, side: Side, tuning: Tuning) {
  if (isEndgame(state.phase)) return false
  const player = state.players[side]
  for (const slot of SLOTS) {
    const turret = state.turrets[side][slot]
    if (turret.destroyedAt === null) continue
    if (state.tick - turret.destroyedAt < rebuildTicks(player.doctrine)) continue
    if (!turretSafe(enemyUnits(state, side), side, slot, turret.kind, turret.tier, observation(state, side).hero)) continue
    if (buy(state, side, { kind: 'rebuild', slot }, tuning, rebuildCost(turret.kind, turret.tier))) return true
  }
  return false
}

function managePurchases(state: GameState, side: Side, memory: Memory, tuning: Tuning) {
  const player = state.players[side]
  if (rebuildDefense(state, side, tuning)) return
  if (tuning.purchaseGap && state.tick - memory.lastPurchaseAt < tuning.purchaseGap) return

  interface Candidate { purchase: Purchase; cost: number; priority: number }
  const candidates: Candidate[] = []
  const addUpgrade = (upgrade: 'keep' | 'mine' | 'weapons' | 'armor', priority: number) => {
    if (upgrade === 'keep' && player.keep >= (tuning.maxKeep ?? 4)) return
    const cost = upgradeAvailable(player, upgrade)
    if (cost !== undefined) candidates.push({ purchase: { kind: 'upgrade', upgrade }, cost, priority })
  }
  const waveDelay = tuning.openingUpgradeDelay

  if (player.mine === 0 && state.tick < 9 * 60 * TICK_RATE && state.wave >= waveDelay)
    addUpgrade('mine', 92 + memory.economy * 32 - state.wave * 2 + tuning.tech * 30)
  if (player.keep === 1 && state.wave >= 2 + waveDelay)
    addUpgrade('keep', 100 + state.wave * 2 + tuning.tech * 35)
  if (player.keep >= 2 && !player.doctrine && tuning.doctrines !== false) {
    const doctrine: Doctrine = memory.archetype
    candidates.push({ purchase: { kind: 'doctrine', doctrine }, cost: 135, priority: 96 + tuning.tech * 30 })
  }
  const forgeCap = tuning.maxForge ?? 4
  if (player.weapons < player.keep && player.weapons < forgeCap)
    addUpgrade('weapons', 58 + memory.aggression * 28 + (memory.archetype === 'siege' ? 10 : 0) + tuning.tech * 25)
  if (player.armor < player.keep && player.armor < forgeCap)
    addUpgrade('armor', 52 + (memory.archetype === 'fortress' ? 18 : 0) + tuning.defense * 12 + tuning.tech * 20)
  if (player.mine === 1 && state.tick < 11 * 60 * TICK_RATE && memory.economy > .23)
    addUpgrade('mine', 48 + memory.economy * 30 + tuning.tech * 25)
  if (player.mine === 2 && state.tick < 14 * 60 * TICK_RATE && memory.economy > .5)
    addUpgrade('mine', 44 + memory.economy * 28 + tuning.tech * 25)
  if (player.keep === 2 && (state.tick > 7 * 60 * TICK_RATE || player.weapons + player.armor >= Math.min(3, 2 * forgeCap)))
    addUpgrade('keep', 82 + tuning.tech * 35 + (state.phase === 'late' ? 8 : 0))

  for (const slot of SLOTS) {
    const turret = state.turrets[side][slot]
    if (tuning.turretUpgrades === false || turret.destroyedAt !== null || turret.swap || turret.tier >= player.keep) continue
    const forwardBonus = slot === 0 ? 10 : slot === 1 ? 4 : 0
    const threatened = pressureScore(state, side) > 55 ? 18 : 0
    candidates.push({
      purchase: { kind: 'turret-upgrade', slot },
      cost: turretUpgradeCost(turret.kind, turret.tier),
      priority: 34 + forwardBonus + threatened + (memory.archetype === 'fortress' ? 22 : 0) + tuning.defense * 8,
    })
  }

  candidates.sort((a, b) => b.priority - a.priority)
  for (const candidate of candidates) {
    if (buy(state, side, candidate.purchase, tuning, candidate.cost)) {
      memory.lastPurchaseAt = state.tick
      return
    }
  }
}

function desiredTurretKind(slot: TurretSlot, enemy: Counts, current: TurretKind, memory: Memory) {
  const swarm = enemy.footman + enemy.archer
  const fast = enemy.cavalry + enemy.sapper
  const heavy = enemy.shieldbearer + enemy.ram
  if (slot === 0) {
    if (fast >= 3.2 && fast > heavy * 1.1) return 'frost'
    if (swarm >= 6.5 && heavy < 3) return 'mortar'
    if (heavy >= 3.5) return 'arrow'
  } else if (slot === 1) {
    if (fast >= 4.5 && memory.aggression < .55) return 'frost'
    if (heavy >= 5 && swarm < 4) return 'arrow'
    return 'mortar'
  } else {
    if (fast >= 3.5) return 'frost'
    if (heavy >= 3 || current !== 'arrow') return 'arrow'
  }
  return current
}

function manageTurretSwaps(state: GameState, side: Side, memory: Memory, tuning: Tuning) {
  if (state.tick - memory.lastSwapAt < tuning.swapDelay) return
  const enemy = enemyCounts(state, side, memory, .45)
  const desired = state.turrets[side].map(turret => desiredTurretKind(turret.slot, enemy, turret.kind, memory)) as [TurretKind, TurretKind, TurretKind]
  const actual = state.turrets[side].map(turret => turret.swap?.kind ?? turret.kind)
  const key = desired.join(',') + '|' + actual.join(',')
  if (key !== memory.turretSignal) {
    memory.turretSignal = key
    memory.turretSignalSince = state.tick
    return
  }
  const requiredPatience = tuning.swapDelay / 4
  if (state.tick - memory.turretSignalSince < requiredPatience) return
  for (const slot of SLOTS) {
    const turret = state.turrets[side][slot]
    if (turret.destroyedAt !== null || turret.swap || turret.kind === desired[slot]) continue
    const kind = desired[slot]
    if (buy(state, side, { kind: 'swap', slot, turret: kind }, tuning, swapCost(kind))) {
      memory.lastSwapAt = state.tick
      return
    }
  }
}

function updateComposition(state: GameState, side: Side, memory: Memory, tuning: Tuning) {
  const player = state.players[side]
  const ramChanged = player.keep === 3 && isRamReady(player, state.nextWaveAt) !== Boolean(player.composition.ram)
  if (!ramChanged && memory.lastCompositionWave >= 0 && state.wave - memory.lastCompositionWave < tuning.minCompWaves) return
  const composition = buildComposition(state, side, memory, tuning)
  if (compositionKey(composition) === compositionKey(player.composition)) return
  if (applyCommand(state, side, { type: 'composition', composition }).ok) memory.lastCompositionWave = state.wave
}

function setPosture(state: GameState, side: Side, posture: 'march' | 'hold') {
  if (state.players[side].posture !== posture) applyCommand(state, side, { type: 'posture', posture })
}

function manageHolding(state: GameState, side: Side, memory: Memory, tuning: Tuning) {
  const player = state.players[side]
  const held = heldWaveCount(state, side)
  const arrived = heldWaveCount(state, side, true)
  const emergency = defensiveEmergency(state, side)

  if (player.posture === 'hold' || held) {
    if (emergency && held && player.cooldowns.recall <= state.tick && state.tick - memory.lastRecallAt > 25 * TICK_RATE) {
      if (applyCommand(state, side, { type: 'ability', ability: 'recall' }).ok) {
        memory.lastRecallAt = state.tick
        memory.holdSince = 0
        setPosture(state, side, 'march')
        memory.stackBlockedUntilWave = state.wave + 2
        return
      }
    }
    const patience = (memory.stackGoal - 1) * waveTicks(state.phase) + (58 - tuning.hold * 10) * TICK_RATE
    const overdue = held > 0 && memory.holdSince > 0 && state.tick - memory.holdSince > patience
    const lateRelease = (state.phase === 'late' || isEndgame(state.phase)) && arrived >= Math.max(1, memory.stackGoal - 1)
    if (arrived >= memory.stackGoal || lateRelease || overdue || (isEndgame(state.phase) && held)) {
      if (applyCommand(state, side, { type: 'release' }).ok) {
        memory.holdSince = 0
        setPosture(state, side, 'march')
        memory.pushUntil = state.tick + (72 + memory.aggression * 34) * TICK_RATE
        memory.stackBlockedUntilWave = state.wave + 3 + Math.floor(hash01(memory.seed, 'pause', state.wave) * 3)
      }
    }
    return
  }

  if (state.wave < 2 + (tuning.minCompWaves - 1) || state.wave < memory.stackBlockedUntilWave || emergency) return
  if (isEndgame(state.phase)) return
  if (player.gold < 95 && player.mine === 0) return
  const enemyHolding = enemyUnits(state, side).some(unit => unit.stance !== 'march')
  const base = memory.archetype === 'siege' ? .72 : memory.archetype === 'swarm' ? .54 : .34
  const chance = Math.min(.94, base * tuning.hold + (enemyHolding ? .18 : 0) + memory.aggression * .08)
  if (hash01(memory.seed, 'hold', state.wave, memory.archetype) > chance) return
  memory.stackGoal = 2 + (hash01(memory.seed, 'goal', state.wave) < (tuning.hold - .35) ? 1 : 0)
  memory.holdSince = state.tick
  setPosture(state, side, 'hold')
}

function bombardTarget(state: GameState, side: Side) {
  const enemies = enemyUnits(state, side)
  if (!enemies.length) return null
  const bins = new Map<number, { score: number; weightedX: number; count: number }>()
  for (const unit of enemies) {
    const value = unitCost(unit.kind, null) * (.45 + unit.hp / unit.maxHp)
    const bin = direction(side) * Math.round(unit.x * direction(side) / 4) * 4
    for (const [key, scale] of [[bin, 1], [bin - 4 * direction(side), .45], [bin + 4 * direction(side), .45]] as const) {
      const entry = bins.get(key) ?? { score: 0, weightedX: 0, count: 0 }
      entry.score += value * scale
      entry.weightedX += unit.x * value * scale
      entry.count += scale
      bins.set(key, entry)
    }
  }
  let best: { x: number; score: number } | null = null
  for (const entry of bins.values()) {
    const x = entry.weightedX / Math.max(.001, entry.score)
    if (!best || entry.score > best.score) best = { x, score: entry.score }
  }
  if (!best) return null
  const enemySide = otherSide(side)
  const engaged = enemies.some(enemy => state.units.some(unit => unit.side === side && Math.abs(unit.x - enemy.x) < 9))
  const lead = engaged ? 1.2 : 4.8
  return { x: Math.max(-64, Math.min(64, best.x + direction(enemySide) * lead)), score: best.score }
}

function manageAbilities(state: GameState, side: Side, memory: Memory, tuning: Tuning) {
  const player = state.players[side]
  if (player.cooldowns.repair <= state.tick) {
    let damaged: Turret | undefined
    for (const turret of state.turrets[side]) {
      if (turret.destroyedAt !== null || turret.hp <= 0 || turret.hp >= turret.maxHp) continue
      if (!damaged || turret.hp / turret.maxHp < damaged.hp / damaged.maxHp) damaged = turret
    }
    if (damaged && damaged.hp / damaged.maxHp <= tuning.repairAt)
      applyCommand(state, side, { type: 'ability', ability: 'repair', slot: damaged.slot })
  }

  if (player.cooldowns.bombard <= state.tick) {
    const target = bombardTarget(state, side)
    const advancing = ownUnits(state, side).some(unit => unit.x * direction(side) > 8)
    const field = observation(state, side)
    const breach = field.turrets.find(turret => turret.hp > 0) ?? field.keep
    if (isEndgame(state.phase)) {
      const targetX = state.phase === 'sudden' ? KEEP_X * direction(side) : breach?.x ?? TURRET_X[0] * direction(side)
      applyCommand(state, side, { type: 'ability', ability: 'bombard', x: targetX })
    } else if (breach && state.phase === 'late' && advancing && breach.hp <= 230) {
      applyCommand(state, side, { type: 'ability', ability: 'bombard', x: breach.x })
    } else if (target && target.score >= tuning.bombardScore) {
      applyCommand(state, side, { type: 'ability', ability: 'bombard', x: target.x })
    } else if (tuning.supportSieges && advancing && breach && 'slot' in breach && breach.hp < breach.maxHp) {
      applyCommand(state, side, { type: 'ability', ability: 'bombard', x: breach.x })
    }
  }

  if (player.cooldowns.rally <= state.tick && player.rallyUntil <= state.tick) {
    const own = ownUnits(state, side)
    if (own.length >= tuning.rallyUnits) {
      const enemies = enemyUnits(state, side)
      const inCombat = own.some(unit => enemies.some(enemy => Math.abs(enemy.x - unit.x) < 10))
      const attacking = own.some(unit => unit.x * direction(side) > -18)
      if (memory.pushUntil > state.tick || (inCombat && (attacking || defensiveEmergency(state, side))))
        applyCommand(state, side, { type: 'ability', ability: 'rally' })
    }
  }
}

function prepareNextWave(state: GameState, side: Side, memory: Memory, tuning: Tuning) {
  const nextWave = state.wave + 1
  if (memory.preparedForWave === nextWave || state.nextWaveAt - state.tick > 8) return
  memory.preparedForWave = nextWave
  updateComposition(state, side, memory, tuning)
}

export function createBot(
  difficulty: Difficulty,
  seed: number,
  externalOrdersActive: (state: GameState) => boolean = () => false,
  heroDispatch?: HeroCommandDispatcher,
): (state: GameState, side: Side) => void {
  const tuning = TUNING[difficulty]
  const memory: Memory = {
    seed: seed >>> 0,
    hero: createHeroBotMemory(seed),
    archetype: pickArchetype(seed, tuning.insight),
    aggression: hash01(seed, 'aggression'),
    economy: Math.max(tuning.economyFloor ?? 0, hash01(seed, 'economy')),
    nextThink: 0,
    preparedForWave: 0,
    lastCompositionWave: -1,
    stackGoal: 2,
    stackBlockedUntilWave: 0,
    holdSince: 0,
    pushUntil: 0,
    observedWave: -1,
    observedRoster: { ...ZERO },
    turretSignal: '',
    turretSignalSince: 0,
    lastSwapAt: -100000,
    lastRecallAt: -100000,
    lastPurchaseAt: -100000,
  }

  return (state, side) => {
    if (state.winner !== null) return
    // Bots spend skill points as soon as they have them.
    const ownHero = state.heroes?.[side]
    while (ownHero?.points) {
      const skill = suggestedRank(ownHero)
      if (skill === null || !applyCommand(state, side, { type: 'hero-rank', skill }).ok) break
    }
    if (state.heroes && state.tick % tuning.heroThinkInterval === 0) {
      driveHero(state, side, observation(state, side).heroField, {
        tuning: {
          adaptation: tuning.adaptation,
          reactionDelay: tuning.heroReactionDelay,
          aimError: tuning.heroAimError,
          dodgeChance: tuning.heroDodgeChance,
          objectives: tuning.heroObjectives ?? true,
        },
        memory: memory.hero,
        dispatch: heroDispatch,
      })
    }
    observeFormation(state, side, memory)
    const externallyDirected = externalOrdersActive(state)
    if (!externallyDirected) prepareNextWave(state, side, memory, tuning)
    const emergency = defensiveEmergency(state, side) && pressureScore(state, side) > 55 * tuning.defense
    if (state.tick < memory.nextThink && !emergency) return
    memory.nextThink = state.tick + tuning.thinkInterval

    manageAbilities(state, side, memory, tuning)
    if (externallyDirected) return
    if (memory.lastCompositionWave < 0) updateComposition(state, side, memory, tuning)
    manageHolding(state, side, memory, tuning)
    manageTurretSwaps(state, side, memory, tuning)
    managePurchases(state, side, memory, tuning)
    manageHeroGear(state, side, tuning)
  }
}

const GEAR_ORDER: Record<HeroKind, readonly HeroGear[]> = {
  vanguard: ['plate', 'blade', 'boots', 'sigil'],
  ranger: ['blade', 'boots', 'plate', 'sigil'],
  arcanist: ['sigil', 'boots', 'plate', 'blade'],
  engineer: ['sigil', 'plate', 'boots', 'blade'],
}

/** Buys one gear rank when the hero is at the gate (or down) and the next wave stays funded. */
function manageHeroGear(state: GameState, side: Side, tuning: Tuning) {
  const hero = state.heroes?.[side]
  const cap = tuning.heroGear ?? 3
  if (!hero || cap <= 0 || !heroAtShop(state, hero)) return
  for (let rank = 0; rank < cap; rank++) {
    for (const gear of GEAR_ORDER[hero.kind]) {
      if (gearRank(hero, gear) !== rank) continue
      const cost = heroGearCost(hero, gear)
      if (cost === undefined || !affordable(state, side, cost, tuning)) return
      applyCommand(state, side, { type: 'hero-gear', gear })
      return
    }
  }
}
