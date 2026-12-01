import { createBot } from '../game/bot.js'
import { TICK_RATE, WAVE_TICKS } from '../game/catalog.js'
import type { Difficulty } from '../game/protocol.js'
import { applyCommand } from '../game/sim.js'
import type { GameState, GeneralReply } from '../game/types.js'
import { rivalEnabled, rivalOrder } from './general.js'

export interface RivalAdapter {
  enabled(): boolean
  order(state: GameState, side: 1): Promise<GeneralReply>
}
const DISPATCH_INTERVAL = 90 * TICK_RATE
const defaultAdapter: RivalAdapter = { enabled: rivalEnabled, order: rivalOrder }

export function createRival(difficulty: Difficulty, seed: number, adapter: RivalAdapter = defaultAdapter) {
  let directedThroughWave = -1
  let nextDispatch = 36 * TICK_RATE
  let inFlight = false
  let disposed = false
  const script = createBot(difficulty, seed, state => state.wave <= directedThroughWave)
  return {
    step(state: GameState, announce: (line: string) => void) {
      if (disposed || state.winner !== null) return
      script(state, 1)
      if (!adapter.enabled() || inFlight || state.tick < nextDispatch) return
      const snapshot = structuredClone(state)
      nextDispatch = state.tick + DISPATCH_INTERVAL
      inFlight = true
      void Promise.resolve().then(() => adapter.order(snapshot, 1)).then(reply => {
        if (disposed || state.winner !== null || !reply.orders) return
        if (reply.orders.posture === 'hold' && !reply.orders.releaseAt) reply.orders = { ...reply.orders, releaseAt: 2 }
        const applied = applyCommand(state, 1, { type: 'orders', orders: reply.orders })
        if (!applied.ok) return
        directedThroughWave = state.wave + Math.ceil(DISPATCH_INTERVAL / WAVE_TICKS)
        announce(reply.message.replace(/[\r\n]+/g, ' ').trim().slice(0, 260))
      }).catch(() => {
        // The script continues to play through provider failures.
      }).finally(() => { inFlight = false })
    },
    dispose() { disposed = true },
  }
}
