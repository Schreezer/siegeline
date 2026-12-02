import { UNIT, UNIT_KINDS, otherSide } from './catalog.js'
import { matchView, type MatchView } from './protocol.js'
import type { GameState, Side } from './types.js'

export type ScoutField = GameState | MatchView
export const scoutingView = (state: ScoutField, side: Side) => 'visibility' in state ? state : matchView(state, side)

export function fieldCounts(state: Pick<GameState, 'units'>, side: Side) {
  return Object.fromEntries(UNIT_KINDS.map(kind => [kind, state.units.filter(unit => unit.side === side && unit.kind === kind).length]))
}
export function scoutReport(state: ScoutField, side: Side) {
  const field = scoutingView(state, side)
  const enemy = otherSide(side)
  const troops = field.units.filter(unit => unit.side === enemy)
  const hero = field.heroes?.[enemy]
  if (!troops.length) return hero ? `Enemy hero in sight near ${Math.abs(hero.x) < 15 ? 'midfield' : 'the defenses'}.` : 'No enemy troops in sight.'
  const counts = fieldCounts(field, enemy)
  const leaders = UNIT_KINDS.filter(kind => counts[kind] > 0).sort((a, b) => counts[b] - counts[a])
  const description = leaders.slice(0, 2).map(kind => `${counts[kind]} ${UNIT[kind].name.toLowerCase()}`).join(' / ')
  const held = troops.filter(unit => unit.stance !== 'march').length
  return `Scouts see ${troops.length} enemy troops (${description})${held ? `, with ${held} holding` : ''}${hero ? ' and the enemy hero' : ''}.`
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
