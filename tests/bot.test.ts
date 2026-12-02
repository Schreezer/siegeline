import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBot } from '../src/game/bot.js'
import { FIRST_WAVE_AT, TICK_RATE, UNIT, compositionSlots, waveSlots } from '../src/game/catalog.js'
import { DIFFICULTIES } from '../src/game/difficulty.js'
import { createGame, stepGame } from '../src/game/sim.js'
import type { GameState, Side, Unit, UnitKind } from '../src/game/types.js'

function unit(state: GameState, side: Side, kind: UnitKind, x: number): Unit {
  const hp = UNIT[kind].hp
  return { id: state.nextId++, side, kind, wave: 1, x, z: 0, hp, maxHp: hp, nextAttack: 0, slowUntil: 0, stance: 'march' }
}

function mirroredRun(seed: number, ticks: number) {
  const state = createGame()
  const left = createBot('marshal', seed)
  const right = createBot('marshal', seed)
  for (let step = 0; step < ticks && state.winner === null; step++) {
    left(state, 0)
    right(state, 1)
    stepGame(state)
  }
  return state
}

test('scripted bots are deterministic for the same difficulty and seed', () => {
  assert.deepEqual(mirroredRun(2, 1800), mirroredRun(2, 1800))
})

test('every AI difficulty deploys a legal opening wave and Recruit sends a smaller draft', () => {
  for (const difficulty of DIFFICULTIES) {
    const state = createGame()
    const rival = createBot(difficulty, 1)
    while (state.tick < FIRST_WAVE_AT) {
      rival(state, 1)
      stepGame(state)
    }
    const player = state.players[1]
    assert.ok(player.stats.spawned > 0, difficulty)
    const slots = compositionSlots(player.composition)
    assert.ok(slots <= waveSlots(player.keep), difficulty)
    if (difficulty === 'recruit') assert.ok(slots < waveSlots(player.keep))
  }
})

test('Warlord repairs a threatened turret sooner than Marshal', () => {
  for (const [difficulty, repairs] of [['marshal', false], ['warlord', true]] as const) {
    const state = createGame()
    const turret = state.turrets[1][0]
    turret.hp = turret.maxHp * .8
    createBot(difficulty, 1)(state, 1)
    assert.equal(state.effects.some(effect => effect.ability === 'repair' && effect.side === 1 && effect.slot === 0), repairs)
  }
})

test('seeds produce recognizably different opening plans', () => {
  const openings = new Set<string>()
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const state = createGame()
    createBot('captain', seed)(state, 0)
    openings.add(JSON.stringify(state.players[0].composition))
  }
  assert.ok(openings.size >= 3, `expected varied openings, got ${[...openings].join(' | ')}`)
})

test('difficulty changes economic discipline without randomness', () => {
  const marshalState = createGame()
  createBot('marshal', 1)(marshalState, 0)
  assert.equal(marshalState.players[0].mine, 1)

  const scoutState = createGame()
  createBot('scout', 1)(scoutState, 0)
  assert.equal(scoutState.players[0].mine, 0)
})

test('composition responds to enemy mage and cavalry threats', () => {
  const baseline = createGame()
  baseline.players[0].keep = 2
  baseline.players[1].keep = 2
  createBot('marshal', 1)(baseline, 0)

  const mageThreat = createGame()
  mageThreat.players[0].keep = 2
  mageThreat.players[1].keep = 2
  for (let index = 0; index < 4; index++) mageThreat.units.push(unit(mageThreat, 1, 'mage', 8 + index))
  createBot('marshal', 1)(mageThreat, 0)
  assert.ok((mageThreat.players[0].composition.cavalry ?? 0) > (baseline.players[0].composition.cavalry ?? 0))

  const cavalryThreat = createGame()
  cavalryThreat.players[0].keep = 2
  cavalryThreat.players[1].keep = 2
  for (let index = 0; index < 4; index++) cavalryThreat.units.push(unit(cavalryThreat, 1, 'cavalry', 8 + index))
  createBot('marshal', 1)(cavalryThreat, 0)
  const baselineFrontline = (baseline.players[0].composition.footman ?? 0) + (baseline.players[0].composition.shieldbearer ?? 0)
  const adaptedFrontline = (cavalryThreat.players[0].composition.footman ?? 0) + (cavalryThreat.players[0].composition.shieldbearer ?? 0)
  assert.ok(adaptedFrontline > baselineFrontline)
})

test('late-game siege compositions include exactly one ram', () => {
  const state = createGame()
  state.players[0].keep = 3
  state.players[1].keep = 3
  state.players[0].gold = 800
  state.phase = 'late'
  createBot('marshal', 2)(state, 0)
  assert.equal(state.players[0].composition.ram, 1)
  assert.ok((state.players[0].composition.sapper ?? 0) >= 1)
})

test('repair and bombard abilities are used when they have worthwhile targets', () => {
  const state = createGame()
  state.turrets[0][0].hp = state.turrets[0][0].maxHp * .3
  for (let index = 0; index < 5; index++) state.units.push(unit(state, 1, 'archer', 5 + index * .5))
  createBot('marshal', 1)(state, 0)
  assert.ok(state.effects.some(effect => effect.ability === 'repair' && effect.slot === 0))
  assert.ok(state.effects.some(effect => effect.ability === 'bombard' && typeof effect.x === 'number'))
  assert.ok(state.players[0].cooldowns.repair > state.tick)
  assert.ok(state.players[0].cooldowns.bombard > state.tick)
})

test('fast enemy attack groups trigger a frost refit and safe rebuilds happen', () => {
  const state = createGame()
  state.players[0].gold = 1000
  for (let index = 0; index < 4; index++) state.units.push(unit(state, 1, 'cavalry', 5 + index))
  const bot = createBot('marshal', 1)
  bot(state, 0)
  state.tick = 100
  bot(state, 0)
  assert.equal(state.turrets[0][0].swap?.kind, 'frost')

  const rebuildState = createGame()
  rebuildState.players[0].gold = 1000
  rebuildState.tick = 500
  rebuildState.turrets[0][0].hp = 0
  rebuildState.turrets[0][0].destroyedAt = 0
  createBot('marshal', 1)(rebuildState, 0)
  assert.equal(rebuildState.turrets[0][0].destroyedAt, null)
  assert.ok(rebuildState.turrets[0][0].hp > 0)
})

test('held formations are eventually released instead of parked forever', () => {
  const state = createGame()
  const left = createBot('marshal', 1)
  const right = createBot('marshal', 1)
  let sawHold = false
  let sawRelease = false
  for (let step = 0; step < 600 * TICK_RATE && state.winner === null; step++) {
    left(state, 0)
    right(state, 1)
    stepGame(state)
    sawHold ||= state.players.some(player => player.posture === 'hold')
    sawRelease ||= state.events.some(event => event.kind === 'release')
  }
  assert.ok(sawHold)
  assert.ok(sawRelease)
})

test('external orders suppress scripted macro decisions but keep the bot deterministic', () => {
  const state = createGame()
  const beforeComposition = structuredClone(state.players[0].composition)
  createBot('marshal', 1, () => true)(state, 0)
  assert.deepEqual(state.players[0].composition, beforeComposition)
  assert.equal(state.players[0].gold, 300)
  assert.equal(state.players[0].posture, 'march')
})
