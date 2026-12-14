import { otherSide } from './catalog.js'
import type { Difficulty } from './difficulty.js'
import { HERO, isHeroShielded, isHeroSlowed, isHeroStunned, isHeroTaunting, lineDirection } from './heroes.js'
import type { Command, GameState, GeneralReply, Hero, HeroKind, HeroPendingCast, HeroPoint, HeroSkill, Keep, Pair, Personality, Player, Side, Strike, Turret, Unit } from './types.js'
import { inVision, visionFor, type Vision } from './vision.js'
import { WARDEN_POINT, wardenAlive, wardenView, type WardenView } from './warden.js'

export type PublicPlayer = Partial<Pick<Player, 'keep' | 'doctrine' | 'stats' | 'blessingUntil'>>
export interface HeroWindupView extends HeroPoint {
  skill: HeroSkill
  originX?: number
  originZ?: number
  resolveAt: number
  shape: 'circle' | 'line'
  radius?: number
  length?: number
  width?: number
}
export interface HeroView extends Omit<Hero, 'pendingCast' | 'focus' | 'hurtLog'> {
  focusPoint?: HeroPoint
  recalling?: boolean
  windup?: HeroWindupView
  stunned?: boolean
  slowed?: boolean
  shielded?: boolean
  taunting?: boolean
}
export interface MatchView extends Omit<GameState, 'players' | 'nextId' | 'nextVisibleEventId' | 'heroes' | 'keeps' | 'turrets' | 'warden'> {
  warden?: WardenView | null
  side: Side
  own: Player
  players: Pair<PublicPlayer>
  keeps: Pair<Keep & { visible: boolean }>
  turrets: Pair<[Turret & { visible: boolean }, Turret & { visible: boolean }, Turret & { visible: boolean }]>
  heroes: Pair<HeroView | null> | null
  visibility: Vision
}
export interface LobbyOptions { heroes?: boolean; hero?: HeroKind }
export type ClientMessage =
  | ({ type: 'create' | 'quick' } & LobbyOptions)
  | { type: 'leave' }
  | ({ type: 'solo'; difficulty: Difficulty } & LobbyOptions)
  | { type: 'join'; room: string; hero?: HeroKind }
  | { type: 'resume'; room: string; token: string }
  | { type: 'command'; command: Command }
  | { type: 'general'; text: string; personality: Personality }
  | { type: 'scout' }
  | { type: 'ping' }
  // Solo matches only: the player's own tutorial or a hidden tab holds the server clock.
  | { type: 'pause'; paused: boolean }
export type ServerMessage =
  | { type: 'hello'; generalEnabled: boolean; transcriptionEnabled?: boolean }
  | { type: 'seat'; room: string; token: string; side: Side; heroes?: boolean }
  | { type: 'status'; status: 'waiting' | 'queued' | 'active' | 'opponent-away' | 'left' | 'lost'; message?: string }
  | { type: 'state'; view: MatchView }
  | { type: 'general'; reply: GeneralReply }
  | { type: 'rival'; message: string }
  | { type: 'error'; message: string; source?: 'general' | 'command' | 'lobby' }
  | { type: 'pong' }

// Assign stable render identities only on first sight, so gaps cannot reveal unseen deployments.
const identities = new WeakMap<GameState, Pair<Map<number, number>>>()

