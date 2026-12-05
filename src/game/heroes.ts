import {
  GATE_X,
  KEEP_X,
  SIDES,
  SUDDEN_AT,
  TICK_RATE,
  direction,
  emit,
  keepVulnerability,
  otherSide,
  structuresMultiplier,
  unitCost,
} from './catalog.js'
import { applyHeroDamage, type HeroDamageIntent } from './combat.js'
import type { Command, CommandResult, GameState, Hero, HeroKind, HeroPoint, HeroSkill, Keep, Side, Turret, Unit } from './types.js'
import { inVision, visionFor, type Vision } from './vision.js'

export { HERO_KINDS } from './types.js'

export const HERO_DEPTH = 11
export const HERO_MAX_LEVEL = 10
export const HERO_ULT_UNLOCK_LEVEL = 4
export const HERO_XP_RADIUS = 15
export const HERO_XP_THRESHOLDS = [0, 140, 350, 630, 980, 1400, 1890, 2450, 3080, 3780] as const
export const HERO_UNIT_XP_FACTOR = .25
export const HERO_PASSIVE_XP_PER_SEC = 1
export const HERO_RECALL_TICKS = Math.round(4 * TICK_RATE)
export const HERO_HASTE_MULTIPLIER = 1.4
const HERO_HASTE_TICKS = Math.round(8 * TICK_RATE)
const FOCUS_HERO_RADIUS = 2.2
const FOCUS_UNIT_RADIUS = 1.8
const BASE_REGEN_DISTANCE = 16
const BASE_REGEN_PER_SEC = .08
const OOC_REGEN_DELAY = Math.round(5 * TICK_RATE)
const OOC_REGEN_PER_SEC = .01
const SKILL_UNIT_LIMIT = 5

export interface HeroSkillSpec {
  name: string
  description: string
  range: number
  /** Seconds. */
  cooldown: number
  radius?: number
  unitDamage?: number
  heroDamage?: number
  structureDamage?: number
  heal?: number
  turretRepair?: number
  /** Seconds that enemy units are slowed. */
  slow?: number
  /** Seconds added before an enemy hero's next basic attack. */
  attackDelay?: number
}
export interface HeroAttackSpec {
  damage: number
  range: number
  /** Seconds. */
  interval: number
  /** Fraction of basic attack damage applied to structures. */
  structure: number
}
export type HeroDefinition = {
  name: string
  /** Field units per second. */
  speed: number
  hp: number
  attack: HeroAttackSpec
  skills: readonly [HeroSkillSpec, HeroSkillSpec, HeroSkillSpec, HeroSkillSpec]
}

