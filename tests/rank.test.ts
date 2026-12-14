import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyRankResult, lpChange, rankFor, readRank } from '../src/client/rank.js'

function memoryStorage() {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value) } }
}

test('points map to tiers of four divisions', () => {
  assert.equal(rankFor(0).label, 'Iron IV')
  assert.equal(rankFor(99).label, 'Iron IV')
  assert.equal(rankFor(100).label, 'Iron III')
  assert.equal(rankFor(399).label, 'Iron I')
  assert.equal(rankFor(400).label, 'Bronze IV')
  assert.equal(rankFor(1450).label, 'Gold II')
  assert.equal(rankFor(1450).lp, 50)
  assert.equal(rankFor(99999).label, 'Diamond I')
})

test('stronger bots pay more for a win and cost less for a loss', () => {
  const iron = 50
  assert.ok(lpChange(iron, { result: 'victory', mode: 'ai', difficulty: 'captain' }) > lpChange(iron, { result: 'victory', mode: 'ai', difficulty: 'recruit' }))
  assert.ok(-lpChange(iron, { result: 'defeat', mode: 'ai', difficulty: 'captain' }) < -lpChange(iron, { result: 'defeat', mode: 'ai', difficulty: 'recruit' }))
  // A Gold player beating Recruit earns almost nothing.
  assert.ok(lpChange(1250, { result: 'victory', mode: 'ai', difficulty: 'recruit' }) <= 5)
  assert.equal(lpChange(500, { result: 'draw', mode: 'ai', difficulty: 'scout' }), 0)
})

test('results are stored, never drop below zero, and report promotions', () => {
  const storage = memoryStorage()
  const loss = applyRankResult({ result: 'defeat', mode: 'ai', difficulty: 'recruit' }, storage)
  assert.equal(loss.state.points, 0)
  assert.equal(loss.change, 0)
  storage.setItem('siegeline.rank', JSON.stringify({ points: 95, games: 4 }))
  const win = applyRankResult({ result: 'victory', mode: 'ai', difficulty: 'scout' }, storage)
  assert.equal(win.promoted, true)
  assert.equal(win.after.label, 'Iron III')
  assert.equal(readRank(storage).games, 5)
})
