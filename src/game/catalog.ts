import type { Ability, Composition, Doctrine, GameEventKind, GameState, HeroPoint, HeroSkill, Phase, Player, Side, Tier, TurretKind, TurretSlot, UnitKind, Upgrade } from './types.js'
import { inVision, visionFor } from './vision.js'

export const TICK_RATE = 10
export const WAVE_SECONDS = 15
export const WAVE_TICKS = WAVE_SECONDS * TICK_RATE
export const ENDGAME_WAVE_SECONDS = 10
export const ENDGAME_WAVE_TICKS = ENDGAME_WAVE_SECONDS * TICK_RATE
export const OVERTIME_SPEED_BOOST = .12
export const HOLD_UPKEEP = .10
export const REBUILD_HEALTH = .65
export const KEEP_X = 65
export const GATE_X = 51
export const MIDFIELD = 0
export const TURRET_X = [17, 34, 51] as const
export const TURRET_NAMES = ['Outer', 'Inner', 'Gate'] as const
export const FIRST_WAVE_AT = 8 * TICK_RATE
export const OVERTIME_MINUTE = 20
export const OVERTIME_AT = OVERTIME_MINUTE * 60 * TICK_RATE
export const SUDDEN_MINUTE = 25
export const SUDDEN_AT = SUDDEN_MINUTE * 60 * TICK_RATE
export const ENDGAME_BOMBARD_COOLDOWN = 35 * TICK_RATE
export const MAX_MINUTE = 30
export const MAX_TICKS = MAX_MINUTE * 60 * TICK_RATE
export const BASE_KEEP_HP = 6000
export const SIDES = [0, 1] as const
export const SLOTS = [0, 1, 2] as const
export const UNIT_KINDS = ['footman', 'archer', 'shieldbearer', 'cavalry', 'mage', 'healer', 'sapper', 'ram'] as const
export const TURRET_KINDS = ['arrow', 'mortar', 'frost'] as const
export const ABILITIES = ['rally', 'bombard', 'repair', 'recall'] as const
export const DOCTRINES = ['swarm', 'siege', 'fortress'] as const
export const UPGRADES = ['keep', 'mine', 'weapons', 'armor'] as const
export const PHASE_NAMES: Record<Phase, string> = { opening: 'Opening', mid: 'Midgame', late: 'Late game', overtime: 'Overtime', sudden: 'Sudden death' }
export const UNIT: Record<UnitKind, { name: string; role: string; slots: number; cost: number; tier: Tier; hp: number; damage: number; range: number; speed: number; interval: number }> = {
  footman: { name: 'Footman', role: 'Front line', slots: 1, cost: 14, tier: 1, hp: 104, damage: 18, range: 1.55, speed: 3.25, interval: 10 },
  archer: { name: 'Archer', role: 'Ranged', slots: 1, cost: 15, tier: 1, hp: 61, damage: 17, range: 8.2, speed: 3.0, interval: 12 },
  shieldbearer: { name: 'Shieldbearer', role: 'Draws turret fire', slots: 2, cost: 26, tier: 1, hp: 250, damage: 18, range: 1.5, speed: 2.55, interval: 13 },
  cavalry: { name: 'Cavalry', role: 'Flanks ranged units', slots: 2, cost: 30, tier: 2, hp: 142, damage: 28, range: 1.8, speed: 5.1, interval: 12 },
  mage: { name: 'Mage', role: 'Area damage', slots: 2, cost: 35, tier: 2, hp: 73, damage: 25, range: 7.2, speed: 2.8, interval: 17 },
  healer: { name: 'Healer', role: 'Restores allies', slots: 1, cost: 20, tier: 2, hp: 65, damage: 16, range: 6.7, speed: 2.85, interval: 12 },
  sapper: { name: 'Sapper', role: 'Breaks structures and shields', slots: 1, cost: 21, tier: 1, hp: 76, damage: 115, range: 1.85, speed: 3.7, interval: 10 },
  ram: { name: 'Siege Ram', role: 'Breaks towers', slots: 4, cost: 59, tier: 3, hp: 377, damage: 93, range: 2.1, speed: 2.05, interval: 17 },
}
export const TURRET: Record<TurretKind, { name: string; role: string; cost: number; hp: number; damage: number; range: number; minRange: number; interval: number }> = {
  arrow: { name: 'Arrow', role: 'Single target', cost: 165, hp: 1365, damage: 22, range: 10.5, minRange: 0, interval: 12 },
  mortar: { name: 'Mortar', role: 'Area damage', cost: 195, hp: 1339, damage: 30, range: 12, minRange: 3.6, interval: 20 },
  frost: { name: 'Frost', role: 'Slows the advance', cost: 190, hp: 1404, damage: 14, range: 10.5, minRange: 0, interval: 13 },
}
export const DOCTRINE: Record<Doctrine, { name: string; role: string; cost: number }> = {
  swarm: { name: 'Swarm', role: 'Footmen and archers cost 20% less', cost: 135 },
  siege: { name: 'Siege', role: 'Sappers cost 25% less and deal 20% more structure damage; rams deploy every 60 seconds', cost: 135 },
  fortress: { name: 'Fortress', role: 'Turrets gain 30% HP and rebuild sooner', cost: 135 },
}
export const ABILITY: Record<Ability, { name: string; role: string; cooldown: number }> = {
  rally: { name: 'Rally', role: 'Lead wave gains 30% speed for 10 seconds', cooldown: 75 * TICK_RATE },
  bombard: { name: 'Bombard', role: 'Strike enemy troops and structures after 2 seconds', cooldown: 95 * TICK_RATE },
  repair: { name: 'Repair', role: 'Restore a turret over 8 seconds', cooldown: 85 * TICK_RATE },
  recall: { name: 'Recall', role: 'Pull held formations back to your gate', cooldown: 65 * TICK_RATE },
}
export const UPGRADE: Record<Upgrade, { name: string; costs: number[] }> = {
  keep: { name: 'Keep', costs: [340, 660] },
  mine: { name: 'Mine', costs: [145, 225, 320] },
  weapons: { name: 'Weapons', costs: [170, 260, 360] },
  armor: { name: 'Armor', costs: [170, 260, 360] },
}
export const otherSide = (side: Side): Side => side === 0 ? 1 : 0
export const direction = (side: Side) => side === 0 ? 1 : -1
export const isEndgame = (phase: Phase) => phase === 'overtime' || phase === 'sudden'
export const waveTicks = (phase: Phase) => isEndgame(phase) ? ENDGAME_WAVE_TICKS : WAVE_TICKS
export const waveSlots = (keep: Tier) => 3 + keep * 3
export function unitCost(kind: UnitKind, doctrine: Doctrine | null, phase: Phase = 'opening') {
  const base = doctrine === 'siege' && kind === 'sapper'
    ? Math.round(UNIT[kind].cost * .75)
    : doctrine === 'swarm' && (kind === 'archer' || kind === 'footman') ? Math.round(UNIT[kind].cost * .8) : UNIT[kind].cost
  return Math.round(base * waveTicks(phase) / WAVE_TICKS)
}
export const compositionSlots = (composition: Composition) => UNIT_KINDS.reduce((total, kind) => total + (composition[kind] ?? 0) * UNIT[kind].slots, 0)
export const compositionCost = (composition: Composition, doctrine: Doctrine | null, phase: Phase = 'opening') =>
  UNIT_KINDS.reduce((total, kind) => total + (composition[kind] ?? 0) * unitCost(kind, doctrine, phase), 0)
