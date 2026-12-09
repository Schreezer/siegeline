import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replyText, stampReply } from '../src/client/general-reply.js'

test('a general reply is stamped with its arrival time and goes stale after the next wave', () => {
  const stamp = stampReply(null, '6/6 slots', 176 * 20, 3)
  assert.deepEqual(replyText(stamp, 20, 3), { text: '02:56 · 6/6 slots', stale: false })
  assert.equal(replyText(stamp, 20, 4).stale, true)
  assert.equal(stampReply(stamp, '6/6 slots', 999, 5), stamp)
  assert.deepEqual(replyText(stampReply(stamp, '', 999, 5), 20, 5), { text: '—', stale: false })
})
