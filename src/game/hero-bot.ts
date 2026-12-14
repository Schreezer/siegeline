import { GATE_X, KEEP_X, TICK_RATE, direction, otherSide, turretRange } from './catalog.js'
import {
  FLASH_RANGE,
  HERO,
  HERO_DEPTH,
  heroScale,
  heroSkillUnlocked,
  isHeroShielded,
  isHeroSlowed,
  isHeroStunned,
  lineDirection,
  pointInLine,
  type HeroSkillSpec,
} from './heroes.js'
import { applyCommand } from './sim.js'
import { WARDEN_POINT, WARDEN_RANGE, wardenAlive, wardenProvokedBy } from './warden.js'
import type {
  Command,
  CommandResult,
  GameState,
  Hero,
  HeroKind,
  HeroPoint,
  HeroSkill,
  HeroZone,
  Keep,
  Side,
  Turret,
  Unit,
} from './types.js'
import { inVision, visibleEnemies, visionFor, type Vision } from './vision.js'

export interface EnemyHeroSighting {
  x: number
  z: number
  hp: number
  maxHp: number
  kind: HeroKind
  level?: number
  stunned?: boolean
  slowed?: boolean
  shielded?: boolean
  recalling?: boolean
}

export interface EnemyWindupSighting extends HeroPoint {
  skill: HeroSkill
  originX?: number
  originZ?: number
  resolveAt: number
  shape: 'circle' | 'line'
  radius?: number
  length?: number
  width?: number
}

export interface Sightings {
  units: Unit[]
  turrets: Turret[]
  keep?: Keep
  hero?: EnemyHeroSighting
  windup?: EnemyWindupSighting
  enemyZones?: HeroZone[]
}

export interface HeroBotTuning {
  adaptation: number
  reactionDelay: number
  aimError: number
  dodgeChance: number
  /** Whether the hero goes for the Warden. */
  objectives: boolean
}

export interface HeroBotMemory {
  seed: number
  engageSeenAt: number
  comboUntil: number
  dodgeKey: string
  dodgeSeenAt: number
  dodgeWillAct: boolean
}

export type HeroCommand = Extract<
  Command,
  { type: 'hero-move' | 'hero-stop' | 'hero-attack' | 'hero-skill' | 'hero-recall' | 'hero-flash' }
>

export type HeroCommandDispatcher = (
  state: GameState,
  side: Side,
  command: HeroCommand,
) => CommandResult

export interface DriveHeroOptions {
  tuning?: Partial<HeroBotTuning>
  memory?: HeroBotMemory
  dispatch?: HeroCommandDispatcher
}

const SKILLS = [0, 1, 2, 3] as const
const EPSILON = 0.0001
const DODGE_WINDOW_TICKS = Math.round(0.8 * TICK_RATE)
const COMBO_WINDOW_TICKS = Math.round(1.5 * TICK_RATE)
const RECENT_HURT_TICKS = Math.round(1.5 * TICK_RATE)
const BASE_REGEN_DISTANCE = 16
const ENGAGE_RANGE = 10
const DISENGAGE_HP = 0.35
const RECALL_HP = 0.3
const RECALL_ENEMY_HERO_DIST = 12
const RECALL_ENEMY_UNIT_DIST = 8
const BUCKET_WIDTH = 2

const distance = (a: HeroPoint, b: HeroPoint) => Math.hypot(a.x - b.x, a.z - b.z)
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const clampPoint = (point: HeroPoint): HeroPoint => ({
  x: clamp(Number.isFinite(point.x) ? point.x : 0, -KEEP_X, KEEP_X),
  z: clamp(Number.isFinite(point.z) ? point.z : 0, -HERO_DEPTH, HERO_DEPTH),
})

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

export function createHeroBotMemory(seed: number): HeroBotMemory {
  return {
    seed: seed >>> 0,
    engageSeenAt: -1,
    comboUntil: -1,
    dodgeKey: '',
    dodgeSeenAt: -1,
    dodgeWillAct: false,
  }
}

function observeEnemyWindup(state: GameState, side: Side, vision: Vision): EnemyWindupSighting | undefined {
  const enemy = otherSide(side)
  const unit = state.heroes?.[enemy]
  if (!unit || unit.hp <= 0 || !unit.pendingCast) return undefined
  const pending = unit.pendingCast
  const spec = HERO[unit.kind].skills[pending.skill]
  if (spec.dash || !(spec.windup && spec.windup > 0)) return undefined
  const shape = spec.shape ?? 'circle'
  if (shape === 'line') {
    const length = spec.length ?? spec.range
    const { ux, uz } = lineDirection({ x: pending.originX, z: pending.originZ }, pending, enemy)
    const steps = Math.max(1, Math.ceil(length))
    let visible = false
    for (let i = 0; i <= steps; i++) {
      const d = (length * i) / steps
      if (inVision(vision, pending.originX + ux * d, pending.originZ + uz * d)) {
        visible = true
        break
      }
    }
    if (!visible) return undefined
  } else if (!inVision(vision, pending.x, pending.z)) {
    return undefined
  }
  return {
    skill: pending.skill,
    x: pending.x,
    z: pending.z,
    ...(shape === 'line' ? { originX: pending.originX, originZ: pending.originZ } : {}),
    resolveAt: pending.resolveAt,
    shape,
    ...(shape === 'line'
      ? { length: spec.length ?? spec.range, width: spec.width ?? 1.4 }
      : { radius: spec.radius ?? 0 }),
  }
}

export function observeHeroField(
  state: GameState,
  side: Side,
  vision?: Vision,
  base?: Pick<Sightings, 'units' | 'turrets' | 'keep'>,
): Sightings {
  const vis = vision ?? visionFor(state, side)
  const enemy = otherSide(side)
  const enemyHero = state.heroes?.[enemy]
  const hero: EnemyHeroSighting | undefined = enemyHero && enemyHero.hp > 0 && inVision(vis, enemyHero.x, enemyHero.z)
    ? {
        x: enemyHero.x,
        z: enemyHero.z,
        kind: enemyHero.kind,
        level: enemyHero.level,
        hp: enemyHero.hp,
        maxHp: enemyHero.maxHp,
        stunned: isHeroStunned(enemyHero, state.tick),
        slowed: isHeroSlowed(enemyHero, state.tick),
        shielded: isHeroShielded(enemyHero, state.tick),
        recalling: enemyHero.recallUntil !== undefined && enemyHero.recallUntil > state.tick,
      }
    : undefined
  const enemyZones = state.heroZones
    .filter(zone => zone.side !== side && zone.until > state.tick && inVision(vis, zone.x, zone.z))
    .map(zone => ({ ...zone }))
  return {
    units: base ? base.units : visibleEnemies(state, side, vis),
    turrets: base ? base.turrets : state.turrets[enemy].filter(turret => inVision(vis, turret.x)).map(turret => ({ ...turret })),
    keep: base ? base.keep : (inVision(vis, state.keeps[enemy].x) ? { ...state.keeps[enemy] } : undefined),
    hero,
    windup: observeEnemyWindup(state, side, vis),
    enemyZones,
  }
}