export const HERO: Record<HeroKind, HeroDefinition> = {
  vanguard: {
    name: 'Aldric Vowshield',
    speed: 4.1,
    hp: 820,
    attack: { damage: 32, range: 2.2, interval: 1.1, structure: .28 },
    skills: [
      {
        name: 'Oathbreak Slam',
        description: 'Deal 52 damage to enemy units and 42 to the enemy hero in a small area, slowing units for 1.6 seconds.',
        range: 5.5, cooldown: 8, radius: 2.6, unitDamage: 52, heroDamage: 42, slow: 1.6,
      },
      {
        name: 'Sentinel Arc',
        description: 'Sweep a close area for 34 unit damage or 60 damage against the enemy hero.',
        range: 6, cooldown: 11, radius: 2.2, unitDamage: 34, heroDamage: 60,
      },
      {
        name: "Guardian's Oath",
        description: 'Restore 48 health to Aldric and allied units in the target area.',
        range: 5.5, cooldown: 18, radius: 3.2, heal: 48,
      },
      {
        name: 'Bastion Quake',
        description: 'Ultimate: deal 90 damage to enemy units and 80 to the enemy hero in a wide area, slowing units for 3 seconds.',
        range: 8, cooldown: 55, radius: 4.2, unitDamage: 90, heroDamage: 80, slow: 3,
      },
    ],
  },
  ranger: {
    name: 'Mira Thornwake',
    speed: 4.4,
    hp: 520,
    attack: { damage: 27, range: 9.2, interval: 1, structure: .22 },
    skills: [
      {
        name: 'Piercing Volley',
        description: 'Deal 58 damage to enemy units and 45 to the enemy hero in a narrow strike zone.',
        range: 11, cooldown: 7, radius: 1.7, unitDamage: 58, heroDamage: 45,
      },
      {
        name: 'Skirmish Line',
        description: 'Deal 44 damage to enemy units and 34 to the enemy hero across a broad line, slowing units for 1 second.',
        range: 10, cooldown: 12, radius: 2.9, unitDamage: 44, heroDamage: 34, slow: 1,
      },
      {
        name: "Hunter's Snare",
        description: 'Deal light damage, slow enemy units for 2.5 seconds, and delay the enemy hero\'s next attack by 0.8 seconds.',
        range: 10, cooldown: 15, radius: 2.5, unitDamage: 25, heroDamage: 20, slow: 2.5, attackDelay: .8,
      },
      {
        name: 'Rain of Arrows',
        description: 'Ultimate: deal 95 damage to enemy units and 75 to the enemy hero over a wide target area.',
        range: 13, cooldown: 55, radius: 4.7, unitDamage: 95, heroDamage: 75,
      },
    ],
  },
  arcanist: {
    name: 'Sera Nyx',
    speed: 4,
    hp: 600,
    attack: { damage: 34, range: 7.8, interval: 1.3, structure: .24 },
    skills: [
      {
        name: 'Ember Sigil',
        description: 'Deal 64 damage to enemy units and 52 to the enemy hero in a focused burst.',
        range: 9, cooldown: 8, radius: 2.7, unitDamage: 64, heroDamage: 52,
      },
      {
        name: 'Null Lattice',
        description: 'Deal 35 unit damage and 30 hero damage, slowing units for 3 seconds and delaying the enemy hero\'s next attack by 1 second.',
        range: 9.5, cooldown: 14, radius: 2.7, unitDamage: 35, heroDamage: 30, slow: 3, attackDelay: 1,
      },
      {
        name: 'Rift Spike',
        description: 'Deal 95 damage to the enemy hero or 45 damage to enemy units in a small area.',
        range: 9, cooldown: 16, radius: 1.8, unitDamage: 45, heroDamage: 95,
      },
      {
        name: 'Starfall',
        description: 'Ultimate: deal 110 damage to enemy units and 95 to the enemy hero, slowing units for 2 seconds.',
        range: 11, cooldown: 55, radius: 4.2, unitDamage: 110, heroDamage: 95, slow: 2,
      },
    ],
  },
  engineer: {
    name: 'Brass Tessel',
    speed: 3.7,
    hp: 620,
    attack: { damage: 26, range: 6.4, interval: 1.2, structure: .46 },
    skills: [
      {
        name: 'Shrapnel Charge',
        description: 'Deal 48 damage to enemy units, 38 to the enemy hero, and 52 to structures in a small area.',
        range: 8, cooldown: 9, radius: 2.4, unitDamage: 48, heroDamage: 38, structureDamage: 52,
      },
      {
        name: 'Field Repair',
        description: 'Restore 40 health to Brass and allied units and 60 health to intact allied turrets in the target area.',
        range: 8, cooldown: 18, radius: 3.2, heal: 40, turretRepair: 60,
      },
      {
        name: 'Siege Bolt',
        description: 'Deal 82 damage to structures and 30 to enemy units or the enemy hero in a compact area.',
        range: 10, cooldown: 15, radius: 2, unitDamage: 30, heroDamage: 30, structureDamage: 82,
      },
      {
        name: 'Fortbreaker',
        description: 'Ultimate: deal 140 damage to structures and 85 to enemy units or the enemy hero in the target area.',
        range: 10, cooldown: 65, radius: 3.5, unitDamage: 85, heroDamage: 85, structureDamage: 140,
      },
    ],
  },
}

const EPSILON = .0001
const ok: CommandResult = { ok: true }
const reject = (reason: string): CommandResult => ({ ok: false, reason })
const quantize = (value: number) => Math.sign(value) * Math.round(Math.abs(value) * 100) / 100
const pointDistance = (a: HeroPoint, b: HeroPoint) => Math.hypot(a.x - b.x, a.z - b.z)
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function heroSpawn(side: Side): HeroPoint {
  return { x: -direction(side) * (GATE_X + 4), z: 0 }
}

export function heroScale(hero: Pick<Hero, 'level'>) {
  const bonus = Math.max(0, hero.level - 1)
  return {
    hp: 1 + bonus * .09,
    attack: 1 + bonus * .07,
    skill: 1 + bonus * .06,
  }
}

