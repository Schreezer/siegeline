import assert from 'node:assert/strict'
import { test } from 'node:test'
import { UNIT, UNIT_KINDS, compositionSlots, waveSlots } from '../src/game/catalog.js'
import { counterUnit } from '../src/game/counters.js'
import { createGame } from '../src/game/sim.js'
import { isStandingOrders } from '../src/game/validate.js'
import type { Composition, Personality, Tier, UnitKind } from '../src/game/types.js'
import { generalSnapshot } from '../src/server/general.js'
import { intentOrder } from '../src/server/order-intents.js'

const personalities: readonly Personality[] = ['cautious', 'aggressive', 'economist']
const intents = [
  'Be aggressive.',
  'Go all-in.',
  'Turtle up and eco.',
  'Play for economy.',
  'Counter their archers.',
  'Counter their mages.',
  'Counter their cavalry.',
  'Counter their shieldbearers.',
  'Siege their towers.',
  'Save gold.',
] as const

function field(keep: Tier = 1) {
  const state = createGame()
  state.players[0].keep = keep
  return generalSnapshot(state, 0)
}

function assertFits(keep: Tier, composition: Composition | undefined) {
  if (!composition) return
  assert.ok(compositionSlots(composition) <= waveSlots(keep), `${JSON.stringify(composition)} exceeds ${waveSlots(keep)} slots`)
  for (const kind of Object.keys(composition) as UnitKind[]) {
    assert.ok(UNIT[kind].tier <= keep, `${kind} is locked at Keep ${keep}`)
    assert.ok(composition[kind]! > 0)
  }
}

test('every vague intent produces a legal, slot-fitting plan for every personality and Keep', () => {
  for (const keep of [1, 2, 3] as const) {
    for (const personality of personalities) {
      for (const text of intents) {
        const plan = intentOrder(text, field(keep), personality)
        assert.ok(plan, `${text} / ${personality} / Keep ${keep}`)
        assert.ok(isStandingOrders(plan.orders), `${text} produced an invalid plan`)
        assertFits(keep, plan.orders.composition)
        for (const rule of plan.orders.conditions ?? []) assertFits(keep, rule.composition)
      }
    }
  }
})

test('a push always marches; personality shapes the troops and the opening purchase', () => {
  const cautious = intentOrder('Be aggressive.', field(1), 'cautious')
  const aggressive = intentOrder('Be aggressive.', field(1), 'aggressive')
  const economist = intentOrder('Be aggressive.', field(1), 'economist')
  for (const plan of [cautious, aggressive, economist]) assert.equal(plan?.orders.posture, 'march')
  assert.equal(cautious?.orders.composition?.shieldbearer, 1)
  assert.deepEqual(cautious?.orders.buyQueue, [{ kind: 'upgrade', upgrade: 'armor' }])
  assert.deepEqual(aggressive?.orders.buyQueue, [{ kind: 'upgrade', upgrade: 'weapons' }])
  assert.deepEqual(economist?.orders.buyQueue?.[0], { kind: 'upgrade', upgrade: 'mine' })
})

test('orders that name units, upgrades or structures are left to the model', () => {
  for (const text of ['Upgrade the mine', 'Push with cavalry and mages', 'Attack with 3 footmen', 'Protect the inner turret', 'Upgrade keep then push']) {
    assert.equal(intentOrder(text, field(2), 'aggressive'), undefined, text)
  }
  assert.ok(intentOrder('Counter their archers', field(2), 'aggressive'))
  assert.ok(intentOrder('Siege their towers', field(3), 'aggressive'))
})

test('saving gold fields a lean wave', () => {
  const plan = intentOrder('Save gold.', field(2), 'economist')
  const units = Object.values(plan?.orders.composition ?? {}).reduce((sum, count) => sum + (count ?? 0), 0)
  assert.ok(units <= 4, `lean wave has ${units} units`)
})

test('economist buys mines first while cautious keeps a reserve', () => {
  for (const text of ['Play for economy.', 'Turtle up and eco.']) {
    const economist = intentOrder(text, field(2), 'economist')
    assert.deepEqual(economist?.orders.buyQueue?.[0], { kind: 'upgrade', upgrade: 'mine' }, text)
    const cautious = intentOrder(text, field(2), 'cautious')
    assert.deepEqual(cautious?.orders.buyQueue?.[0], { kind: 'upgrade', upgrade: 'mine' }, text)
    assert.deepEqual(cautious?.orders.buyQueue?.[1], { kind: 'upgrade', upgrade: 'armor' }, text)
  }
})

