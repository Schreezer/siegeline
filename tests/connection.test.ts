import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HEARTBEAT_TIMEOUT_MS, heartbeatTimedOut, RECONNECT_WINDOW_MS, retryDelay } from '../src/client/reconnect.js'

test('reconnect backoff grows to its cap and ends at the terminal window', () => {
  assert.equal(retryDelay(0, 0), 500)
  assert.equal(retryDelay(1, 0), 1_000)
  assert.equal(retryDelay(10, 0), 6_000)
  assert.equal(retryDelay(0, RECONNECT_WINDOW_MS - 100), 100)
  assert.equal(retryDelay(0, RECONNECT_WINDOW_MS), null)
})

test('a peer is considered lost only after the heartbeat timeout', () => {
  assert.equal(heartbeatTimedOut(1_000, 1_000 + HEARTBEAT_TIMEOUT_MS - 1), false)
  assert.equal(heartbeatTimedOut(1_000, 1_000 + HEARTBEAT_TIMEOUT_MS), true)
})
