import { DOCTRINE, TURRET_NAMES, UNIT, UNIT_KINDS, otherSide } from './catalog.js'
import { counterReason, counterUnit } from './counters.js'
import { matchView, type MatchView } from './protocol.js'
import type { GameState, Side, Tier, UnitKind } from './types.js'

export type ScoutField = GameState | MatchView
export const scoutingView = (state: ScoutField, side: Side) => 'visibility' in state ? state : matchView(state, side)

export function fieldCounts(state: Pick<GameState, 'units'>, side: Side) {
  return Object.fromEntries(UNIT_KINDS.map(kind => [kind, state.units.filter(unit => unit.side === side && unit.kind === kind).length])) as Record<UnitKind, number>
}

const PLURALS: Partial<Record<UnitKind, string>> = { footman: 'footmen', cavalry: 'cavalry' }
export function unitLabel(kind: UnitKind, count: number) {
  const name = UNIT[kind].name.toLowerCase()
  return count === 1 ? name : PLURALS[kind] ?? `${name}s`
}
export function suggestedCounter(counts: Record<UnitKind, number>, keep: Tier) {
  const dominant = UNIT_KINDS.reduce((leader, kind) => counts[kind] > counts[leader] ? kind : leader)
  if (!counts[dominant]) return
  const unit = counterUnit(dominant, keep)
  const count = Math.max(1, Math.min(3, Math.ceil(counts[dominant] / 3)))
  return { unit, count, reason: counterReason(dominant, unit) }
}

export function scoutReport(state: ScoutField, side: Side) {
  const field = scoutingView(state, side)
  const enemy = otherSide(side)
  const troops = field.units.filter(unit => unit.side === enemy)
  const counts = fieldCounts(field, enemy)
  const leaders = UNIT_KINDS.filter(kind => counts[kind] > 0)
    .sort((a, b) => counts[b] - counts[a] || UNIT_KINDS.indexOf(a) - UNIT_KINDS.indexOf(b))
  const first: string[] = []

  if (!troops.length) first.push('No enemy troops are in sight')
  else {
    const description = leaders.map(kind => `${counts[kind]} ${UNIT[kind].name.toLowerCase()}`).join(', ')
    const held = troops.filter(unit => unit.stance !== 'march')
    const midfieldHeld = held.filter(unit => Math.abs(unit.x) <= 8).length
    let line = `Scouts see ${troops.length} enemy troops (${description})`
    if (midfieldHeld) line += `, with a ${midfieldHeld}-strong stack holding midfield`
    else if (held.length) line += `, with ${held.length} holding`
    first.push(line)
  }

  const turrets = field.turrets[enemy].filter(turret => turret.visible)
  const down = turrets.filter(turret => turret.hp <= 0)
  const damaged = turrets.filter(turret => turret.hp > 0 && turret.hp < turret.maxHp)
  if (down.length || damaged.length) {
    const facts = [
      ...(down.length ? [`${down.map(turret => TURRET_NAMES[turret.slot]).join(', ')} down`] : []),
      ...(damaged.length ? [`${damaged.map(turret => `${TURRET_NAMES[turret.slot]} at ${Math.ceil(turret.hp / turret.maxHp * 100)}%`).join(', ')}`] : []),
    ]
    first.push(`their ${facts.join(' and ')}`)
  }

  const second: string[] = []
  const keep = field.keeps[enemy]
  const keepLevel = field.players[enemy].keep
  const doctrine = field.players[enemy].doctrine
  if (keep.visible && (keepLevel !== undefined || doctrine)) {
    const facts = [
      ...(keepLevel !== undefined ? [`Keep ${keepLevel}`] : []),
      ...(doctrine ? [`${DOCTRINE[doctrine].name} doctrine`] : []),
    ]
    second.push(`They are on ${facts.join(' with ')}`)
  }
  const counter = suggestedCounter(counts, field.own.keep)
  if (counter) {
    const suggestion = `${counter.count} ${unitLabel(counter.unit, counter.count)} to ${counter.reason}`
    second.push(second.length ? `counter with ${suggestion}` : `Suggested counter: ${suggestion}`)
  }
  return [
    ...(first.length ? [`${first.join('; ')}.`] : []),
    ...(second.length ? [`${second.join('; ')}.`] : []),
  ].join(' ')
}

export type ScoutFocus = 'units' | 'midfield' | 'turrets' | 'keep' | 'hero'
export function focusedScoutReport(state: ScoutField, side: Side, focus: ScoutFocus) {
  const field = scoutingView(state, side)
  const enemy = otherSide(side)
  if (focus === 'hero') {
    if (!field.heroes) return 'Heroes are disabled in this match.'
    const hero = field.heroes[enemy]
    if (!hero) return 'The enemy hero is outside our vision.'
    const position = Math.abs(hero.x) < 12 ? 'at midfield' : Math.sign(hero.x) === Math.sign(field.keeps[side].x) ? 'on our half' : 'on their half'
    return `The enemy ${hero.kind} is ${position} with ${Math.ceil(hero.hp / hero.maxHp * 100)}% health.`
  }
  if (focus === 'keep') {
    const keep = field.keeps[enemy]
    if (!keep.visible) return 'The enemy Keep is outside our vision.'
    return `The enemy Keep is tier ${field.players[enemy].keep} and at ${Math.ceil(keep.hp / keep.maxHp * 100)}% health.`
  }
  if (focus === 'turrets') {
    const visible = field.turrets[enemy].filter(turret => turret.visible)
    const standing = visible.filter(turret => turret.hp > 0)
    if (!visible.length) return 'No enemy turret positions are currently in sight.'
    return `Scouts see ${visible.length} enemy turret positions, with ${standing.length} standing${standing.length ? ` (${standing.map(turret => turret.kind).join(', ')})` : ''}.`
  }
  if (focus === 'midfield') {
    const midfield = field.units.filter(unit => unit.side === enemy && Math.abs(unit.x) <= 8).length
    const held = field.units.filter(unit => unit.side === enemy && unit.stance !== 'march').length
    return `Scouts see ${midfield} enemy troops near midfield and ${held} holding.`
  }
  return scoutReport(state, side)
}