export function heroMaxHp(kind: HeroKind, level: number) {
  return Math.round(HERO[kind].hp * heroScale({ level }).hp)
}

export function heroSkillUnlocked(hero: Pick<Hero, 'level'>, skill: HeroSkill) {
  return skill !== 3 || hero.level >= HERO_ULT_UNLOCK_LEVEL
}

export function heroRespawnTicks(level: number) {
  return Math.round((8 + 2.4 * Math.max(0, level - 1)) * TICK_RATE)
}

export function heroBountyGold(victimLevel: number) {
  return 30 + 8 * victimLevel
}

export function heroKillXp(victimLevel: number) {
  return 80 + 25 * victimLevel
}

export function heroXpProgress(hero: Pick<Hero, 'level' | 'xp'>) {
  if (hero.level >= HERO_MAX_LEVEL) return { current: 0, needed: 0, ratio: 1, max: true }
  const floor = HERO_XP_THRESHOLDS[hero.level - 1]
  const ceiling = HERO_XP_THRESHOLDS[hero.level]
  const current = Math.max(0, hero.xp - floor)
  const needed = Math.max(1, ceiling - floor)
  return { current, needed, ratio: Math.max(0, Math.min(1, current / needed)), max: false }
}

export function grantHeroXp(state: GameState, hero: Hero, amount: number) {
  if (amount <= 0 || hero.level >= HERO_MAX_LEVEL) return
  const cap = HERO_XP_THRESHOLDS[HERO_MAX_LEVEL - 1]
  hero.xp = Math.min(cap, quantize(hero.xp + amount))
  while (hero.level < HERO_MAX_LEVEL && hero.xp >= HERO_XP_THRESHOLDS[hero.level]) {
    hero.level += 1
    const nextMaxHp = heroMaxHp(hero.kind, hero.level)
    const delta = nextMaxHp - hero.maxHp
    hero.maxHp = nextMaxHp
    if (hero.hp > 0 && delta > 0) hero.hp = quantize(Math.min(hero.maxHp, hero.hp + delta))
    emit(state, 'heroLevel', `Level ${hero.level}`, hero.side, hero.x, hero.z)
  }
}

export function awardUnitDeathXp(state: GameState, unit: Unit) {
  const hero = state.heroes?.[otherSide(unit.side)]
  if (!hero || hero.hp <= EPSILON) return
  if (pointDistance(unit, hero) > HERO_XP_RADIUS + EPSILON) return
  const amount = quantize(unitCost(unit.kind, state.players[unit.side].doctrine, state.phase) * HERO_UNIT_XP_FACTOR)
  grantHeroXp(state, hero, amount)
}

export function createHero(side: Side, kind: HeroKind): Hero {
  const spawn = heroSpawn(side)
  const hp = heroMaxHp(kind, 1)
  return {
    ...spawn,
    side,
    kind,
    level: 1,
    xp: 0,
    hp,
    maxHp: hp,
    destination: { ...spawn },
    moveSequence: 0,
    respawnAt: 0,
    cooldowns: [0, 0, 0, 0],
    lastHurtAt: 0,
    nextAttack: 0,
  }
}

function validPoint(x: number, z: number) {
  return Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) <= KEEP_X + EPSILON && Math.abs(z) <= HERO_DEPTH + EPSILON
}

function enemyUnitsInRadius(state: GameState, side: Side, point: HeroPoint, radius: number) {
  return state.units
    .filter(unit => unit.side !== side && unit.hp > 0 && pointDistance(unit, point) <= radius + EPSILON)
    .sort((a, b) => pointDistance(a, point) - pointDistance(b, point) || a.id - b.id)
    .slice(0, SKILL_UNIT_LIMIT)
}

function enemyHeroInRadius(state: GameState, side: Side, point: HeroPoint, radius: number) {
  const hero = state.heroes?.[otherSide(side)]
  return hero && hero.hp > 0 && pointDistance(hero, point) <= radius + EPSILON ? hero : null
}

function enemyStructures(state: GameState, side: Side) {
  const enemy = otherSide(side)
  const targets: Array<{ type: 'turret'; turret: Turret; x: number } | { type: 'keep'; keep: Keep; side: Side; x: number }> = []
  for (const turret of state.turrets[enemy]) {
    if (turret.hp > 0 && turret.destroyedAt === null) targets.push({ type: 'turret', turret, x: turret.x })
  }
  const keep = state.keeps[enemy]
  const unguarded = state.turrets[enemy][2].hp <= 0 || state.tick >= SUDDEN_AT
  if (keep.hp > 0 && unguarded) targets.push({ type: 'keep', keep, side: enemy, x: keep.x })
  return targets
}

