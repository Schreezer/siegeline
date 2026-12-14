import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HISTORY_LIMIT, addHistory, readHistory, summarize, type MatchEntry } from '../src/client/history.js'

function memory() {
  const data = new Map<string, string>()
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
}
const entry = (result: MatchEntry['result'], extra: Partial<MatchEntry> = {}): MatchEntry =>
  ({ at: 1, result, mode: 'ai', difficulty: 'recruit', seconds: 600, keepDamage: 0, turrets: 0, ...extra })

test('history keeps the newest matches first and caps its length', () => {
  const storage = memory()
  for (let index = 0; index < HISTORY_LIMIT + 5; index++) addHistory(entry(index % 2 ? 'victory' : 'defeat', { at: index }), storage)
  const list = readHistory(storage)
  assert.equal(list.length, HISTORY_LIMIT)
  assert.equal(list[0]?.at, HISTORY_LIMIT + 4)
})

test('a corrupt or foreign history reads as empty and bad entries are dropped', () => {
  assert.deepEqual(readHistory({ getItem: () => '{not json' }), [])
  assert.deepEqual(readHistory({ getItem: () => JSON.stringify([{ at: 1, result: 'won' }, entry('draw')]) }), [entry('draw')])
})

test('summary counts results and the current streak, optionally filtered', () => {
  const list = [entry('victory'), entry('victory'), entry('defeat', { difficulty: 'scout' }), entry('victory')]
  assert.deepEqual(summarize(list), { wins: 3, losses: 1, draws: 0, streak: { result: 'victory', count: 2 } })
  assert.deepEqual(summarize(list, item => item.difficulty === 'scout'), { wins: 0, losses: 1, draws: 0, streak: { result: 'defeat', count: 1 } })
  assert.equal(summarize([]).streak, null)
})
