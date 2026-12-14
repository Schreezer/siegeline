import {
  GATE_X,
  KEEP_X,
  MIDFIELD,
  OVERTIME_SPEED_BOOST,
  SIDES,
  TICK_RATE,
  TURRET,
  TURRET_NAMES,
  UNIT,
  direction,
  emit,
  isEndgame,
  keepVulnerability,
  otherSide,
  structuresMultiplier,
  turretInvestedCost,
  TURRET_KILL_REWARD,
  turretRange,
  unitCost,
  unitStructureDamage,
} from './catalog.js'
import { awardUnitDeathXp, clearHeroStatuses, grantHeroXp, heroBountyGold, heroKillXp, heroRespawnTicks, heroShutdownGold, isHeroTaunting } from './heroes.js'
import { finishGame } from './outcome.js'
import type { GameState, Hero, Keep, Side, Turret, Unit } from './types.js'
import { WARDEN_BLESSING_DAMAGE, blessed, damageWarden, wardenAlive } from './warden.js'

const RAM_STRUCTURE_DAMAGE = 1.25
const SAPPER_STRUCTURE_DAMAGE = 1.25
const SAPPER_SIEGE_STRUCTURE_BONUS = 1.2
const SAPPER_SHIELD_DAMAGE = 124
const SHIELD_CAVALRY_BONUS = 1.85
const WEAPONS_STEP = .12
const CAVALRY_FLANK_BONUS = 1.4
const FOOTMAN_CAVALRY_BONUS = 1.15
const SHIELD_ARROW_RESIST = .75
const MAGE_SPLASH_RADIUS = 1.9
const MAGE_SPLASH_DAMAGE = .55
const MORTAR_SPLASH_RADIUS = 2.35
const MORTAR_SPLASH_DAMAGE = .6
const FROST_SLOW_TICKS = 3 * TICK_RATE
const FROST_SLOW_MULTIPLIER = .58
const RALLY_MULTIPLIER = 1.3
const BOMBARD_RADIUS = 4.2
const BOMBARD_DAMAGE = 105
const BOMBARD_STRUCTURE_DAMAGE = 170
const ENDGAME_BOMBARD_STRUCTURE_DAMAGE = 450
const TURRET_TIER_DAMAGE = .22
const TURRET_HERO_DAMAGE_MULTIPLIER = 2.65
const BLOCK_SEPARATION = .45
const SOFT_BLOCK_RANGE = 1.5
const CAVALRY_FLANK_AHEAD = 9
const EPSILON = .0001

type StructureTarget =
  | { type: 'turret'; turret: Turret; x: number }
  | { type: 'keep'; keep: Keep; side: Side; x: number }

type SideUnits = [Unit[], Unit[]]
interface CombatContext {
  units: Unit[]
  bySide: SideUnits
  structures: [StructureTarget[], StructureTarget[]]
}

type DamageIntent = {
  target: StructureTarget | { type: 'unit'; unit: Unit } | { type: 'hero'; hero: Hero } | { type: 'warden' }
  amount: number
  sourceSide: Side
  slowUntil?: number
  /** What dealt it, for the death recap; see HurtEntry. */
  source?: string
}
export type HeroDamageIntent = DamageIntent

const HURT_WINDOW = 10 * TICK_RATE
/** Adds a hit to the hero's recent-damage log, merging repeat hits from one source within a second. */
function logHurt(state: GameState, hero: Hero, source: string, amount: number) {
  const log = (hero.hurtLog ?? []).filter(entry => state.tick - entry.tick <= HURT_WINDOW)
  const last = log.findLast(entry => entry.source === source)
  if (last && state.tick - last.tick < TICK_RATE) last.amount = quantize(last.amount + amount)
  else log.push({ source, amount: quantize(amount), tick: state.tick })
  hero.hurtLog = log.slice(-24)
}

function deathRecap(state: GameState, hero: Hero) {
  const totals = new Map<string, number>()
  for (const entry of hero.hurtLog ?? []) {
    if (state.tick - entry.tick > HURT_WINDOW) continue
    totals.set(entry.source, (totals.get(entry.source) ?? 0) + entry.amount)
  }
  return [...totals].map(([source, amount]) => ({ source, amount: Math.round(amount), tick: state.tick }))
    .sort((a, b) => b.amount - a.amount || a.source.localeCompare(b.source)).slice(0, 5)
}

type UnitHealIntent = { unit: Unit; amount: number }

