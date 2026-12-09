import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ENEMY_GHOST_DURATION_MS,
  activeHeroStatuses,
  cooldownFraction,
  detectDashTrail,
  diffDamageNumbers,
  endMessage,
  formatFeedEvent,
  keepAlertLevel,
  turretFallToast,
  heroSpawnPoint,
  updateEnemyGhost,
  windupProgress,
  type EnemyGhostMemory,
} from '../src/client/hero-readability.js'
import { matchView, type HeroView, type MatchView } from '../src/game/protocol.js'
import { createGame } from '../src/game/sim.js'

function closeTo(actual: number, expected: number, epsilon = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
}

function makeHeroView(overrides: Partial<HeroView> = {}): HeroView {
  return {
    side: 0,
    kind: 'vanguard',
    level: 1,
    xp: 0,
    hp: 500,
    maxHp: 820,
    x: 0,
    z: 0,
    destination: { x: 0, z: 0 },
    moveSequence: 0,
    respawnAt: 0,
    cooldowns: [0, 0, 0, 0],
    lastHurtAt: 0,
    nextAttack: 0,
    ...overrides,
  }
}

function makeViewPair(): { prev: MatchView; next: MatchView } {
  const state = createGame({ heroes: true, heroClasses: ['ranger', 'vanguard'] })
  state.tick = 20
  state.heroes![0].x = 0
  state.heroes![1].x = 6
  const prev = matchView(state, 0)
  state.tick = 21
  const next = matchView(state, 0)
  return { prev, next }
}

test('windupProgress interpolates from 0 to 1 across windup ticks and clamps', () => {
  // 0.6s windup = 6 ticks. Cast at tick 10 -> resolveAt = 16.
  closeTo(windupProgress(10, 16, .6, 0), 0)
  closeTo(windupProgress(13, 16, .6, 0), .5)
  closeTo(windupProgress(13, 16, .6, .5), 3.5 / 6)
  closeTo(windupProgress(16, 16, .6, 0), 1)
  closeTo(windupProgress(18, 16, .6, .9), 1)
  closeTo(windupProgress(8, 16, .6, 0), 0)
})

test('cooldownFraction returns remaining fraction clamped to [0, 1]', () => {
  // 10s cooldown = 100 ticks.
  closeTo(cooldownFraction(100, 100, 10), 0)
  closeTo(cooldownFraction(90, 100, 10), 0)
  closeTo(cooldownFraction(200, 100, 10), 1)
  closeTo(cooldownFraction(150, 100, 10), .5)
  closeTo(cooldownFraction(250, 100, 10), 1)
  closeTo(cooldownFraction(150, 100, 0), 0)
})

test('activeHeroStatuses reports active status chips in order and clears when dead or expired', () => {
  const hero = makeHeroView({
    stunned: true,
    slowUntil: 25,
    shield: 120,
    shieldUntil: 30,
    hasteUntil: 40,
    recalling: true,
  })
  assert.deepEqual(
    activeHeroStatuses(hero, 20).map(item => item.label),
    ['Stunned', 'Slowed', 'Shielded', 'Hasted', 'Recalling'],
  )

  // At tick 30, slow (25) and shield (30) have expired; stunned/recalling flags cleared.
  const partial = makeHeroView({
    slowUntil: 25,
    shield: 120,
    shieldUntil: 30,
    hasteUntil: 40,
  })
  assert.deepEqual(
    activeHeroStatuses(partial, 30).map(item => item.label),
    ['Hasted'],
  )

  // Dead hero has no status chips.
  assert.deepEqual(activeHeroStatuses({ ...hero, hp: 0 }, 20), [])
})

test('detectDashTrail fires only for real dashes (>2.5 and <=12 units) and ignores walks, recalls, and respawns', () => {
  const start = makeHeroView({ x: 0, z: 0, kind: 'arcanist', side: 0 })
  // Normal walk step (~0.4 units) -> null.
  assert.equal(detectDashTrail(start, makeHeroView({ x: 2.5, z: 0, kind: 'arcanist', side: 0 })), null)
  // Blink 6 units -> dash trail.
  const dash = detectDashTrail(start, makeHeroView({ x: 6, z: 0, kind: 'arcanist', side: 0 }))
  assert.deepEqual(dash, { from: { x: 0, z: 0 }, to: { x: 6, z: 0 }, side: 0, kind: 'arcanist' })
  // Recall teleport (previous was recalling, or distance > 12) -> null.
  assert.equal(detectDashTrail({ ...start, recalling: true }, makeHeroView({ x: -5, z: 0, kind: 'arcanist', side: 0 })), null)
  assert.equal(detectDashTrail(start, makeHeroView({ x: -55, z: 0, kind: 'arcanist', side: 0 })), null)
  // Respawn (prev hp <= 0) or hidden (null) -> null.
  assert.equal(detectDashTrail({ ...start, hp: 0 }, makeHeroView({ x: 5, z: 0, kind: 'arcanist', side: 0 })), null)
  assert.equal(detectDashTrail(null, makeHeroView({ x: 5, z: 0, kind: 'arcanist', side: 0 })), null)
})