function structureAmount(state: GameState, base: number, keep: boolean) {
  return quantize(base * structuresMultiplier(state.tick) * (keep ? keepVulnerability(state.tick) : 1))
}

function castSkill(state: GameState, hero: Hero, skill: HeroSkill, x: number, z: number, damage: HeroDamageIntent[]) {
  const spec = HERO[hero.kind].skills[skill]
  const scale = heroScale(hero).skill
  const radius = spec.radius ?? 0
  const point = { x, z }

  if (spec.unitDamage !== undefined || spec.slow !== undefined) {
    for (const unit of enemyUnitsInRadius(state, hero.side, point, radius)) {
      const amount = quantize((spec.unitDamage ?? 0) * scale)
      if (amount <= 0 && spec.slow === undefined) continue
      damage.push({
        target: { type: 'unit', unit },
        amount,
        sourceSide: hero.side,
        slowUntil: spec.slow === undefined ? undefined : state.tick + Math.max(1, Math.round(spec.slow * TICK_RATE)),
      })
    }
  }

  const enemyHero = enemyHeroInRadius(state, hero.side, point, radius)
  if (enemyHero) {
    if (spec.heroDamage !== undefined) {
      const amount = quantize(spec.heroDamage * scale)
      if (amount > 0) damage.push({ target: { type: 'hero', hero: enemyHero }, amount, sourceSide: hero.side })
    }
    if (spec.attackDelay !== undefined) {
      enemyHero.nextAttack = Math.max(enemyHero.nextAttack, state.tick + Math.max(1, Math.round(spec.attackDelay * TICK_RATE)))
    }
  }

  if (spec.structureDamage !== undefined) {
    for (const target of enemyStructures(state, hero.side)) {
      if (pointDistance({ x: target.x, z: 0 }, point) > radius + EPSILON) continue
      const amount = structureAmount(state, spec.structureDamage * scale, target.type === 'keep')
      if (amount > 0) damage.push({ target, amount, sourceSide: hero.side })
    }
  }

  if (spec.heal !== undefined) {
    const healAmount = quantize(spec.heal * scale)
    const allies = state.units
      .filter(unit => unit.side === hero.side && unit.hp > 0 && pointDistance(unit, point) <= radius + EPSILON)
      .sort((a, b) => a.id - b.id)
    for (const unit of allies) unit.hp = quantize(Math.min(unit.maxHp, unit.hp + healAmount))
    if (pointDistance(hero, point) <= radius + EPSILON) hero.hp = quantize(Math.min(hero.maxHp, hero.hp + healAmount))
  }

  if (spec.turretRepair !== undefined) {
    const repairAmount = quantize(spec.turretRepair * scale)
    for (const turret of state.turrets[hero.side]) {
      if (turret.hp <= 0 || turret.destroyedAt !== null || pointDistance({ x: turret.x, z: 0 }, point) > radius + EPSILON) continue
      turret.hp = quantize(Math.min(turret.maxHp, turret.hp + repairAmount))
    }
  }
}

type FocusTarget =
  | { type: 'hero'; hero: Hero; x: number; z: number }
  | { type: 'unit'; unit: Unit; x: number; z: number }

function resolveFocusTarget(state: GameState, hero: Hero, vision: Vision): FocusTarget | null {
  if (!hero.focus) return null
  if (hero.focus.type === 'hero') {
    const target = state.heroes?.[otherSide(hero.side)]
    return target && target.hp > 0 && inVision(vision, target.x, target.z)
      ? { type: 'hero', hero: target, x: target.x, z: target.z } : null
  }
  const id = hero.focus.id
  const target = state.units.find(unit => unit.id === id && unit.side !== hero.side && unit.hp > 0)
  return target && inVision(vision, target.x, target.z)
    ? { type: 'unit', unit: target, x: target.x, z: target.z } : null
}