const quantize = (value: number) => Math.sign(value) * Math.round(Math.abs(value) * 100) / 100
const distance = (a: Unit, b: Unit) => Math.abs(a.x - b.x)
const laneDistance = (a: number, b: number) => Math.abs(a - b)
const structureOnly = (unit: Unit) => unit.kind === 'sapper' || unit.kind === 'ram'
const meleeFrontline = (unit: Unit) => unit.kind === 'footman' || unit.kind === 'shieldbearer'
const rangedUnit = (unit: Unit) => unit.kind === 'archer' || unit.kind === 'mage' || unit.kind === 'healer'
const alive = (unit: Unit) => unit.hp > 0
const pointDistance = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz)
const unitHeroDistance = (unit: Unit, hero: Hero) => pointDistance(unit.x, unit.z, hero.x, hero.z)
const turretHeroDistance = (turret: Turret, hero: Hero) => pointDistance(turret.x, 0, hero.x, hero.z)
const liveEnemyHero = (state: GameState, side: Side) => {
  const hero = state.heroes?.[otherSide(side)]
  return hero && hero.hp > EPSILON ? hero : null
}
const heroTitle = (hero: Hero) => `${hero.kind[0].toUpperCase()}${hero.kind.slice(1)} hero`

function weaponsMultiplier(state: GameState, side: Side) {
  return (1 + WEAPONS_STEP * state.players[side].weapons) * (blessed(state, side) ? 1 + WARDEN_BLESSING_DAMAGE : 1)
}

function rallyActive(state: GameState, unit: Unit) {
  const player = state.players[unit.side]
  return player.rallyUntil > state.tick && player.rallyWave === unit.wave
}

function attackInterval(state: GameState, unit: Unit) {
  const base = UNIT[unit.kind].interval
  return Math.max(1, Math.round(base / (rallyActive(state, unit) ? RALLY_MULTIPLIER : 1)))
}

function enemyStructures(state: GameState, side: Side): StructureTarget[] {
  const enemy = otherSide(side)
  const targets: StructureTarget[] = []
  for (const turret of state.turrets[enemy]) {
    if (turret.hp > 0 && turret.destroyedAt === null) targets.push({ type: 'turret', turret, x: turret.x })
  }
  const keep = state.keeps[enemy]
  if (keep.hp > 0) targets.push({ type: 'keep', keep, side: enemy, x: keep.x })
  return targets
}

function structureTargetInRange(context: CombatContext, unit: Unit): StructureTarget | null {
  const range = UNIT[unit.kind].range
  let best: StructureTarget | null = null
  let bestDistance = Infinity
  for (const target of context.structures[unit.side]) {
    const gap = laneDistance(unit.x, target.x)
    if (gap > range + EPSILON) continue
    if (best === null || gap < bestDistance
      || (gap === bestDistance && target.type === 'turret' && best.type === 'keep')) {
      best = target
      bestDistance = gap
    }
  }
  return best
}

function nextStructureAhead(context: CombatContext, unit: Unit) {
  const dir = direction(unit.side)
  let best: StructureTarget | null = null
  let bestAhead = Infinity
  for (const target of context.structures[unit.side]) {
    const ahead = (target.x - unit.x) * dir
    if (ahead < -EPSILON) continue
    if (best === null || ahead < bestAhead || (ahead === bestAhead && target.x < best.x)) {
      best = target
      bestAhead = ahead
    }
  }
  return best
}

function compareClosest(unit: Unit, a: Unit, b: Unit) {
  return distance(unit, a) - distance(unit, b) || a.hp - b.hp || a.id - b.id
}

function rangedAhead(state: GameState, unit: Unit, enemies: Unit[]) {
  const dir = direction(unit.side)
  return enemies.some(enemy => {
    if (!rangedUnit(enemy)) return false
    const ahead = (enemy.x - unit.x) * dir
    return ahead > UNIT[unit.kind].range + EPSILON && ahead <= CAVALRY_FLANK_AHEAD
  })
}

function clusterCount(enemies: Unit[], x: number, radius: number) {
  let count = 0
  for (const enemy of enemies) if (laneDistance(enemy.x, x) <= radius) count++
  return count
}

function chooseUnitTarget(state: GameState, unit: Unit, enemies: Unit[]): Unit | null {
  const range = UNIT[unit.kind].range
  const inRange = enemies.filter(enemy => distance(unit, enemy) <= range + EPSILON)
  if (inRange.length === 0) return null

  if (unit.kind === 'cavalry') {
    const ranged = inRange.filter(rangedUnit)
    if (ranged.length > 0) {
      ranged.sort((a, b) => a.hp - b.hp || compareClosest(unit, a, b))
      return ranged[0]
    }
    if (rangedAhead(state, unit, enemies)) return null
  }

  if (unit.kind === 'mage') {
    const scored = inRange.map(candidate => ({ candidate, cluster: clusterCount(enemies, candidate.x, MAGE_SPLASH_RADIUS) }))
    scored.sort((a, b) => b.cluster - a.cluster || compareClosest(unit, a.candidate, b.candidate))
    return scored[0].candidate
  }

  if (unit.kind === 'archer') {
    inRange.sort((a, b) => a.hp - b.hp || compareClosest(unit, a, b))
    return inRange[0]
  }

  inRange.sort((a, b) => compareClosest(unit, a, b))
  return inRange[0]
}

function chooseHealTarget(state: GameState, healer: Unit, units: Unit[]) {
  const range = UNIT.healer.range
  const injured = units
    .filter(unit => unit.side === healer.side && unit.id !== healer.id && unit.hp > 0 && unit.hp < unit.maxHp - EPSILON && distance(unit, healer) <= range + EPSILON)
    .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || distance(healer, a) - distance(healer, b) || a.id - b.id)
  return injured[0] ?? null
}