function windupCoversPoint(windup: EnemyWindupSighting, casterSide: Side, point: HeroPoint, margin = 0.25): boolean {
  if (windup.shape === 'line') {
    const origin = { x: windup.originX ?? windup.x, z: windup.originZ ?? windup.z }
    const length = windup.length ?? 12
    const width = (windup.width ?? 1.4) + margin * 2
    return pointInLine(origin, windup, casterSide, length, width, point).hit
  }
  const radius = windup.radius ?? 0
  return distance(windup, point) <= radius + margin
}

function computeDodgePoint(hero: Hero, windup: EnemyWindupSighting, casterSide: Side, dir: number): HeroPoint {
  if (windup.shape === 'line') {
    const origin = { x: windup.originX ?? windup.x, z: windup.originZ ?? windup.z }
    const { ux, uz } = lineDirection(origin, windup, casterSide)
    const needPerp = (windup.width ?? 1.4) / 2 + 1.35
    const signedPerp = -(hero.x - origin.x) * uz + (hero.z - origin.z) * ux
    if (Math.abs(ux) >= 0.4) {
      const zA = hero.z + (needPerp - signedPerp) / ux
      const zB = hero.z + (-needPerp - signedPerp) / ux
      const zUp = Math.max(zA, zB)
      const zDown = Math.min(zA, zB)
      const fitUp = Math.abs(zUp) <= HERO_DEPTH
      const fitDown = Math.abs(zDown) <= HERO_DEPTH
      let chosenZ: number
      if (fitUp && fitDown) {
        const distUp = Math.abs(zUp - hero.z)
        const distDown = Math.abs(zDown - hero.z)
        chosenZ = Math.abs(distUp - distDown) <= EPSILON
          ? (hero.z <= 0 ? zUp : zDown)
          : distUp < distDown ? zUp : zDown
      } else if (fitUp) {
        chosenZ = zUp
      } else if (fitDown) {
        chosenZ = zDown
      } else {
        chosenZ = hero.z >= 0 ? -HERO_DEPTH : HERO_DEPTH
      }
      return clampPoint({ x: hero.x, z: chosenZ })
    }
    const sign = Math.abs(signedPerp) <= EPSILON ? dir : signedPerp > 0 ? 1 : -1
    const step = needPerp - Math.abs(signedPerp) + 0.3
    return clampPoint({ x: hero.x - uz * sign * step, z: hero.z + ux * sign * step })
  }

  const radius = (windup.radius ?? 2.5) + 0.9
  const dx = Math.abs(hero.x - windup.x)
  const zHalf = Math.sqrt(Math.max(0.25, radius * radius - dx * dx))
  const zUp = windup.z + zHalf
  const zDown = windup.z - zHalf
  const fitUp = zUp <= HERO_DEPTH
  const fitDown = zDown >= -HERO_DEPTH
  let targetZ: number
  if (fitUp && fitDown) {
    const distUp = Math.abs(zUp - hero.z)
    const distDown = Math.abs(zDown - hero.z)
    if (Math.abs(distUp - distDown) < 0.05) {
      targetZ = windup.z <= 0 ? zUp : zDown
    } else {
      targetZ = distUp < distDown ? zUp : zDown
    }
  } else if (fitUp) {
    targetZ = zUp
  } else if (fitDown) {
    targetZ = zDown
  } else {
    return clampPoint({ x: hero.x - dir * 3, z: hero.z >= 0 ? -HERO_DEPTH : HERO_DEPTH })
  }
  return clampPoint({ x: hero.x, z: targetZ })
}

function clampToRange(origin: HeroPoint, target: HeroPoint, range: number): HeroPoint {
  const dx = target.x - origin.x
  const dz = target.z - origin.z
  const dist = Math.hypot(dx, dz)
  if (dist <= range || dist <= EPSILON) return clampPoint(target)
  return clampPoint({
    x: origin.x + dx * (range / dist),
    z: origin.z + dz * (range / dist),
  })
}

function applyAimError(
  hero: Hero,
  target: HeroPoint,
  spec: HeroSkillSpec,
  dir: number,
  aimError: number,
  seed: number,
  tick: number,
  skill: HeroSkill,
): HeroPoint {
  if (spec.range === 0) return { x: hero.x, z: hero.z }
  if (aimError <= 0) return clampPoint(target)
  const angle = hash01(seed, 'aim-a', tick, skill) * Math.PI * 2
  const radius = (0.35 + 0.65 * hash01(seed, 'aim-r', tick, skill)) * aimError
  const shifted = {
    x: target.x + dir * Math.cos(angle) * radius,
    z: target.z + Math.sin(angle) * radius,
  }
  return spec.dash ? clampPoint(shifted) : clampToRange(hero, shifted, spec.range)
}

interface BucketSummary {
  count: number
  sumX: number
  sumZ: number
}

