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
