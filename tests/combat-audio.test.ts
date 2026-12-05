import assert from 'node:assert/strict'
import { test } from 'node:test'
import { diffSnapshots, VoiceBudget } from '../src/client/combat-audio.js'
import type { HeroView, MatchView } from '../src/game/protocol.js'
import type { GameEvent, Keep, Side, Turret, TurretKind, Unit, UnitKind } from '../src/game/types.js'

function unit(id: number, side: Side, kind: UnitKind, overrides: Partial<Unit> = {}): Unit {
  return { id, side, kind, wave: 1, x: 0, z: 0, hp: 100, maxHp: 100, nextAttack: 0, slowUntil: 0, stance: 'march', ...overrides }
}

function turret(side: Side, slot: 0 | 1 | 2, kind: TurretKind, overrides: Partial<Turret> = {}): Turret & { visible: boolean } {
  return {
    side, slot, kind, tier: 1, x: side === 0 ? -30 : 30, hp: 100, maxHp: 100,
    nextAttack: 0, destroyedAt: null, swap: null, visible: true, ...overrides,
  }
}

function keep(side: Side, overrides: Partial<Keep> = {}): Keep & { visible: boolean } {
  return { x: side === 0 ? -65 : 65, hp: 100, maxHp: 100, visible: true, ...overrides }
}

function view(overrides: Partial<MatchView> = {}): MatchView {
  return {
    tick: 1,
    nextWaveAt: 100,
    wave: 1,
    phase: 'opening',
    winner: null,
    endReason: null,
    side: 0,
    own: { gold: 0, keep: 1, mine: 0, weapons: 0, armor: 0, doctrine: null, composition: {}, posture: 'march', lastRamAt: null, rallyUntil: 0, rallyWave: null, cooldowns: { rally: 0, bombard: 0, repair: 0, recall: 0 }, orders: {}, pendingOrders: null, undoOrders: null, stats: { kills: 0, turretKills: 0, spawned: 0 } },
    players: [{}, {}],
    keeps: [keep(0), keep(1)],
    turrets: [
      [turret(0, 0, 'arrow'), turret(0, 1, 'arrow'), turret(0, 2, 'arrow')],
      [turret(1, 0, 'arrow'), turret(1, 1, 'arrow'), turret(1, 2, 'arrow')],
    ],
    heroes: null,
    heroZones: [],
    visibility: { sources: [{ x: 0, z: 0, radius: 100 }] },
    units: [],
    effects: [],
    events: [],
    ...overrides,
  } as unknown as MatchView
}

function event(id: number, tick: number, kind: GameEvent['kind'], overrides: Partial<GameEvent> = {}): GameEvent {
  return { id, tick, kind, text: kind, ...overrides }
}

function hero(side: Side, kind: HeroView['kind'], overrides: Partial<HeroView> = {}): HeroView {
  return {
    side, kind, level: 1, x: 0, z: 0, hp: 100, maxHp: 100, destination: { x: 0, z: 0 },
    moveSequence: 0, cooldowns: [0, 0, 0, 0], nextAttack: 0, respawnAt: 0, lastHurtAt: 0, ...overrides,
  } as HeroView
}

test('no cues are produced without a previous snapshot', () => {
  assert.deepEqual(diffSnapshots(null, view()), [])
})

test('unit HP drops produce a hit cue at the defender', () => {
  const before = view({ tick: 10, units: [unit(1, 0, 'footman', { x: 4, hp: 100 })] })
  const after = view({ tick: 11, units: [unit(1, 0, 'footman', { x: 4, hp: 80 })] })
  const cues = diffSnapshots(before, after)
  assert.equal(cues.length, 1)
  assert.equal(cues[0]!.cue, 'melee-hit')
  assert.equal(cues[0]!.x, 4)
})