test('counter intents use the counter table and fall back to unlocked units', () => {
  const keepTwo = intentOrder('Counter their archers.', field(2), 'cautious')
  assert.equal(keepTwo?.orders.composition?.cavalry, 3)
  const keepOne = intentOrder('Counter their archers.', field(1), 'cautious')
  assert.equal(keepOne?.orders.composition?.cavalry, undefined)
  assert.ok((keepOne?.orders.composition?.shieldbearer ?? 0) > 0)
  assert.ok((intentOrder('Counter their mages.', field(2), 'aggressive')?.orders.composition?.cavalry ?? 0) > 0)
  assert.ok((intentOrder('Counter their cavalry.', field(1), 'cautious')?.orders.composition?.shieldbearer ?? 0) > 0)
  assert.ok((intentOrder('Counter their shieldbearers.', field(1), 'cautious')?.orders.composition?.sapper ?? 0) > 0)
})

test('named counters use at least half the available slots for the counter unit', () => {
  for (const keep of [1, 2, 3] as const) {
    const snapshot = field(keep)
    for (const personality of personalities) {
      for (const target of UNIT_KINDS) {
        const plan = intentOrder(`Counter their ${UNIT[target].name}.`, snapshot, personality)
        const draft = plan?.orders.composition
        assert.ok(draft, `${target} / ${personality} / Keep ${keep}`)
        assert.equal(compositionSlots(draft), waveSlots(keep))
        const unit = counterUnit(target, keep)
        assert.ok((draft[unit] ?? 0) * UNIT[unit].slots >= waveSlots(keep) / 2, `${unit} / ${personality} / Keep ${keep}`)
      }
    }
  }
})

test('siege intents field sappers and add a ram at Keep III', () => {
  for (const personality of personalities) {
    const keepOne = intentOrder('Siege their towers.', field(1), personality)
    assert.ok((keepOne?.orders.composition?.sapper ?? 0) > 0, personality)
    assert.equal(keepOne?.orders.composition?.ram, undefined)
    const keepThree = intentOrder('Siege their towers.', field(3), personality)
    assert.equal(keepThree?.orders.composition?.ram, 1, personality)
  }
})

test('save gold clears the buy queue', () => {
  for (const personality of personalities) {
    assert.deepEqual(intentOrder('Save gold.', field(2), personality)?.orders.buyQueue, [])
  }
})

test('explicit clears are represented as empty fields or clear directives', () => {
  assert.deepEqual(intentOrder('Clear the queue.', field(1), 'cautious')?.orders, { buyQueue: [] })
  assert.deepEqual(intentOrder('Drop all rules.', field(1), 'cautious')?.orders, { conditions: [] })
  const cancel = intentOrder('Cancel orders.', field(1), 'cautious')
  assert.deepEqual(cancel?.orders, { posture: 'march' })
  assert.deepEqual(cancel?.clear, ['releaseAt', 'buyQueue', 'conditions', 'rebuild'])
})

test('questions about clearing or dropping never become clear plans', () => {
  for (const text of ['How do I clear the queue?', 'Should I drop the rules?', 'What does clearing the queue do?']) {
    assert.equal(intentOrder(text, field(1), 'cautious'), undefined, text)
  }
})

test('polite imperative clears still apply', () => {
  assert.deepEqual(intentOrder('please clear the queue', field(1), 'cautious')?.orders, { buyQueue: [] })
  assert.deepEqual(intentOrder('Please drop the rules.', field(1), 'cautious')?.orders, { conditions: [] })
  assert.deepEqual(intentOrder('Please clear the queue?', field(1), 'cautious'), undefined)
})

test('questions, unsupported actions and explicit orders never become vague plans', () => {
  for (const text of [
    'What towers are they defending with?',
    'Where is their hero?',
    'Hold at midfield, and cast Bombard now.',
    'Field one siege ram.',
    'Queue armor upgrade, then mine upgrade.',
    'If they have at least three mages, field two cavalry and two archers.',
  ]) {
    assert.equal(intentOrder(text, field(1), 'cautious'), undefined, text)
  }
})

test('a marching push also releases formations already held at midfield', () => {
  const plan = intentOrder('release everything and push to their keep', field(1), 'aggressive')
  assert.equal(plan?.orders.posture, 'march')
  assert.equal(plan?.orders.releaseAt, 1)
  assert.equal(intentOrder('Go all-in.', field(1), 'cautious')?.orders.releaseAt, 1)
  assert.equal(intentOrder('Turtle up.', field(1), 'aggressive')?.orders.posture, 'hold')
  assert.equal(intentOrder('cancel orders', field(1), 'aggressive')?.orders.releaseAt, undefined)
})
