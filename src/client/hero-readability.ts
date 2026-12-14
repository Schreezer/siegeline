import { GATE_X, TICK_RATE, direction, isEndgame, otherSide } from '../game/catalog.js'
import type { HeroView, MatchView } from '../game/protocol.js'
import type { GameEvent, HeroKind, HeroPoint, Side } from '../game/types.js'

export const DASH_MIN_DISTANCE = 2.5
export const DASH_MAX_DISTANCE = 12
export const ENEMY_GHOST_DURATION_MS = 6000
const MAX_UNIT_NUMBERS_PER_TICK = 2
const STRUCK_UNIT_RADIUS = 1.5

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function heroClassLabel(kind: HeroKind): string {
  return `${kind[0].toUpperCase()}${kind.slice(1)}`
}

export function heroSpawnPoint(side: Side): HeroPoint {
  return { x: -direction(side) * (GATE_X + 4), z: 0 }
}

export function windupProgress(tick: number, resolveAt: number, windupSeconds: number, subTick = 0): number {
  const durationTicks = Math.max(1, Math.round(windupSeconds * TICK_RATE))
  const start = resolveAt - durationTicks
  const current = tick + clamp(subTick, 0, 1)
  return clamp((current - start) / durationTicks, 0, 1)
}

export function cooldownFraction(cooldownUntil: number, tick: number, totalCooldownSeconds: number): number {
  const remaining = cooldownUntil - tick
  if (remaining <= 0 || totalCooldownSeconds <= 0) return 0
  const totalTicks = Math.max(1, Math.round(totalCooldownSeconds * TICK_RATE))
  return clamp(remaining / totalTicks, 0, 1)
}

export type HeroStatusKey = 'stunned' | 'slowed' | 'shielded' | 'hasted' | 'recalling'
export interface HeroStatusChip {
  key: HeroStatusKey
  label: string
}

export function activeHeroStatuses(
  hero: Pick<HeroView, 'hp' | 'stunned' | 'stunUntil' | 'slowed' | 'slowUntil' | 'shielded' | 'shield' | 'shieldUntil' | 'hasteUntil' | 'recalling' | 'recallUntil'>,
  tick: number,
): HeroStatusChip[] {
  if (hero.hp <= 0) return []
  const chips: HeroStatusChip[] = []
  if (hero.stunned || (hero.stunUntil !== undefined && hero.stunUntil > tick)) {
    chips.push({ key: 'stunned', label: 'Stunned' })
  }
  if (hero.slowed || (hero.slowUntil !== undefined && hero.slowUntil > tick)) {
    chips.push({ key: 'slowed', label: 'Slowed' })
  }
  if (hero.shielded || (hero.shield !== undefined && hero.shield > 0.0001 && hero.shieldUntil !== undefined && hero.shieldUntil > tick)) {
    chips.push({ key: 'shielded', label: 'Shielded' })
  }
  if (hero.hasteUntil !== undefined && hero.hasteUntil > tick) {
    chips.push({ key: 'hasted', label: 'Hasted' })
  }
  if (hero.recalling || (hero.recallUntil !== undefined && hero.recallUntil > tick)) {
    chips.push({ key: 'recalling', label: 'Recalling' })
  }
  return chips
}

export interface DashSegment {
  from: HeroPoint
  to: HeroPoint
  side: Side
  kind: HeroKind
}

export function detectDashTrail(
  prev: Pick<HeroView, 'x' | 'z' | 'hp' | 'kind' | 'side' | 'recalling'> | null | undefined,
  next: Pick<HeroView, 'x' | 'z' | 'hp' | 'kind' | 'side'> | null | undefined,
): DashSegment | null {
  if (!prev || !next) return null
  if (prev.hp <= 0 || next.hp <= 0 || prev.kind !== next.kind || prev.recalling) return null
  const dist = Math.hypot(next.x - prev.x, next.z - prev.z)
  if (dist <= DASH_MIN_DISTANCE || dist > DASH_MAX_DISTANCE) return null
  return {
    from: { x: prev.x, z: prev.z },
    to: { x: next.x, z: next.z },
    side: next.side,
    kind: next.kind,
  }
}