test('attacker kind selects arrow and magic hit cues', () => {
  const before = view({ tick: 10, units: [unit(1, 1, 'footman', { x: 4, hp: 100 })] })
  const arrow = diffSnapshots(before, view({
    tick: 11,
    units: [unit(1, 1, 'footman', { x: 4, hp: 80 }), unit(2, 0, 'archer', { x: 2, strike: { x: 4, z: 0, tick: 11 } })],
  }))
  assert.equal(arrow[0]!.cue, 'arrow-hit')

  const magic = diffSnapshots(before, view({
    tick: 11,
    units: [unit(1, 1, 'footman', { x: 4, hp: 80 }), unit(2, 0, 'mage', { x: 2, strike: { x: 4, z: 0, tick: 11 } })],
  }))
  assert.equal(magic[0]!.cue, 'magic-hit')
})

test('dead units that disappear produce a death cue, fogged ones do not', () => {
  const dead = view({ tick: 10, units: [unit(1, 1, 'archer', { x: 4, hp: 0 })] })
  assert.equal(diffSnapshots(dead, view({ tick: 11, units: [] }))[0]!.cue, 'death')

  const fogged = view({ tick: 10, units: [unit(1, 1, 'archer', { x: 4, hp: 40 })] })
  assert.deepEqual(diffSnapshots(fogged, view({ tick: 11, units: [], visibility: { sources: [] } })), [])
})

test('a removed enemy at the fog edge fades instead of playing a death cue', () => {
  const visibility = { sources: [{ x: 0, z: 0, radius: 25 }] }
  const before = view({ tick: 10, units: [unit(1, 1, 'archer', { x: 24, hp: 100 })], visibility })
  assert.deepEqual(diffSnapshots(before, view({ tick: 11, units: [], visibility })), [])
})

test('a removed enemy well inside vision still plays a death cue', () => {
  const visibility = { sources: [{ x: 0, z: 0, radius: 25 }] }
  const before = view({ tick: 10, units: [unit(1, 1, 'archer', { x: 23, hp: 100 })], visibility })
  assert.equal(diffSnapshots(before, view({ tick: 11, units: [], visibility }))[0]!.cue, 'death')
})

test('a removed own unit is always a death cue', () => {
  const visibility = { sources: [] }
  const before = view({ tick: 10, units: [unit(1, 0, 'footman', { x: 40, hp: 100 })], visibility })
  assert.equal(diffSnapshots(before, view({ tick: 11, units: [], visibility }))[0]!.cue, 'death')
})

test('wave events fire the horn once and are deduplicated by event id', () => {
  const before = view({ tick: 10 })
  const wave = event(1, 11, 'wave', { side: 0, x: -65 })
  const first = diffSnapshots(before, view({ tick: 11, wave: 2, events: [wave] }))
  assert.equal(first[0]!.cue, 'wave-horn')
  assert.equal(first[0]!.x, -65)

  const second = diffSnapshots(view({ tick: 11, wave: 2, events: [wave] }), view({ tick: 12, wave: 2, events: [wave] }))
  assert.deepEqual(second, [])
})

test('a wave counter bump without an event still sounds the horn', () => {
  const cues = diffSnapshots(view({ tick: 10, wave: 1 }), view({ tick: 11, wave: 2 }))
  assert.equal(cues[0]!.cue, 'wave-horn')
})

test('turret damage and destruction are reported separately', () => {
  const before = view({ tick: 10 })
  const damaged = view({ tick: 11 })
  damaged.turrets[1][0].hp = 60
  assert.equal(diffSnapshots(before, damaged)[0]!.cue, 'ram-impact')

  const destroyed = view({ tick: 11, events: [event(1, 11, 'turretDown', { side: 1, x: 30 })] })
  destroyed.turrets[1][0].hp = 0
  const cues = diffSnapshots(before, destroyed)
  assert.equal(cues.filter(cue => cue.cue === 'turret-destroyed').length, 1)
  assert.equal(cues.filter(cue => cue.cue === 'ram-impact').length, 0)
})

