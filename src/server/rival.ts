import { createBot } from '../game/bot.js'
import { TICK_RATE } from '../game/catalog.js'
import type { Difficulty } from '../game/difficulty.js'
import { matchView, type MatchView } from '../game/protocol.js'
import { applyCommand } from '../game/sim.js'
import type { GameState, GeneralReply } from '../game/types.js'
import { rivalEnabled, rivalOrder } from './general.js'

export interface RivalAdapter {
  enabled(): boolean
  track?(work: Promise<void>): void
  order(state: MatchView, side: 1): Promise<GeneralReply>
}
const DISPATCH_INTERVAL = 90 * TICK_RATE
const defaultAdapter: RivalAdapter = { enabled: rivalEnabled, order: rivalOrder }

export function createRival(difficulty: Difficulty, seed: number, adapter: RivalAdapter = defaultAdapter) {
  let directedUntil = -1
  let nextDispatch = 36 * TICK_RATE
  let inFlight = false
  let disposed = false
  const script = createBot(difficulty, seed, state => state.tick < directedUntil)
  return {
    step(state: GameState, announce: (line: string) => void) {
      if (disposed || state.winner !== null) return
      script(state, 1)
      if (!adapter.enabled() || inFlight || state.tick < nextDispatch) return
      const snapshot = structuredClone(matchView(state, 1))
      nextDispatch = state.tick + DISPATCH_INTERVAL
      inFlight = true
      const work = Promise.resolve().then(() => adapter.order(snapshot, 1)).then(reply => {
        if (disposed || state.winner !== null || !reply.orders) return
        if (reply.orders.posture === 'hold' && !reply.orders.releaseAt) reply.orders = { ...reply.orders, releaseAt: 2 }
        const applied = applyCommand(state, 1, { type: 'orders', orders: reply.orders })
        if (!applied.ok) return
        directedUntil = state.tick + DISPATCH_INTERVAL
        announce(reply.message.replace(/[\r\n]+/g, ' ').trim().slice(0, 260))
      }).catch(() => {
        // The script continues to play through provider failures.
      }).finally(() => { inFlight = false })
      adapter.track?.(work)
    },
    dispose() { disposed = true },
  }
}