function pickFocusTarget(state: GameState, side: Side, point: HeroPoint, vision: Vision): FocusTarget | null {
  const enemy = state.heroes?.[otherSide(side)]
  if (enemy && enemy.hp > 0 && inVision(vision, enemy.x, enemy.z) && pointDistance(enemy, point) <= FOCUS_HERO_RADIUS + EPSILON) {
    return { type: 'hero', hero: enemy, x: enemy.x, z: enemy.z }
  }
  const unit = state.units
    .filter(item => item.side !== side && item.hp > 0 && inVision(vision, item.x, item.z) && pointDistance(item, point) <= FOCUS_UNIT_RADIUS + EPSILON)
    .sort((a, b) => pointDistance(a, point) - pointDistance(b, point) || a.id - b.id)[0]
  return unit ? { type: 'unit', unit, x: unit.x, z: unit.z } : null
}

export function applyHeroCommand(
  state: GameState,
  side: Side,
  command: Extract<Command, { type: 'hero-move' | 'hero-stop' | 'hero-attack' | 'hero-skill' | 'hero-recall' }>,
): CommandResult {
  if (!state.heroes) return reject('Heroes are disabled in this match.')
  if (state.winner !== null) return reject('The match is over.')
  const hero = state.heroes[side]
  if (hero.hp <= 0) return reject('Your hero is respawning.')
  if (command.type === 'hero-move' || command.type === 'hero-stop') {
    const destination = command.type === 'hero-stop' ? hero : command
    if (!validPoint(destination.x, destination.z)) return reject('Target is outside the field.')
    if (!Number.isSafeInteger(command.sequence) || command.sequence < 1) return reject('Invalid movement sequence.')
    if (command.sequence <= hero.moveSequence) return ok
    hero.destination = { x: destination.x, z: destination.z }
    hero.moveSequence = command.sequence
    delete hero.castIntent
    delete hero.focus
    delete hero.recallUntil
    return ok
  }
  if (command.type === 'hero-attack') {
    if (!validPoint(command.x, command.z)) return reject('Target is outside the field.')
    if (!Number.isSafeInteger(command.sequence) || command.sequence < 1) return reject('Invalid movement sequence.')
    if (command.sequence <= hero.moveSequence) return ok
    hero.moveSequence = command.sequence
    delete hero.castIntent
    delete hero.focus
    delete hero.recallUntil
    const target = pickFocusTarget(state, side, command, visionFor(state, side))
    if (target) {
      hero.focus = target.type === 'hero' ? { type: 'hero' } : { type: 'unit', id: target.unit.id }
      hero.destination = pointDistance(hero, target) > HERO[hero.kind].attack.range + EPSILON
        ? { x: target.x, z: target.z } : { x: hero.x, z: hero.z }
    } else {
      hero.destination = { x: command.x, z: command.z }
    }
    return ok
  }
  if (command.type === 'hero-recall') {
    if (hero.pendingCast) return reject('Your hero is already casting.')
    if (hero.recallUntil !== undefined) return ok
    hero.recallUntil = state.tick + HERO_RECALL_TICKS
    hero.destination = { x: hero.x, z: hero.z }
    delete hero.focus
    delete hero.castIntent
    return ok
  }
  if (!validPoint(command.x, command.z)) return reject('Target is outside the field.')
  const x = command.x
  const z = command.z

  const spec = HERO[hero.kind].skills[command.skill]
  if (!heroSkillUnlocked(hero, command.skill)) return reject(`Unlocks at level ${HERO_ULT_UNLOCK_LEVEL}.`)
  if (hero.pendingCast) return reject('Your hero is already casting.')
  if (hero.cooldowns[command.skill] > state.tick) return reject(`${spec.name} is on cooldown.`)
  delete hero.focus
  delete hero.recallUntil
  if (pointDistance(hero, { x, z }) > spec.range + EPSILON) {
    hero.castIntent = { skill: command.skill, x, z }
    hero.destination = { x, z }
    return ok
  }
  delete hero.castIntent
  hero.cooldowns[command.skill] = state.tick + Math.max(1, Math.round(spec.cooldown * TICK_RATE))
  hero.pendingCast = { skill: command.skill, x, z }
  return ok
}

function moveHero(state: GameState, hero: Hero) {
  const haste = hero.hasteUntil !== undefined && hero.hasteUntil > state.tick ? HERO_HASTE_MULTIPLIER : 1
  const step = HERO[hero.kind].speed * haste / TICK_RATE
  const dx = hero.destination.x - hero.x
  const dz = hero.destination.z - hero.z
  const distance = Math.hypot(dx, dz)
  if (distance <= EPSILON) return
  const ratio = distance <= step + EPSILON ? 1 : step / distance
  hero.x = clamp(hero.x + dx * ratio, -KEEP_X, KEEP_X)
  hero.z = clamp(hero.z + dz * ratio, -HERO_DEPTH, HERO_DEPTH)
}

