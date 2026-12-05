import { UNIT_KINDS } from './catalog.js'
import type { Composition, Condition, OrderClear, OrderUndo, Player, StandingOrders } from './types.js'

export const UNDO_DEPTH = 5
export const ORDER_CLEARS: readonly OrderClear[] = ['composition', 'posture', 'releaseAt', 'buyQueue', 'conditions', 'rebuild']

export interface OrderMergeOptions {
  clear?: readonly OrderClear[]
  // A new rule normally joins the standing list; this replaces it instead.
  replaceConditions?: boolean
}

const has = (orders: StandingOrders, key: keyof StandingOrders) => Object.hasOwn(orders, key) && orders[key] !== undefined

function compositionKey(composition: Composition) {
  return UNIT_KINDS.map(kind => `${kind}=${composition[kind] ?? 0}`).join(',')
}
function conditionKey(condition: Condition) {
  return `${condition.unit}:${condition.atLeast}:${compositionKey(condition.composition)}`
}

/**
 * Merge a new order into the plan that is already standing.
 *
 * Every field the new order names replaces that field. Unnamed fields survive.
 * Rules are appended and deduplicated so two orders cannot silently erase each
 * other; an empty rule list, an explicit clear, or `replaceConditions` drops
 * the old rules. Empty buy/rebuild lists clear those fields, which is what the
 * manual planner already sends for "clear plan".
 */
export function mergeOrders(current: StandingOrders, incoming: StandingOrders, options: OrderMergeOptions = {}): StandingOrders {
  const cleared = new Set<OrderClear>(options.clear === undefined ? [] : options.clear)
  const next: StandingOrders = {}

  if (!cleared.has('composition') && current.composition) next.composition = { ...current.composition }
  if (!cleared.has('posture') && current.posture) next.posture = current.posture
  if (!cleared.has('releaseAt') && current.releaseAt !== undefined) next.releaseAt = current.releaseAt
  if (!cleared.has('buyQueue') && current.buyQueue?.length) next.buyQueue = structuredClone(current.buyQueue)
  if (!cleared.has('conditions') && current.conditions?.length) next.conditions = structuredClone(current.conditions)
  if (!cleared.has('rebuild') && current.rebuild?.length) next.rebuild = [...current.rebuild]

  if (has(incoming, 'composition')) next.composition = { ...incoming.composition }
  if (has(incoming, 'posture')) next.posture = incoming.posture
  if (has(incoming, 'releaseAt')) next.releaseAt = incoming.releaseAt
  if (has(incoming, 'buyQueue')) next.buyQueue = structuredClone(incoming.buyQueue)
  if (has(incoming, 'rebuild')) next.rebuild = [...incoming.rebuild!]

  if (has(incoming, 'conditions')) {
    const incomingRules = structuredClone(incoming.conditions!)
    if (incomingRules.length === 0 || options.replaceConditions) {
      if (incomingRules.length) next.conditions = incomingRules
      else delete next.conditions
    } else {
      const merged = next.conditions ?? []
      const seen = new Set(merged.map(conditionKey))
      for (const rule of incomingRules) {
        const key = conditionKey(rule)
        if (seen.has(key)) continue
        seen.add(key)
        merged.push(rule)
      }
      next.conditions = merged.slice(-4)
    }
  }

  return next
}

export function snapshotOrders(player: Pick<Player, 'orders' | 'pendingOrders' | 'composition' | 'posture'>): OrderUndo {
  return {
    orders: structuredClone(player.orders),
    pendingOrders: structuredClone(player.pendingOrders),
    composition: { ...player.composition },
    posture: player.posture,
  }
}

export function pushUndo(stack: readonly OrderUndo[], snapshot: OrderUndo): OrderUndo[] {
  const next = [...stack, snapshot]
  return next.length > UNDO_DEPTH ? next.slice(next.length - UNDO_DEPTH) : next
}

export function restoreUndo(player: Player, snapshot: OrderUndo) {
  player.orders = snapshot.orders
  player.pendingOrders = snapshot.pendingOrders
  player.composition = snapshot.composition
  player.posture = snapshot.posture
}

export function mergePendingOrders(player: Player, incoming: StandingOrders, clear?: readonly OrderClear[]) {
  return mergeOrders(player.pendingOrders ?? player.orders, incoming, { clear })
}
