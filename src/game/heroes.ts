import {
  GATE_X,
  KEEP_X,
  SIDES,
  STRUCTURE_DAMAGE_START,
  SUDDEN_AT,
  TICK_RATE,
  direction,
  emit,
  keepVulnerability,
  otherSide,
  structuresMultiplier,
  unitCost,
  unitStructureDamage,
} from './catalog.js'
import { applyHeroDamage, type HeroDamageIntent } from './combat.js'
import type { Command, CommandResult, GameState, Hero, HeroGear, HeroGearRanks, HeroKind, HeroPendingCast, HeroPoint, HeroSkill, HeroZone, Keep, Side, Turret, Unit } from './types.js'
import { inVision, visionFor, type Vision } from './vision.js'
import { WARDEN_POINT, WARDEN_RADIUS, stepWarden, wardenAlive, wardenProvokedBy } from './warden.js'

export { HERO_GEAR, HERO_KINDS } from './types.js'

export const HERO_DEPTH = 11
export const HERO_MAX_LEVEL = 10
export const HERO_ULT_UNLOCK_LEVEL = 4
export const HERO_XP_RADIUS = 15
export const HERO_XP_THRESHOLDS = [0, 140, 350, 630, 980, 1400, 1890, 2450, 3080, 3780] as const
export const HERO_UNIT_XP_FACTOR = .25
export const HERO_PASSIVE_XP_PER_SEC = 1
export const HERO_RECALL_TICKS = Math.round(4 * TICK_RATE)
export const HERO_HASTE_MULTIPLIER = 1.4
export const SKILL_UNIT_LIMIT = 3
export const ULT_UNIT_LIMIT = 5
const HERO_HASTE_TICKS = Math.round(8 * TICK_RATE)
const FOCUS_HERO_RADIUS = 2.2
const FOCUS_UNIT_RADIUS = 1.8
const BASE_REGEN_DISTANCE = 16
const BASE_REGEN_PER_SEC = .08
const OOC_REGEN_DELAY = Math.round(5 * TICK_RATE)
const OOC_REGEN_PER_SEC = .01

export interface HeroZoneSpec {
  /** Seconds. */
  seconds: number
  pulse?: { unitDamage: number; heroDamage: number }
  slowUnits?: boolean
  heroSlow?: { factor: number }
  /** Seconds to stun the first enemy hero entering, once. */
  rootOnEnter?: number
  vision?: number
  /** Pulse hits only the single nearest enemy. */
  sentry?: boolean
}

