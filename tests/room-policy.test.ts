import assert from 'node:assert/strict'
import { test } from 'node:test'
import { waitingExpiryAction } from '../src/worker/room-policy.js'

test('quick matches close when a guest never connects', () => {
  assert.equal(waitingExpiryAction('quick', 0), 'close-host')
  assert.equal(waitingExpiryAction('quick', 1), 'close-opponent')
})

test('invite rooms keep the host waiting and free an abandoned guest seat', () => {
  assert.equal(waitingExpiryAction('invite', 0), 'close-host')
  assert.equal(waitingExpiryAction('invite', 1), 'clear-guest')
})

test('solo rooms only ever close for the host', () => {
  assert.equal(waitingExpiryAction('solo', 0), 'close-host')
  assert.equal(waitingExpiryAction('solo', 1), 'clear-guest')
})
