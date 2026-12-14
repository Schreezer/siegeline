import { SIDES, TICK_RATE, emit } from './catalog.js'
import { grantHeroXp } from './heroes.js'
import type { GameState, Hero, HeroPoint, Side, Warden } from './types.js'
import { inVision, type Vision } from './vision.js'

/**
 * The Warden: a neutral crystal guardian beside the middle of the lane, in hero matches only.
 * It wakes at 3:00, ignores everyone until a hero hits it, then fires at whoever provoked it.
 * The side whose damage finishes it earns the Warden's Blessing for its army.
 */
export const WARDEN_X = 0
export const WARDEN_Z = -9
export const WARDEN_POINT: HeroPoint = { x: WARDEN_X, z: WARDEN_Z }
/** Hit radius for focus clicks and skill areas. */
export const WARDEN_RADIUS = 1.5
export const WARDEN_FIRST_AT = 3 * 60 * TICK_RATE
export const WARDEN_RESPAWN_TICKS = 150 * TICK_RATE
/** It fires at any provoking hero this close; the longest basic attack (Ranger, 9.2 to the edge) stays inside it. */
export const WARDEN_RANGE = 12
const WARDEN_LEASH = WARDEN_RANGE
const WARDEN_RESET_TICKS = 3 * TICK_RATE
const WARDEN_RESET_HEAL_PER_SEC = .12
const WARDEN_ATTACK_TICKS = Math.round(1.6 * TICK_RATE)
export const WARDEN_BLESSING_TICKS = 90 * TICK_RATE
/** Army damage bonus while blessed (units and their structure damage). */
export const WARDEN_BLESSING_DAMAGE = .2
export const WARDEN_GOLD = 60
export const WARDEN_XP = 150
const EPSILON = .0001

const quantize = (value: number) => Math.sign(value) * Math.round(Math.abs(value) * 100) / 100
const distance = (a: HeroPoint, b: HeroPoint) => Math.hypot(a.x - b.x, a.z - b.z)

export function wardenMaxHp(tick: number) {
  return Math.round(480 + 55 * tick / (60 * TICK_RATE))
}

export function wardenDamage(tick: number) {
  return quantize(15 + 1.1 * tick / (60 * TICK_RATE))
}

export function createWarden(): Warden {
  return { hp: 0, maxHp: wardenMaxHp(WARDEN_FIRST_AT), respawnAt: WARDEN_FIRST_AT, nextAttack: 0, provoked: 0, quietSince: 0, claims: [0, 0] }
}

export function wardenAlive(warden: Warden | null | undefined): warden is Warden {
  return Boolean(warden && warden.hp > EPSILON && warden.respawnAt === 0)
}

export function blessed(state: Pick<GameState, 'players' | 'tick'>, side: Side) {
  return (state.players[side].blessingUntil ?? 0) > state.tick
}

/** Sides that have hit the Warden since it last reset. */
export function wardenProvokedBy(warden: Warden, side: Side) {
  return (warden.provoked & (1 << side)) !== 0
}

export function damageWarden(state: GameState, bySide: Map<Side, number>) {
  const warden = state.warden
  if (!wardenAlive(warden)) return
  let total = 0
  for (const [side, amount] of bySide) {
    if (amount <= 0) continue
    total += amount
    warden.provoked |= 1 << side
    warden.aggro = side
  }
  if (total <= 0) return
  warden.hp = quantize(Math.max(0, warden.hp - total))
  // Pokes from beyond its reach do not keep it fighting: it settles and heals them away.
  const withinReach = [...bySide.keys()].some(side => {
    const hero = state.heroes?.[side]
    return hero && hero.hp > 0 && distance(hero, WARDEN_POINT) <= WARDEN_LEASH + EPSILON
  })
  if (withinReach) warden.quietSince = state.tick
  if (warden.hp > EPSILON) return
  // The heavier hitter this tick takes it; a tie goes to the side that provoked it last.
  let claimer: Side = warden.aggro ?? 0
  let best = -1
  for (const side of SIDES) {
    const amount = bySide.get(side) ?? 0
    if (amount > best + EPSILON || (Math.abs(amount - best) <= EPSILON && side === warden.aggro)) {
      best = amount
      claimer = side
    }
  }
  claimWarden(state, claimer)
}