export const turretMaxHp = (kind: TurretKind, tier: Tier, doctrine: Doctrine | null) => Math.round(TURRET[kind].hp * (1 + (tier - 1) * .23) * (doctrine === 'fortress' ? 1.3 : 1))
export const turretRange = (kind: TurretKind, tier: Tier) => TURRET[kind].range + (tier - 1) * .75
export const rebuildTicks = (doctrine: Doctrine | null) => (doctrine === 'fortress' ? 30 : 45) * TICK_RATE
export const rebuildCost = (kind: TurretKind, tier: Tier) => Math.ceil(TURRET[kind].cost * (1 + (tier - 1) * .35) * .6)
export const turretUpgradeCost = (kind: TurretKind, tier: Tier) => Math.ceil(TURRET[kind].cost * (.85 + (tier - 1) * .35))
export const TURRET_KILL_REWARD = .5
export const turretInvestedCost = (kind: TurretKind, tier: Tier) => {
  let total = TURRET[kind].cost
  for (let level: number = 1; level < tier; level++) total += turretUpgradeCost(kind, level as Tier)
  return total
}
export const swapCost = (kind: TurretKind) => Math.ceil(TURRET[kind].cost * .6)
export const baseIncome = (mine: number) => 9 + [0, 2, 4, 7][mine]
export const incomeAfterUpkeep = (mine: number, held: number) => baseIncome(mine) * Math.max(0, 1 - HOLD_UPKEEP * held)
export const upgradeCost = (player: Pick<Player, Upgrade>, kind: Upgrade) => UPGRADE[kind].costs[kind === 'keep' ? player.keep - 1 : player[kind]] as number | undefined
export const ramCooldownTicks = (doctrine: Doctrine | null) => (doctrine === 'siege' ? 60 : 90) * TICK_RATE
export const ramWaveInterval = (doctrine: Doctrine | null, phase: Phase = 'opening') => Math.ceil(ramCooldownTicks(doctrine) / waveTicks(phase))
export const isRamReady = (player: Pick<Player, 'lastRamAt' | 'doctrine'>, tick: number) =>
  player.lastRamAt === null || tick - player.lastRamAt >= ramCooldownTicks(player.doctrine)
