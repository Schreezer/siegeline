import type { Difficulty } from './difficulty.js'
import type { Command, GameState, GeneralReply, Hero, HeroKind, Keep, Pair, Personality, Player, Side, Strike, Turret } from './types.js'
import { inVision, visionFor, type Vision } from './vision.js'

export type PublicPlayer = Partial<Pick<Player, 'keep' | 'doctrine' | 'stats'>>
export interface MatchView extends Omit<GameState, 'players' | 'nextId' | 'nextVisibleEventId' | 'heroes' | 'keeps' | 'turrets'> {
  side: Side
  own: Player
  players: Pair<PublicPlayer>
  keeps: Pair<Keep & { visible: boolean }>
  turrets: Pair<[Turret & { visible: boolean }, Turret & { visible: boolean }, Turret & { visible: boolean }]>
  heroes: Pair<Hero | null> | null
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
export type ServerMessage =
  | { type: 'hello'; generalEnabled: boolean; transcriptionEnabled?: boolean }
  | { type: 'seat'; room: string; token: string; side: Side; heroes?: boolean }
  | { type: 'status'; status: 'waiting' | 'queued' | 'active' | 'opponent-away' | 'left'; message?: string }
  | { type: 'state'; view: MatchView }
  | { type: 'general'; reply: GeneralReply }
  | { type: 'rival'; message: string }
  | { type: 'error'; message: string; source?: 'general' | 'command' | 'lobby' }

// Assign stable render identities only on first sight, so gaps cannot reveal unseen deployments.
const identities = new WeakMap<GameState, Pair<Map<number, number>>>()

export function matchView(state: GameState, side: Side): MatchView {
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
  const sees = (x: number, z?: number) => ended || inVision(visibility, x, z)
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
  const hero = (id: Side) => {
    const unit = state.heroes?.[id]
    if (!unit) return null
    if (id === side) {
      const { pendingCast: _pendingCast, ...ownHero } = unit
      return { ...ownHero, strike: safeStrike(unit.strike) }
    }
    if (!sees(unit.x, unit.z)) return null
    if (unit.hp <= 0 && !state.events.some(event => event.kind === 'heroDown' && event.side === id
      && state.tick - event.tick <= 15 && Boolean(event.visibleIds?.[side]))) return null
    return {
      x: unit.x, z: unit.z, side: id, kind: unit.kind, hp: unit.hp, maxHp: unit.maxHp,
      destination: { x: unit.x, z: unit.z }, moveSequence: 0, cooldowns: [0, 0, 0, 0] as Hero['cooldowns'],
      nextAttack: 0, respawnAt: 0, strike: safeStrike(unit.strike),
    }
  }
  const publicPlayer = (id: Side): PublicPlayer => {
    const { keep, doctrine, stats } = state.players[id]
    if (side === id || ended) return { keep, doctrine, stats }
    return sees(state.keeps[id].x) ? { keep } : {}
  }
  return {
    tick: state.tick, nextWaveAt: state.nextWaveAt, wave: state.wave, phase: state.phase, winner: state.winner, endReason: state.endReason,
    side,
    own: state.players[side],
    players: [publicPlayer(0), publicPlayer(1)],
    keeps: [keep(0), keep(1)], turrets: [turrets(0), turrets(1)],
    heroes: state.heroes ? [hero(0), hero(1)] : null,
    visibility,
    units: state.units.filter(unit => unit.side === side || sees(unit.x, unit.z)).map(unit => ({
      ...unit, id: publicId(unit.id), nextAttack: unit.side === side ? unit.nextAttack : 0, strike: safeStrike(unit.strike),
    })),
    effects: state.effects.filter(effect => effect.side === side || sees(effect.x ?? state.turrets[effect.side][effect.slot ?? 0].x)),
    events: state.events.flatMap(({ visibleIds, ...event }) => {
      const id = visibleIds?.[side]
      return id && id >= state.nextVisibleEventId[side] - 42 ? [{ ...event, id }] : []
    }),
  }
}