function findShield(unit: Unit, units: Unit[]) {
  return units.find(other => other.side !== unit.side && other.kind === 'shieldbearer' && distance(unit, other) <= UNIT.sapper.range)
}

function softBlocked(unit: Unit, enemies: Unit[]) {
  const dir = direction(unit.side)
  for (const enemy of enemies) {
    if (!meleeFrontline(enemy)) continue
    const gap = (enemy.x - unit.x) * dir
    if (gap > 0 && gap <= SOFT_BLOCK_RANGE + EPSILON) return true
  }
  return false
}

function hasEngagement(state: GameState, context: CombatContext, unit: Unit) {
  const enemies = context.bySide[otherSide(unit.side)]
  if (structureOnly(unit)) {
    return structureTargetInRange(context, unit) !== null
      || (unit.kind === 'sapper' && Boolean(findShield(unit, enemies)))
      || softBlocked(unit, enemies)
  }
  if (unit.kind === 'healer') return chooseHealTarget(state, unit, context.bySide[unit.side]) !== null
  if (chooseUnitTarget(state, unit, enemies) !== null || heroTargetForUnit(state, unit) !== null) return true
  return structureTargetInRange(context, unit) !== null
}

function clampForBlockers(unit: Unit, next: number, enemies: Unit[]) {
  const dir = direction(unit.side)
  const travel = (next - unit.x) * dir
  if (travel <= 0 || unit.kind === 'cavalry') return next
  const separation = structureOnly(unit) ? SOFT_BLOCK_RANGE : BLOCK_SEPARATION
  let limited = next
  for (const enemy of enemies) {
    if (!alive(enemy) || (structureOnly(unit) && !meleeFrontline(enemy))) continue
    const gap = (enemy.x - unit.x) * dir
    if (gap <= 0) continue
    const maxTravel = Math.max(0, gap - separation)
    if (travel > maxTravel) {
      const candidate = unit.x + dir * maxTravel
      limited = dir === 1 ? Math.min(limited, candidate) : Math.max(limited, candidate)
    }
  }
  return limited
}

function planMovement(state: GameState, context: CombatContext, unit: Unit) {
  if (!alive(unit) || (unit.stance !== 'recalled' && hasEngagement(state, context, unit))) return unit.x
  const dir = direction(unit.side)
  let destination = dir * KEEP_X
  if (unit.stance === 'hold') destination = MIDFIELD
  else if (unit.stance === 'recalled') destination = -dir * GATE_X
  else if (structureOnly(unit)) destination = nextStructureAhead(context, unit)?.x ?? destination

  let speedMultiplier = isEndgame(state.phase) ? 1 + OVERTIME_SPEED_BOOST : 1
  if (unit.slowUntil > state.tick) speedMultiplier *= FROST_SLOW_MULTIPLIER
  if (rallyActive(state, unit)) speedMultiplier *= RALLY_MULTIPLIER
  if (unit.kind === 'healer' && unit.stance === 'march') {
    const front = context.bySide[unit.side]
      .reduce((furthest, ally) => ally.kind === 'healer' ? furthest : Math.max(furthest, ally.x * dir), -KEEP_X)
    destination = dir * Math.min(KEEP_X, Math.max(unit.x * dir, front - 3.7))
  }
  const step = UNIT[unit.kind].speed * speedMultiplier / TICK_RATE
  const delta = destination - unit.x
  let next = Math.abs(delta) <= step ? destination : unit.x + Math.sign(delta) * step
  next = clampForBlockers(unit, next, context.bySide[otherSide(unit.side)])
  return Math.max(-KEEP_X, Math.min(KEEP_X, next))
}

function unitDamageAgainstUnit(state: GameState, attacker: Unit, target: Unit) {
  let amount = UNIT[attacker.kind].damage * weaponsMultiplier(state, attacker.side)
  if (attacker.kind === 'cavalry' && rangedUnit(target)) amount *= CAVALRY_FLANK_BONUS
  if (attacker.kind === 'shieldbearer' && target.kind === 'cavalry') amount *= SHIELD_CAVALRY_BONUS
  if (attacker.kind === 'footman' && target.kind === 'cavalry') amount *= FOOTMAN_CAVALRY_BONUS
  if (attacker.kind === 'archer' && target.kind === 'shieldbearer') amount *= SHIELD_ARROW_RESIST
  return quantize(amount)
}

function unitDamageAgainstHero(state: GameState, attacker: Unit) {
  return quantize(UNIT[attacker.kind].damage * weaponsMultiplier(state, attacker.side))
}