test('diffDamageNumbers derives hp deltas for own hero, visible enemy hero, and struck enemy units only', () => {
  const { prev, next } = makeViewPair()
  next.heroes![0]!.hp = prev.heroes![0]!.hp - 45
  next.heroes![1]!.hp = prev.heroes![1]!.hp - 70
  next.heroes![0]!.strike = { x: 8, z: 0, tick: next.tick }
  prev.units = [
    { id: 1, side: 1, kind: 'footman', wave: 1, x: 8, z: 0, hp: 100, maxHp: 100, nextAttack: 0, slowUntil: 0, stance: 'march' },
    { id: 2, side: 1, kind: 'footman', wave: 1, x: 25, z: 0, hp: 100, maxHp: 100, nextAttack: 0, slowUntil: 0, stance: 'march' },
  ]
  next.units = [
    { id: 1, side: 1, kind: 'footman', wave: 1, x: 8, z: 0, hp: 73, maxHp: 100, nextAttack: 0, slowUntil: 0, stance: 'march' },
    // Far enemy unit took minion damage away from own hero's strike -> skipped.
    { id: 2, side: 1, kind: 'footman', wave: 1, x: 25, z: 0, hp: 60, maxHp: 100, nextAttack: 0, slowUntil: 0, stance: 'march' },
  ]

  const deltas = diffDamageNumbers(prev, next)
  assert.deepEqual(deltas, [
    { value: 45, x: 0, z: 0, kind: 'own' },
    { value: 70, x: 6, z: 0, kind: 'enemy' },
    { value: 27, x: 8, z: 0, kind: 'unit' },
  ])

  // No deltas on reset, same tick, or healing.
  assert.deepEqual(diffDamageNumbers(null, next), [])
  assert.deepEqual(diffDamageNumbers(next, next), [])
  const healed = structuredClone(next)
  healed.tick += 1
  healed.heroes![0]!.hp += 30
  assert.deepEqual(diffDamageNumbers(next, healed), [])
})

test('updateEnemyGhost records last-seen enemy, fades over 6s after leaving vision, and clears on death or reset', () => {
  const baseView = (enemy: HeroView | null, tick = 10, events: MatchView['events'] = []) => ({
    side: 0 as const,
    tick,
    heroes: [makeHeroView({ side: 0 }), enemy] as MatchView['heroes'],
    events,
  })

  // While enemy is visible: memory updated, no ghost displayed.
  let memory: EnemyGhostMemory | null = null
  const seen = updateEnemyGhost(memory, baseView(makeHeroView({ side: 1, kind: 'ranger', x: 14, z: -2 })), 1000)
  memory = seen.memory
  assert.equal(seen.ghost, null)
  assert.deepEqual(memory, { x: 14, z: -2, kind: 'ranger', leftVisionAt: null })

  // Enemy leaves vision at t = 2000 -> ghost starts at full alpha.
  const left = updateEnemyGhost(memory, baseView(null, 11), 2000)
  memory = left.memory
  assert.deepEqual(left.ghost, { x: 14, z: -2, kind: 'ranger', alpha: 1 })

  // Halfway through 6s fade (t = 5000) -> alpha 0.5.
  const mid = updateEnemyGhost(memory, baseView(null, 40), 2000 + ENEMY_GHOST_DURATION_MS / 2)
  memory = mid.memory
  assert.ok(mid.ghost)
  closeTo(mid.ghost.alpha, .5)

  // At 6000ms -> ghost expires and memory clears.
  const expired = updateEnemyGhost(memory, baseView(null, 70), 2000 + ENEMY_GHOST_DURATION_MS)
  assert.equal(expired.memory, null)
  assert.equal(expired.ghost, null)

  // If enemy dies in vision or via recent heroDown event, ghost clears immediately.
  const spotted = updateEnemyGhost(null, baseView(makeHeroView({ side: 1, kind: 'ranger', x: 10, z: 0 })), 1000)
  const diedInVision = updateEnemyGhost(spotted.memory, baseView(makeHeroView({ side: 1, kind: 'ranger', hp: 0 })), 1100)
  assert.equal(diedInVision.memory, null)
  assert.equal(diedInVision.ghost, null)

  const diedEvent = updateEnemyGhost(spotted.memory, baseView(null, 12, [
    { id: 1, tick: 12, kind: 'heroDown', side: 1, text: 'Ranger hero slain (+38g)' },
  ]), 1200)
  assert.equal(diedEvent.memory, null)
  assert.equal(diedEvent.ghost, null)

  // Match reset clears memory.
  const reset = updateEnemyGhost(spotted.memory, baseView(null, 0), 1500, true)
  assert.equal(reset.memory, null)
  assert.equal(reset.ghost, null)
})