test('turret fire and mortar impact are cued', () => {
  const arrow = view({ tick: 11 })
  arrow.turrets[0][0].strike = { x: 2, z: 0, tick: 11 }
  assert.equal(diffSnapshots(view({ tick: 10 }), arrow)[0]!.cue, 'turret-arrow')

  const mortar = view({ tick: 11 })
  mortar.turrets[0][1] = turret(0, 1, 'mortar', { strike: { x: 2, z: 0, tick: 11 } })
  const cues = diffSnapshots(view({ tick: 10 }), mortar)
  assert.equal(cues[0]!.cue, 'mortar-fire')
  assert.equal(cues[1]!.cue, 'mortar-blast')
  assert.equal(cues[1]!.delayMs, 320)
})

test('a turret arrow hit is reported on the unit it damaged', () => {
  const before = view({ tick: 10, units: [unit(1, 1, 'footman', { x: 4, hp: 100 })] })
  const after = view({ tick: 11, units: [unit(1, 1, 'footman', { x: 4, hp: 80 })] })
  after.turrets[0][0].strike = { x: 4, z: 0, tick: 11 }
  const cues = diffSnapshots(before, after)
  assert.ok(cues.some(cue => cue.cue === 'turret-arrow'))
  assert.ok(cues.some(cue => cue.cue === 'arrow-hit' && cue.x === 4))
})

test('keep damage and the low-keep threshold are cued', () => {
  const before = view({ tick: 10 })
  const after = view({ tick: 11 })
  after.keeps[0].hp = 70
  assert.equal(diffSnapshots(before, after)[0]!.cue, 'keep-hit')

  const low = view({ tick: 12 })
  low.keeps[0].hp = 25
  const cues = diffSnapshots(after, low)
  assert.ok(cues.some(cue => cue.cue === 'low-keep'))
  assert.deepEqual(diffSnapshots(low, view({ tick: 13 })).filter(cue => cue.cue === 'low-keep'), [])
})

test('hero skill events pick a class cue', () => {
  const before = view({ tick: 10, heroes: [hero(0, 'vanguard'), hero(1, 'arcanist')] })
  const after = view({
    tick: 11,
    heroes: [hero(0, 'vanguard'), hero(1, 'arcanist')],
    events: [event(1, 11, 'heroSkill', { side: 1, skill: 2, x: 6, z: 1 })],
  })
  const cues = diffSnapshots(before, after)
  assert.equal(cues[0]!.cue, 'hero-arcanist')
  assert.equal(cues[0]!.x, 6)
})

test('cavalry movement emits a hoof cue', () => {
  const cues = diffSnapshots(
    view({ tick: 10, units: [unit(1, 0, 'cavalry', { x: 1 })] }),
    view({ tick: 11, units: [unit(1, 0, 'cavalry', { x: 1.4 })] }),
  )
  assert.equal(cues[0]!.cue, 'hoof')
})

test('VoiceBudget enforces per-cue cooldowns and voice limits', () => {
  let now = 0
  const budget = new VoiceBudget(() => now)
  assert.equal(budget.tryAcquire('melee', 100, 2), true)
  now = 50
  assert.equal(budget.tryAcquire('melee', 100, 2), false, 'cooldown blocks')
  now = 100
  assert.equal(budget.tryAcquire('melee', 100, 2), true)
  now = 300
  assert.equal(budget.tryAcquire('melee', 100, 2), false, 'voice limit blocks')
  budget.release('melee')
  now = 400
  assert.equal(budget.tryAcquire('melee', 100, 2), true)
  assert.equal(budget.activeCount('melee'), 2)
})

test('VoiceBudget caps total voices and keeps cues independent', () => {
  let now = 0
  const budget = new VoiceBudget(() => now)
  assert.equal(budget.tryAcquire('melee', 0, 5, 2), true)
  assert.equal(budget.tryAcquire('arrow', 0, 5, 2), true)
  now = 10
  assert.equal(budget.tryAcquire('magic', 0, 5, 2), false, 'global cap blocks')
  budget.release('melee')
  assert.equal(budget.tryAcquire('magic', 0, 5, 2), true)
  assert.equal(budget.totalActive, 2)
})