function unitDamageAgainstStructure(state: GameState, attacker: Unit) {
  let multiplier = unitStructureDamage(state.tick)
  if (attacker.kind === 'ram') multiplier = RAM_STRUCTURE_DAMAGE
  else if (attacker.kind === 'sapper') {
    multiplier = SAPPER_STRUCTURE_DAMAGE * (state.players[attacker.side].doctrine === 'siege' ? SAPPER_SIEGE_STRUCTURE_BONUS : 1)
  }
  return quantize(UNIT[attacker.kind].damage * weaponsMultiplier(state, attacker.side) * multiplier * structuresMultiplier(state.tick))
}

function addUnitDamage(state: GameState, damage: DamageIntent[], attacker: Unit, target: Unit, scale = 1) {
  const amount = quantize(unitDamageAgainstUnit(state, attacker, target) * scale)
  if (amount > 0) damage.push({ target: { type: 'unit', unit: target }, amount, sourceSide: attacker.side })
}

function addHeroDamage(state: GameState, damage: DamageIntent[], attacker: Unit, target: Hero, scale = 1) {
  const amount = quantize(unitDamageAgainstHero(state, attacker) * scale)
  if (amount > 0) damage.push({ target: { type: 'hero', hero: target }, amount, sourceSide: attacker.side, source: `unit:${attacker.kind}` })
}

function heroTargetForUnit(state: GameState, unit: Unit) {
  const hero = liveEnemyHero(state, unit.side)
  return hero && unitHeroDistance(unit, hero) <= UNIT[unit.kind].range + EPSILON ? hero : null
}

type UnitActionTarget = { type: 'unit'; unit: Unit } | { type: 'hero'; hero: Hero }

function chooseUnitActionTarget(state: GameState, unit: Unit, enemies: Unit[]): UnitActionTarget | null {
  const hero = heroTargetForUnit(state, unit)
  if (hero && isHeroTaunting(hero, state.tick) && unitHeroDistance(unit, hero) <= (hero.tauntRadius ?? 0) + EPSILON) {
    return { type: 'hero', hero }
  }
  const unitTarget = chooseUnitTarget(state, unit, enemies)
  if (!hero) return unitTarget ? { type: 'unit', unit: unitTarget } : null
  if (!unitTarget) return { type: 'hero', hero }
  const unitGap = pointDistance(unit.x, unit.z, unitTarget.x, unitTarget.z)
  return unitHeroDistance(unit, hero) + EPSILON < unitGap ? { type: 'hero', hero } : { type: 'unit', unit: unitTarget }
}

function addStructureDamage(state: GameState, damage: DamageIntent[], attacker: Unit, target: StructureTarget) {
  const amount = unitDamageAgainstStructure(state, attacker) * (target.type === 'keep' ? keepVulnerability(state.tick) : 1)
  if (amount > 0) damage.push({ target, amount, sourceSide: attacker.side })
}

function collectUnitActions(state: GameState, context: CombatContext, damage: DamageIntent[], unitHeals: UnitHealIntent[], sacrificed: Set<Unit>) {
  for (const unit of context.units) {
    if (!alive(unit) || unit.nextAttack > state.tick) continue
    if (unit.stance === 'recalled' && unit.x * direction(unit.side) > -GATE_X + .8) continue
    const enemies = context.bySide[otherSide(unit.side)]
    if (unit.kind === 'healer') {
      const target = chooseHealTarget(state, unit, context.bySide[unit.side])
      if (!target) continue
      unitHeals.push({ unit: target, amount: UNIT.healer.damage })
      unit.strike = { x: target.x, z: target.z, tick: state.tick }
      unit.nextAttack = state.tick + attackInterval(state, unit)
      continue
    }

    if (structureOnly(unit)) {
      const target = structureTargetInRange(context, unit)
      const shield = !target && unit.kind === 'sapper' ? findShield(unit, enemies) : undefined
      if (!target && !shield) continue
      if (target) addStructureDamage(state, damage, unit, target)
      if (shield) {
        damage.push({ target: { type: 'unit', unit: shield }, amount: SAPPER_SHIELD_DAMAGE * weaponsMultiplier(state, unit.side), sourceSide: unit.side })
      }
      unit.nextAttack = state.tick + attackInterval(state, unit)
      if (unit.kind === 'sapper') {
        sacrificed.add(unit)
        emit(state, 'impact', 'Sapper charges the siege line', unit.side, unit.x)
      }
      continue
    }

    const target = chooseUnitActionTarget(state, unit, enemies)
    if (target) {
      unit.strike = { x: target.type === 'unit' ? target.unit.x : target.hero.x, z: target.type === 'unit' ? target.unit.z : target.hero.z, tick: state.tick }
      if (target.type === 'unit') addUnitDamage(state, damage, unit, target.unit)
      else addHeroDamage(state, damage, unit, target.hero)
      if (unit.kind === 'mage') {
        const centerX = target.type === 'unit' ? target.unit.x : target.hero.x
        const centerZ = target.type === 'unit' ? target.unit.z : target.hero.z
        for (const splash of enemies) {
          if ((target.type !== 'unit' || splash.id !== target.unit.id) && laneDistance(splash.x, centerX) <= MAGE_SPLASH_RADIUS + EPSILON) {
            addUnitDamage(state, damage, unit, splash, MAGE_SPLASH_DAMAGE)
          }
        }
        const splashHero = liveEnemyHero(state, unit.side)
        if (splashHero && (target.type !== 'hero' || splashHero !== target.hero)
          && pointDistance(splashHero.x, splashHero.z, centerX, centerZ) <= MAGE_SPLASH_RADIUS + EPSILON) {
          addHeroDamage(state, damage, unit, splashHero, MAGE_SPLASH_DAMAGE)
        }
      }
      unit.nextAttack = state.tick + attackInterval(state, unit)
      continue
    }

    const structure = structureTargetInRange(context, unit)
    if (structure) {
      unit.strike = { x: structure.x, z: 0, tick: state.tick }
      addStructureDamage(state, damage, unit, structure)
      unit.nextAttack = state.tick + attackInterval(state, unit)
    }
  }
}

