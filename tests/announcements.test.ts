import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectAnnouncements, freshAnnouncerMemory } from '../src/client/announcements.js'
import type { MatchView } from '../src/game/protocol.js'
import type { GameEvent, Side } from '../src/game/types.js'

type View = Pick<MatchView, 'side' | 'heroes' | 'events' | 'tick' | 'keeps' | 'winner'>

function view(events: Partial<GameEvent>[], options: { side?: Side; tick?: number; own?: number; enemy?: number; enemyVisible?: boolean } = {}): View {
  const keep = (hp: number, visible = true) => ({ hp, maxHp: 1000, visible }) as MatchView['keeps'][0]
  const side = options.side ?? 0
  const own = keep(options.own ?? 1000)
  const enemy = keep(options.enemy ?? 1000, options.enemyVisible ?? true)
  return {
    side,
    heroes: null,
    tick: options.tick ?? 100,
    winner: null,
    keeps: (side === 0 ? [own, enemy] : [enemy, own]) as MatchView['keeps'],
    events: events.map((event, index) => ({ id: index + 1, tick: 100, kind: 'phase', text: '', ...event }) as GameEvent),
  }
}

test('turret falls read from the viewer side', () => {
  const memory = freshAnnouncerMemory()
  const [lost, destroyed] = collectAnnouncements(view([
    { kind: 'turretDown', side: 0, text: 'Outer Arrow turret falls' },
    { kind: 'turretDown', side: 1, text: 'Inner Mortar turret falls' },
  ]), memory)
  assert.equal(lost?.title, 'Your turret has fallen')
  assert.equal(lost?.subtitle, 'Outer Arrow')
  assert.equal(lost?.tone, 'enemy')
  assert.equal(destroyed?.title, 'Enemy turret destroyed')
  assert.equal(destroyed?.tone, 'ally')
})

test('the first hero kill is first blood, later kills are not', () => {
  const memory = freshAnnouncerMemory()
  const first = collectAnnouncements(view([{ kind: 'heroDown', side: 1, text: 'Ranger slain (+120g)' }]), memory)
  assert.equal(first[0]?.title, 'First blood')
  assert.match(first[0]?.subtitle ?? '', /\+120 gold/)
  const second = collectAnnouncements(view([
    { kind: 'heroDown', side: 1, text: 'Ranger slain (+120g)' },
    { kind: 'heroDown', side: 0, text: 'Vanguard falls' },
  ]), memory)
  assert.equal(second.length, 1)
  assert.equal(second[0]?.title, 'Your hero has fallen')
})

test('events are announced once and stale ones are skipped but still count for first blood', () => {
  const memory = freshAnnouncerMemory()
  const stale = view([{ kind: 'heroDown', side: 1, text: 'Ranger falls', tick: 10 }], { tick: 500 })
  assert.deepEqual(collectAnnouncements(stale, memory), [])
  assert.equal(memory.firstBlood, true)
  assert.deepEqual(collectAnnouncements(stale, memory), [])
})

test('phase changes, the first wave and the ultimate unlock are called out', () => {
  const memory = freshAnnouncerMemory()
  const list = collectAnnouncements(view([
    { kind: 'wave', side: 0, text: 'Wave 1 deployed · 5 units' },
    { kind: 'wave', side: 1, text: 'Wave 1 deployed · 5 units' },
    { kind: 'wave', side: 0, text: 'Wave 2 deployed · 5 units' },
    { kind: 'heroLevel', side: 0, text: 'Level 4' },
    { kind: 'heroLevel', side: 1, text: 'Level 4' },
    { kind: 'phase', text: 'Midgame' },
    { kind: 'phase', text: 'Overtime' },
  ]), memory)
  assert.deepEqual(list.map(item => item.title), ['The armies march', 'Ultimate unlocked', 'Overtime'])
})

test('Keep thresholds fire once each, and the rival Keep only while visible', () => {
  const memory = freshAnnouncerMemory()
  assert.deepEqual(collectAnnouncements(view([], { own: 700 }), memory).map(item => item.subtitle), ['75% remaining'])
  assert.deepEqual(collectAnnouncements(view([], { own: 690 }), memory), [])
  assert.deepEqual(collectAnnouncements(view([], { own: 200 }), memory).map(item => item.subtitle), ['25% remaining'])
  assert.deepEqual(collectAnnouncements(view([], { enemy: 400, enemyVisible: false }), memory), [])
  assert.deepEqual(collectAnnouncements(view([], { enemy: 400 }), memory).map(item => item.title), ['Enemy Keep breached'])
})

test('the Warden waking and each claim get their own call', () => {
  const memory = freshAnnouncerMemory()
  const [wake, ours, theirs] = collectAnnouncements(view([
    { kind: 'warden', text: 'The Warden awakens' },
    { kind: 'warden', side: 0, text: "Warden's Blessing claimed (+60g)" },
    { kind: 'warden', side: 1, text: "Warden's Blessing claimed (+60g)" },
  ]), memory)
  assert.equal(wake?.voice, 'warden-awakens')
  assert.equal(ours?.voice, 'warden-ally')
  assert.equal(ours?.tone, 'epic')
  assert.equal(theirs?.voice, 'warden-enemy')
  assert.equal(theirs?.tone, 'enemy')
})