type BasicTarget =
  | { type: 'unit'; unit: Unit; gap: number }
  | { type: 'hero'; hero: Hero; gap: number }
  | { type: 'turret'; turret: Turret; x: number; gap: number }
  | { type: 'keep'; keep: Keep; side: Side; x: number; gap: number }

function chooseBasicTarget(state: GameState, hero: Hero): BasicTarget | null {
  const attack = HERO[hero.kind].attack
  const units = state.units
    .filter(unit => unit.side !== hero.side && unit.hp > 0)
    .map(unit => ({ type: 'unit' as const, unit, gap: pointDistance(hero, unit) }))
    .filter(target => target.gap <= attack.range + EPSILON)
    .sort((a, b) => a.gap - b.gap || a.unit.hp - b.unit.hp || a.unit.id - b.unit.id)
  const enemyHeroValue = state.heroes?.[otherSide(hero.side)]
  const enemyHero = enemyHeroValue && enemyHeroValue.hp > 0
    ? { type: 'hero' as const, hero: enemyHeroValue, gap: pointDistance(hero, enemyHeroValue) }
    : null
  const unitTarget = units[0] ?? null
  const creatureTarget = enemyHero && enemyHero.gap <= attack.range + EPSILON && (!unitTarget || enemyHero.gap + EPSILON < unitTarget.gap)
    ? enemyHero
    : unitTarget
  if (creatureTarget) return creatureTarget

  const structures = enemyStructures(state, hero.side)
    .map(target => ({ ...target, gap: pointDistance(hero, { x: target.x, z: 0 }) }))
    .filter(target => target.gap <= attack.range + EPSILON)
    .sort((a, b) => a.gap - b.gap || (a.type === b.type ? 0 : a.type === 'turret' ? -1 : 1))
  return structures[0] ?? null
}

function basicDamage(state: GameState, hero: Hero, target: BasicTarget) {
  const attack = HERO[hero.kind].attack
  const scaled = attack.damage * heroScale(hero).attack
  if (target.type === 'unit' || target.type === 'hero') return scaled
  return structureAmount(state, scaled * attack.structure, target.type === 'keep')
}

function respawnHero(state: GameState, hero: Hero) {
  const spawn = heroSpawn(hero.side)
  hero.x = spawn.x
  hero.z = spawn.z
  hero.destination = { ...spawn }
  hero.hp = hero.maxHp
  hero.respawnAt = 0
  hero.hasteUntil = state.tick + HERO_HASTE_TICKS
  delete hero.focus
  delete hero.castIntent
  delete hero.recallUntil
  hero.nextAttack = state.tick + TICK_RATE
  emit(state, 'heroRespawn', `${HERO[hero.kind].name} returns to the field`, hero.side, spawn.x, spawn.z)
}