function turretDamageAgainstUnit(state: GameState, turret: Turret, target: Unit) {
  let amount = TURRET[turret.kind].damage * (1 + (turret.tier - 1) * TURRET_TIER_DAMAGE)
  if ((turret.kind === 'arrow' || turret.kind === 'frost') && target.kind === 'shieldbearer') amount *= SHIELD_ARROW_RESIST
  return quantize(amount)
}

function chooseTurretUnitTarget(turret: Turret, enemies: Unit[]) {
  const range = turretRange(turret.kind, turret.tier)
  const minRange = TURRET[turret.kind].minRange
  const candidates = enemies
    .filter(enemy => {
      const gap = laneDistance(enemy.x, turret.x)
      return gap <= range + EPSILON && gap >= minRange - EPSILON
    })
    .sort((a, b) => laneDistance(a.x, turret.x) - laneDistance(b.x, turret.x) || a.id - b.id)
  if (candidates.length === 0) return null
  const shield = candidates.filter(unit => unit.kind === 'shieldbearer')
  if (shield.length > 0) return shield[0]
  if (turret.kind === 'mortar') {
    const scored = candidates.map(candidate => ({ candidate, cluster: clusterCount(enemies, candidate.x, MORTAR_SPLASH_RADIUS) }))
    scored.sort((a, b) => b.cluster - a.cluster
      || laneDistance(a.candidate.x, turret.x) - laneDistance(b.candidate.x, turret.x)
      || a.candidate.id - b.candidate.id)
    return scored[0].candidate
  }
  return candidates[0]
}

function turretDamageAgainstHero(turret: Turret) {
  return quantize(TURRET[turret.kind].damage * (1 + (turret.tier - 1) * TURRET_TIER_DAMAGE) * TURRET_HERO_DAMAGE_MULTIPLIER)
}

type TurretActionTarget = { type: 'unit'; unit: Unit } | { type: 'hero'; hero: Hero }

function chooseTurretTarget(state: GameState, turret: Turret, enemies: Unit[]): TurretActionTarget | null {
  const unitTarget = chooseTurretUnitTarget(turret, enemies)
  const hero = liveEnemyHero(state, turret.side)
  if (!hero) return unitTarget ? { type: 'unit', unit: unitTarget } : null
  const range = turretRange(turret.kind, turret.tier)
  const minRange = TURRET[turret.kind].minRange
  const gap = turretHeroDistance(turret, hero)
  if (gap > range + EPSILON || gap < minRange - EPSILON) return unitTarget ? { type: 'unit', unit: unitTarget } : null
  if (isHeroTaunting(hero, state.tick)) return { type: 'hero', hero }
  const diveDepth = (turret.x - hero.x) * direction(turret.side)
  if (diveDepth > 1.2 || !unitTarget) return { type: 'hero', hero }
  return { type: 'unit', unit: unitTarget }
}

function collectTurretActions(state: GameState, context: CombatContext, damage: DamageIntent[]) {
  for (const side of SIDES) {
    const enemies = context.bySide[otherSide(side)]
    for (const turret of state.turrets[side]) {
      if (turret.hp <= 0 || turret.destroyedAt !== null || turret.swap || turret.nextAttack > state.tick) continue
      const target = chooseTurretTarget(state, turret, enemies)
      if (!target) continue
      const amount = target.type === 'unit' ? turretDamageAgainstUnit(state, turret, target.unit) : turretDamageAgainstHero(turret)
      const centerX = target.type === 'unit' ? target.unit.x : target.hero.x
      const centerZ = target.type === 'unit' ? target.unit.z : target.hero.z
      damage.push({
        target: target.type === 'unit' ? { type: 'unit', unit: target.unit } : { type: 'hero', hero: target.hero },
        amount,
        sourceSide: side,
        slowUntil: target.type === 'unit' && turret.kind === 'frost' ? state.tick + FROST_SLOW_TICKS + (turret.tier - 1) * 5 : undefined,
        source: `turret:${turret.kind}`,
      })
      if (turret.kind === 'mortar') {
        for (const splash of enemies) {
          if ((target.type !== 'unit' || splash.id !== target.unit.id) && laneDistance(splash.x, centerX) <= MORTAR_SPLASH_RADIUS + EPSILON) {
            damage.push({ target: { type: 'unit', unit: splash }, amount: quantize(amount * MORTAR_SPLASH_DAMAGE), sourceSide: side })
          }
        }
        const splashHero = liveEnemyHero(state, side)
        if (splashHero && (target.type !== 'hero' || splashHero !== target.hero)
          && pointDistance(splashHero.x, splashHero.z, centerX, centerZ) <= MORTAR_SPLASH_RADIUS + EPSILON) {
          damage.push({ target: { type: 'hero', hero: splashHero }, amount: quantize(amount * MORTAR_SPLASH_DAMAGE), sourceSide: side, source: `turret:${turret.kind}` })
        }
      }
      turret.strike = { x: centerX, z: centerZ, tick: state.tick }
      turret.nextAttack = state.tick + TURRET[turret.kind].interval
    }
  }
}