function findBestCircleCluster(
  hero: Hero,
  dir: number,
  units: readonly Unit[],
  enemyHero: EnemyHeroSighting | undefined,
  range: number,
  radius: number,
  heroWeight: number,
  structures: readonly HeroPoint[] = [],
  structureBonus = 0,
): { point: HeroPoint; unitCount: number; hitsHero: boolean; score: number } | null {
  const buckets = new Map<number, BucketSummary>()
  const reach = range + radius + 0.5
  for (const unit of units) {
    if (distance(hero, unit) > reach) continue
    const bx = Math.floor((unit.x * dir) / BUCKET_WIDTH)
    let entry = buckets.get(bx)
    if (!entry) {
      entry = { count: 0, sumX: 0, sumZ: 0 }
      buckets.set(bx, entry)
    }
    entry.count++
    entry.sumX += unit.x
    entry.sumZ += unit.z
  }

  const candidates: HeroPoint[] = []
  const span = Math.ceil(radius / BUCKET_WIDTH) + 1
  let top1Count = 0
  let top1Point: HeroPoint | null = null
  let top2Count = 0
  let top2Point: HeroPoint | null = null

  for (const bx of [...buckets.keys()].sort((a, b) => a - b)) {
    let count = 0
    let sumX = 0
    let sumZ = 0
    for (let k = bx - span; k <= bx + span; k++) {
      const b = buckets.get(k)
      if (!b) continue
      count += b.count
      sumX += b.sumX
      sumZ += b.sumZ
    }
    if (count <= 0) continue
    const centroid = clampToRange(hero, { x: sumX / count, z: sumZ / count }, range)
    if (count > top1Count) {
      top2Count = top1Count
      top2Point = top1Point
      top1Count = count
      top1Point = centroid
    } else if (count > top2Count && (!top1Point || distance(centroid, top1Point) > radius * 0.6)) {
      top2Count = count
      top2Point = centroid
    }
  }

  if (top1Point) candidates.push(top1Point)
  if (top2Point) candidates.push(top2Point)
  if (enemyHero && distance(hero, enemyHero) <= range + EPSILON) {
    candidates.push(clampPoint({ x: enemyHero.x, z: enemyHero.z }))
  }
  for (const structure of structures) {
    if (distance(hero, structure) <= range + EPSILON) {
      candidates.push(clampPoint(structure))
    }
  }
  if (!candidates.length) return null

  let best: { point: HeroPoint; unitCount: number; hitsHero: boolean; score: number } | null = null
  for (const candidate of candidates) {
    let unitCount = 0
    for (const unit of units) {
      if (distance(unit, candidate) <= radius + EPSILON) unitCount++
    }
    const hitsHero = Boolean(enemyHero && distance(enemyHero, candidate) <= radius + EPSILON)
    let score = unitCount + (hitsHero ? heroWeight : 0)
    if (structureBonus > 0 && structures.some(s => distance(s, candidate) <= radius + EPSILON)) {
      score += structureBonus
    }
    if (!best || score > best.score) {
      best = { point: candidate, unitCount, hitsHero, score }
    }
  }
  return best
}

function findBestLineTarget(
  hero: Hero,
  side: Side,
  dir: number,
  units: readonly Unit[],
  enemyHero: EnemyHeroSighting | undefined,
  length: number,
  width: number,
  heroWeight: number,
): { point: HeroPoint; unitCount: number; hitsHero: boolean; score: number } | null {
  const candidates: HeroPoint[] = []
  let nearestUnit: Unit | null = null
  let nearestDist = Infinity
  const buckets = new Map<number, BucketSummary>()

  for (const unit of units) {
    const dist = distance(hero, unit)
    if (dist > length + EPSILON) continue
    if (dist < nearestDist) {
      nearestDist = dist
      nearestUnit = unit
    }
    const bx = Math.floor((unit.x * dir) / BUCKET_WIDTH)
    let entry = buckets.get(bx)
    if (!entry) {
      entry = { count: 0, sumX: 0, sumZ: 0 }
      buckets.set(bx, entry)
    }
    entry.count++
    entry.sumX += unit.x
    entry.sumZ += unit.z
  }

  let denseCount = 0
  let densePoint: HeroPoint | null = null
  for (const bx of [...buckets.keys()].sort((a, b) => a - b)) {
    const entry = buckets.get(bx)!
    if (entry.count > denseCount) {
      denseCount = entry.count
      densePoint = { x: entry.sumX / entry.count, z: entry.sumZ / entry.count }
    }
  }

  if (enemyHero && distance(hero, enemyHero) <= length + EPSILON) {
    candidates.push(clampPoint({ x: enemyHero.x, z: enemyHero.z }))
  }
  if (densePoint) candidates.push(clampPoint(densePoint))
  if (nearestUnit) candidates.push(clampPoint({ x: nearestUnit.x, z: nearestUnit.z }))
  if (!candidates.length) return null

  let best: { point: HeroPoint; unitCount: number; hitsHero: boolean; score: number } | null = null
  for (const candidate of candidates) {
    let unitCount = 0
    for (const unit of units) {
      if (pointInLine(hero, candidate, side, length, width, unit).hit) unitCount++
    }
    const hitsHero = Boolean(enemyHero && pointInLine(hero, candidate, side, length, width, enemyHero).hit)
    const score = unitCount + (hitsHero ? heroWeight : 0)
    if (!best || score > best.score) {
      best = { point: candidate, unitCount, hitsHero, score }
    }
  }
  return best
}

function findBestHealRepairTarget(
  hero: Hero,
  dir: number,
  allies: readonly Unit[],
  ownTurrets: readonly Turret[],
  spec: HeroSkillSpec,
): HeroPoint | undefined {
  const radius = spec.radius ?? 3.2
  const scale = heroScale(hero).skill
  const healAmount = (spec.heal ?? 0) * scale
  const repairAmount = (spec.turretRepair ?? 0) * scale

  const injured: Unit[] = []
  const buckets = new Map<number, BucketSummary>()
  for (const unit of allies) {
    if (unit.maxHp - unit.hp < 20) continue
    injured.push(unit)
    if (distance(hero, unit) <= spec.range + radius) {
      const bx = Math.floor((unit.x * dir) / BUCKET_WIDTH)
      let entry = buckets.get(bx)
      if (!entry) {
        entry = { count: 0, sumX: 0, sumZ: 0 }
        buckets.set(bx, entry)
      }
      entry.count++
      entry.sumX += unit.x
      entry.sumZ += unit.z
    }
  }

  const damagedTurrets = spec.turretRepair
    ? ownTurrets
        .filter(t => t.hp > 0 && t.destroyedAt === null && t.maxHp - t.hp >= 45)
        .map(t => ({ x: t.x, z: 0, missing: t.maxHp - t.hp }))
    : []

  const candidates: HeroPoint[] = []
  let bestBucketCount = 0
  let bestBucketPoint: HeroPoint | null = null
  for (const bx of [...buckets.keys()].sort((a, b) => a - b)) {
    const entry = buckets.get(bx)!
    if (entry.count > bestBucketCount) {
      bestBucketCount = entry.count
      bestBucketPoint = clampToRange(hero, { x: entry.sumX / entry.count, z: entry.sumZ / entry.count }, spec.range)
    }
  }
  if (bestBucketPoint) candidates.push(bestBucketPoint)
  for (const turret of damagedTurrets) {
    if (distance(hero, turret) <= spec.range + EPSILON) candidates.push({ x: turret.x, z: 0 })
  }
  if (!candidates.length) return undefined

  let bestRecovery = Math.min(20, Math.max(healAmount, repairAmount) * 0.5)
  let bestPoint: HeroPoint | undefined
  for (const candidate of candidates) {
    let recovery = 0
    for (const unit of injured) {
      if (distance(candidate, unit) <= radius + EPSILON) {
        recovery += Math.min(healAmount, unit.maxHp - unit.hp)
      }
    }
    for (const turret of damagedTurrets) {
      if (distance(candidate, turret) <= radius + EPSILON) {
        recovery += Math.min(repairAmount, turret.missing)
      }
    }
    if (recovery > bestRecovery) {
      bestRecovery = recovery
      bestPoint = candidate
    }
  }
  return bestPoint ? clampPoint(bestPoint) : undefined
}

