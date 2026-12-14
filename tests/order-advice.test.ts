import assert from 'node:assert/strict'
import { test } from 'node:test'
import { OVERTIME_AT, UNIT, rebuildCost, rebuildTicks } from '../src/game/catalog.js'
import { matchView } from '../src/game/protocol.js'
import { createGame } from '../src/game/sim.js'
import type { GameState, Side, UnitKind } from '../src/game/types.js'
import { orderWithProvider, type GeneralDeps } from '../src/server/general.js'
import { isAdviceQuestion, orderAdvice } from '../src/server/order-advice.js'

function addUnit(state: GameState, side: Side, kind: UnitKind, x: number, wave: number, stance: 'hold' | 'march' = 'march') {
  state.units.push({
    id: state.nextId++, side, kind, x, z: 0, wave, stance,
    hp: UNIT[kind].hp, maxHp: UNIT[kind].hp, nextAttack: 0, slowUntil: 0,
  })
}

test('recognizes open-ended advice without catching scout questions or specific orders', () => {
  for (const text of ['What should I do next?', 'what now', '  ANY  ADVICE?! ', 'How do I win?', 'What’s our best next move?']) {
    assert.equal(isAdviceQuestion(text), true, text)
  }
  for (const text of ['What is the enemy doing?', 'Should I buy a mine?', 'What should I do about their cavalry?', 'How do I clear the queue?', 'Upgrade the Keep.']) {
    assert.equal(isAdviceQuestion(text), false, text)
  }
})

test('advice bypasses all player model routes and returns a message without staging orders', async () => {
  const state = createGame()
  state.players[0].gold = 2000
  const view = matchView(state, 0)
  const before = structuredClone(state.players[0])
  const fail = async () => assert.fail('Advice made a model call')
  const deps = { openAiTransport: fail, decisionTransport: fail, anthropic: { messages: { create: fail } } } as unknown as GeneralDeps
  for (const [provider, config] of [
    ['openai', { OPENAI_API_KEY: 'test' }],
    ['openai', { OPENAI_API_KEY: 'test', OPENAI_GENERAL_MODE: 'decisions' }],
    ['anthropic', { ANTHROPIC_API_KEY: 'test' }],
  ] as const) {
    assert.deepEqual(await orderWithProvider(provider, view, 0, 'What should I do next?', 'economist', config, deps), {
      message: 'Upgrade to Keep II for 340 gold to unlock 3 more wave slots.',
    })
  }
  assert.deepEqual(state.players[0], before)
})

test('advice recommends affordable additions to the pending draft', () => {
  const state = createGame()
  const player = state.players[0]
  player.pendingOrders = { composition: { archer: 3 } }
  player.gold = 75
  assert.equal(orderAdvice(state, 0), 'Add 2 footmen to use some of your 3 open wave slots.')
  player.gold = 45
  assert.equal(orderAdvice(state, 0), 'Send your next wave toward the enemy Keep.')
})

test('advice counts arrived formations and counters troops in sight', () => {
  const state = createGame()
  for (const wave of [1, 2, 3]) addUnit(state, 0, 'footman', 0, wave, 'hold')
  addUnit(state, 0, 'footman', 0, 3, 'hold')
  addUnit(state, 0, 'footman', -40, 4, 'hold')
  for (let i = 0; i < 8; i++) {
    addUnit(state, 1, 'cavalry', 6, 1)
    addUnit(state, 1, 'ram', 80, 1)
  }
  assert.equal(orderAdvice(state, 0), "Release your 3 held formations. They're cutting gold income by 30%. Try 3 shieldbearers to blunt cavalry.")
})

test('advice suggests an affordable rebuild when its cooldown is over and the lane is clear', () => {
  const state = createGame()
  const turret = state.turrets[0][0]
  const cost = rebuildCost(turret.kind, turret.tier)
  state.players[0].gold = cost
  turret.hp = 0
  turret.destroyedAt = 0
  assert.doesNotMatch(orderAdvice(state, 0), /rebuild/i)
  state.tick = rebuildTicks(null)
  assert.equal(orderAdvice(state, 0), `Rebuild the Outer turret for ${cost} gold.`)
  addUnit(state, 1, 'footman', turret.x, 1)
  assert.doesNotMatch(orderAdvice(state, 0), /rebuild/i)
  state.units = []
  state.tick = OVERTIME_AT
  state.phase = 'overtime'
  assert.doesNotMatch(orderAdvice(state, 0), /rebuild/i)
})
