import assert from 'node:assert/strict'
import { test } from 'node:test'
import { freshMatchRecord, keepChart, recordView, resultRows } from '../src/client/match-stats.js'
import type { MatchView } from '../src/game/protocol.js'
import type { GameEvent } from '../src/game/types.js'

const keep = (hp: number, visible = true) => ({ hp, maxHp: 1000, visible }) as MatchView['keeps'][0]
function view(tick: number, own: number, enemy: number, enemyVisible: boolean, events: Partial<GameEvent>[] = []) {
  return {
    tick,
    side: 0 as const,
    keeps: [keep(own), keep(enemy, enemyVisible)] as MatchView['keeps'],
    units: [{ side: 0 }, { side: 0 }, { side: 1 }] as MatchView['units'],
    events: events.map((event, index) => ({ id: index + 1, tick, kind: 'phase', text: '', ...event }) as GameEvent),
  }
}

test('samples Keep health every five seconds and leaves the unseen rival blank', () => {
  const record = freshMatchRecord()
  recordView(record, view(0, 1000, 1000, false))
  recordView(record, view(20, 900, 1000, false))
  recordView(record, view(50, 800, 600, true))
  assert.deepEqual(record.samples, [{ second: 0, own: 100, enemy: null }, { second: 5, own: 80, enemy: 60 }])
  assert.deepEqual(record.peakArmy, [2, 1])
  assert.match(keepChart(record.samples), /<svg/)
})

test('counts each hero kill once for the killer', () => {
  const record = freshMatchRecord()
  const events = [{ kind: 'heroDown', side: 1, text: 'Ranger falls' }, { kind: 'heroDown', side: 0, text: 'Vanguard falls' }, { kind: 'heroDown', side: 1, text: 'Ranger falls' }] as Partial<GameEvent>[]
  recordView(record, view(0, 1000, 1000, true, events))
  recordView(record, view(10, 1000, 1000, true, events))
  assert.deepEqual(record.heroKills, [2, 1])
})

test('result rows compare both sides and mark the better one', () => {
  const rows = resultRows({
    side: 1,
    keeps: [keep(400), keep(1000)] as MatchView['keeps'],
    heroes: null,
    players: [{ keep: 2, stats: { kills: 10, turretKills: 1, spawned: 50 } }, { keep: 3, stats: { kills: 30, turretKills: 3, spawned: 60 } }],
  }, freshMatchRecord())
  const damage = rows.find(row => row.label === 'Keep damage dealt')!
  assert.deepEqual([damage.you, damage.rival, damage.better], ['600', '0', 'you'])
  assert.deepEqual(rows.find(row => row.label === 'Keep tier'), { label: 'Keep tier', you: 'III', rival: 'II', better: 'you' })
  assert.equal(rows.some(row => row.label === 'Heroes slain'), false)
})

test('turning points are recorded from the viewer side and drawn on the chart', () => {
  const record = freshMatchRecord()
  const keeps = [{ hp: 100, maxHp: 100, visible: true }, { hp: 100, maxHp: 100, visible: true }] as never
  recordView(record, { tick: 600, side: 0, keeps, units: [], events: [
    { id: 1, tick: 300, kind: 'turretDown', side: 1, text: 'Outer Arrow turret falls' },
    { id: 2, tick: 400, kind: 'heroDown', side: 0, text: 'Vanguard hero falls' },
    { id: 3, tick: 500, kind: 'warden', side: 0, text: "Warden's Blessing claimed (+60g)" },
    { id: 4, tick: 550, kind: 'warden', text: 'The Warden awakens' },
  ] })
  assert.deepEqual(record.moments.map(moment => [moment.kind, moment.good]), [['turret', true], ['hero', false], ['warden', true]])
  const svg = keepChart([{ second: 0, own: 100, enemy: 100 }, { second: 60, own: 90, enemy: 80 }], 420, 132, record.moments)
  assert.equal((svg.match(/chart-moment/g) ?? []).length, 3)
  assert.match(svg, /Enemy Outer Arrow turret destroyed/)
})