export interface DamageDelta {
  value: number
  x: number
  z: number
  kind: 'own' | 'enemy' | 'unit'
}

export function diffDamageNumbers(prev: MatchView | null, next: MatchView): DamageDelta[] {
  if (!prev || next.side !== prev.side || next.tick <= prev.tick) return []
  const deltas: DamageDelta[] = []
  const ownSide = next.side
  const enemySide = otherSide(ownSide)

  const prevOwn = prev.heroes?.[ownSide]
  const nextOwn = next.heroes?.[ownSide]
  if (prevOwn && nextOwn && prevOwn.hp > 0 && nextOwn.hp < prevOwn.hp) {
    const value = Math.round(prevOwn.hp - nextOwn.hp)
    if (value >= 1) deltas.push({ value, x: nextOwn.x, z: nextOwn.z, kind: 'own' })
  }

  const prevEnemy = prev.heroes?.[enemySide]
  const nextEnemy = next.heroes?.[enemySide]
  if (prevEnemy && nextEnemy && prevEnemy.hp > 0 && nextEnemy.hp < prevEnemy.hp) {
    const value = Math.round(prevEnemy.hp - nextEnemy.hp)
    if (value >= 1) deltas.push({ value, x: nextEnemy.x, z: nextEnemy.z, kind: 'enemy' })
  }

  if (nextOwn && nextOwn.hp > 0 && nextOwn.strike && nextOwn.strike.tick === next.tick) {
    const prevUnits = new Map<number, number>()
    for (const unit of prev.units) {
      if (unit.side === enemySide && unit.hp > 0) prevUnits.set(unit.id, unit.hp)
    }
    const strike = nextOwn.strike
    const struck = next.units
      .filter(unit => unit.side === enemySide)
      .map(unit => {
        const before = prevUnits.get(unit.id)
        if (before === undefined) return null
        const value = Math.round(before - unit.hp)
        if (value < 1) return null
        const gap = Math.hypot(unit.x - strike.x, unit.z - strike.z)
        if (gap > STRUCK_UNIT_RADIUS) return null
        return { value, x: unit.x, z: unit.z, gap }
      })
      .filter((item): item is { value: number; x: number; z: number; gap: number } => item !== null)
      .sort((a, b) => a.gap - b.gap)
      .slice(0, MAX_UNIT_NUMBERS_PER_TICK)
    for (const item of struck) {
      deltas.push({ value: item.value, x: item.x, z: item.z, kind: 'unit' })
    }
  }

  return deltas
}

export interface EnemyGhostMemory {
  x: number
  z: number
  kind: HeroKind
  leftVisionAt: number | null
}

export interface EnemyGhostDisplay {
  x: number
  z: number
  kind: HeroKind
  alpha: number
}

export function updateEnemyGhost(
  memory: EnemyGhostMemory | null,
  view: Pick<MatchView, 'side' | 'tick' | 'heroes' | 'events'>,
  now: number,
  reset = false,
): { memory: EnemyGhostMemory | null; ghost: EnemyGhostDisplay | null } {
  if (reset || !view.heroes) return { memory: null, ghost: null }
  const enemySide = otherSide(view.side)
  const enemy = view.heroes[enemySide]
  if (enemy) {
    if (enemy.hp <= 0) return { memory: null, ghost: null }
    return {
      memory: { x: enemy.x, z: enemy.z, kind: enemy.kind, leftVisionAt: null },
      ghost: null,
    }
  }
  if (!memory) return { memory: null, ghost: null }
  if (view.events.some(event => event.kind === 'heroDown' && event.side === enemySide && view.tick - event.tick <= 15)) {
    return { memory: null, ghost: null }
  }
  const leftVisionAt = memory.leftVisionAt ?? now
  const elapsed = Math.max(0, now - leftVisionAt)
  if (elapsed >= ENEMY_GHOST_DURATION_MS) return { memory: null, ghost: null }
  const alpha = clamp(1 - elapsed / ENEMY_GHOST_DURATION_MS, 0, 1)
  return {
    memory: { ...memory, leftVisionAt },
    ghost: { x: memory.x, z: memory.z, kind: memory.kind, alpha },
  }
}

