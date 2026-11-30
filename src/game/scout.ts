import { UNIT, UNIT_KINDS, otherSide } from './catalog.js'
import type { GameState, Side } from './types.js'

export function fieldCounts(state: Pick<GameState, 'units'>, side: Side) {
  return Object.fromEntries(UNIT_KINDS.map(kind => [kind, state.units.filter(unit => unit.side === side && unit.kind === kind).length]))
}
export function scoutReport(state: Pick<GameState, 'units' | 'turrets'>, side: Side) {
  const enemy = otherSide(side)
  const troops = state.units.filter(unit => unit.side === enemy)
  if (!troops.length) return 'Enemy formations are off the field.'
  const counts = fieldCounts(state, enemy)
  const leaders = UNIT_KINDS.filter(kind => counts[kind] > 0).sort((a, b) => counts[b] - counts[a])
  const description = leaders.slice(0, 2).map(kind => `${counts[kind]} ${UNIT[kind].name.toLowerCase()}`).join(' / ')
  const held = troops.filter(unit => unit.stance !== 'march').length
  return `Enemy has ${troops.length} on the field (${description})${held ? `, with ${held} assigned to hold` : ' and no troops holding'}.`
}

export type ScoutFocus = 'units' | 'midfield' | 'turrets' | 'keep'
export function focusedScoutReport(state: GameState, side: Side, focus: ScoutFocus) {
  const enemy = otherSide(side)
  if (focus === 'keep') {
    const keep = state.keeps[enemy]
    return `The enemy Keep is tier ${state.players[enemy].keep} and at ${Math.ceil(keep.hp / keep.maxHp * 100)}% health.`
  }
  if (focus === 'turrets') {
    const standing = state.turrets[enemy].filter(turret => turret.hp > 0)
    if (!standing.length) return 'All enemy turrets are down.'
    return `The enemy has ${standing.length} of three turrets standing, including ${standing.map(turret => turret.kind).join(', ')}.`
  }
  if (focus === 'midfield') {
    const midfield = state.units.filter(unit => unit.side === enemy && Math.abs(unit.x) <= 8).length
    const held = state.units.filter(unit => unit.side === enemy && unit.stance !== 'march').length
    return `The enemy has ${midfield} troops near midfield and ${held} assigned to hold.`
  }
  return scoutReport(state, side)
}
