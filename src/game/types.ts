export type Side = 0 | 1
export type Pair<T> = [T, T]
export type UnitKind = 'footman' | 'archer' | 'shieldbearer' | 'cavalry' | 'mage' | 'healer' | 'sapper' | 'ram'
export type TurretKind = 'arrow' | 'mortar' | 'frost'
export type TurretSlot = 0 | 1 | 2 // Outer, Inner, Gate
export type Tier = 1 | 2 | 3
export type Doctrine = 'swarm' | 'siege' | 'fortress'
export type Upgrade = 'keep' | 'mine' | 'weapons' | 'armor'
export type Ability = 'rally' | 'bombard' | 'repair' | 'recall'
export type Personality = 'cautious' | 'aggressive' | 'economist'
export type Phase = 'opening' | 'mid' | 'late' | 'overtime' | 'sudden'
export type MatchEnd = 'keep' | 'tiebreak' | 'forfeit' | 'interrupted'
export const HERO_KINDS = ['vanguard', 'ranger', 'arcanist', 'engineer'] as const
export type HeroKind = typeof HERO_KINDS[number]
export const HERO_GEAR = ['blade', 'plate', 'boots', 'sigil'] as const
export type HeroGear = typeof HERO_GEAR[number]
export type HeroGearRanks = Partial<Record<HeroGear, number>>
export type HeroSkill = 0 | 1 | 2 | 3
export interface HeroPoint { x: number; z: number }
export type HeroFocus = { type: 'hero' } | { type: 'unit'; id: number } | { type: 'warden' }
export interface HeroPendingCast extends HeroPoint {
  skill: HeroSkill
  originX: number
  originZ: number
  resolveAt: number
}
export interface HeroZone extends HeroPoint {
  id: number
  side: Side
  kind: HeroKind
  skill: HeroSkill
  radius: number
  until: number
  nextPulseAt: number
  unitDamage?: number
  heroDamage?: number
  slowUnits?: boolean
  heroSlow?: { factor: number }
  rootOnEnter?: number
  rooted?: boolean
  vision?: number
  sentry?: boolean
}
export interface Hero extends HeroPoint {
  side: Side
  kind: HeroKind
  level: number
  xp: number
  hp: number
  maxHp: number
  destination: HeroPoint
  moveSequence: number
  respawnAt: number
  cooldowns: [number, number, number, number]
  pendingCast?: HeroPendingCast
  castIntent?: HeroPoint & { skill: HeroSkill }
  focus?: HeroFocus
  lastHurtAt: number
  recallUntil?: number
  hasteUntil?: number
  stunUntil?: number
  slowUntil?: number
  slowFactor?: number
  shield?: number
  shieldUntil?: number
  guardUntil?: number
  guardFactor?: number
  tauntUntil?: number
  tauntRadius?: number
  empowerUntil?: number
  empowerBonus?: number
  nextAttack: number
  strike?: Strike
  /** Gear ranks bought at the gate, 0-3 each. */
  gear?: HeroGearRanks
  /** Hero kills since this hero last died. */
  streak?: number
  /** Q, W and E ranks, 1-4 (missing means all 1). R ranks itself with level. */
  ranks?: [number, number, number]
  /** Tick Flash is ready again (0 or missing: ready). */
  flashAt?: number
  /** Unspent skill points, and the tick the oldest one arrived. */
  points?: number
  pointSince?: number
  /** Recent damage taken by source, for the death recap (last ~10s). */
  hurtLog?: HurtEntry[]
  /** What brought the hero down, biggest first; kept until the next death. */
  deathRecap?: HurtEntry[]
}
/** source: 'basic' | 'skill:N' | 'unit:kind' | 'turret:kind' | 'bombard' | 'warden'. */
export interface HurtEntry { source: string; amount: number; tick: number }
export type Composition = Partial<Record<UnitKind, number>>
export type Purchase =
  | { kind: 'upgrade'; upgrade: Upgrade }
  | { kind: 'doctrine'; doctrine: Doctrine }
  | { kind: 'turret-upgrade'; slot: TurretSlot }
  | { kind: 'rebuild'; slot: TurretSlot }
  | { kind: 'swap'; slot: TurretSlot; turret: TurretKind }
