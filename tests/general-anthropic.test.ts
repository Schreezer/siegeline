import assert from 'node:assert/strict'
import { test } from 'node:test'
import type Anthropic from '@anthropic-ai/sdk'
import { createGame } from '../src/game/sim.js'
import type { GameState } from '../src/game/types.js'
import { orderWithProvider, type GeneralDeps } from '../src/server/general.js'

const config = { ANTHROPIC_API_KEY: 'test-anthropic', ANTHROPIC_GENERAL_MODEL: 'test-general' }

function toolMessage(input: unknown) {
  return { content: [{ type: 'tool_use', id: 'tool-1', name: 'dispatch', input }] } as unknown as Anthropic.Message
}

function mockClient(inputs: readonly unknown[]) {
  const calls: Record<string, unknown>[] = []
  let index = 0
  const client = {
    messages: {
      async create(params: Record<string, unknown>) {
        calls.push(params)
        return toolMessage(inputs[Math.min(index++, inputs.length - 1)])
      },
    },
  }
  return { calls, deps: { anthropic: client } as unknown as GeneralDeps }
}

function stateWith(keep: 1 | 2 | 3 = 1) {
  const state = createGame()
  state.players[0].keep = keep
  return state
}

test('an Anthropic plan with a locked unit is repaired once before it is applied', async () => {
  const state = stateWith(1)
  const { calls, deps } = mockClient([
    { intent: 'order', message: 'Push now.', orders: { composition: { ram: 1 } } },
    { intent: 'order', message: 'Push now.', orders: { composition: { archer: 4 } } },
  ])
  const reply = await orderWithProvider('anthropic', state, 0, 'Push now.', 'aggressive', config, deps)
  assert.deepEqual(reply.orders, { composition: { archer: 4 } })
  assert.match(reply.message, /^From the next wave, field /)
  assert.match(reply.message, /4 Archer/)
  assert.match(reply.message, /4\/6 slots/)
  assert.equal(calls.length, 2)
  assert.match(JSON.stringify(calls[1]), /Siege Ram requires Keep 3/)
})

test('a second invalid Anthropic plan returns a clear message instead of a sim error', async () => {
  const state = stateWith(1)
  const { calls, deps } = mockClient([
    { intent: 'order', message: 'Push now.', orders: { composition: { ram: 1 } } },
    { intent: 'order', message: 'Push now.', orders: { composition: { ram: 1 } } },
  ])
  const reply = await orderWithProvider('anthropic', state, 0, 'Push now.', 'aggressive', config, deps)
  assert.equal(reply.orders, undefined)
  assert.match(reply.message, /cannot be applied: Siege Ram requires Keep 3/)
  assert.equal(calls.length, 2)
})

test('overtime rebuild plans are repaired against the live phase', async () => {
  const state = stateWith(1)
  state.phase = 'overtime'
  const { deps } = mockClient([
    { intent: 'order', message: 'Rebuild.', orders: { rebuild: [0] } },
    { intent: 'order', message: 'Hold.', orders: { posture: 'hold', releaseAt: 2 } },
  ])
  const reply = await orderWithProvider('anthropic', state, 0, 'Rebuild the outer turret.', 'cautious', config, deps)
  assert.deepEqual(reply.orders, { posture: 'hold', releaseAt: 2 })
  assert.match(reply.message, /hold at midfield/)
})

test('an automatic release without hold posture is repaired', async () => {
  const state = stateWith(1)
  const { deps } = mockClient([
    { intent: 'order', message: 'Release.', orders: { posture: 'march', releaseAt: 2 } },
    { intent: 'order', message: 'Release.', orders: { posture: 'hold', releaseAt: 2 } },
  ])
  const reply = await orderWithProvider('anthropic', state, 0, 'Hold and release.', 'cautious', config, deps)
  assert.deepEqual(reply.orders, { posture: 'hold', releaseAt: 2 })
  assert.match(reply.message, /release at 2 held formations/)
})

test('a valid Anthropic plan uses no repair call and reads back the merged plan', async () => {
  const state: GameState = stateWith(2)
  state.players[0].orders = { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] }
  const { calls, deps } = mockClient([{ intent: 'order', message: 'Hold.', orders: { posture: 'hold' } }])
  const reply = await orderWithProvider('anthropic', state, 0, 'Hold.', 'cautious', config, deps)
  assert.deepEqual(reply.orders, { posture: 'hold' })
  assert.equal(calls.length, 1)
  assert.match(reply.message, /queue mine/)
  assert.doesNotMatch(reply.message, /Changed:/)
})
