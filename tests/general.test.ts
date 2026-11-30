import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseDispatch, readback } from '../src/server/general.js'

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
