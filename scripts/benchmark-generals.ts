import { performance } from 'node:perf_hooks'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { focusedScoutReport, type ScoutFocus } from '../src/game/scout.js'
import { applyCommand, createGame } from '../src/game/sim.js'
import type { Composition, GameState, GeneralReply, Personality, StandingOrders, Tier } from '../src/game/types.js'
import { generalProviderEnabled, orderWithProvider } from '../src/server/general.js'

type Expected = { orders: StandingOrders } | { scout: ScoutFocus } | { clarify: true }
type TestOrder = { name: string; text: string; expected: Expected; keep?: Tier; hold?: boolean }
type Result = { elapsed: number; status: 'match' | 'mismatch' | 'error' }

export const testOrders: readonly TestOrder[] = [
  { name: 'Mixed formation', text: 'Field four archers and one shieldbearer.', expected: { orders: { composition: { archer: 4, shieldbearer: 1 } } } },
  { name: 'Replace troops', text: 'Swap both footmen for two sappers and keep the rest of the formation.', expected: { orders: { composition: { archer: 2, shieldbearer: 1, sapper: 2 } } } },
  { name: 'Tier II formation', text: 'Field two cavalry, one mage, and two healers.', keep: 2, expected: { orders: { composition: { cavalry: 2, mage: 1, healer: 2 } } } },
  { name: 'Tier III formation', text: 'Send one siege ram, one shieldbearer, and six archers.', keep: 3, expected: { orders: { composition: { ram: 1, shieldbearer: 1, archer: 6 } } } },
  { name: 'Hold and release', text: 'Field four archers and one shieldbearer, hold at midfield, and release when two waves are there.', expected: { orders: { composition: { archer: 4, shieldbearer: 1 }, posture: 'hold', releaseAt: 2 } } },
  { name: 'Resume marching', text: 'Have every next wave march straight through midfield.', hold: true, expected: { orders: { posture: 'march' } } },
  { name: 'Purchase priority', text: 'Queue one mine upgrade, then one weapons upgrade.', expected: { orders: { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }, { kind: 'upgrade', upgrade: 'weapons' }] } } },
  { name: 'Counter condition', text: 'If there are at least three enemy mages, field two cavalry and two archers. Otherwise keep the normal draft.', keep: 2, expected: { orders: { conditions: [{ unit: 'mage', atLeast: 3, composition: { cavalry: 2, archer: 2 } }] } } },
  { name: 'Rebuild priority', text: 'Rebuild our Outer turret whenever it is down, safe and affordable.', expected: { orders: { rebuild: [0] } } },
  { name: 'Scout Keep', text: 'How much health does the enemy Keep have?', expected: { scout: 'keep' } },
  { name: 'Locked formation', text: 'Set the recurring formation to one siege ram now.', expected: { clarify: true } },
]

export function fixtureState(order: TestOrder) {
  const state = createGame()
  state.players[0].keep = order.keep ?? 1
  state.players[0].posture = order.hold ? 'hold' : 'march'
  return state
}

function omitZeroes(composition: Composition) {
  return Object.fromEntries(Object.entries(composition).filter(([, count]) => count > 0))
}

function normalize(orders: StandingOrders) {
  const result = structuredClone(orders)
  if (result.composition) result.composition = omitZeroes(result.composition)
  if (result.conditions?.length) result.conditions.forEach(rule => { rule.composition = omitZeroes(rule.composition) })
  else delete result.conditions
  if (!result.buyQueue?.length) delete result.buyQueue
  if (!result.rebuild?.length) delete result.rebuild
  return result
}

export function matchesExpected(state: GameState, reply: GeneralReply, expected: Expected) {
  if ('orders' in expected) {
    return reply.orders !== undefined
      && applyCommand(structuredClone(state), 0, { type: 'orders', orders: reply.orders }).ok
      && isDeepStrictEqual(normalize(reply.orders), normalize(expected.orders))
  }
  if (reply.orders !== undefined) return false
  if ('scout' in expected) return reply.message === focusedScoutReport(state, 0, expected.scout)
  // A locked formation must leave the plan untouched. Wording can vary.
  return Boolean(reply.message.trim())
}

export function latencyStats(samples: readonly number[]) {
  if (!samples.length) return { median: null, p95: null }
  const sorted = samples.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return {
    median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  }
}

async function measure(dispatch: typeof orderWithProvider, order: TestOrder): Promise<Result> {
  const state = fixtureState(order)
  const personality: Personality = 'cautious'
  const start = performance.now()
  try {
    const reply = await dispatch('openai', state, 0, order.text, personality)
    const elapsed = performance.now() - start
    return { elapsed, status: matchesExpected(state, reply, order.expected) ? 'match' : 'mismatch' }
  } catch {
    return { elapsed: performance.now() - start, status: 'error' }
  }
}

async function main() {
  const baselineDir = process.argv[2]
  if (!baselineDir || !generalProviderEnabled('openai')) {
    console.error('Usage: npm run benchmark:generals -- <baseline checkout>. Requires OPENAI_API_KEY.')
    process.exitCode = 1
    return
  }

  const baseline: { orderWithProvider: typeof orderWithProvider } = await import(pathToFileURL(resolve(baselineDir, 'src/server/general.ts')).href)
  const paths = ['previous', 'current'] as const
  const dispatchers = { previous: baseline.orderWithProvider, current: orderWithProvider }
  const results = { previous: [] as Result[], current: [] as Result[] }
  const rows = []
  for (const [index, order] of testOrders.entries()) {
    const orderOfCalls = index % 2 ? paths.toReversed() : paths
    for (const path of orderOfCalls) results[path].push(await measure(dispatchers[path], order))
    rows.push({ order: order.name, previous: results.previous[index].status, current: results.current[index].status })
  }

  console.table(rows)
  console.table(paths.map(path => {
    const values = results[path]
    const correct = values.filter(result => result.status === 'match').length
    const completed = values.filter(result => result.status !== 'error')
    const { median, p95 } = latencyStats(completed.map(result => result.elapsed))
    return {
      path, correct, total: values.length, accuracy: `${(100 * correct / values.length).toFixed(1)}%`,
      errors: values.length - completed.length,
      medianMs: median === null ? null : Math.round(median), p95Ms: p95 === null ? null : Math.round(p95),
    }
  }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