function collectEffectActions(state: GameState, context: CombatContext, damage: DamageIntent[]) {
  for (const effect of state.effects) {
    if (effect.ability !== 'bombard' || state.tick < effect.until) continue
    const x = effect.x ?? MIDFIELD
    const targets = context.bySide[otherSide(effect.side)]
    for (const unit of targets) {
      if (laneDistance(unit.x, x) > BOMBARD_RADIUS + EPSILON) continue
      const falloff = 1 - .45 * laneDistance(unit.x, x) / BOMBARD_RADIUS
      damage.push({ target: { type: 'unit', unit }, amount: quantize(BOMBARD_DAMAGE * falloff), sourceSide: effect.side })
    }
    const hero = liveEnemyHero(state, effect.side)
    if (hero) {
      const gap = pointDistance(hero.x, hero.z, x, 0)
      if (gap <= BOMBARD_RADIUS + EPSILON) {
        const falloff = 1 - .45 * gap / BOMBARD_RADIUS
        damage.push({ target: { type: 'hero', hero }, amount: quantize(BOMBARD_DAMAGE * falloff), sourceSide: effect.side, source: 'bombard' })
      }
    }
    const bombardDamage = isEndgame(state.phase) ? ENDGAME_BOMBARD_STRUCTURE_DAMAGE : BOMBARD_STRUCTURE_DAMAGE
    for (const target of context.structures[effect.side]) {
      const distance = laneDistance(target.x, x)
      if (distance > BOMBARD_RADIUS) continue
      const falloff = 1 - .45 * distance / BOMBARD_RADIUS
      const structureDamage = target.type === 'keep' ? bombardDamage * .52 * keepVulnerability(state.tick) : bombardDamage
      damage.push({ target, amount: structureDamage * falloff * structuresMultiplier(state.tick), sourceSide: effect.side })
    }
    emit(state, 'impact', 'Bombard hits the lane', effect.side, x)
  }
}

function addDamage<T>(damageByTarget: Map<T, Map<Side, number>>, target: T, side: Side, amount: number) {
  let bySide = damageByTarget.get(target)
  if (!bySide) {
    bySide = new Map()
    damageByTarget.set(target, bySide)
  }
  bySide.set(side, (bySide.get(side) ?? 0) + amount)
}

function creditUnitKill(state: GameState, unit: Unit, damageBySide: Map<Side, number> | undefined, bounty: readonly number[]) {
  if (!damageBySide) return
  let credit: Side | null = null
  let best = 0
  for (const side of SIDES) {
    const amount = damageBySide.get(side) ?? 0
    if (amount > best + EPSILON) {
      best = amount
      credit = side
    }
  }
  if (credit === null || credit === unit.side) return
  const player = state.players[credit]
  player.stats.kills += 1
  player.gold = quantize(player.gold + Math.max(2, Math.ceil(unitCost(unit.kind, state.players[unit.side].doctrine, state.phase) * .2 * bounty[credit])))
}

function creditHeroKill(
  state: GameState,
  hero: Hero,
  victimLevel: number,
  damageBySide: Map<Side, number> | undefined,
  pendingKillXp: Array<{ side: Side; amount: number }>,
  /** Streaks as they stood before this tick's deaths, and the heroes dying in it (trade kills). */
  streakBefore: ReadonlyMap<Hero, number>,
  dying: ReadonlySet<Hero>,
) {
  if (!damageBySide) return { bounty: 0, shutdown: 0, streak: 0 }
  let credit: Side | null = null
  let best = 0
  for (const side of SIDES) {
    const amount = damageBySide.get(side) ?? 0
    if (amount > best + EPSILON) {
      best = amount
      credit = side
    }
  }
  if (credit === null || credit === hero.side) return { bounty: 0, shutdown: 0, streak: 0 }
  const player = state.players[credit]
  const shutdown = heroShutdownGold(streakBefore.get(hero))
  const bounty = heroBountyGold(victimLevel) + shutdown
  player.stats.kills += 1
  player.gold = quantize(player.gold + bounty)
  pendingKillXp.push({ side: credit, amount: heroKillXp(victimLevel) })
  // A hero that dies in the same instant gets no streak for the trade.
  const killer = state.heroes?.[credit]
  const streak = killer && !dying.has(killer) ? (streakBefore.get(killer) ?? 0) + 1 : 0
  if (killer && streak) killer.streak = streak
  return { bounty, shutdown, streak }
}