function claimWarden(state: GameState, side: Side) {
  const warden = state.warden!
  warden.hp = 0
  warden.respawnAt = state.tick + WARDEN_RESPAWN_TICKS
  warden.provoked = 0
  delete warden.aggro
  delete warden.strike
  warden.claims[side] += 1
  const player = state.players[side]
  player.blessingUntil = state.tick + WARDEN_BLESSING_TICKS
  player.gold = quantize(player.gold + WARDEN_GOLD)
  const hero = state.heroes?.[side]
  if (hero && hero.hp > 0) grantHeroXp(state, hero, WARDEN_XP)
  for (const hero of state.heroes ?? []) {
    if (hero.focus?.type === 'warden') {
      delete hero.focus
      hero.destination = { x: hero.x, z: hero.z }
    }
  }
  emit(state, 'warden', `Warden's Blessing claimed (+${WARDEN_GOLD}g)`, side, WARDEN_X, WARDEN_Z)
}

/** Wakes, fires and resets the Warden. Returns damage for the hero step to apply. */
export function stepWarden(state: GameState): Array<{ hero: Hero; amount: number }> {
  const warden = state.warden
  if (!warden || !state.heroes) return []
  if (warden.respawnAt > 0) {
    if (state.tick < warden.respawnAt) return []
    warden.maxHp = wardenMaxHp(state.tick)
    warden.hp = warden.maxHp
    warden.respawnAt = 0
    warden.provoked = 0
    warden.quietSince = state.tick
    warden.nextAttack = state.tick
    delete warden.aggro
    emit(state, 'warden', 'The Warden awakens', undefined, WARDEN_X, WARDEN_Z)
    return []
  }
  if (!wardenAlive(warden)) return []
  // Provoking heroes that are still close keep it fighting; otherwise it settles and heals.
  const fighters = state.heroes.filter(hero => hero.hp > 0 && wardenProvokedBy(warden, hero.side) && distance(hero, WARDEN_POINT) <= WARDEN_LEASH + EPSILON)
  if (!fighters.length) {
    if (warden.provoked && state.tick - warden.quietSince >= WARDEN_RESET_TICKS) {
      warden.provoked = 0
      delete warden.aggro
    }
    if (!warden.provoked && warden.hp < warden.maxHp) warden.hp = quantize(Math.min(warden.maxHp, warden.hp + warden.maxHp * WARDEN_RESET_HEAL_PER_SEC / TICK_RATE))
    return []
  }
  warden.quietSince = state.tick
  if (state.tick < warden.nextAttack) return []
  const target = fighters.find(hero => hero.side === warden.aggro)
    ?? fighters.sort((a, b) => distance(a, WARDEN_POINT) - distance(b, WARDEN_POINT) || a.side - b.side)[0]
  if (!target) return []
  warden.nextAttack = state.tick + WARDEN_ATTACK_TICKS
  warden.strike = { x: target.x, z: target.z, tick: state.tick }
  return [{ hero: target, amount: wardenDamage(state.tick) }]
}

/** What a player knows: its wake timer always, its health only while in sight. */
export interface WardenView {
  x: number
  z: number
  respawnAt: number
  visible: boolean
  hp?: number
  maxHp?: number
  provoked?: number
  strike?: { x: number; z: number; tick: number }
  claims: [number, number]
}

export function wardenView(warden: Warden | null | undefined, vision: Vision, ended: boolean): WardenView | null {
  if (!warden) return null
  const visible = ended || inVision(vision, WARDEN_X, WARDEN_Z)
  return {
    x: WARDEN_X, z: WARDEN_Z, respawnAt: warden.respawnAt, visible, claims: [warden.claims[0], warden.claims[1]],
    ...(visible ? { hp: warden.hp, maxHp: warden.maxHp, provoked: warden.provoked, ...(warden.strike ? { strike: { ...warden.strike } } : {}) } : {}),
  }
}