export interface HeroSkillSpec {
  name: string
  description: string
  range: number
  /** Seconds. */
  cooldown: number
  shape?: 'circle' | 'line'
  radius?: number
  length?: number
  width?: number
  /** Seconds before cast resolves. */
  windup?: number
  selfRoot?: boolean
  dash?: boolean
  unitDamage?: number
  heroDamage?: number
  structureDamage?: number
  heal?: number
  turretRepair?: number
  /** Seconds that enemy units are slowed. */
  slow?: number
  /** Seconds that enemy hero is stunned. */
  stun?: number
  heroSlow?: { seconds: number; factor: number }
  shield?: number
  shieldSeconds?: number
  guard?: { seconds: number; factor: number }
  taunt?: { seconds: number; radius: number }
  empower?: { seconds: number; bonus: number }
  zone?: HeroZoneSpec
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
    hp: 632,
    attack: { damage: 18, range: 2.2, interval: 1.2, structure: 1.75 },
    skills: [
      {
        name: 'Shield Charge',
        description: 'Dash up to 6 units and slam on landing for 28 unit damage, 45 hero damage, and a 0.6s hero stun.',
        range: 6, cooldown: 10, dash: true, radius: 2.2, unitDamage: 28, heroDamage: 45, stun: .6,
      },
      {
        name: 'Oathbreak Slam',
        description: 'After 0.35s, slam the target area for 30 unit damage and 44 hero damage, slowing units for 1.6s and the enemy hero by 35% for 1.5s.',
        range: 3, cooldown: 10, shape: 'circle', radius: 2.8, windup: .35, unitDamage: 30, heroDamage: 44, slow: 1.6, heroSlow: { seconds: 1.5, factor: .65 },
      },
      {
        name: "Guardian's Oath",
        description: 'Gain a 100 self shield for 4s and heal nearby allied units for 15 health.',
        range: 0, cooldown: 16, radius: 3.2, shield: 100, shieldSeconds: 4, heal: 15,
      },
      {
        name: 'Bastion Challenge',
        description: 'Ultimate: root for 0.5s then strike around Aldric for 40 unit damage, 70 hero damage, and a 1s hero stun, taunting nearby units and turrets for 3.5s while taking 40% less damage for 4s.',
        range: 0, cooldown: 60, radius: 4.2, windup: .5, selfRoot: true, unitDamage: 40, heroDamage: 70, stun: 1, taunt: { seconds: 3.5, radius: 7 }, guard: { seconds: 4, factor: .6 },
      },
    ],
  },
  ranger: {
    name: 'Mira Thornwake',
    speed: 4.4,
    hp: 570,
    attack: { damage: 20, range: 9.2, interval: 1.25, structure: 2.375 },
    skills: [
      {
        name: 'Piercing Arrow',
        description: 'After 0.25s, fire a piercing arrow along a 13-unit line for 30 damage to up to 3 enemy units, 70 damage to the enemy hero, and 75 structure damage.',
        range: 13, cooldown: 9, shape: 'line', length: 13, width: 1.4, windup: .25, unitDamage: 30, heroDamage: 70, structureDamage: 75,
      },
      {
        name: 'Tumble',
        description: 'Dash up to 4.5 units and empower your next basic attack within 3s to deal 75% bonus damage.',
        range: 4.5, cooldown: 9, dash: true, empower: { seconds: 3, bonus: .75 },
      },
      {
        name: "Hunter's Snare",
        description: 'Place a 6s snare zone (6 vision) that slows enemy units and stuns the first enemy hero entering for 1.5s.',
        range: 10, cooldown: 12, radius: 2.2, zone: { seconds: 6, rootOnEnter: 1.5, slowUnits: true, vision: 6 },
      },
      {
        name: 'Rain of Arrows',
        description: 'Ultimate: after 1s, rain arrows over a wide area for 44 unit damage, 96 hero damage, and 125 structure damage, leaving a 3s zone that slows units and the enemy hero by 30%.',
        range: 14, cooldown: 60, shape: 'circle', radius: 4.7, windup: 1, unitDamage: 44, heroDamage: 96, structureDamage: 125, zone: { seconds: 3, slowUnits: true, heroSlow: { factor: .7 } },
      },
    ],
  },
  arcanist: {
    name: 'Sera Nyx',
    speed: 4,
    hp: 560,
    attack: { damage: 18, range: 7.8, interval: 1.55, structure: 2.25 },
    skills: [
      {
        name: 'Ember Sigil',
        description: 'After 0.6s, detonate an arcane sigil for 28 unit damage, 64 hero damage, and 120 structure damage.',
        range: 9, cooldown: 10, shape: 'circle', radius: 2.7, windup: .6, unitDamage: 28, heroDamage: 64, structureDamage: 120,
      },
      {
        name: 'Null Lattice',
        description: 'Create a 4s arcane lattice dealing 10 unit and 12 hero damage per second while slowing units and the enemy hero by 40%.',
        range: 9.5, cooldown: 15, shape: 'circle', radius: 2.7, zone: { seconds: 4, pulse: { unitDamage: 10, heroDamage: 12 }, slowUnits: true, heroSlow: { factor: .6 } },
      },
      {
        name: 'Blink',
        description: 'Blink instantly up to 6 units toward the target point.',
        range: 6, cooldown: 15, dash: true,
      },
      {
        name: 'Starfall',
        description: 'Ultimate: after 1.2s, call down starfall for 52 unit damage, 92 hero damage, 220 structure damage, and a 1.2s hero stun.',
        range: 12, cooldown: 65, shape: 'circle', radius: 4.4, windup: 1.2, unitDamage: 52, heroDamage: 92, structureDamage: 220, stun: 1.2,
      },
    ],
  },
  engineer: {
    name: 'Brass Tessel',
    speed: 3.95,
    hp: 580,
    attack: { damage: 16, range: 7, interval: 1.35, structure: 1.55 },
    skills: [
      {
        name: 'Shrapnel Charge',
        description: 'After 0.4s, detonate shrapnel for 26 unit damage, 42 hero damage, and 115 structure damage.',
        range: 8, cooldown: 10, shape: 'circle', radius: 2.4, windup: .4, unitDamage: 26, heroDamage: 42, structureDamage: 115,
      },
      {
        name: 'Field Repair',
        description: 'Heal allied units for 14 and repair allied turrets for 10 in the target area, while gaining an 85 self shield for 3s.',
        range: 8, cooldown: 16, shape: 'circle', radius: 3.2, heal: 14, turretRepair: 10, shield: 85, shieldSeconds: 3,
      },
      {
        name: 'Sentry Post',
        description: 'Deploy an 8s sentry post (8 vision) that fires once per second at the nearest enemy within 6 units for 12 unit or 16 hero damage.',
        range: 7, cooldown: 19, radius: 6, zone: { seconds: 8, pulse: { unitDamage: 12, heroDamage: 16 }, sentry: true, vision: 8 },
      },
      {
        name: 'Fortbreaker',
        description: 'Ultimate: after 0.8s, blast the target area for 325 structure damage, 40 unit damage, and 80 hero damage.',
        range: 9, cooldown: 65, shape: 'circle', radius: 3.5, windup: .8, structureDamage: 325, unitDamage: 40, heroDamage: 80,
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

export const HERO_GEAR_MAX_RANK = 3
export interface HeroGearSpec {
  name: string
  /** What each rank raises, for tooltips. */
  stat: string
  perRank: number
  costs: readonly [number, number, number]
}
/** Gear is bought with the same gold as the army, at the gate or while the hero is down. */
export const HERO_GEAR_SPEC: Record<HeroGear, HeroGearSpec> = {
  blade: { name: 'Warblade', stat: 'attack damage', perRank: .12, costs: [150, 260, 400] },
  plate: { name: 'Bulwark Plate', stat: 'max health', perRank: .1, costs: [150, 260, 400] },
  boots: { name: 'Striders', stat: 'move speed', perRank: .07, costs: [110, 200, 320] },
  sigil: { name: 'Runed Sigil', stat: 'skill power', perRank: .1, costs: [170, 290, 430] },
}

export function gearRank(hero: { gear?: HeroGearRanks }, gear: HeroGear) {
  const rank = hero.gear?.[gear]
  return typeof rank === 'number' && Number.isInteger(rank) ? clamp(rank, 0, HERO_GEAR_MAX_RANK) : 0
}

/** The next rank's price, or undefined once the item is maxed. */
export function heroGearCost(hero: { gear?: HeroGearRanks }, gear: HeroGear) {
  const rank = gearRank(hero, gear)
  return rank >= HERO_GEAR_MAX_RANK ? undefined : HERO_GEAR_SPEC[gear].costs[rank]
}

/** The shop is open near your own Keep, and while your hero waits to respawn. */
export function heroAtShop(state: Pick<GameState, 'keeps'>, hero: Pick<Hero, 'x' | 'hp' | 'side'>) {
  return hero.hp <= 0 || Math.abs(hero.x - state.keeps[hero.side].x) <= BASE_REGEN_DISTANCE + EPSILON
}

/** Flash: every hero's short blink, on D. */
export const FLASH_RANGE = 4.5
export const FLASH_COOLDOWN_TICKS = 90 * TICK_RATE

export const SKILL_MAX_RANK = 4
/** An unspent skill point is spent for you after this long. */
export const SKILL_POINT_AUTO_TICKS = 12 * TICK_RATE
// Ranks replace the old per-level skill scaling: a fully ranked skill matches what level 10 gave.
const RANK_POWER = .06
const RANK_COOLDOWN = .03
const ULT_RANK_POWER = .1
const ULT_RANK_COOLDOWN = .06
/** Which basic skill each hero ranks first when a point is spent for it. */
export const SKILL_ORDER: Record<HeroKind, readonly (0 | 1 | 2)[]> = {
  vanguard: [1, 0, 2],
  ranger: [0, 1, 2],
  arcanist: [0, 1, 2],
  engineer: [0, 2, 1],
}

export function skillRank(hero: Pick<Hero, 'level'> & { ranks?: Hero['ranks'] }, skill: HeroSkill) {
  if (skill === 3) return hero.level >= 10 ? 3 : hero.level >= 7 ? 2 : hero.level >= HERO_ULT_UNLOCK_LEVEL ? 1 : 0
  const rank = hero.ranks?.[skill]
  return typeof rank === 'number' && Number.isInteger(rank) ? clamp(rank, 1, SKILL_MAX_RANK) : 1
}

/** Skill power from rank: damage, healing, shields and zone pulses (not structure damage). */
export function skillRankPower(hero: Pick<Hero, 'level'> & { ranks?: Hero['ranks'] }, skill: HeroSkill) {
  const extra = Math.max(0, skillRank(hero, skill) - 1)
  return 1 + extra * (skill === 3 ? ULT_RANK_POWER : RANK_POWER)
}

export function skillCooldown(hero: Pick<Hero, 'level' | 'kind'> & { ranks?: Hero['ranks'] }, skill: HeroSkill) {
  const extra = Math.max(0, skillRank(hero, skill) - 1)
  return HERO[hero.kind].skills[skill].cooldown * (1 - extra * (skill === 3 ? ULT_RANK_COOLDOWN : RANK_COOLDOWN))
}

const cooldownTicks = (hero: Hero, skill: HeroSkill) => Math.max(1, Math.round(skillCooldown(hero, skill) * TICK_RATE))

function rankSkill(state: GameState, hero: Hero, skill: 0 | 1 | 2): CommandResult {
  if (!hero.points || hero.points <= 0) return reject('No skill points to spend.')
  const rank = skillRank(hero, skill)
  if (rank >= SKILL_MAX_RANK) return reject(`${HERO[hero.kind].skills[skill].name} is at its highest rank.`)
  const ranks: [number, number, number] = [skillRank(hero, 0), skillRank(hero, 1), skillRank(hero, 2)]
  ranks[skill] = rank + 1
  hero.ranks = ranks
  hero.points -= 1
  if (hero.points > 0) hero.pointSince = state.tick
  else { delete hero.points; delete hero.pointSince }
  return ok
}

/** The skill a point goes to when it is spent for the player (or by a bot): max the main skill first. */
export function suggestedRank(hero: Hero): 0 | 1 | 2 | null {
  return SKILL_ORDER[hero.kind].find(skill => skillRank(hero, skill) < SKILL_MAX_RANK) ?? null
}

export function heroScale(hero: Pick<Hero, 'level'> & { gear?: HeroGearRanks }) {
  const bonus = Math.max(0, hero.level - 1)
  const rank = (gear: HeroGear) => gearRank(hero, gear) * HERO_GEAR_SPEC[gear].perRank
  return {
    hp: (1 + bonus * .03) * (1 + rank('plate')),
    attack: (1 + bonus * .02) * (1 + rank('blade')),
    // Skills grow with their ranks (skillRankPower), not with level.
    skill: 1 + rank('sigil'),
    speed: 1 + rank('boots'),
  }
}

export function heroMaxHp(kind: HeroKind, level: number, gear?: HeroGearRanks) {
  return Math.round(HERO[kind].hp * heroScale({ level, gear }).hp)
}

function buyHeroGear(state: GameState, side: Side, gear: HeroGear): CommandResult {
  const hero = state.heroes![side]
  const player = state.players[side]
  const spec = HERO_GEAR_SPEC[gear]
  const cost = heroGearCost(hero, gear)
  if (cost === undefined) return reject(`${spec.name} is fully upgraded.`)
  if (!heroAtShop(state, hero)) return reject('Return to your gate to buy gear.')
  if (player.gold + 1e-7 < cost) return reject(`Need ${cost} gold.`)
  player.gold = Math.max(0, player.gold - cost)
  const rank = gearRank(hero, gear) + 1
  hero.gear = { ...hero.gear, [gear]: rank }
  if (gear === 'plate') {
    const nextMaxHp = heroMaxHp(hero.kind, hero.level, hero.gear)
    const delta = nextMaxHp - hero.maxHp
    hero.maxHp = nextMaxHp
    if (hero.hp > 0 && delta > 0) hero.hp = quantize(Math.min(hero.maxHp, hero.hp + delta))
  }
  emit(state, 'heroGear', `Bought ${spec.name} ${['I', 'II', 'III'][rank - 1]}`, side)
  return ok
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

/** Extra gold for ending a streak: nothing for one kill, then 40 more per kill, up to 160. */
export function heroShutdownGold(streak: number | undefined) {
  return Math.min(160, Math.max(0, (streak ?? 0) - 1) * 40)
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
    if (!hero.points) hero.pointSince = state.tick
    hero.points = (hero.points ?? 0) + 1
    const nextMaxHp = heroMaxHp(hero.kind, hero.level, hero.gear)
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

export function skillUnitLimit(skill: HeroSkill) {
  return skill === 3 ? ULT_UNIT_LIMIT : SKILL_UNIT_LIMIT
}

export function isHeroStunned(hero: Pick<Hero, 'stunUntil'>, tick: number) {
  return hero.stunUntil !== undefined && hero.stunUntil > tick
}

export function isHeroSlowed(hero: Pick<Hero, 'slowUntil'>, tick: number) {
  return hero.slowUntil !== undefined && hero.slowUntil > tick
}

export function isHeroShielded(hero: Pick<Hero, 'shield' | 'shieldUntil'>, tick: number) {
  return hero.shield !== undefined && hero.shield > EPSILON && hero.shieldUntil !== undefined && hero.shieldUntil > tick
}

export function isHeroTaunting(hero: Pick<Hero, 'hp' | 'tauntUntil'>, tick: number) {
  return hero.hp > EPSILON && hero.tauntUntil !== undefined && hero.tauntUntil > tick
}

export function clearHeroStatuses(hero: Hero) {
  delete hero.stunUntil
  delete hero.slowUntil
  delete hero.slowFactor
  delete hero.shield
  delete hero.shieldUntil
  delete hero.guardUntil
  delete hero.guardFactor
  delete hero.tauntUntil
  delete hero.tauntRadius
  delete hero.empowerUntil
  delete hero.empowerBonus
}

function applyHeroStun(hero: Hero, until: number) {
  hero.stunUntil = Math.max(hero.stunUntil ?? 0, until)
  delete hero.recallUntil
  delete hero.castIntent
  delete hero.focus
  hero.destination = { x: hero.x, z: hero.z }
}

function applyHeroSlow(hero: Hero, tick: number, until: number, factor: number) {
  if (hero.slowUntil !== undefined && hero.slowUntil > tick) {
    hero.slowUntil = Math.max(hero.slowUntil, until)
    hero.slowFactor = Math.min(hero.slowFactor ?? 1, factor)
  } else {
    hero.slowUntil = until
    hero.slowFactor = factor
  }
}

export function lineDirection(origin: HeroPoint, target: HeroPoint, side: Side) {
  const dx = target.x - origin.x
  const dz = target.z - origin.z
  const dist = Math.hypot(dx, dz)
  if (dist <= EPSILON) return { ux: direction(side), uz: 0 }
  return { ux: dx / dist, uz: dz / dist }
}

export function pointInLine(origin: HeroPoint, target: HeroPoint, side: Side, length: number, width: number, point: HeroPoint) {
  const { ux, uz } = lineDirection(origin, target, side)
  const vx = point.x - origin.x
  const vz = point.z - origin.z
  const along = vx * ux + vz * uz
  const perp = Math.abs(-vx * uz + vz * ux)
  const hit = along >= -EPSILON && along <= length + EPSILON && perp <= width / 2 + EPSILON
  return { hit, along, perp }
}

export function clampDashTarget(origin: HeroPoint, target: HeroPoint, range: number): HeroPoint {
  const dx = target.x - origin.x
  const dz = target.z - origin.z
  const dist = Math.hypot(dx, dz)
  let x = target.x
  let z = target.z
  if (dist > range && dist > EPSILON) {
    x = origin.x + dx * (range / dist)
    z = origin.z + dz * (range / dist)
  }
  return {
    x: clamp(quantize(x), -KEEP_X, KEEP_X),
    z: clamp(quantize(z), -HERO_DEPTH, HERO_DEPTH),
  }
}

function validPoint(x: number, z: number) {
  return Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) <= KEEP_X + EPSILON && Math.abs(z) <= HERO_DEPTH + EPSILON
}

function enemyUnitsInRadius(state: GameState, side: Side, point: HeroPoint, radius: number, limit: number) {
  return state.units
    .filter(unit => unit.side !== side && unit.hp > 0 && pointDistance(unit, point) <= radius + EPSILON)
    .sort((a, b) => pointDistance(a, point) - pointDistance(b, point) || a.id - b.id)
    .slice(0, limit)
}

function enemyUnitsInLine(state: GameState, side: Side, origin: HeroPoint, target: HeroPoint, length: number, width: number, limit: number) {
  return state.units
    .filter(unit => unit.side !== side && unit.hp > 0)
    .map(unit => ({ unit, ...pointInLine(origin, target, side, length, width, unit) }))
    .filter(entry => entry.hit)
    .sort((a, b) => a.along - b.along || a.perp - b.perp || a.unit.id - b.unit.id)
    .slice(0, limit)
    .map(entry => entry.unit)
}

function enemyHeroInRadius(state: GameState, side: Side, point: HeroPoint, radius: number) {
  const hero = state.heroes?.[otherSide(side)]
  return hero && hero.hp > 0 && pointDistance(hero, point) <= radius + EPSILON ? hero : null
}

function enemyHeroInLine(state: GameState, side: Side, origin: HeroPoint, target: HeroPoint, length: number, width: number) {
  const hero = state.heroes?.[otherSide(side)]
  if (!hero || hero.hp <= 0) return null
  return pointInLine(origin, target, side, length, width, hero).hit ? hero : null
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

/**
 * Heroes keep their early siege pressure (1.0 before 6:00) and then grow along the unit
 * ramp's shape, scaled so late hero sieges keep pace with the army ramp.
 */
export const HERO_STRUCTURE_RAMP_GAIN = 4
export const heroStructureRamp = (tick: number) =>
  1 + (unitStructureDamage(tick) - STRUCTURE_DAMAGE_START) * HERO_STRUCTURE_RAMP_GAIN

function structureAmount(state: GameState, base: number, keep: boolean) {
  return quantize(base * heroStructureRamp(state.tick) * structuresMultiplier(state.tick) * (keep ? keepVulnerability(state.tick) : 1))
}

interface PendingHeroStatus {
  hero: Hero
  stunUntil?: number
  slowUntil?: number
  slowFactor?: number
}

function applyPendingStatuses(state: GameState, statuses: PendingHeroStatus[]) {
  for (const status of statuses) {
    if (status.hero.hp <= EPSILON) continue
    if (status.stunUntil !== undefined) applyHeroStun(status.hero, status.stunUntil)
    if (status.slowUntil !== undefined && status.slowFactor !== undefined) {
      applyHeroSlow(status.hero, state.tick, status.slowUntil, status.slowFactor)
    }
  }
}

function castSkill(
  state: GameState,
  hero: Hero,
  pending: HeroPendingCast,
  damage: HeroDamageIntent[],
  statuses: PendingHeroStatus[],
) {
  const { skill } = pending
  const spec = HERO[hero.kind].skills[skill]
  const baseScale = heroScale(hero).skill
  const scale = baseScale * skillRankPower(hero, skill)
  const radius = spec.radius ?? 0
  const point = { x: pending.x, z: pending.z }
  const origin = { x: pending.originX, z: pending.originZ }
  const isLine = spec.shape === 'line'
  const lineLength = spec.length ?? spec.range
  const lineWidth = spec.width ?? 1.4
  const limit = skillUnitLimit(skill)

  if (spec.unitDamage !== undefined || spec.slow !== undefined) {
    const units = isLine
      ? enemyUnitsInLine(state, hero.side, origin, point, lineLength, lineWidth, limit)
      : enemyUnitsInRadius(state, hero.side, point, radius, limit)
    for (const unit of units) {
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

  const enemyHero = isLine
    ? enemyHeroInLine(state, hero.side, origin, point, lineLength, lineWidth)
    : radius > 0 ? enemyHeroInRadius(state, hero.side, point, radius) : null
  if (enemyHero) {
    if (spec.heroDamage !== undefined) {
      const amount = quantize(spec.heroDamage * scale)
      if (amount > 0) damage.push({ target: { type: 'hero', hero: enemyHero }, amount, sourceSide: hero.side, source: `skill:${skill}` })
    }
    if (spec.stun !== undefined) {
      statuses.push({ hero: enemyHero, stunUntil: state.tick + Math.max(1, Math.round(spec.stun * TICK_RATE)) })
    }
    if (spec.heroSlow !== undefined) {
      statuses.push({
        hero: enemyHero,
        slowUntil: state.tick + Math.max(1, Math.round(spec.heroSlow.seconds * TICK_RATE)),
        slowFactor: spec.heroSlow.factor,
      })
    }
  }

  if (spec.unitDamage !== undefined && spec.unitDamage > 0 && wardenAlive(state.warden)) {
    const hit = isLine
      ? pointInLine(origin, point, hero.side, lineLength, lineWidth + WARDEN_RADIUS * 2, WARDEN_POINT).hit
      : pointDistance(WARDEN_POINT, point) <= radius + WARDEN_RADIUS + EPSILON
    if (hit) damage.push({ target: { type: 'warden' }, amount: quantize(spec.unitDamage * scale), sourceSide: hero.side })
  }

  if (spec.structureDamage !== undefined) {
    for (const target of enemyStructures(state, hero.side)) {
      const hit = isLine
        ? pointInLine(origin, point, hero.side, lineLength, lineWidth, { x: target.x, z: 0 }).hit
        : pointDistance({ x: target.x, z: 0 }, point) <= radius + EPSILON
      if (!hit) continue
      const amount = structureAmount(state, spec.structureDamage * baseScale, target.type === 'keep')
      if (amount > 0) damage.push({ target, amount, sourceSide: hero.side })
    }
  }

  if (spec.heal !== undefined) {
    const healAmount = quantize(spec.heal * scale)
    const allies = state.units
      .filter(unit => unit.side === hero.side && unit.hp > 0 && pointDistance(unit, point) <= radius + EPSILON)
      .sort((a, b) => a.id - b.id)
    for (const unit of allies) unit.hp = quantize(Math.min(unit.maxHp, unit.hp + healAmount))
  }

  if (spec.turretRepair !== undefined) {
    const repairAmount = quantize(spec.turretRepair * scale)
    for (const turret of state.turrets[hero.side]) {
      if (turret.hp <= 0 || turret.destroyedAt !== null || pointDistance({ x: turret.x, z: 0 }, point) > radius + EPSILON) continue
      turret.hp = quantize(Math.min(turret.maxHp, turret.hp + repairAmount))
    }
  }

  if (spec.shield !== undefined) {
    const shieldAmount = quantize(spec.shield * scale)
    const until = state.tick + Math.max(1, Math.round((spec.shieldSeconds ?? 4) * TICK_RATE))
    hero.shield = Math.max(hero.shield ?? 0, shieldAmount)
    hero.shieldUntil = Math.max(hero.shieldUntil ?? 0, until)
  }

  if (spec.guard !== undefined) {
    const until = state.tick + Math.max(1, Math.round(spec.guard.seconds * TICK_RATE))
    hero.guardUntil = Math.max(hero.guardUntil ?? 0, until)
    hero.guardFactor = Math.min(hero.guardFactor ?? 1, spec.guard.factor)
  }

  if (spec.taunt !== undefined) {
    const until = state.tick + Math.max(1, Math.round(spec.taunt.seconds * TICK_RATE))
    hero.tauntUntil = Math.max(hero.tauntUntil ?? 0, until)
    hero.tauntRadius = Math.max(hero.tauntRadius ?? 0, spec.taunt.radius)
  }

  if (spec.empower !== undefined) {
    const until = state.tick + Math.max(1, Math.round(spec.empower.seconds * TICK_RATE))
    hero.empowerUntil = Math.max(hero.empowerUntil ?? 0, until)
    hero.empowerBonus = Math.max(hero.empowerBonus ?? 0, spec.empower.bonus)
  }

  if (spec.zone !== undefined) {
    const zSpec = spec.zone
    const duration = Math.max(1, Math.round(zSpec.seconds * TICK_RATE))
    const zone: HeroZone = {
      id: state.nextId++,
      side: hero.side,
      kind: hero.kind,
      skill,
      x: pending.x,
      z: pending.z,
      radius,
      until: state.tick + duration,
      nextPulseAt: state.tick + TICK_RATE,
      ...(zSpec.pulse ? {
        unitDamage: quantize(zSpec.pulse.unitDamage * scale),
        heroDamage: quantize(zSpec.pulse.heroDamage * scale),
      } : {}),
      ...(zSpec.slowUnits ? { slowUnits: true } : {}),
      ...(zSpec.heroSlow ? { heroSlow: { factor: zSpec.heroSlow.factor } } : {}),
      ...(zSpec.rootOnEnter !== undefined ? { rootOnEnter: zSpec.rootOnEnter } : {}),
      ...(zSpec.vision !== undefined ? { vision: zSpec.vision } : {}),
      ...(zSpec.sentry ? { sentry: true } : {}),
    }
    state.heroZones.push(zone)
  }
}

function stepHeroZones(state: GameState) {
  if (!state.heroZones.length) return
  const damage: HeroDamageIntent[] = []
  const statuses: PendingHeroStatus[] = []
  for (const zone of state.heroZones) {
    const point = { x: zone.x, z: zone.z }
    const limit = skillUnitLimit(zone.skill)
    if (state.tick < zone.until) {
      if (zone.slowUnits) {
        for (const unit of enemyUnitsInRadius(state, zone.side, point, zone.radius, limit)) {
          unit.slowUntil = Math.max(unit.slowUntil, state.tick + 2)
        }
      }
      const enemyHero = enemyHeroInRadius(state, zone.side, point, zone.radius)
      if (enemyHero) {
        if (zone.heroSlow) {
          statuses.push({ hero: enemyHero, slowUntil: state.tick + 2, slowFactor: zone.heroSlow.factor })
        }
        if (zone.rootOnEnter !== undefined && !zone.rooted) {
          zone.rooted = true
          statuses.push({ hero: enemyHero, stunUntil: state.tick + Math.max(1, Math.round(zone.rootOnEnter * TICK_RATE)) })
        }
      }
    }
    if (state.tick >= zone.nextPulseAt && state.tick <= zone.until && (zone.unitDamage || zone.heroDamage)) {
      zone.nextPulseAt += TICK_RATE
      if (zone.sentry) {
        const nearestUnit = enemyUnitsInRadius(state, zone.side, point, zone.radius, 1)[0] ?? null
        const enemyHero = enemyHeroInRadius(state, zone.side, point, zone.radius)
        const unitGap = nearestUnit ? pointDistance(nearestUnit, point) : Infinity
        const heroGap = enemyHero ? pointDistance(enemyHero, point) : Infinity
        if (enemyHero && (!nearestUnit || heroGap <= unitGap + EPSILON)) {
          if (zone.heroDamage) damage.push({ target: { type: 'hero', hero: enemyHero }, amount: zone.heroDamage, sourceSide: zone.side, source: `skill:${zone.skill}` })
        } else if (nearestUnit && zone.unitDamage) {
          damage.push({ target: { type: 'unit', unit: nearestUnit }, amount: zone.unitDamage, sourceSide: zone.side })
        }
      } else {
        if (zone.unitDamage) {
          for (const unit of enemyUnitsInRadius(state, zone.side, point, zone.radius, limit)) {
            damage.push({ target: { type: 'unit', unit }, amount: zone.unitDamage, sourceSide: zone.side })
          }
        }
        if (zone.heroDamage) {
          const enemyHero = enemyHeroInRadius(state, zone.side, point, zone.radius)
          if (enemyHero) damage.push({ target: { type: 'hero', hero: enemyHero }, amount: zone.heroDamage, sourceSide: zone.side, source: `skill:${zone.skill}` })
        }
      }
    }
  }
  applyHeroDamage(state, damage)
  applyPendingStatuses(state, statuses)
  state.heroZones = state.heroZones.filter(zone => zone.until > state.tick)
}

function makePendingCast(state: GameState, hero: Hero, skill: HeroSkill, x: number, z: number): HeroPendingCast {
  const spec = HERO[hero.kind].skills[skill]
  const delay = !spec.dash && spec.windup ? Math.max(1, Math.round(spec.windup * TICK_RATE)) : 1
  return { skill, x, z, originX: hero.x, originZ: hero.z, resolveAt: state.tick + delay }
}

type FocusTarget =
  | { type: 'hero'; hero: Hero; x: number; z: number }
  | { type: 'unit'; unit: Unit; x: number; z: number }
  | { type: 'warden'; x: number; z: number }

/** The Warden is a wide target: heroes attack the near edge of its crystal, not its centre. */
function wardenEdge(from: HeroPoint): HeroPoint {
  const gap = pointDistance(from, WARDEN_POINT)
  const reach = WARDEN_RADIUS - .2
  if (gap <= reach) return { x: from.x, z: from.z }
  return { x: WARDEN_POINT.x + (from.x - WARDEN_POINT.x) * reach / gap, z: WARDEN_POINT.z + (from.z - WARDEN_POINT.z) * reach / gap }
}

function wardenTarget(state: GameState, from: HeroPoint, vision: Vision): FocusTarget | null {
  return wardenAlive(state.warden) && inVision(vision, WARDEN_POINT.x, WARDEN_POINT.z) ? { type: 'warden', ...wardenEdge(from) } : null
}

function resolveFocusTarget(state: GameState, hero: Hero, vision: Vision): FocusTarget | null {
  if (!hero.focus) return null
  if (hero.focus.type === 'hero') {
    const target = state.heroes?.[otherSide(hero.side)]
    return target && target.hp > 0 && inVision(vision, target.x, target.z)
      ? { type: 'hero', hero: target, x: target.x, z: target.z } : null
  }
  if (hero.focus.type === 'warden') return wardenTarget(state, hero, vision)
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
  const hero = state.heroes?.[side]
  if (hero && pointDistance(point, WARDEN_POINT) <= WARDEN_RADIUS + 1 + EPSILON) {
    const warden = wardenTarget(state, hero, vision)
    if (warden) return warden
  }
  const unit = state.units
    .filter(item => item.side !== side && item.hp > 0 && inVision(vision, item.x, item.z) && pointDistance(item, point) <= FOCUS_UNIT_RADIUS + EPSILON)
    .sort((a, b) => pointDistance(a, point) - pointDistance(b, point) || a.id - b.id)[0]
  return unit ? { type: 'unit', unit, x: unit.x, z: unit.z } : null
}

export function applyHeroCommand(
  state: GameState,
  side: Side,
  command: Extract<Command, { type: 'hero-move' | 'hero-stop' | 'hero-attack' | 'hero-skill' | 'hero-recall' | 'hero-gear' | 'hero-rank' | 'hero-flash' }>,
): CommandResult {
  if (!state.heroes) return reject('Heroes are disabled in this match.')
  if (state.winner !== null) return reject('The match is over.')
  if (command.type === 'hero-gear') return buyHeroGear(state, side, command.gear)
  if (command.type === 'hero-rank') return rankSkill(state, state.heroes[side], command.skill)
  const hero = state.heroes[side]
  if (hero.hp <= 0) return reject('Your hero is respawning.')
  if (isHeroStunned(hero, state.tick)) return reject('Stunned.')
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
      hero.focus = target.type === 'hero' ? { type: 'hero' } : target.type === 'warden' ? { type: 'warden' } : { type: 'unit', id: target.unit.id }
      hero.destination = pointDistance(hero, target) > HERO[hero.kind].attack.range + EPSILON
        ? { x: target.x, z: target.z } : { x: hero.x, z: hero.z }
    } else {
      hero.destination = { x: command.x, z: command.z }
    }
    return ok
  }
  if (command.type === 'hero-flash') {
    if (!validPoint(command.x, command.z)) return reject('Target is outside the field.')
    if ((hero.flashAt ?? 0) > state.tick) return reject(`Flash is ready in ${Math.ceil(((hero.flashAt ?? 0) - state.tick) / TICK_RATE)}s.`)
    if (hero.pendingCast) return reject('Your hero is already casting.')
    const idle = pointDistance(hero.destination, hero) < .2
    const landing = clampDashTarget(hero, { x: command.x, z: command.z }, FLASH_RANGE)
    hero.x = landing.x
    hero.z = landing.z
    // A standing hero stays where it lands; a moving or chasing one carries on.
    if (idle) hero.destination = { ...landing }
    hero.flashAt = state.tick + FLASH_COOLDOWN_TICKS
    delete hero.recallUntil
    delete hero.castIntent
    emit(state, 'heroFlash', `${HERO[hero.kind].name} flashes`, side, landing.x, landing.z)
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
  if (spec.range === 0) {
    delete hero.castIntent
    hero.cooldowns[command.skill] = state.tick + cooldownTicks(hero, command.skill)
    hero.pendingCast = makePendingCast(state, hero, command.skill, hero.x, hero.z)
    if (spec.selfRoot) hero.destination = { x: hero.x, z: hero.z }
    return ok
  }
  if (spec.dash) {
    const landing = clampDashTarget(hero, { x, z }, spec.range)
    delete hero.castIntent
    hero.cooldowns[command.skill] = state.tick + cooldownTicks(hero, command.skill)
    hero.pendingCast = makePendingCast(state, hero, command.skill, landing.x, landing.z)
    return ok
  }
  if (pointDistance(hero, { x, z }) > spec.range + EPSILON) {
    hero.castIntent = { skill: command.skill, x, z }
    hero.destination = { x, z }
    return ok
  }
  delete hero.castIntent
  hero.cooldowns[command.skill] = state.tick + cooldownTicks(hero, command.skill)
  hero.pendingCast = makePendingCast(state, hero, command.skill, x, z)
  if (spec.selfRoot) hero.destination = { x: hero.x, z: hero.z }
  return ok
}

function moveHero(state: GameState, hero: Hero) {
  const haste = hero.hasteUntil !== undefined && hero.hasteUntil > state.tick ? HERO_HASTE_MULTIPLIER : 1
  const slow = isHeroSlowed(hero, state.tick) ? (hero.slowFactor ?? 1) : 1
  const step = HERO[hero.kind].speed * heroScale(hero).speed * haste * slow / TICK_RATE
  const dx = hero.destination.x - hero.x
  const dz = hero.destination.z - hero.z
  const distance = Math.hypot(dx, dz)
  if (distance <= EPSILON) return
  const ratio = distance <= step + EPSILON ? 1 : step / distance
  hero.x = clamp(hero.x + dx * ratio, -KEEP_X, KEEP_X)
  hero.z = clamp(hero.z + dz * ratio, -HERO_DEPTH, HERO_DEPTH)
}

type BasicTarget =
  | { type: 'warden'; gap: number }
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
  // Heroes only swing at the Warden on their own once their side has provoked it.
  if (wardenAlive(state.warden) && wardenProvokedBy(state.warden, hero.side)) {
    const gap = pointDistance(hero, wardenEdge(hero))
    if (gap <= attack.range + EPSILON) return { type: 'warden', gap }
  }

  const structures = enemyStructures(state, hero.side)
    .map(target => ({ ...target, gap: pointDistance(hero, { x: target.x, z: 0 }) }))
    .filter(target => target.gap <= attack.range + EPSILON)
    .sort((a, b) => a.gap - b.gap || (a.type === b.type ? 0 : a.type === 'turret' ? -1 : 1))
  return structures[0] ?? null
}

function basicDamage(state: GameState, hero: Hero, target: BasicTarget) {
  const attack = HERO[hero.kind].attack
  const empower = hero.empowerUntil !== undefined && hero.empowerUntil > state.tick ? 1 + (hero.empowerBonus ?? 0) : 1
  const scaled = attack.damage * heroScale(hero).attack * empower
  if (target.type === 'unit' || target.type === 'hero' || target.type === 'warden') return scaled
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
  clearHeroStatuses(hero)
  hero.nextAttack = state.tick + TICK_RATE
  emit(state, 'heroRespawn', `${HERO[hero.kind].name} returns to the field`, hero.side, spawn.x, spawn.z)
}

function expireHeroBuffs(state: GameState, hero: Hero) {
  if (hero.hasteUntil !== undefined && state.tick >= hero.hasteUntil) delete hero.hasteUntil
  if (hero.stunUntil !== undefined && state.tick >= hero.stunUntil) delete hero.stunUntil
  if (hero.slowUntil !== undefined && state.tick >= hero.slowUntil) {
    delete hero.slowUntil
    delete hero.slowFactor
  }
  if (hero.shieldUntil !== undefined && state.tick >= hero.shieldUntil) {
    delete hero.shield
    delete hero.shieldUntil
  }
  if (hero.guardUntil !== undefined && state.tick >= hero.guardUntil) {
    delete hero.guardUntil
    delete hero.guardFactor
  }
  if (hero.tauntUntil !== undefined && state.tick >= hero.tauntUntil) {
    delete hero.tauntUntil
    delete hero.tauntRadius
  }
  if (hero.empowerUntil !== undefined && state.tick >= hero.empowerUntil) {
    delete hero.empowerUntil
    delete hero.empowerBonus
  }
}

export function stepHeroes(state: GameState): void {
  if (state.winner !== null || !state.heroes) return
  for (const hero of state.heroes) {
    if (hero.hp <= 0 && hero.respawnAt > 0 && state.tick >= hero.respawnAt) respawnHero(state, hero)
    if (hero.hp > 0) expireHeroBuffs(state, hero)
    if (hero.points && state.tick - (hero.pointSince ?? state.tick) >= SKILL_POINT_AUTO_TICKS) {
      const skill = suggestedRank(hero)
      if (skill === null) { delete hero.points; delete hero.pointSince } else rankSkill(state, hero, skill)
    }
  }

  const resolving: Array<{ side: Side; hero: Hero; pending: HeroPendingCast }> = []
  for (const side of SIDES) {
    const hero = state.heroes[side]
    const pending = hero.pendingCast
    if (!pending || state.tick < pending.resolveAt) continue
    delete hero.pendingCast
    if (hero.hp <= 0) continue
    const spec = HERO[hero.kind].skills[pending.skill]
    if (spec.dash) {
      hero.x = pending.x
      hero.z = pending.z
      hero.destination = { x: pending.x, z: pending.z }
    }
    hero.strike = { x: pending.x, z: pending.z, tick: state.tick }
    resolving.push({ side, hero, pending })
  }
  const skillDamage: HeroDamageIntent[] = []
  const skillStatuses: PendingHeroStatus[] = []
  for (const { side, hero, pending } of resolving) {
    const spec = HERO[hero.kind].skills[pending.skill]
    emit(state, 'heroSkill', `${HERO[hero.kind].name} casts ${spec.name}`, side, pending.x, pending.z, pending.skill)
    castSkill(state, hero, pending, skillDamage, skillStatuses)
  }
  applyHeroDamage(state, skillDamage)
  applyPendingStatuses(state, skillStatuses)
  if (state.winner !== null) return

  stepHeroZones(state)
  if (state.winner !== null) return
  const wardenHits = stepWarden(state)
  if (wardenHits.length) {
    // Neutral damage: credited to the victim's own side, so a Warden kill pays no bounty.
    applyHeroDamage(state, wardenHits.map(hit => ({ target: { type: 'hero', hero: hit.hero }, amount: hit.amount, sourceSide: hit.hero.side, source: 'warden' })))
    if (state.winner !== null) return
  }

  for (const hero of state.heroes) {
    if (hero.hp <= 0 || isHeroStunned(hero, state.tick)) continue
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

  const activeMove = SIDES.map(side => {
    const hero = state.heroes![side]
    if (hero.hp <= 0 || hero.recallUntil !== undefined || isHeroStunned(hero, state.tick)) return null
    const rooted = Boolean(hero.pendingCast && HERO[hero.kind].skills[hero.pendingCast.skill].selfRoot)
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
    return { hero, rooted, attackRange, hasFocus: focused !== null }
  })
  for (const entry of activeMove) {
    if (entry && !entry.rooted) moveHero(state, entry.hero)
  }
  for (const entry of activeMove) {
    if (!entry) continue
    const { hero, attackRange, hasFocus } = entry
    if (hasFocus && hero.focus) {
      const focused = resolveFocusTarget(state, hero, visionFor(state, hero.side))
      if (focused && pointDistance(hero, focused) <= attackRange + EPSILON) {
        hero.destination = { x: hero.x, z: hero.z }
      }
    }
    if (hero.castIntent) {
      const intent = hero.castIntent
      const spec = HERO[hero.kind].skills[intent.skill]
      if (hero.pendingCast || hero.cooldowns[intent.skill] > state.tick) {
        delete hero.castIntent
      } else if (pointDistance(hero, intent) <= spec.range + EPSILON) {
        hero.cooldowns[intent.skill] = state.tick + cooldownTicks(hero, intent.skill)
        hero.pendingCast = makePendingCast(state, hero, intent.skill, intent.x, intent.z)
        hero.destination = { x: hero.x, z: hero.z }
        delete hero.castIntent
      }
    }
  }

  const damage: HeroDamageIntent[] = []
  for (const side of SIDES) {
    const hero = state.heroes[side]
    if (
      hero.hp <= 0
      || hero.recallUntil !== undefined
      || isHeroStunned(hero, state.tick)
      || hero.pendingCast
      || hero.nextAttack > state.tick
      || hero.strike?.tick === state.tick
    ) continue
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
            : focused.type === 'warden'
              ? { type: 'warden', gap }
              : { type: 'unit', unit: focused.unit, gap }
        }
      }
    } else {
      target = chooseBasicTarget(state, hero)
    }
    if (!target) continue
    const amount = quantize(basicDamage(state, hero, target))
    if (hero.empowerUntil !== undefined && hero.empowerUntil > state.tick) {
      delete hero.empowerUntil
      delete hero.empowerBonus
    }
    if (amount > 0) {
      if (target.type === 'unit') damage.push({ target: { type: 'unit', unit: target.unit }, amount, sourceSide: side })
      else if (target.type === 'hero') damage.push({ target: { type: 'hero', hero: target.hero }, amount, sourceSide: side, source: 'basic' })
      else if (target.type === 'warden') damage.push({ target: { type: 'warden' }, amount, sourceSide: side })
      else damage.push({ target, amount, sourceSide: side })
    }
    const struck = target.type === 'unit' ? target.unit : target.type === 'hero' ? target.hero : target.type === 'warden' ? WARDEN_POINT : { x: target.x, z: 0 }
    hero.strike = { x: struck.x, z: struck.z, tick: state.tick }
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
