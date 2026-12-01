import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FIRST_WAVE_AT, TICK_RATE, UNIT, WAVE_SECONDS, WAVE_TICKS, isRamReady, ramWaveInterval } from '../src/game/catalog.js'
import { applyCommand, createGame, heldWaveCount, stepGame } from '../src/game/sim.js'
import type { Doctrine, GameState, Side, Unit, UnitKind } from '../src/game/types.js'

function advance(state: GameState, until: number) {
  while (state.tick < until && state.winner === null) stepGame(state)
}

function waveTick(wave: number) {
  return FIRST_WAVE_AT + (wave - 1) * WAVE_TICKS
}

function deployWave(state: GameState, wave: number) {
  advance(state, waveTick(wave))
  assert.equal(state.tick, waveTick(wave))
  assert.equal(state.wave, wave)
}

function quietGame() {
  const state = createGame()
  state.players[0].gold = 100000
  state.players[1].composition = {}
  return state
}

function addUnit(state: GameState, side: Side, kind: UnitKind, x: number, overrides: Partial<Unit> = {}) {
  const hp = UNIT[kind].hp
  const unit: Unit = {
    id: state.nextId++, side, kind, wave: 0, x, z: 0, hp, maxHp: hp,
    nextAttack: state.tick, slowUntil: 0, stance: 'hold', ...overrides,
  }
  state.units.push(unit)
  return unit
}

function deployedUnits(state: GameState, side: Side, wave: number) {
  return state.units.filter(unit => unit.side === side && unit.wave === wave)
}

test('waves use a fifteen-second fixed-tick cadence after the unchanged first wave', () => {
  assert.equal(WAVE_SECONDS, 15)
  assert.equal(WAVE_TICKS, 15 * TICK_RATE)
  assert.equal(FIRST_WAVE_AT, 8 * TICK_RATE)

  const state = createGame()
  for (const player of state.players) player.composition = {}
  assert.equal(state.nextWaveAt, FIRST_WAVE_AT)

  advance(state, FIRST_WAVE_AT - 1)
  assert.equal(state.wave, 0)
  assert.equal(state.nextWaveAt, FIRST_WAVE_AT)
  stepGame(state)
  assert.equal(state.wave, 1)
  assert.equal(state.nextWaveAt, FIRST_WAVE_AT + WAVE_TICKS)

  for (const wave of [2, 3, 4]) {
    const expectedAt = waveTick(wave)
    advance(state, expectedAt - 1)
    assert.equal(state.wave, wave - 1)
    assert.equal(state.nextWaveAt, expectedAt)
    stepGame(state)
    assert.equal(state.wave, wave)
    assert.equal(state.nextWaveAt, expectedAt + WAVE_TICKS)
  }
})

test('conditional orders evaluate visible enemies at deployment and again on later waves', () => {
  const state = quietGame()
  assert.ok(applyCommand(state, 0, {
    type: 'orders',
    orders: {
      composition: { footman: 1 },
      conditions: [{ unit: 'archer', atLeast: 2, composition: { archer: 1 } }],
    },
  }).ok)

  addUnit(state, 1, 'archer', 0)
  addUnit(state, 1, 'archer', 0)
  deployWave(state, 1)
  assert.deepEqual(deployedUnits(state, 0, 1).map(unit => unit.kind), ['archer'])

  state.units.length = 0
  deployWave(state, 2)
  assert.deepEqual(deployedUnits(state, 0, 2).map(unit => unit.kind), ['footman'])
})

test('successive held waves release together when the releaseAt count has arrived', () => {
  const state = quietGame()
  assert.ok(applyCommand(state, 0, { type: 'composition', composition: { footman: 1 } }).ok)
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { posture: 'hold', releaseAt: 2 } }).ok)

  deployWave(state, 1)
  const first = deployedUnits(state, 0, 1)[0]
  assert.equal(first.stance, 'hold')
  first.x = 0

  deployWave(state, 2)
  const second = deployedUnits(state, 0, 2)[0]
  assert.equal(second.stance, 'hold')
  assert.equal(heldWaveCount(state, 0), 2)
  assert.equal(heldWaveCount(state, 0, true), 1)
  assert.equal(state.events.some(event => event.kind === 'release'), false)

  second.x = 0
  const nextOrderTick = Math.floor(state.tick / TICK_RATE) * TICK_RATE + TICK_RATE
  advance(state, nextOrderTick)
  assert.equal(heldWaveCount(state, 0), 0)
  assert.ok(state.units.filter(unit => unit.side === 0).every(unit => unit.stance === 'march'))
  assert.ok(state.events.some(event => event.kind === 'release' && event.side === 0))
})

test('undo after several waves restores the prior draft and posture for later deployments', () => {
  const state = quietGame()
  assert.ok(applyCommand(state, 0, { type: 'composition', composition: { footman: 1 } }).ok)
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: { composition: { archer: 1 }, posture: 'hold' } }).ok)

  deployWave(state, 1)
  assert.deepEqual(deployedUnits(state, 0, 1).map(unit => unit.kind), ['archer'])
  state.units.length = 0
  deployWave(state, 2)
  assert.deepEqual(deployedUnits(state, 0, 2).map(unit => unit.kind), ['archer'])
  assert.equal(state.players[0].posture, 'hold')

  assert.ok(applyCommand(state, 0, { type: 'undo' }).ok)
  assert.deepEqual(state.players[0].composition, { footman: 1 })
  assert.equal(state.players[0].posture, 'march')
  assert.deepEqual(state.players[0].orders, {})
  assert.equal(state.players[0].pendingOrders, null)

  state.units.length = 0
  deployWave(state, 3)
  const restored = deployedUnits(state, 0, 3)
  assert.deepEqual(restored.map(unit => unit.kind), ['footman'])
  assert.equal(restored[0].stance, 'march')
})

test('rams deploy only when the canonical wave cooldown makes them eligible', () => {
  assert.equal(ramWaveInterval(null) * WAVE_SECONDS, 90)
  assert.equal(ramWaveInterval('siege') * WAVE_SECONDS, 60)

  for (const doctrine of [null, 'siege'] as const satisfies readonly (Doctrine | null)[]) {
    const state = quietGame()
    const player = state.players[0]
    player.keep = 3
    player.doctrine = doctrine
    player.composition = { ram: 1 }
    const interval = ramWaveInterval(doctrine)
    assert.ok(Number.isInteger(interval))
    assert.ok(isRamReady(player, FIRST_WAVE_AT))

    const ramWaves: number[] = []
    for (let wave = 1; wave <= 1 + interval; wave++) {
      const eligible = isRamReady(player, waveTick(wave))
      deployWave(state, wave)
      const rams = deployedUnits(state, 0, wave).filter(unit => unit.kind === 'ram')
      assert.equal(rams.length, eligible ? 1 : 0, `${doctrine ?? 'standard'} wave ${wave}`)
      if (rams.length) {
        assert.equal(player.lastRamAt, waveTick(wave))
        ramWaves.push(wave)
      }
      state.units.length = 0
    }
    assert.deepEqual(ramWaves, [1, 1 + interval])
  }
})
