import { emit, otherSide } from './catalog.js'
import type { GameState, MatchEnd, Side } from './types.js'

export function finishGame(state: GameState, winner: Side | 'draw', endReason: MatchEnd, message: string, x?: number) {
  if (state.winner !== null) return
  state.winner = winner
  state.endReason = endReason
  emit(state, 'victory', message, winner === 'draw' ? undefined : winner, x)
}

export function keepDamageDealt(state: Pick<GameState, 'keeps'>, attacker: Side) {
  const keep = state.keeps[otherSide(attacker)]
  // Keeps cannot heal. Compare actual HP removed at the simulation's hundredth-HP precision.
  return Math.round((keep.maxHp - keep.hp) * 100) / 100
}

export function finishByDamage(state: GameState) {
  if (state.winner !== null) return
  const left = keepDamageDealt(state, 0)
  const right = keepDamageDealt(state, 1)
  const winner = left === right ? 'draw' : left > right ? 0 : 1
  finishGame(state, winner, 'tiebreak', winner === 'draw' ? 'Exact tie on Keep damage' : 'Decided by total damage to the enemy Keep')
}
