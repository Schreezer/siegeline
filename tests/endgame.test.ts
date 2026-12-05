import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ENDGAME_WAVE_TICKS, MAX_TICKS, OVERTIME_AT, OVERTIME_SPEED_BOOST, SUDDEN_AT, TICK_RATE, UNIT, WAVE_TICKS, isRamReady, ramCooldownTicks } from '../src/game/catalog.js'
import { stepCombat } from '../src/game/combat.js'
import { keepDamageDealt } from '../src/game/outcome.js'
import { matchView } from '../src/game/protocol.js'
import { applyCommand, createGame, stepGame } from '../src/game/sim.js'
import type { GameState, Phase } from '../src/game/types.js'
import { generalSnapshot } from '../src/server/general.js'

function quietGame(tick: number, phase: Phase, nextWaveAt: number) {
  const state = createGame()
  state.tick = tick
  state.phase = phase
  state.nextWaveAt = nextWaveAt
  for (const player of state.players) player.composition = {}
  return state
}

function advance(state: GameState, until: number) {
  while (state.tick < until && state.winner === null) stepGame(state)
}

test('overtime shortens the wave in progress and sudden death keeps the ten-second cadence', () => {
  const state = quietGame(OVERTIME_AT - 1, 'late', OVERTIME_AT + 8 * TICK_RATE)
  state.wave = 80
  assert.equal(generalSnapshot(state, 0).waveSeconds, 15)
  stepGame(state)
  assert.equal(state.phase, 'overtime')
  assert.equal(state.nextWaveAt, OVERTIME_AT + 3 * TICK_RATE)
  assert.equal(generalSnapshot(state, 0).waveSeconds, 10)
  assert.equal(generalSnapshot(state, 0).secondsUntilWave, 3)
  assert.equal(generalSnapshot(state, 0).phaseSecondsRemaining, 300)
  const firstOvertimeWave = state.nextWaveAt
  advance(state, firstOvertimeWave - 1)
  assert.equal(state.wave, 80)
  stepGame(state)
  assert.equal(state.wave, 81)
  assert.equal(state.nextWaveAt, firstOvertimeWave + ENDGAME_WAVE_TICKS)

  advance(state, SUDDEN_AT)
  assert.equal(state.phase, 'sudden')
  assert.equal(state.nextWaveAt, SUDDEN_AT + 3 * TICK_RATE)
  assert.equal(generalSnapshot(state, 0).waveSeconds, 10)
  assert.equal(generalSnapshot(state, 0).phaseSecondsRemaining, 300)
  const firstSuddenWave = state.nextWaveAt
  advance(state, firstSuddenWave)
  assert.equal(state.nextWaveAt, firstSuddenWave + ENDGAME_WAVE_TICKS)
})

test('income per minute stays fixed and a wave has proportionally lower unit cost', () => {
  function goldPerWave(phase: Phase, tick: number, interval: number) {
    const state = quietGame(tick, phase, tick + interval)
    state.players[0].composition = { archer: 1 }
    advance(state, tick + interval)
    assert.equal(state.units.length, 1)
    return state.players[0].gold - 300
  }
  const late = goldPerWave('late', OVERTIME_AT - 30 * TICK_RATE, WAVE_TICKS)
  const overtime = goldPerWave('overtime', OVERTIME_AT, ENDGAME_WAVE_TICKS)
  assert.ok(Math.abs(late - (9 * 15 - 15)) < .001)
  assert.ok(Math.abs(overtime - (9 * 10 - 10)) < .001)
  assert.ok(Math.abs(late * 4 - overtime * 6) < .001)
})