export type Condition = { unit: UnitKind; atLeast: number; composition: Composition }
export interface StandingOrders {
  composition?: Composition
  posture?: 'march' | 'hold'
  releaseAt?: number // Release when this many held formations have reached midfield
  buyQueue?: Purchase[]
  conditions?: Condition[]
  rebuild?: TurretSlot[]
}
export type OrderClear = 'composition' | 'posture' | 'releaseAt' | 'buyQueue' | 'conditions' | 'rebuild'
export type Command =
  | { type: 'composition'; composition: Composition }
  | { type: 'posture'; posture: 'march' | 'hold' }
  | { type: 'release' }
  | { type: 'purchase'; purchase: Purchase }
  | { type: 'ability'; ability: Ability; x?: number; slot?: TurretSlot }
  | { type: 'orders'; orders: StandingOrders; clear?: OrderClear[] }
  | { type: 'undo' }
  | { type: 'hero-move'; x: number; z: number; sequence: number }
  | { type: 'hero-stop'; sequence: number }
  | { type: 'hero-attack'; x: number; z: number; sequence: number }
  | { type: 'hero-skill'; skill: HeroSkill; x: number; z: number }
  | { type: 'hero-recall' }
  | { type: 'hero-gear'; gear: HeroGear }
  | { type: 'hero-rank'; skill: 0 | 1 | 2 }
  | { type: 'hero-flash'; x: number; z: number }
export type CommandResult = { ok: true } | { ok: false; reason: string }

export interface Strike { x: number; z: number; tick: number }

export interface Unit {
  id: number
  side: Side
  kind: UnitKind
  wave: number
  x: number
  z: number
  hp: number
  maxHp: number
  nextAttack: number
  strike?: Strike
  slowUntil: number
  // hold = march to midfield and stop, recalled = walk to own gate and await release.
  stance: 'march' | 'hold' | 'recalled'
}
export interface Keep {
  x: number
  hp: number
  maxHp: number
}
export interface Turret {
  side: Side
  slot: TurretSlot
  kind: TurretKind
  tier: Tier
  x: number
  hp: number
  maxHp: number
  nextAttack: number
  strike?: Strike
  destroyedAt: number | null
  swap: { kind: TurretKind; readyAt: number } | null
}
export interface Warden {
  hp: number
  maxHp: number
  /** Tick it wakes again; 0 while it stands. */
  respawnAt: number
  nextAttack: number
  /** Bit per side that has hit it since it last reset. */
  provoked: number
  aggro?: Side
  quietSince: number
  strike?: Strike
  claims: Pair<number>
}
export interface Player {
  gold: number
  /** Tick the Warden's Blessing ends. */
  blessingUntil?: number
  keep: Tier
  mine: number
  weapons: number
  armor: number
  doctrine: Doctrine | null
  composition: Composition
  posture: 'march' | 'hold'
  lastRamAt: number | null
  rallyUntil: number
  rallyWave: number | null
  cooldowns: Record<Ability, number> // absolute tick
  orders: StandingOrders
  // A patch of the fields the queued orders change, applied onto `orders` at the next deployment.
  pendingOrders: StandingOrders | null
  pendingClear?: OrderClear[]
  // Prior orders and manual settings saved so undo works across the wave boundary.
  undoOrders: OrderUndo | null
  undoStack: OrderUndo[]
  stats: { kills: number; turretKills: number; spawned: number }
}
export interface OrderUndo {
  orders: StandingOrders
  pendingOrders: StandingOrders | null
  pendingClear?: OrderClear[]
  composition: Composition
  posture: Player['posture']
}
export type GameEventKind = 'wave' | 'release' | 'turretDown' | 'rebuild' | 'upgrade' | 'ability' | 'impact' | 'phase' | 'victory' | 'starved' | 'orders' | 'heroSkill' | 'heroDown' | 'heroRespawn' | 'heroRecall' | 'heroLevel' | 'heroGear' | 'warden' | 'heroFlash'
export interface GameEvent {
  id: number
  tick: number
  kind: GameEventKind
  side?: Side
  skill?: HeroSkill
  x?: number
  z?: number
  visibleIds?: Pair<number>
  text: string
  /** heroDown: the killer's streak after this kill, and any shutdown gold paid. */
  streak?: number
  shutdown?: number
}
export interface PendingAbility {
  side: Side
  ability: 'bombard' | 'repair'
  until: number
  x?: number
  slot?: TurretSlot
}
export interface GameState {
  tick: number
  nextWaveAt: number
  wave: number
  phase: Phase
  winner: Side | 'draw' | null
  endReason: MatchEnd | null
  players: Pair<Player>
  keeps: Pair<Keep>
  turrets: Pair<[Turret, Turret, Turret]>
  heroes: Pair<Hero> | null
  heroZones: HeroZone[]
  /** The neutral objective; hero matches only. */
  warden?: Warden | null
  units: Unit[]
  events: GameEvent[]
  effects: PendingAbility[]
  nextId: number
  nextVisibleEventId: Pair<number>
}
export interface GeneralReply {
  message: string
  orders?: StandingOrders
  clear?: OrderClear[]
}