function resolveDamage(
  state: GameState,
  units: Unit[],
  damage: DamageIntent[],
  unitHeals: UnitHealIntent[],
  sacrificed: Set<Unit>,
) {
  const standing = SIDES.map(side => state.turrets[side].filter(turret => turret.hp > 0).length)
  const bounty = SIDES.map(side => standing[otherSide(side)] - standing[side] >= 2 ? 1.25 : 1)
  const damageByUnit = new Map<Unit, Map<Side, number>>()
  const damageByHero = new Map<Hero, Map<Side, number>>()
  const damageByTurret = new Map<Turret, number>()
  const damageByKeep = new Map<Keep, number>()
  const slowByUnit = new Map<Unit, number>()
  const healingByUnit = new Map<Unit, number>()
  const damageToWarden = new Map<Side, number>()
  const heroWasAlive = new Map<Hero, boolean>((state.heroes ?? []).map(hero => [hero, hero.hp > EPSILON]))

  for (const intent of damage) {
    if (intent.target.type === 'unit') {
      addDamage(damageByUnit, intent.target.unit, intent.sourceSide, intent.amount)
      if (intent.slowUntil !== undefined) slowByUnit.set(intent.target.unit, Math.max(slowByUnit.get(intent.target.unit) ?? 0, intent.slowUntil))
    } else if (intent.target.type === 'hero') {
      addDamage(damageByHero, intent.target.hero, intent.sourceSide, intent.amount)
      if (intent.source && intent.amount > 0 && intent.target.hero.hp > EPSILON) logHurt(state, intent.target.hero, intent.source, intent.amount)
    } else if (intent.target.type === 'warden') {
      damageToWarden.set(intent.sourceSide, (damageToWarden.get(intent.sourceSide) ?? 0) + intent.amount)
    } else if (intent.target.type === 'turret') {
      damageByTurret.set(intent.target.turret, (damageByTurret.get(intent.target.turret) ?? 0) + intent.amount)
    } else {
      damageByKeep.set(intent.target.keep, (damageByKeep.get(intent.target.keep) ?? 0) + intent.amount)
    }
  }
  for (const heal of unitHeals) healingByUnit.set(heal.unit, (healingByUnit.get(heal.unit) ?? 0) + heal.amount)

  for (const unit of units) {
    const bySide = damageByUnit.get(unit)
    const totalDamage = [...(bySide?.values() ?? [])].reduce((total, amount) => total + amount, 0)
    const totalHealing = healingByUnit.get(unit) ?? 0
    if (totalDamage > 0 || totalHealing > 0) unit.hp = quantize(Math.min(unit.maxHp, unit.hp + totalHealing - totalDamage))
    const slowUntil = slowByUnit.get(unit)
    if (slowUntil !== undefined) unit.slowUntil = Math.max(unit.slowUntil, slowUntil)
  }
  for (const hero of state.heroes ?? []) {
    let totalDamage = [...(damageByHero.get(hero)?.values() ?? [])].reduce((total, amount) => total + amount, 0)
    if (totalDamage > 0) {
      if (hero.guardUntil !== undefined && hero.guardUntil > state.tick) {
        totalDamage = quantize(totalDamage * (hero.guardFactor ?? 1))
      }
      if (hero.shield !== undefined && hero.shield > 0 && hero.shieldUntil !== undefined && hero.shieldUntil > state.tick) {
        const absorbed = Math.min(hero.shield, totalDamage)
        hero.shield = quantize(hero.shield - absorbed)
        totalDamage = quantize(totalDamage - absorbed)
        if (hero.shield <= EPSILON) {
          delete hero.shield
          delete hero.shieldUntil
        }
      }
      if (totalDamage > 0) hero.hp = quantize(Math.max(0, hero.hp - totalDamage))
      hero.lastHurtAt = state.tick
      delete hero.recallUntil
      delete hero.hasteUntil
    }
  }

  if (damageToWarden.size) damageWarden(state, damageToWarden)

  for (const side of SIDES) {
    for (const turret of state.turrets[side]) {
      const total = damageByTurret.get(turret) ?? 0
      if (total > 0) turret.hp = quantize(Math.max(0, turret.hp - total))
    }
    const keepDamage = damageByKeep.get(state.keeps[side]) ?? 0
    if (keepDamage > 0) state.keeps[side].hp = quantize(Math.max(0, state.keeps[side].hp - keepDamage))
  }

  const dead = units.filter(unit => unit.hp <= EPSILON || sacrificed.has(unit))
  for (const unit of dead) {
    unit.hp = 0
    if (!sacrificed.has(unit)) creditUnitKill(state, unit, damageByUnit.get(unit), bounty)
    awardUnitDeathXp(state, unit)
  }
  const removed = new Set(dead)
  state.units = state.units.filter(unit => !removed.has(unit))

  const heroLevels = new Map<Hero, number>((state.heroes ?? []).map(hero => [hero, hero.level]))
  const pendingKillXp: Array<{ side: Side; amount: number }> = []
  const dying = new Set((state.heroes ?? []).filter(hero => heroWasAlive.get(hero) && hero.hp <= EPSILON))
  const streakBefore = new Map<Hero, number>((state.heroes ?? []).map(hero => [hero, hero.streak ?? 0]))
  for (const hero of state.heroes ?? []) {
    if (!dying.has(hero)) continue
    const victimLevel = heroLevels.get(hero) ?? hero.level
    hero.hp = 0
    const { bounty, shutdown, streak } = creditHeroKill(state, hero, victimLevel, damageByHero.get(hero), pendingKillXp, streakBefore, dying)
    delete hero.streak
    hero.deathRecap = deathRecap(state, hero)
    delete hero.hurtLog
    hero.respawnAt = state.tick + heroRespawnTicks(victimLevel)
    hero.destination = { x: hero.x, z: hero.z }
    delete hero.pendingCast
    delete hero.castIntent
    delete hero.focus
    delete hero.recallUntil
    delete hero.hasteUntil
    clearHeroStatuses(hero)
    delete hero.strike
    emit(state, 'heroDown', bounty > 0 ? `${heroTitle(hero)} slain (+${bounty}g)` : `${heroTitle(hero)} falls`, hero.side, hero.x, hero.z)
    const downed = state.events[state.events.length - 1]
    if (streak) downed.streak = streak
    if (shutdown) downed.shutdown = shutdown
  }
  for (const reward of pendingKillXp) {
    const killerHero = state.heroes?.[reward.side]
    if (killerHero) grantHeroXp(state, killerHero, reward.amount)
  }

  for (const hero of state.heroes ?? []) {
    const focus = hero.focus
    if (hero.hp <= 0 || !focus) continue
    const deadFocus = focus.type === 'hero'
      ? (state.heroes?.[otherSide(hero.side)].hp ?? 0) <= 0
      : focus.type === 'warden'
        ? !wardenAlive(state.warden)
        : !state.units.some(unit => unit.id === focus.id && unit.hp > 0)
    if (deadFocus) {
      delete hero.focus
      hero.destination = { x: hero.x, z: hero.z }
    }
  }

  for (const side of SIDES) {
    for (const turret of state.turrets[side]) {
      if (turret.hp <= EPSILON && turret.destroyedAt === null) {
        turret.hp = 0
        turret.destroyedAt = state.tick
        turret.swap = null
        const attacker = state.players[otherSide(side)]
        attacker.stats.turretKills += 1
        attacker.gold = quantize(attacker.gold + Math.ceil(turretInvestedCost(turret.kind, turret.tier) * TURRET_KILL_REWARD * bounty[otherSide(side)]))
        emit(state, 'turretDown', `${TURRET_NAMES[turret.slot]} ${TURRET[turret.kind].name} turret falls`, side, turret.x)
      }
    }
  }

  if (state.winner === null) {
    const fallen = SIDES.filter(side => state.keeps[side].hp <= EPSILON)
    if (fallen.length === 2) {
      finishGame(state, 'draw', 'keep', 'Both Keeps fall together')
    } else if (fallen.length === 1) {
      const loser = fallen[0]
      finishGame(state, otherSide(loser), 'keep', 'The enemy Keep has fallen', state.keeps[loser].x)
    }
  }
}