export function stepHeroes(state: GameState): void {
  if (state.winner !== null || !state.heroes) return
  for (const hero of state.heroes) {
    if (hero.hp <= 0 && hero.respawnAt > 0 && state.tick >= hero.respawnAt) respawnHero(state, hero)
  }

  const skillDamage: HeroDamageIntent[] = []
  for (const side of SIDES) {
    const hero = state.heroes[side]
    const pending = hero.pendingCast
    if (!pending) continue
    delete hero.pendingCast
    if (hero.hp <= 0) continue
    const spec = HERO[hero.kind].skills[pending.skill]
    hero.strike = { x: pending.x, z: pending.z, tick: state.tick }
    emit(state, 'heroSkill', `${HERO[hero.kind].name} casts ${spec.name}`, side, pending.x, pending.z)
    castSkill(state, hero, pending.skill, pending.x, pending.z, skillDamage)
  }
  applyHeroDamage(state, skillDamage)
  if (state.winner !== null) return

  for (const hero of state.heroes) {
    if (hero.hp <= 0) continue
    if (hero.hasteUntil !== undefined && state.tick >= hero.hasteUntil) delete hero.hasteUntil
    if (hero.recallUntil !== undefined && state.tick >= hero.recallUntil) {
      const spawn = heroSpawn(hero.side)
      hero.x = spawn.x
      hero.z = spawn.z
      hero.destination = { ...spawn }
      delete hero.recallUntil
      delete hero.focus
      delete hero.castIntent
      hero.hasteUntil = state.tick + HERO_HASTE_TICKS
      emit(state, 'heroRecall', `${HERO[hero.kind].name} recalled to base`, hero.side, spawn.x, spawn.z)
    }
  }

  for (const hero of state.heroes) {
    if (hero.hp <= 0 || hero.recallUntil !== undefined) continue
    const attackRange = HERO[hero.kind].attack.range
    let focused: FocusTarget | null = null
    if (hero.focus) {
      focused = resolveFocusTarget(state, hero, visionFor(state, hero.side))
      if (!focused) {
        delete hero.focus
        hero.destination = { x: hero.x, z: hero.z }
      } else if (pointDistance(hero, focused) > attackRange + EPSILON) {
        hero.destination = { x: focused.x, z: focused.z }
      } else {
        hero.destination = { x: hero.x, z: hero.z }
      }
    }
    moveHero(state, hero)
    if (focused && pointDistance(hero, focused) <= attackRange + EPSILON) {
      hero.destination = { x: hero.x, z: hero.z }
    }
    if (hero.castIntent) {
      const intent = hero.castIntent
      const spec = HERO[hero.kind].skills[intent.skill]
      if (hero.pendingCast || hero.cooldowns[intent.skill] > state.tick) {
        delete hero.castIntent
      } else if (pointDistance(hero, intent) <= spec.range + EPSILON) {
        hero.cooldowns[intent.skill] = state.tick + Math.max(1, Math.round(spec.cooldown * TICK_RATE))
        hero.pendingCast = { skill: intent.skill, x: intent.x, z: intent.z }
        hero.destination = { x: hero.x, z: hero.z }
        delete hero.castIntent
      }
    }
  }

  const damage: HeroDamageIntent[] = []
  for (const side of SIDES) {
    const hero = state.heroes[side]
    if (hero.hp <= 0 || hero.recallUntil !== undefined || hero.nextAttack > state.tick || hero.strike?.tick === state.tick) continue
    let target: BasicTarget | null = null
    if (hero.focus) {
      const focused = resolveFocusTarget(state, hero, visionFor(state, side))
      if (!focused) {
        delete hero.focus
        hero.destination = { x: hero.x, z: hero.z }
        target = chooseBasicTarget(state, hero)
      } else {
        const gap = pointDistance(hero, focused)
        if (gap <= HERO[hero.kind].attack.range + EPSILON) {
          hero.destination = { x: hero.x, z: hero.z }
          target = focused.type === 'hero'
            ? { type: 'hero', hero: focused.hero, gap }
            : { type: 'unit', unit: focused.unit, gap }
        }
      }
    } else {
      target = chooseBasicTarget(state, hero)
    }
    if (!target) continue
    const amount = quantize(basicDamage(state, hero, target))
    if (amount > 0) {
      if (target.type === 'unit') damage.push({ target: { type: 'unit', unit: target.unit }, amount, sourceSide: side })
      else if (target.type === 'hero') damage.push({ target: { type: 'hero', hero: target.hero }, amount, sourceSide: side })
      else damage.push({ target, amount, sourceSide: side })
    }
    hero.strike = { x: target.type === 'unit' ? target.unit.x : target.type === 'hero' ? target.hero.x : target.x, z: target.type === 'unit' ? target.unit.z : target.type === 'hero' ? target.hero.z : 0, tick: state.tick }
    hero.nextAttack = state.tick + Math.max(1, Math.round(HERO[hero.kind].attack.interval * TICK_RATE))
  }
  applyHeroDamage(state, damage)
  if (state.winner !== null) return

  for (const hero of state.heroes) {
    if (hero.hp <= 0) continue
    grantHeroXp(state, hero, HERO_PASSIVE_XP_PER_SEC / TICK_RATE)
    if (hero.hp >= hero.maxHp) continue
    const atBase = Math.abs(hero.x - state.keeps[hero.side].x) <= BASE_REGEN_DISTANCE + EPSILON
    const rate = atBase
      ? hero.maxHp * BASE_REGEN_PER_SEC / TICK_RATE
      : state.tick - hero.lastHurtAt >= OOC_REGEN_DELAY
        ? hero.maxHp * OOC_REGEN_PER_SEC / TICK_RATE
        : 0
    if (rate > 0) hero.hp = quantize(Math.min(hero.maxHp, hero.hp + rate))
  }
}
