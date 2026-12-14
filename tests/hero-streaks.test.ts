import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectAnnouncements, freshAnnouncerMemory } from '../src/client/announcements.js'
import { applyHeroDamage } from '../src/game/combat.js'
import { heroBountyGold, heroShutdownGold } from '../src/game/heroes.js'
import { createGame } from '../src/game/sim.js'
import type { GameState, Side } from '../src/game/types.js'
import { matchView } from '../src/game/protocol.js'

function kill(state: GameState, victim: Side) {
  const hero = state.heroes![victim]
  hero.hp = 5
  hero.x = 0
  hero.z = 0
  applyHeroDamage(state, [{ target: { type: 'hero', hero }, amount: 50, sourceSide: victim === 0 ? 1 : 0 }])
  const event = state.events.findLast(item => item.kind === 'heroDown')!
  // Bring the victim back for the next round.
  hero.hp = hero.maxHp
  hero.respawnAt = 0
  return event
}

test('shutdown gold grows with the streak and caps', () => {
  assert.equal(heroShutdownGold(undefined), 0)
  assert.equal(heroShutdownGold(1), 0)
  assert.equal(heroShutdownGold(2), 40)
  assert.equal(heroShutdownGold(4), 120)
  assert.equal(heroShutdownGold(9), 160)
})

test('kills build a streak, and killing the streaker pays the shutdown', () => {
  const state = createGame({ heroes: true, heroClasses: ['ranger', 'vanguard'] })
  state.tick = 100
  for (let round = 1; round <= 3; round++) {
    const event = kill(state, 1)
    assert.equal(event.kind, 'heroDown')
    assert.equal(event.streak, round)
    assert.equal(state.heroes![0].streak, round)
  }
  assert.equal(matchView(state, 1).heroes?.[0]?.streak ?? matchView(state, 0).heroes?.[0]?.streak, 3)
  const gold = state.players[1].gold
  const event = kill(state, 0)
  assert.equal(event.shutdown, heroShutdownGold(3))
  assert.equal(state.players[1].gold, gold + heroBountyGold(state.heroes![0].level) + heroShutdownGold(3))
  assert.equal(state.heroes![0].streak, undefined, 'dying clears the streak')
  assert.equal(state.heroes![1].streak, 1)
})

test('the announcer calls sprees and shutdowns from either side', () => {
  const base = { heroes: null, tick: 100, winner: null, keeps: [{ hp: 1, maxHp: 1, visible: true }, { hp: 1, maxHp: 1, visible: true }] } as const
  const memory = freshAnnouncerMemory()
  memory.firstBlood = true
  const calls = collectAnnouncements({
    ...base, side: 0, keeps: base.keeps as never,
    events: [
      { id: 1, tick: 100, kind: 'heroDown', side: 1, text: 'Vanguard hero slain (+62g)', streak: 3 },
      { id: 2, tick: 100, kind: 'heroDown', side: 0, text: 'Ranger hero slain (+142g)', streak: 4 },
      { id: 3, tick: 100, kind: 'heroDown', side: 1, text: 'Vanguard hero slain (+142g)', shutdown: 80, streak: 1 },
    ],
  }, memory)
  assert.deepEqual(calls.map(call => [call.title, call.voice]), [
    ['Killing spree', 'killing-spree'],
    ['Enemy rampage', 'rampage'],
    ['Shut down!', 'shutdown'],
  ])
})

test('a trade kill pays shutdowns from the streaks before the trade and leaves no streak on the dead', () => {
  for (const streaker of [0, 1] as const) {
    const state = createGame({ heroes: true, heroClasses: ['ranger', 'vanguard'] })
    const [a, b] = state.heroes!
    for (const hero of [a, b]) { hero.hp = 5; hero.x = 0; hero.z = 0 }
    state.heroes![streaker].streak = 3
    const gold = [state.players[0].gold, state.players[1].gold]
    applyHeroDamage(state, [
      { target: { type: 'hero', hero: a }, amount: 50, sourceSide: 1 },
      { target: { type: 'hero', hero: b }, amount: 50, sourceSide: 0 },
    ])
    assert.equal(a.hp, 0)
    assert.equal(b.hp, 0)
    assert.equal(a.streak, undefined)
    assert.equal(b.streak, undefined)
    const other = streaker === 0 ? 1 : 0
    assert.equal(state.players[other].gold - gold[other], heroBountyGold(1) + heroShutdownGold(3), 'the side that ended the streak gets the shutdown')
    assert.equal(state.players[streaker].gold - gold[streaker], heroBountyGold(1), 'the streaker gets only the bounty')
    assert.ok(state.events.filter(event => event.kind === 'heroDown').every(event => !event.streak))
  }
})