function isCcSkill(spec: HeroSkillSpec): boolean {
  return Boolean(spec.stun || spec.zone?.rootOnEnter || spec.heroSlow || spec.zone?.heroSlow)
}

function canHitHeroWithSkill(hero: Hero, spec: HeroSkillSpec, enemyHero: EnemyHeroSighting): boolean {
  const dist = distance(hero, enemyHero)
  if (spec.range === 0) return dist <= (spec.radius ?? 0) + EPSILON
  if (spec.dash) return dist <= spec.range + (spec.radius ?? 0) * 0.7
  if (spec.shape === 'line') return dist <= (spec.length ?? spec.range) + EPSILON
  return dist <= spec.range + EPSILON
}

function avoidEnemyZones(point: HeroPoint, enemyZones: readonly HeroZone[]): HeroPoint {
  let { x, z } = point
  for (const zone of enemyZones) {
    if (!(zone.unitDamage || zone.heroDamage || zone.rootOnEnter || zone.heroSlow)) continue
    if (distance({ x, z }, zone) <= zone.radius + 0.5) {
      const zUp = zone.z + zone.radius + 1.1
      const zDown = zone.z - zone.radius - 1.1
      if (zUp <= HERO_DEPTH && (zDown < -HERO_DEPTH || Math.abs(zUp - z) <= Math.abs(zDown - z))) {
        z = zUp
      } else if (zDown >= -HERO_DEPTH) {
        z = zDown
      }
    }
  }
  return clampPoint({ x, z })
}

function findContestedTurretSentryPoint(
  state: GameState,
  side: Side,
  hero: Hero,
  spec: HeroSkillSpec,
  field: Sightings,
  allies: readonly Unit[],
  ownSentries: readonly HeroZone[],
  dir: number,
): HeroPoint | undefined {
  const sentryRadius = spec.radius ?? 6
  const hasNearbySentry = (point: HeroPoint) => ownSentries.some(zone => distance(zone, point) < 4.5)

  // Check contested allied turrets first (enemies threatening our turret).
  for (const turret of state.turrets[side]) {
    if (turret.hp <= 0 || turret.destroyedAt !== null) continue
    const turretPos = { x: turret.x, z: 0 }
    if (distance(hero, turretPos) > spec.range + 5) continue
    const enemyNear = (field.hero && distance(field.hero, turretPos) <= 14)
      || field.units.some(unit => distance(unit, turretPos) <= 14)
    if (!enemyNear) continue
    const desired = clampToRange(hero, { x: turret.x + dir * 2.5, z: 0 }, spec.range)
    if (distance(desired, turretPos) <= sentryRadius && !hasNearbySentry(desired)) return desired
  }

  // Check contested enemy turrets (allied wave pushing or defenders present).
  for (const turret of field.turrets) {
    if (turret.hp <= 0 || turret.destroyedAt !== null) continue
    const turretPos = { x: turret.x, z: 0 }
    if (distance(hero, turretPos) > spec.range + 6) continue
    const allyNear = allies.some(unit => distance(unit, turretPos) <= 13)
    const enemyNear = (field.hero && distance(field.hero, turretPos) <= 10)
      || field.units.some(unit => distance(unit, turretPos) <= 10)
    if (!allyNear && !enemyNear) continue
    const desired = clampToRange(hero, { x: turret.x - dir * 3.5, z: 0 }, spec.range)
    if (distance(desired, turretPos) <= sentryRadius + 1 && !hasNearbySentry(desired)) return desired
  }

  return undefined
}