export function applyHeroDamage(state: GameState, damage: HeroDamageIntent[]): void {
  if (state.winner !== null || damage.length === 0) return
  for (const intent of damage) {
    if (intent.amount > 0) {
      const attacker = state.heroes?.[intent.sourceSide]
      if (attacker) delete attacker.hasteUntil
    }
  }
  resolveDamage(state, state.units.filter(alive), damage, [], new Set())
}

export function stepCombat(state: GameState): void {
  if (state.winner !== null) return
  const units = state.units.filter(alive)
  const bySide: SideUnits = [[], []]
  for (const unit of units) bySide[unit.side].push(unit)
  const context: CombatContext = {
    units,
    bySide,
    structures: [enemyStructures(state, 0), enemyStructures(state, 1)],
  }
  const movement = new Map<Unit, number>()
  for (const unit of units) movement.set(unit, planMovement(state, context, unit))
  for (const unit of units) unit.x = quantize(movement.get(unit) ?? unit.x)

  const damage: DamageIntent[] = []
  const unitHeals: UnitHealIntent[] = []
  const sacrificed = new Set<Unit>()
  collectUnitActions(state, context, damage, unitHeals, sacrificed)
  collectTurretActions(state, context, damage)
  collectEffectActions(state, context, damage)
  resolveDamage(state, units, damage, unitHeals, sacrificed)
  state.effects = state.effects.filter(effect => effect.until > state.tick)
}