export const structuresMultiplier = (tick: number) => tick >= OVERTIME_AT ? 1 + .35 * (1 + Math.floor((tick - OVERTIME_AT) / (60 * TICK_RATE))) : 1
export const STRUCTURE_DAMAGE_START = .36
export const STRUCTURE_DAMAGE_END = 1.12
export const STRUCTURE_RAMP_START = 6 * 60 * TICK_RATE
export const STRUCTURE_RAMP_END = 12 * 60 * TICK_RATE
export const unitStructureDamage = (tick: number) => tick <= STRUCTURE_RAMP_START
  ? STRUCTURE_DAMAGE_START
  : tick >= STRUCTURE_RAMP_END
    ? STRUCTURE_DAMAGE_END
    : STRUCTURE_DAMAGE_START + (STRUCTURE_DAMAGE_END - STRUCTURE_DAMAGE_START)
      * (tick - STRUCTURE_RAMP_START) / (STRUCTURE_RAMP_END - STRUCTURE_RAMP_START)
// Keeps always take some damage so early hits read as progress, but stay hard to kill before ~10 min.
export const KEEP_VULNERABILITY_FLOOR = .08
export const KEEP_VULNERABILITY_START = .25
export const KEEP_VULNERABILITY_RAMP_START = 8 * 60 * TICK_RATE
export const KEEP_VULNERABILITY_PLATEAU = 10 * 60 * TICK_RATE
export const KEEP_VULNERABILITY_RAMP_END = 15 * 60 * TICK_RATE
export const keepVulnerability = (tick: number) => tick >= SUDDEN_AT
  ? 2.5 + .25 * Math.floor((tick - SUDDEN_AT) / ENDGAME_WAVE_TICKS)
  : tick <= KEEP_VULNERABILITY_RAMP_START
    ? KEEP_VULNERABILITY_FLOOR
    : tick <= KEEP_VULNERABILITY_PLATEAU
      ? KEEP_VULNERABILITY_FLOOR + (KEEP_VULNERABILITY_START - KEEP_VULNERABILITY_FLOOR) * (tick - KEEP_VULNERABILITY_RAMP_START) / (KEEP_VULNERABILITY_PLATEAU - KEEP_VULNERABILITY_RAMP_START)
      : Math.min(1, KEEP_VULNERABILITY_START + (1 - KEEP_VULNERABILITY_START)
        * (tick - KEEP_VULNERABILITY_PLATEAU) / (KEEP_VULNERABILITY_RAMP_END - KEEP_VULNERABILITY_PLATEAU))
export const getPhase = (tick: number): Phase => tick >= SUDDEN_AT ? 'sudden' : tick >= OVERTIME_AT ? 'overtime'
  : tick >= 12 * 60 * TICK_RATE ? 'late' : tick >= 4 * 60 * TICK_RATE ? 'mid' : 'opening'
export function emit(state: GameState, kind: GameEventKind, text: string, side?: Side, x?: number, z?: number, skill?: HeroSkill) {
  let witnesses = side === undefined ? 0 : 1 << side
  if (kind === 'victory' || kind === 'phase' || kind === 'warden') witnesses = 3
  else if (x !== undefined && kind !== 'orders' && kind !== 'starved' && kind !== 'wave' && kind !== 'release' && kind !== 'heroRecall' && kind !== 'heroLevel') {
    for (const viewer of SIDES) {
      if (witnesses & (1 << viewer)) continue
      const vision = visionFor(state, viewer)
      const caster = kind === 'heroSkill' && side !== undefined ? state.heroes?.[side] : null
      if (inVision(vision, x, z) && (!caster || inVision(vision, caster.x, caster.z))) witnesses |= 1 << viewer
    }
  }
  const visibleIds: [number, number] = [0, 0]
  for (const viewer of SIDES) if (witnesses & (1 << viewer)) visibleIds[viewer] = state.nextVisibleEventId[viewer]++
  state.events.push({ id: state.nextId++, tick: state.tick, kind, text, side, ...(skill !== undefined ? { skill } : {}), x, z, visibleIds })
  if (state.events.length > 84) {
    state.events = state.events.filter(event => SIDES.some(viewer => {
      const id = event.visibleIds?.[viewer] ?? 0
      return id > 0 && id >= state.nextVisibleEventId[viewer] - 42
    }))
  }
}
export function turretSafe(units: readonly { side: Side; x: number }[], side: Side, slot: TurretSlot, kind: TurretKind, tier: Tier, enemyHero?: HeroPoint | null) {
  const x = -direction(side) * TURRET_X[slot]
  const range = turretRange(kind, tier)
  return (!enemyHero || Math.hypot(enemyHero.x - x, enemyHero.z) > range)
    && !units.some(unit => unit.side !== side && Math.abs(unit.x - x) <= range)
}