/** The sim words a victory event from the winner's side; rephrase it for the viewer when they lost. */
export function endMessage(event: Pick<GameEvent, 'side' | 'text'>, side: Side): string {
  if (event.side === undefined || event.side === side) return event.text
  if (event.text === 'The enemy Keep has fallen') return 'Your Keep has fallen'
  if (event.text === 'Decided by total damage to the enemy Keep') return 'Decided by total damage to your Keep'
  return event.text
}

export function formatFeedEvent(
  event: Pick<GameEvent, 'kind' | 'side' | 'text'> & Partial<Pick<GameEvent, 'shutdown'>>,
  view: Pick<MatchView, 'side' | 'heroes'>,
): { text: string; tone: 'normal' | 'critical' | 'positive' } {
  if (event.kind === 'heroDown' && event.side !== undefined) {
    const heroKind = view.heroes?.[event.side]?.kind
    const matched = /^(Vanguard|Ranger|Arcanist|Engineer)\b/i.exec(event.text)?.[1]
    const victim = heroKind
      ? heroClassLabel(heroKind)
      : matched
        ? `${matched[0].toUpperCase()}${matched.slice(1).toLowerCase()}`
        : 'Hero'
    const bounty = /\(\+\d+g\)/.exec(event.text)?.[0]
    if (event.side === view.side) return { text: `Your ${victim} fell${event.shutdown ? ' · streak ended' : ''}`, tone: 'critical' }
    return { text: `Enemy ${victim} slain${bounty ? ` ${bounty}` : ''}${event.shutdown ? ' · shut down' : ''}`, tone: 'positive' }
  }
  if (event.kind === 'warden') {
    if (event.side === undefined) return { text: event.text, tone: 'normal' }
    return event.side === view.side
      ? { text: `You claimed the Warden's Blessing`, tone: 'positive' }
      : { text: `Rival claimed the Warden's Blessing`, tone: 'critical' }
  }
  if (event.kind === 'victory') return { text: endMessage(event, view.side), tone: event.side === view.side ? 'positive' : 'critical' }
  if (event.kind === 'turretDown' && event.side !== undefined) {
    const name = event.text.replace(/ turret falls$/, '')
    if (event.side === view.side) return { text: `Your ${name} turret fell`, tone: 'critical' }
    return { text: `Enemy ${name} turret destroyed`, tone: 'positive' }
  }
  const text = event.side === undefined ? event.text : `${event.side === view.side ? 'You' : 'Rival'} · ${event.text}`
  return { text, tone: event.kind === 'turretDown' ? 'critical' : 'normal' }
}

/** Toast for the viewer's own fallen turret; rebuilds are off in overtime and sudden death. */
export function turretFallToast(
  event: Pick<GameEvent, 'kind' | 'side' | 'text'>,
  view: Pick<MatchView, 'side' | 'phase'>,
): string | null {
  if (event.kind !== 'turretDown' || event.side !== view.side) return null
  const slot = /^(\w+) /.exec(event.text)?.[1] ?? 'A'
  const label = slot === 'A' ? 'A turret' : `Your ${slot} turret`
  return isEndgame(view.phase)
    ? `${label} fell`
    : `${label} fell — rebuild it in Defenses once the lane is clear`
}

export const KEEP_ALERT_LEVELS = [75, 50, 25] as const

/** The lowest alert level the Keep has newly crossed below, or null; `fired` is the lowest level already announced. */
export function keepAlertLevel(hp: number, maxHp: number, fired: number): number | null {
  const percent = hp / Math.max(1, maxHp) * 100
  let crossed: number | null = null
  for (const level of KEEP_ALERT_LEVELS) if (level < fired && percent < level) crossed = level
  return crossed
}