test('troops on both sides keep the movement boost through sudden death', () => {
  function movement(phase: Phase, tick: number) {
    const state = quietGame(tick, phase, tick + 10 * TICK_RATE)
    for (const side of [0, 1] as const) state.units.push({
      id: state.nextId++, side, kind: 'archer', wave: 1, x: side === 0 ? -40 : 40, z: 0,
      hp: UNIT.archer.hp, maxHp: UNIT.archer.hp, nextAttack: 0, slowUntil: 0, stance: 'march',
    })
    stepCombat(state)
    return state.units.map(unit => Math.round((40 - Math.abs(unit.x)) * 100) / 100)
  }
  const ordinary = Math.round(UNIT.archer.speed / TICK_RATE * 100) / 100
  const boosted = Math.round(UNIT.archer.speed * (1 + OVERTIME_SPEED_BOOST) / TICK_RATE * 100) / 100
  assert.deepEqual(movement('late', OVERTIME_AT - 1), [ordinary, ordinary])
  assert.deepEqual(movement('overtime', OVERTIME_AT), [boosted, boosted])
  assert.deepEqual(movement('sudden', SUDDEN_AT), [boosted, boosted])
})

test('sudden death immediately weakens Keeps and their damage multiplier keeps rising', () => {
  function strike(phase: Phase, tick: number) {
    const state = quietGame(tick, phase, tick + ENDGAME_WAVE_TICKS)
    state.effects.push({ side: 0, ability: 'bombard', until: tick, x: state.keeps[1].x })
    stepCombat(state)
    return keepDamageDealt(state, 0)
  }
  const overtime = strike('overtime', SUDDEN_AT - 1)
  const first = strike('sudden', SUDDEN_AT)
  const second = strike('sudden', SUDDEN_AT + ENDGAME_WAVE_TICKS)
  assert.ok(first > overtime * 2.5)
  assert.ok(second > first)
})

test('a 30-minute tiebreak gives the win for as little as one hundredth of Keep HP', () => {
  const state = quietGame(MAX_TICKS - 1, 'sudden', MAX_TICKS + ENDGAME_WAVE_TICKS)
  state.keeps[0].hp = 5000.01
  state.keeps[1].hp = 5000
  stepGame(state)
  assert.equal(state.winner, 0)
  assert.equal(state.endReason, 'tiebreak')
  assert.deepEqual([keepDamageDealt(state, 0), keepDamageDealt(state, 1)], [1000, 999.99])
  assert.equal(matchView(state, 1).endReason, 'tiebreak')
  stepGame(state)
  assert.equal(state.tick, MAX_TICKS)
})

test('only equal Keep damage draws at the cap, and a Keep falling on the cap tick still decides the battle', () => {
  const state = quietGame(MAX_TICKS - 1, 'sudden', MAX_TICKS + ENDGAME_WAVE_TICKS)
  state.keeps[0].hp = state.keeps[1].hp = 5000
  stepGame(state)
  assert.equal(state.winner, 'draw')
  assert.equal(state.endReason, 'tiebreak')

  const falling = quietGame(MAX_TICKS - 1, 'sudden', MAX_TICKS + ENDGAME_WAVE_TICKS)
  falling.effects.push({ side: 0, ability: 'bombard', until: MAX_TICKS, x: falling.keeps[1].x })
  stepGame(falling)
  assert.equal(falling.winner, 0)
  assert.equal(falling.endReason, 'keep')
})

test('standing orders still activate on the next shortened wave and ram cooldowns use elapsed time', () => {
  const state = quietGame(OVERTIME_AT - 1, 'late', OVERTIME_AT + 8 * TICK_RATE)
  const player = state.players[0]
  const queued = { composition: { archer: 4 }, posture: 'hold', releaseAt: 2 } as const
  assert.ok(applyCommand(state, 0, { type: 'orders', orders: queued }).ok)
  stepGame(state)
  assert.equal(player.posture, 'march')
  advance(state, state.nextWaveAt)
  // Draft and posture move onto the player; the standing plan keeps the release trigger.
  assert.deepEqual(player.orders, { releaseAt: 2 })
  assert.deepEqual(player.composition, { archer: 4 })
  assert.equal(player.posture, 'hold')
  const readyAt = OVERTIME_AT + 4 * TICK_RATE
  player.lastRamAt = readyAt - ramCooldownTicks(null)
  assert.equal(isRamReady(player, readyAt - 1), false)
  assert.equal(isRamReady(player, readyAt), true)
  assert.equal(applyCommand(state, 0, { type: 'orders', orders: { rebuild: [0] } }).ok, false)
})