test('formatFeedEvent formats own and enemy heroDown events cleanly and preserves other events', () => {
  const view = {
    side: 0 as const,
    heroes: [makeHeroView({ side: 0, kind: 'ranger' }), makeHeroView({ side: 1, kind: 'vanguard' })] as MatchView['heroes'],
  }
  assert.deepEqual(
    formatFeedEvent({ kind: 'heroDown', side: 0, text: 'Ranger hero slain (+38g)' }, view),
    { text: 'Your Ranger fell', tone: 'critical' },
  )
  assert.deepEqual(
    formatFeedEvent({ kind: 'heroDown', side: 1, text: 'Vanguard hero slain (+62g)' }, view),
    { text: 'Enemy Vanguard slain (+62g)', tone: 'positive' },
  )
  // Fallback when enemy hero view is null: parses class from event text.
  assert.deepEqual(
    formatFeedEvent({ kind: 'heroDown', side: 1, text: 'Arcanist hero slain (+46g)' }, { side: 0, heroes: [view.heroes![0], null] }),
    { text: 'Enemy Arcanist slain (+46g)', tone: 'positive' },
  )
  // Non-heroDown events stay intact.
  assert.deepEqual(
    formatFeedEvent({ kind: 'turretDown', side: 1, text: 'Outer Arrow turret falls' }, view),
    { text: 'Enemy Outer Arrow turret destroyed', tone: 'positive' },
  )
  assert.deepEqual(
    formatFeedEvent({ kind: 'turretDown', side: 0, text: 'Outer Arrow turret falls' }, view),
    { text: 'Your Outer Arrow turret fell', tone: 'critical' },
  )
  assert.deepEqual(
    formatFeedEvent({ kind: 'phase', text: 'Midgame' }, view),
    { text: 'Midgame', tone: 'normal' },
  )
})

test('victory events read from the viewing side', () => {
  const win = { kind: 'victory' as const, side: 0 as const, text: 'The enemy Keep has fallen' }
  assert.deepEqual(formatFeedEvent(win, { side: 0, heroes: null }), { text: 'The enemy Keep has fallen', tone: 'positive' })
  assert.deepEqual(formatFeedEvent(win, { side: 1, heroes: null }), { text: 'Your Keep has fallen', tone: 'critical' })
  assert.equal(endMessage({ side: 0, text: 'Decided by total damage to the enemy Keep' }, 1), 'Decided by total damage to your Keep')
  assert.equal(endMessage({ side: undefined, text: 'Both Keeps fall together' }, 1), 'Both Keeps fall together')
  assert.equal(endMessage({ side: 0, text: 'The opponent left the match' }, 0), 'The opponent left the match')
})

test('heroSpawnPoint matches each side gate spawn coordinate', () => {
  assert.deepEqual(heroSpawnPoint(0), { x: -55, z: 0 })
  assert.deepEqual(heroSpawnPoint(1), { x: 55, z: 0 })
})

test('own fallen turret toasts with a rebuild hint outside endgame', () => {
  const own = { kind: 'turretDown' as const, side: 0 as const, text: 'Outer Arrow turret falls' }
  assert.equal(turretFallToast(own, { side: 0, phase: 'mid' }), 'Your Outer turret fell — rebuild it in Defenses once the lane is clear')
  assert.equal(turretFallToast(own, { side: 0, phase: 'overtime' }), 'Your Outer turret fell')
  assert.equal(turretFallToast({ ...own, side: 1 }, { side: 0, phase: 'mid' }), null)
})

test('keep alerts fire once per level crossed', () => {
  assert.equal(keepAlertLevel(80, 100, 100), null)
  assert.equal(keepAlertLevel(74, 100, 100), 75)
  assert.equal(keepAlertLevel(74, 100, 75), null)
  assert.equal(keepAlertLevel(49, 100, 75), 50)
  assert.equal(keepAlertLevel(10, 100, 100), 25)
})
