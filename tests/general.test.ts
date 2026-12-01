import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { fixtureState, latencyStats, matchesExpected, testOrders } from '../scripts/benchmark-generals.js'
import { FIRST_WAVE_AT, TICK_RATE, WAVE_SECONDS } from '../src/game/catalog.js'
import { createGame, stepGame } from '../src/game/sim.js'
import { generalEnabled, generalOrder, generalScout, generalSnapshot, parseDispatch, readback, rivalEnabled } from '../src/server/general.js'
import { createRival } from '../src/server/rival.js'

test('accepts a validated standing order and builds the readback from its actual settings', () => {
  const orders = { posture: 'hold', releaseAt: 2, composition: { archer: 4, shieldbearer: 1 } } as const
  const reply = parseDispatch({ intent: 'order', message: 'Attack at once.', orders }, 'player')
  assert.deepEqual(reply.orders, orders)
  assert.match(reply.message, /4 Archer, 1 Shieldbearer.*hold at midfield.*2 held/)
  assert.equal(reply.message, readback(orders))
})
test('rejects malformed plans and scouting attempts to issue orders', () => {
  const input = { intent: 'order', message: 'Go', orders: { composition: { archer: 4 } } }
  assert.throws(() => parseDispatch(input, 'scout'))
  assert.throws(() => parseDispatch({ ...input, orders: { composition: { archer: -1 } } }, 'player'))
  assert.throws(() => parseDispatch({ ...input, orders: { execute: 'arbitrary' } }, 'rival'))
  assert.deepEqual(parseDispatch({ intent: 'scout', message: 'No enemy troops are on the field.' }, 'scout'), { message: 'No enemy troops are on the field.' })
})

test('the general sees the opening countdown and the recurring wave countdown', () => {
  const state = createGame()
  assert.equal(generalSnapshot(state, 0).secondsUntilWave, FIRST_WAVE_AT / TICK_RATE)
  while (state.tick < FIRST_WAVE_AT) stepGame(state)
  assert.equal(generalSnapshot(state, 0).wave, 1)
  assert.equal(generalSnapshot(state, 0).secondsUntilWave, WAVE_SECONDS)
})

test('provider selection uses its own key and leaves the Anthropic rival independent', async () => {
  const keys = ['GENERAL_PROVIDER', 'ANTHROPIC_API_KEY', 'ANTHROPIC_RIVAL_MODEL', 'OPENAI_API_KEY'] as const
  const previous = keys.map(key => [key, process.env[key]] as const)
  try {
    delete process.env.GENERAL_PROVIDER
    process.env.ANTHROPIC_API_KEY = 'test-anthropic'
    process.env.ANTHROPIC_RIVAL_MODEL = 'test-rival-model'
    delete process.env.OPENAI_API_KEY
    assert.equal(generalEnabled(), false)
    assert.equal(rivalEnabled(), true)
    const state = createGame()
    await assert.rejects(generalOrder(state, 0, 'Hold at midfield.', 'cautious'), /disabled/)
    assert.match((await generalScout(state, 0)).message, /off the field/)

    process.env.GENERAL_PROVIDER = 'anthropic'
    assert.equal(generalEnabled(), true)

    delete process.env.ANTHROPIC_API_KEY
    assert.equal(generalEnabled(), false)
    delete process.env.GENERAL_PROVIDER
    process.env.OPENAI_API_KEY = 'test-openai'
    assert.equal(generalEnabled(), true)
    assert.equal(rivalEnabled(), false)

    process.env.GENERAL_PROVIDER = 'mistyped'
    assert.equal(generalEnabled(), false)
    await assert.rejects(generalOrder(state, 0, 'Hold at midfield.', 'cautious'), /disabled/)
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('benchmark fixtures score valid plans, reject unsolicited settings, and calculate latency percentiles', () => {
  for (const order of testOrders) {
    if (!('orders' in order.expected)) continue
    const state = fixtureState(order)
    assert.equal(matchesExpected(state, { message: 'Readback.', orders: order.expected.orders }, order.expected), true, order.name)
  }
  const order = testOrders[0]
  const state = fixtureState(order)
  assert.equal(matchesExpected(state, { message: 'Readback.', orders: { composition: { archer: 4, shieldbearer: 1, ram: 0 } } }, order.expected), true)
  assert.equal(matchesExpected(state, { message: 'Readback.', orders: { composition: { archer: 4, shieldbearer: 1 }, posture: 'hold' } }, order.expected), false)
  assert.deepEqual(latencyStats([]), { median: null, p95: null })
  assert.deepEqual(latencyStats([40, 20, 30, 10]), { median: 25, p95: 40 })
  assert.deepEqual(latencyStats(Array.from({ length: 20 }, (_, index) => index + 1)), { median: 10.5, p95: 19 })
})

test('a rival plan stays in charge for all six waves before its next dispatch', async () => {
  const state = createGame()
  let dispatches = 0
  const draft = { archer: 4, shieldbearer: 1 }
  const rival = createRival('marshal', 1, {
    enabled: () => true,
    async order() {
      dispatches++
      return { orders: { composition: draft, posture: 'hold', releaseAt: 2 }, message: 'Hold the line.' }
    },
  })
  while (state.tick < 36 * TICK_RATE) stepGame(state)
  rival.step(state, () => undefined)
  await setImmediate()
  assert.deepEqual(state.players[1].pendingOrders?.composition, draft)

  const finalWave = state.wave + 6
  while (state.wave < finalWave) {
    rival.step(state, () => undefined)
    stepGame(state)
  }
  assert.equal(dispatches, 1)
  assert.deepEqual(state.players[1].composition, draft)
  assert.equal(state.players[1].orders.releaseAt, 2)
  rival.dispose()
})