export function driveHero(
  state: GameState,
  side: Side,
  field: Sightings,
  adaptationOrOptions: number | DriveHeroOptions = 1,
): void {
  if (state.winner !== null) return
  const hero = state.heroes?.[side]
  if (!hero || hero.hp <= 0 || isHeroStunned(hero, state.tick)) return

  const options: DriveHeroOptions = typeof adaptationOrOptions === 'number'
    ? { tuning: { adaptation: adaptationOrOptions } }
    : adaptationOrOptions
  const tuning: HeroBotTuning = {
    adaptation: options.tuning?.adaptation ?? 1,
    reactionDelay: options.tuning?.reactionDelay ?? 0,
    aimError: options.tuning?.aimError ?? 0,
    dodgeChance: options.tuning?.dodgeChance ?? 1,
    objectives: options.tuning?.objectives ?? true,
  }
  const memory = options.memory ?? createHeroBotMemory(0)
  const dispatch: HeroCommandDispatcher = options.dispatch ?? applyCommand

  const dir = direction(side)
  const enemySide = otherSide(side)
  const hpRatio = hero.hp / hero.maxHp
  const skills = HERO[hero.kind].skills
  const recalling = hero.recallUntil !== undefined && hero.recallUntil > state.tick
  const isSelfRooted = () => Boolean(hero.pendingCast && skills[hero.pendingCast.skill].selfRoot)
  const enemyHero = field.hero
  const enemyZones = field.enemyZones ?? []
  const enemyHeroDist = enemyHero ? distance(hero, enemyHero) : Infinity

  // Single O(units) scan of own units.
  const allies: Unit[] = []
  let supportCount = 0
  let alliesNear7 = 0
  let injuredAllies3 = 0
  let allyInjuredNear7 = false
  let top0 = -Infinity
  let top1 = -Infinity
  let top2 = -Infinity
  for (const unit of state.units) {
    if (unit.side !== side || unit.hp <= 0) continue
    allies.push(unit)
    const prog = unit.x * dir
    if (prog >= top0) {
      top2 = top1
      top1 = top0
      top0 = prog
    } else if (prog >= top1) {
      top2 = top1
      top1 = prog
    } else if (prog >= top2) {
      top2 = prog
    }
    const d = distance(hero, unit)
    if (d < 10) supportCount++
    if (d <= 7) {
      alliesNear7++
      if (unit.hp < unit.maxHp * 0.9) allyInjuredNear7 = true
    }
    if (d <= 3.21) injuredAllies3 += Math.max(0, unit.maxHp - unit.hp)
  }
  const front = top1 > -Infinity ? top1 : top0 > -Infinity ? top0 : -27

  // Single O(units) scan of visible enemy units.
  let opponentsCount = enemyHero && enemyHeroDist < 11 ? 1 : 0
  let nearbyEnemyUnits = 0
  let enemiesWithin8 = false
  let enemiesWithin7 = enemyHero && enemyHeroDist <= 7 ? 1 : 0
  let enemiesWithin42 = enemyHero && enemyHeroDist <= 4.2 ? 1 : 0
  for (const unit of field.units) {
    const d = distance(hero, unit)
    if (d < 11) opponentsCount++
    if (d < 10) nearbyEnemyUnits++
    if (d <= RECALL_ENEMY_UNIT_DIST) enemiesWithin8 = true
    if (d <= 7) enemiesWithin7++
    if (d <= 4.2) enemiesWithin42++
  }

  const nearestEnemyTurret = field.turrets.find(item => item.hp > 0 && item.destroyedAt === null)
  const inEnemyTurretRange = field.turrets.some(
    t => t.hp > 0 && t.destroyedAt === null && Math.abs(hero.x - t.x) <= turretRange(t.kind, t.tier) + 0.5,
  )
  const inStructureAttackRange = Boolean(nearestEnemyTurret
    ? Math.abs(hero.x - nearestEnemyTurret.x) <= HERO[hero.kind].attack.range + 0.6
    : field.keep && field.keep.hp > 0 && Math.abs(hero.x - field.keep.x) <= HERO[hero.kind].attack.range + 0.6)
  const inDamagingEnemyZone = enemyZones.some(
    zone => (zone.unitDamage || zone.heroDamage) && distance(hero, zone) <= zone.radius + 0.5,
  )
  const recentlyHurt = hero.lastHurtAt > 0 && state.tick - hero.lastHurtAt <= RECENT_HURT_TICKS
  const atBase = Math.abs(hero.x - state.keeps[side].x) <= BASE_REGEN_DISTANCE

  const canCast = (skill: HeroSkill) =>
    !hero.pendingCast && heroSkillUnlocked(hero, skill) && hero.cooldowns[skill] <= state.tick

  const castTargeted = (skill: HeroSkill, target: HeroPoint, withAimError = true): boolean => {
    if (!canCast(skill)) return false
    const spec = skills[skill]
    const point = withAimError
      ? applyAimError(hero, target, spec, dir, tuning.aimError, memory.seed, state.tick, skill)
      : clampPoint(target)
    return dispatch(state, side, { type: 'hero-skill', skill, x: point.x, z: point.z }).ok
  }

  // 1. Dodge visible enemy windups covering hero and resolving within ~0.8s.
  if (field.windup) {
    const ticksLeft = field.windup.resolveAt - state.tick
    if (ticksLeft > 0 && ticksLeft <= DODGE_WINDOW_TICKS && windupCoversPoint(field.windup, enemySide, hero)) {
      const key = `${field.windup.skill}:${field.windup.resolveAt}:${Math.round(field.windup.x * dir * 10)}:${Math.round(field.windup.z * 10)}`
      if (memory.dodgeKey !== key) {
        memory.dodgeKey = key
        memory.dodgeSeenAt = state.tick
        memory.dodgeWillAct = tuning.dodgeChance >= 1
          ? true
          : tuning.dodgeChance <= 0
            ? false
            : hash01(memory.seed, 'dodge', key) < tuning.dodgeChance
      }
      if (memory.dodgeWillAct && state.tick - memory.dodgeSeenAt >= tuning.reactionDelay) {
        const dodgePoint = computeDodgePoint(hero, field.windup, enemySide, dir)
        const destUnsafe = windupCoversPoint(field.windup, enemySide, hero.destination)
        if (!isSelfRooted() && (destUnsafe || distance(dodgePoint, hero.destination) > 1.3 || recalling)) {
          dispatch(state, side, { type: 'hero-move', ...dodgePoint, sequence: hero.moveSequence + 1 })
        }
        return
      }
    }
  }

  // 2. Recall when below 30% HP and safe (no visible enemy hero within 12, no enemy units within 8).
  const safeToRecall = enemyHeroDist > RECALL_ENEMY_HERO_DIST
    && !enemiesWithin8
    && !inEnemyTurretRange
    && !inDamagingEnemyZone

  if (recalling) {
    if (safeToRecall && hpRatio < 0.95) return
  } else if (!atBase && hpRatio < RECALL_HP && safeToRecall) {
    if (!hero.pendingCast) {
      dispatch(state, side, { type: 'hero-recall' })
      return
    }
  }

  // 3. Disengage below 35% HP (dash/blink toward own side if available; shield if under threat).
  const disengaging = hpRatio < DISENGAGE_HP && !atBase
  if (disengaging) {
    memory.engageSeenAt = -1
    const underThreat = enemyHeroDist <= 12 || enemiesWithin8 || inEnemyTurretRange || recentlyHurt || opponentsCount > 0
    let dashed = false
    if (!hero.pendingCast && underThreat) {
      for (const skill of SKILLS) {
        const spec = skills[skill]
        if (!spec.dash || !canCast(skill)) continue
        const escapePoint = clampPoint({ x: hero.x - dir * spec.range, z: clamp(hero.z * 0.5, -HERO_DEPTH, HERO_DEPTH) })
        if (castTargeted(skill, escapePoint, false)) {
          dashed = true
          break
        }
      }
    }
    // Flash out when it is close to fatal and no dash came up.
    if (!dashed && !hero.pendingCast && hpRatio < .22 && (recentlyHurt || enemyHeroDist <= 6) && (hero.flashAt ?? 0) <= state.tick) {
      const escape = clampPoint({ x: hero.x - dir * FLASH_RANGE, z: clamp(hero.z * 0.5, -HERO_DEPTH, HERO_DEPTH) })
      if (dispatch(state, side, { type: 'hero-flash', ...escape }).ok) dashed = true
    }
    if (!dashed && !hero.pendingCast && underThreat && !isHeroShielded(hero, state.tick)) {
      for (const skill of SKILLS) {
        const spec = skills[skill]
        if (!spec.shield || !canCast(skill)) continue
        if (castTargeted(skill, { x: hero.x, z: hero.z }, false)) break
      }
    }
    if (!dashed && !isSelfRooted()) {
      const retreatGoal = Math.max(-KEEP_X + 6, hero.x * dir - 14)
      const retreatDest = clampPoint({ x: retreatGoal * dir, z: clamp(hero.z * 0.5, -HERO_DEPTH, HERO_DEPTH) })
      if (distance(retreatDest, hero.destination) > 1.3 || recalling || hero.focus || hero.castIntent) {
        dispatch(state, side, { type: 'hero-move', ...retreatDest, sequence: hero.moveSequence + 1 })
      }
    }
    return
  }

  // 4. Heal at base after recall before marching back to lane (if no enemies threatening base).
  if (atBase && hpRatio < 0.8 && enemyHeroDist > 14 && opponentsCount === 0) {
    const spawn = { x: -dir * (GATE_X + 4), z: 0 }
    if (!isSelfRooted() && distance(spawn, hero.destination) > 2) {
      dispatch(state, side, { type: 'hero-move', ...spawn, sequence: hero.moveSequence + 1 })
    }
    return
  }

  // 5. Evaluate enemy hero engage.
  const enemyHpRatio = enemyHero ? enemyHero.hp / enemyHero.maxHp : 1
  const hpAdvantage = hpRatio > enemyHpRatio + 0.15
  const ccAdvantage = Boolean(enemyHero?.stunned || enemyHero?.slowed)
  const numbersAdvantage = supportCount > nearbyEnemyUnits
  const severelyOutnumbered = nearbyEnemyUnits >= supportCount + 3 && !ccAdvantage && hpRatio < enemyHpRatio + 0.25
  const enemyUnderTurret = Boolean(
    enemyHero && field.turrets.some(
      t => t.hp > 0 && t.destroyedAt === null && Math.abs(enemyHero.x - t.x) <= turretRange(t.kind, t.tier),
    ),
  )
  const unsafeTurretDive = enemyUnderTurret
    && HERO[hero.kind].attack.range < 4
    && supportCount < 2
    && !(enemyHpRatio < 0.2 && hpRatio > 0.6)
  const wantsEngage = Boolean(
    enemyHero
    && enemyHeroDist <= ENGAGE_RANGE + EPSILON
    && hpRatio >= DISENGAGE_HP
    && (hpAdvantage || ccAdvantage || numbersAdvantage)
    && !severelyOutnumbered
    && !unsafeTurretDive,
  )

  if (wantsEngage) {
    if (memory.engageSeenAt < 0) memory.engageSeenAt = state.tick
  } else {
    memory.engageSeenAt = -1
  }

  const engaging = wantsEngage && state.tick - memory.engageSeenAt >= tuning.reactionDelay

  // Stay on the objective when the hero can already hit a structure and is healthy enough
  // to trade: chasing the enemy hero here is what stalls hero-mode pushes.
  const holdSiege = inStructureAttackRange && hpRatio > .55 && enemyHpRatio > .3 && !recentlyHurt

  if (engaging && enemyHero && !holdSiege) {
    let castDone = false
    if (!hero.pendingCast) {
      // Shield if actively taking heavy damage mid-duel.
      if (recentlyHurt && hpRatio < 0.65 && !isHeroShielded(hero, state.tick)) {
        for (const skill of SKILLS) {
          const spec = skills[skill]
          if (spec.shield && spec.range === 0 && canCast(skill)) {
            if (castTargeted(skill, { x: hero.x, z: hero.z }, false)) {
              castDone = true
              break
            }
          }
        }
      }

      if (!castDone) {
        const enemyCcActive = Boolean(enemyHero.stunned || enemyHero.slowed)
        const inComboWindow = (memory.comboUntil >= state.tick) || enemyCcActive

        // Gather ready CC openers and ready damage follow-ups in range of enemy hero.
        let bestCcSkill: HeroSkill | null = null
        let bestCcPriority = -Infinity
        let bestDamageSkill: HeroSkill | null = null
        let bestDamageAmount = 0

        for (const skill of SKILLS) {
          if (!canCast(skill)) continue
          const spec = skills[skill]
          if (!canHitHeroWithSkill(hero, spec, enemyHero)) continue
          if (isCcSkill(spec)) {
            const hardCc = spec.stun || spec.zone?.rootOnEnter ? 3 : 2
            const priority = hardCc - (spec.windup ?? 0) - (skill === 3 ? 0.8 : 0)
            if (priority > bestCcPriority) {
              bestCcPriority = priority
              bestCcSkill = skill
            }
          }
          if ((spec.heroDamage ?? 0) > bestDamageAmount) {
            bestDamageAmount = spec.heroDamage ?? 0
            bestDamageSkill = skill
          }
        }

        const heroPoint = { x: enemyHero.x, z: enemyHero.z }
        if (!inComboWindow && bestCcSkill !== null) {
          if (castTargeted(bestCcSkill, heroPoint, true)) {
            memory.comboUntil = state.tick + COMBO_WINDOW_TICKS
            castDone = true
          }
        } else if (bestDamageSkill !== null) {
          if (castTargeted(bestDamageSkill, heroPoint, true)) {
            castDone = true
          }
        } else if (bestCcSkill !== null) {
          if (castTargeted(bestCcSkill, heroPoint, true)) {
            memory.comboUntil = state.tick + COMBO_WINDOW_TICKS
            castDone = true
          }
        }

        // Secondary engage skills: Ranger Tumble empower or Engineer Sentry Post.
        if (!castDone) {
          for (const skill of SKILLS) {
            if (!canCast(skill)) continue
            const spec = skills[skill]
            if (spec.dash && spec.empower && enemyHeroDist <= HERO[hero.kind].attack.range + 2) {
              const sideStep = hero.z >= 0 ? -1.8 : 1.8
              const kiteDir = enemyHeroDist > HERO[hero.kind].attack.range ? dir * 2.2 : -dir * 1.2
              const tumblePoint = clampPoint({ x: hero.x + kiteDir, z: hero.z + sideStep })
              if (castTargeted(skill, tumblePoint, false)) {
                castDone = true
                break
              }
            }
            if (spec.zone?.sentry) {
              const ownSentries = state.heroZones.filter(z => z.side === side && z.sentry && z.until > state.tick)
              const sentryPos = clampToRange(hero, { x: (hero.x + enemyHero.x) / 2, z: (hero.z + enemyHero.z) / 2 }, spec.range)
              if (!ownSentries.some(z => distance(z, sentryPos) < 4.5) && castTargeted(skill, sentryPos, true)) {
                castDone = true
                break
              }
            }
          }
        }
      }
    }

    // Hold the longest range the hero can safely attack from. A faster hero that out-ranges
    // its opponent kites instead of standing still and trading blows.
    const canKite = HERO[hero.kind].speed * heroScale(hero).speed > HERO[enemyHero.kind].speed + .1
      && HERO[hero.kind].attack.range > HERO[enemyHero.kind].attack.range + 1.2
    const standoff = HERO[hero.kind].attack.range - .4
    if (!isSelfRooted() && !hero.castIntent) {
      if (canKite && enemyHeroDist < standoff - .2) {
        const dx = hero.x - enemyHero.x
        const dz = hero.z - enemyHero.z
        const gap = Math.hypot(dx, dz) || 1
        const kitePoint = clampPoint({ x: enemyHero.x + dx * standoff / gap, z: enemyHero.z + dz * standoff / gap })
        if (hero.focus || distance(kitePoint, hero.destination) > .8) {
          dispatch(state, side, { type: 'hero-move', ...kitePoint, sequence: hero.moveSequence + 1 })
        }
      } else if (hero.focus?.type !== 'hero') {
        const targetPos = clampPoint({ x: enemyHero.x, z: enemyHero.z })
        dispatch(state, side, { type: 'hero-attack', ...targetPos, sequence: hero.moveSequence + 1 })
      }
    }
    return
  }

  // 5b. Take the Warden while it stands: healthy, level 3+, the rival hero away, and home not under siege.
  const warden = state.warden
  if (tuning.objectives && wardenAlive(warden) && hero.level >= 3) {
    const wardenGap = distance(hero, WARDEN_POINT)
    const fighting = wardenProvokedBy(warden, side) && wardenGap <= 10
    const homeThreat = field.units.some(unit => Math.abs(unit.x - state.keeps[side].x) < 24)
    const rivalClose = enemyHero !== undefined && distance(enemyHero, WARDEN_POINT) < 13
    const finishing = fighting && warden.hp < warden.maxHp * .3
    if (hpRatio > (fighting ? .4 : .72) && !homeThreat && (!rivalClose || finishing) && !isSelfRooted() && !hero.castIntent) {
      if (!hero.pendingCast && wardenGap <= WARDEN_RANGE) {
        for (const skill of [0, 1, 2] as const) {
          const spec = skills[skill]
          if (!canCast(skill) || !spec.unitDamage || spec.dash || spec.heal || spec.shield) continue
          if (wardenGap > spec.range + 1) continue
          if (castTargeted(skill, WARDEN_POINT, false)) return
        }
      }
      if (hero.focus?.type !== 'warden') {
        dispatch(state, side, { type: 'hero-attack', ...WARDEN_POINT, sequence: hero.moveSequence + 1 })
      }
      return
    }
  }

  // 6. Lane positioning with allied wave (and walking back after recall/respawn).
  const progress = hero.x * dir
  const attackRange = HERO[hero.kind].attack.range
  const offset = hero.kind === 'vanguard' ? -0.5 : hero.kind === 'engineer' ? -4.5 : hero.kind === 'arcanist' ? -4.5 : -5.0
  let goal = Math.min(front + offset, allies.length < 2 ? -5 : KEEP_X - 2)
  // Step into basic-attack range of an enemy structure when our wave is tanking it.
  const siegeTarget = nearestEnemyTurret
    ? { x: nearestEnemyTurret.x, range: turretRange(nearestEnemyTurret.kind, nearestEnemyTurret.tier) }
    : field.keep && field.keep.hp > 0
      ? { x: field.keep.x, range: 12 }
      : null
  let tankingAllies = 0
  if (siegeTarget) {
    const structProg = siegeTarget.x * dir
    tankingAllies = allies.filter(unit => structProg - unit.x * dir <= siegeTarget.range && structProg - unit.x * dir >= -2).length
    if (tankingAllies >= 1 || inStructureAttackRange) {
      const siegeStop = structProg - Math.max(1.4, attackRange - 0.8)
      goal = Math.max(goal, Math.min(siegeStop, structProg - 1.2))
    }
  }
  if (nearestEnemyTurret && supportCount < 2 && tankingAllies < 2 && !inStructureAttackRange && nearestEnemyTurret.x * dir - progress > -2) {
    goal = Math.min(goal, nearestEnemyTurret.x * dir - (turretRange(nearestEnemyTurret.kind, nearestEnemyTurret.tier) + 1.5))
  }
  if (enemyHero && enemyHeroDist <= 10 && !wantsEngage && hpRatio < enemyHpRatio - 0.1) {
    goal = Math.min(goal, enemyHero.x * dir - Math.max(attackRange * 0.85, 5))
  }
  const defaultZ = hero.kind === 'vanguard' ? 0.5 : 2.5
  const destination = avoidEnemyZones(clampPoint({ x: goal * dir, z: defaultZ }), enemyZones)

  if (!isSelfRooted() && !hero.castIntent && (distance(destination, hero.destination) > 1.3 || hero.focus !== undefined || recalling)) {
    dispatch(state, side, { type: 'hero-move', ...destination, sequence: hero.moveSequence + 1 })
  }

  if (hero.pendingCast) return

  // 7. Tactical skills outside hero-engage.
  const ownZones = state.heroZones.filter(z => z.side === side && z.until > state.tick)
  const ownSentries = ownZones.filter(z => z.sentry)

  // 7a. Self-shield when taking damage.
  if (!isHeroShielded(hero, state.tick) && ((recentlyHurt && hpRatio < 0.85) || (hpRatio < 0.75 && opponentsCount > 0))) {
    for (const skill of SKILLS) {
      const spec = skills[skill]
      if (!spec.shield || !canCast(skill)) continue
      if (spec.range === 0) {
        if (castTargeted(skill, { x: hero.x, z: hero.z }, false)) return
      } else {
        const healTarget = findBestHealRepairTarget(hero, dir, allies, state.turrets[side], spec)
        if (castTargeted(skill, healTarget ?? { x: hero.x, z: hero.z }, false)) return
      }
    }
  }

  // 7b. Vanguard Taunt + Guard when >=3 enemy units & allied wave near enemy turret, or saving its wave.
  for (const skill of SKILLS) {
    const spec = skills[skill]
    if (!(spec.taunt && spec.guard) || !canCast(skill)) continue
    const alliedWaveNearEnemyTurret = field.turrets.some(t => {
      if (t.hp <= 0 || t.destroyedAt !== null) return false
      if (Math.abs(hero.x - t.x) > 13) return false
      let nearTurretAllies = 0
      for (const ally of allies) if (Math.abs(ally.x - t.x) <= 13) nearTurretAllies++
      return nearTurretAllies >= 2
    })
    const saveWave = alliesNear7 >= 2 && (allyInjuredNear7 || enemiesWithin7 >= 3)
    if ((enemiesWithin7 >= 3 && (alliedWaveNearEnemyTurret || saveWave)) || enemiesWithin42 >= 3) {
      if (castTargeted(skill, { x: hero.x, z: hero.z }, false)) return
    }
  }

  // 7c. Heal injured allies / repair damaged allied turrets.
  for (const skill of SKILLS) {
    const spec = skills[skill]
    if (!(spec.heal || spec.turretRepair) || !canCast(skill)) continue
    if (spec.range === 0) {
      if (injuredAllies3 >= 30 && castTargeted(skill, { x: hero.x, z: hero.z }, false)) return
    } else {
      const target = findBestHealRepairTarget(hero, dir, allies, state.turrets[side], spec)
      if (target && castTargeted(skill, target, false)) return
    }
  }

  // 7d. Engineer Sentry Post near contested turrets (or skirmishes).
  for (const skill of SKILLS) {
    const spec = skills[skill]
    if (!spec.zone?.sentry || !canCast(skill)) continue
    const contestedPoint = findContestedTurretSentryPoint(state, side, hero, spec, field, allies, ownSentries, dir)
    if (contestedPoint && castTargeted(skill, contestedPoint, true)) return
    // Fallback: deploy in active skirmish with >=2 enemies nearby.
    const sentryRadius = spec.radius ?? 6
    let nearCount = enemyHero && enemyHeroDist <= spec.range + sentryRadius * 0.6 ? 1 : 0
    let anchor: HeroPoint | null = enemyHero && enemyHeroDist <= spec.range + sentryRadius * 0.6 ? enemyHero : null
    let anchorDist = anchor ? enemyHeroDist : Infinity
    for (const unit of field.units) {
      const d = distance(hero, unit)
      if (d <= spec.range + sentryRadius * 0.6) {
        nearCount++
        if (d < anchorDist) {
          anchorDist = d
          anchor = unit
        }
      }
    }
    if (nearCount >= 2 && anchor) {
      const place = clampToRange(hero, { x: hero.x + (anchor.x - hero.x) * 0.65, z: hero.z + (anchor.z - hero.z) * 0.65 }, spec.range)
      if (!ownSentries.some(z => distance(z, place) < 4.5) && castTargeted(skill, place, true)) return
    }
  }

  // 7e. Zones, Ultimates, and AoE on >=3 enemy clusters (and structure sieging for Engineer).
  const enemyStructuresList: HeroPoint[] = supportCount > 1 || tankingAllies >= 2
    ? [
        ...field.turrets.filter(t => t.hp > 0 && t.destroyedAt === null).map(t => ({ x: t.x, z: 0 })),
        ...(field.keep && field.keep.hp > 0 ? [{ x: field.keep.x, z: 0 }] : []),
      ]
    : []

  // Prioritize ults & zones on >=3 clusters first.
  for (const skill of [3, 2, 1, 0] as const) {
    if (!canCast(skill)) continue
    const spec = skills[skill]
    if (spec.dash || spec.heal || spec.turretRepair || spec.zone?.sentry || spec.range === 0) continue

    const radius = spec.radius ?? 3
    if (spec.shape === 'line') {
      const line = findBestLineTarget(hero, side, dir, field.units, enemyHero, spec.length ?? spec.range, spec.width ?? 1.4, 1.7)
      if (line && line.unitCount >= 3 && castTargeted(skill, line.point, true)) return
      continue
    }

    const structures = spec.structureDamage ? enemyStructuresList : []
    const structureBonus = spec.structureDamage ? spec.structureDamage / 65 : 0
    const cluster = findBestCircleCluster(hero, dir, field.units, enemyHero, spec.range, radius, 1.6, structures, structureBonus)
    if (!cluster) continue

    const isZoneSkill = Boolean(spec.zone && !spec.zone.sentry)
    if (isZoneSkill && ownZones.some(z => z.skill === skill && distance(z, cluster.point) < radius * 0.8)) continue

    const bigCluster = cluster.unitCount >= 3 || (cluster.unitCount >= 2 && cluster.hitsHero)
    const structureHit = Boolean(spec.structureDamage && structures.some(s => distance(s, cluster.point) <= radius + EPSILON))
    if (bigCluster || (skill === 3 && structureHit)) {
      if (castTargeted(skill, cluster.point, true)) return
    }
  }

  // 7f. Basic waveclear / poke skills (single-target or small-group poke; never waste ult or pure utility zones).
  for (const skill of SKILLS) {
    if (skill === 3 || !canCast(skill)) continue
    const spec = skills[skill]
    if (spec.heal || spec.turretRepair || spec.zone) continue

    if (spec.dash) {
      if (hpRatio < 0.72) continue
      if (spec.empower) {
        const safe = !nearestEnemyTurret || supportCount >= 2 || Math.abs(hero.x - nearestEnemyTurret.x) > 11.5
        if (!safe) continue
        const target = enemyHero && enemyHeroDist <= HERO[hero.kind].attack.range + 2
          ? enemyHero
          : field.units.find(u => distance(hero, u) <= HERO[hero.kind].attack.range + 2)
        if (!target) continue
        const sideStep = hero.z >= 0 ? -1.8 : 1.8
        const tumblePoint = clampPoint({
          x: hero.x + (distance(hero, target) > HERO[hero.kind].attack.range ? dir * 2.5 : -dir * 1.5),
          z: hero.z + sideStep,
        })
        if (castTargeted(skill, tumblePoint, false)) return
      } else if (spec.unitDamage || spec.heroDamage || spec.stun) {
        if (supportCount < 2) continue
        const safe = (p: HeroPoint) => !nearestEnemyTurret || supportCount >= 3 || Math.abs(p.x - nearestEnemyTurret.x) > 11.5
        const cluster = findBestCircleCluster(hero, dir, field.units, enemyHero, spec.range, spec.radius ?? 2.2, 1.8)
        if (cluster && cluster.score >= 2 && safe(cluster.point) && castTargeted(skill, cluster.point, true)) return
      }
      continue
    }

    if (spec.range === 0) continue

    if (spec.shape === 'line') {
      const line = findBestLineTarget(hero, side, dir, field.units, enemyHero, spec.length ?? spec.range, spec.width ?? 1.4, 1.7)
      if (line && line.score >= 1 && castTargeted(skill, line.point, true)) return
      continue
    }

    const structures = spec.structureDamage ? enemyStructuresList : []
    const structureBonus = spec.structureDamage ? spec.structureDamage / 65 : 0
    const cluster = findBestCircleCluster(hero, dir, field.units, enemyHero, spec.range, spec.radius ?? 2.7, 1.6, structures, structureBonus)
    if (cluster && cluster.score >= 1 && castTargeted(skill, cluster.point, true)) return
  }
}