/** `reveal` lifts the fog, for the title screen's spectated battle; matches never pass it. */
export function matchView(state: GameState, side: Side, options: { reveal?: boolean } = {}): MatchView {
  let maps = identities.get(state)
  if (!maps) {
    maps = [new Map(), new Map()]
    identities.set(state, maps)
  }
  const seen = maps[side]
  const publicId = (id: number) => {
    let assigned = seen.get(id)
    if (assigned === undefined) {
      assigned = seen.size + 1
      seen.set(id, assigned)
    }
    return assigned
  }
  const visibility = visionFor(state, side)
  const ended = state.winner !== null
  const sees = (x: number, z?: number) => ended || options.reveal === true || inVision(visibility, x, z)
  const safeStrike = (strike: Strike | undefined) => strike && sees(strike.x, strike.z) ? strike : undefined
  const keep = (id: Side) => {
    const structure = state.keeps[id]
    if (side === id || sees(structure.x)) return { ...structure, visible: true }
    return { x: structure.x, hp: 0, maxHp: 1, visible: false }
  }
  const turrets = (id: Side): MatchView['turrets'][number] => state.turrets[id].map(turret => {
    if (side === id || sees(turret.x)) return {
      ...turret, nextAttack: side === id ? turret.nextAttack : 0,
      destroyedAt: side === id || turret.hp > 0 ? turret.destroyedAt : 0,
      swap: side === id ? turret.swap : null, strike: safeStrike(turret.strike), visible: true,
    }
    const { slot, x } = turret
    return { side: id, slot, x, kind: 'arrow', tier: 1, hp: 0, maxHp: 1, nextAttack: 0, destroyedAt: null, swap: null, visible: false }
  }) as MatchView['turrets'][number]
  const focusPoint = (unit: Hero): HeroPoint | undefined => {
    if (!unit.focus) return undefined
    if (unit.focus.type === 'hero') {
      const target = state.heroes?.[otherSide(unit.side)]
      return target && target.hp > 0 && sees(target.x, target.z) ? { x: target.x, z: target.z } : undefined
    }
    if (unit.focus.type === 'warden') return wardenAlive(state.warden) ? { ...WARDEN_POINT } : undefined
    const id = unit.focus.id
    const target = state.units.find(item => item.id === id && item.side !== unit.side && item.hp > 0)
    return target && sees(target.x, target.z) ? { x: target.x, z: target.z } : undefined
  }
  const buildWindup = (unit: Hero, own: boolean): HeroWindupView | undefined => {
    const pending: HeroPendingCast | undefined = unit.pendingCast
    if (!pending) return undefined
    const spec = HERO[unit.kind].skills[pending.skill]
    if (spec.dash || !(spec.windup && spec.windup > 0)) return undefined
    const shape = spec.shape ?? 'circle'
    if (!own) {
      if (shape === 'line') {
        const length = spec.length ?? spec.range
        const { ux, uz } = lineDirection({ x: pending.originX, z: pending.originZ }, pending, unit.side)
        const steps = Math.max(1, Math.ceil(length))
        let visible = false
        for (let i = 0; i <= steps; i++) {
          const d = (length * i) / steps
          if (sees(pending.originX + ux * d, pending.originZ + uz * d)) {
            visible = true
            break
          }
        }
        if (!visible) return undefined
      } else if (!sees(pending.x, pending.z)) {
        return undefined
      }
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
  const hero = (id: Side): HeroView | null => {
    const unit = state.heroes?.[id]
    if (!unit) return null
    const recalling = unit.recallUntil !== undefined && unit.recallUntil > state.tick
    const stunned = isHeroStunned(unit, state.tick)
    const slowed = isHeroSlowed(unit, state.tick)
    const shielded = isHeroShielded(unit, state.tick)
    const taunting = isHeroTaunting(unit, state.tick)
    if (id === side) {
      const { pendingCast: _pendingCast, focus: _focus, hurtLog: _hurtLog, ...ownHero } = unit
      const fp = focusPoint(unit)
      const windup = buildWindup(unit, true)
      return {
        ...ownHero,
        strike: safeStrike(unit.strike),
        ...(fp ? { focusPoint: fp } : {}),
        ...(recalling ? { recalling: true } : {}),
        ...(windup ? { windup } : {}),
        ...(stunned ? { stunned: true } : {}),
        ...(slowed ? { slowed: true } : {}),
        ...(shielded ? { shielded: true } : {}),
        ...(taunting ? { taunting: true } : {}),
      }
    }
    if (!sees(unit.x, unit.z)) return null
    if (unit.hp <= 0 && !state.events.some(event => event.kind === 'heroDown' && event.side === id
      && state.tick - event.tick <= 15 && Boolean(event.visibleIds?.[side]))) return null
    const windup = buildWindup(unit, false)
    return {
      x: unit.x, z: unit.z, side: id, kind: unit.kind, level: unit.level, xp: 0, hp: unit.hp, maxHp: unit.maxHp,
      destination: { x: unit.x, z: unit.z }, moveSequence: 0, cooldowns: [0, 0, 0, 0] as Hero['cooldowns'],
      nextAttack: 0, respawnAt: 0, lastHurtAt: 0, strike: safeStrike(unit.strike),
      ...(unit.gear ? { gear: { ...unit.gear } } : {}),
      ...(unit.streak ? { streak: unit.streak } : {}),
      ...(recalling ? { recalling: true } : {}),
      ...(windup ? { windup } : {}),
      ...(stunned ? { stunned: true } : {}),
      ...(slowed ? { slowed: true } : {}),
      ...(shielded ? { shielded: true } : {}),
      ...(taunting ? { taunting: true } : {}),
    }
  }
  // The Warden's bolt and anger would give away a rival hero standing in fog.
  const fogWarden = (view: WardenView | null) => {
    if (!view) return view
    if (view.strike && !sees(view.strike.x, view.strike.z)) delete view.strike
    const rival = state.heroes?.[otherSide(side)]
    const rivalSeen = Boolean(rival && rival.hp > 0 && sees(rival.x, rival.z))
    if (view.provoked !== undefined) view.provoked &= (1 << side) | (rivalSeen ? 1 << otherSide(side) : 0)
    return view
  }
  const publicPlayer = (id: Side): PublicPlayer => {
    const { keep, doctrine, stats, blessingUntil } = state.players[id]
    // A claimed blessing is announced to both sides, so its timer is public.
    const blessing = blessingUntil !== undefined && blessingUntil > state.tick ? { blessingUntil } : {}
    if (side === id || ended) return { keep, doctrine, stats, ...blessing }
    return sees(state.keeps[id].x) ? { keep, ...blessing } : blessing
  }
  return {
    tick: state.tick, nextWaveAt: state.nextWaveAt, wave: state.wave, phase: state.phase, winner: state.winner, endReason: state.endReason,
    side,
    own: state.players[side],
    players: [publicPlayer(0), publicPlayer(1)],
    keeps: [keep(0), keep(1)], turrets: [turrets(0), turrets(1)],
    heroes: state.heroes ? [hero(0), hero(1)] : null,
    ...(state.warden ? { warden: fogWarden(wardenView(state.warden, visibility, ended || options.reveal === true)) } : {}),
    heroZones: state.heroZones
      .filter(zone => zone.side === side || sees(zone.x, zone.z))
      .map(zone => ({ ...zone, id: publicId(zone.id) })),
    visibility,
    units: state.units.filter(unit => unit.side === side || sees(unit.x, unit.z)).map(unit => {
      const view = {
        ...unit, id: publicId(unit.id), nextAttack: unit.side === side ? unit.nextAttack : 0, strike: safeStrike(unit.strike),
      }
      if (unit.side !== side) delete (view as Partial<Unit>).wave
      return view
    }),
    effects: state.effects.filter(effect => effect.side === side || sees(effect.x ?? state.turrets[effect.side][effect.slot ?? 0].x)),
    events: state.events.flatMap(({ visibleIds, ...event }) => {
      const id = visibleIds?.[side]
      if (!id || id < state.nextVisibleEventId[side] - 42) return []
      const text = event.kind === 'upgrade' && event.side !== side ? event.text.replace(/ refitting to .*$/, ' refitting') : event.text
      return [{ ...event, id, text }]
    }),
  }
}
