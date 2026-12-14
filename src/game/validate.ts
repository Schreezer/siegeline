import { ABILITIES, DOCTRINES, KEEP_X, SLOTS, TURRET_KINDS, UNIT_KINDS, UPGRADES } from './catalog.js'
import { HERO_DEPTH } from './heroes.js'
import { ORDER_CLEARS } from './orders.js'
import type { Command, Composition, OrderClear, Purchase, StandingOrders } from './types.js'
import { HERO_GEAR, HERO_KINDS } from './types.js'

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function member<T extends string | number>(choices: readonly T[], value: unknown): value is T {
  return choices.some(choice => choice === value)
}
function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}
function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(value).every(key => allowed.includes(key))
}
export function isComposition(value: unknown): value is Composition {
  return object(value) && Object.entries(value).every(([key, count]) => member(UNIT_KINDS, key) && integer(count, 0, key === 'ram' ? 1 : 12))
}
function isPurchase(value: unknown): value is Purchase {
  if (!object(value)) return false
  switch (value.kind) {
    case 'upgrade': return keys(value, ['kind', 'upgrade']) && member(UPGRADES, value.upgrade)
    case 'doctrine': return keys(value, ['kind', 'doctrine']) && member(DOCTRINES, value.doctrine)
    case 'turret-upgrade':
    case 'rebuild': return keys(value, ['kind', 'slot']) && member(SLOTS, value.slot)
    case 'swap': return keys(value, ['kind', 'slot', 'turret']) && member(SLOTS, value.slot) && member(TURRET_KINDS, value.turret)
    default: return false
  }
}
export function isStandingOrders(value: unknown): value is StandingOrders {
  if (!object(value) || !keys(value, ['composition', 'posture', 'releaseAt', 'buyQueue', 'conditions', 'rebuild'])) return false
  return (value.composition === undefined || isComposition(value.composition))
    && (value.posture === undefined || value.posture === 'hold' || value.posture === 'march')
    && (value.releaseAt === undefined || integer(value.releaseAt, 1, 4))
    && (value.buyQueue === undefined || (Array.isArray(value.buyQueue) && value.buyQueue.length <= 8 && value.buyQueue.every(isPurchase)))
    && (value.rebuild === undefined || (Array.isArray(value.rebuild) && value.rebuild.length <= 3 && new Set(value.rebuild).size === value.rebuild.length && value.rebuild.every(slot => member(SLOTS, slot))))
    && (value.conditions === undefined || (Array.isArray(value.conditions) && value.conditions.length <= 4 && value.conditions.every(condition =>
      object(condition) && keys(condition, ['unit', 'atLeast', 'composition']) && member(UNIT_KINDS, condition.unit) && integer(condition.atLeast, 1, 48) && isComposition(condition.composition))))
}
export function isCommand(value: unknown): value is Command {
  if (!object(value)) return false
  switch (value.type) {
    case 'hero-move':
    case 'hero-attack': return keys(value, ['type', 'x', 'z', 'sequence'])
      && isFieldPoint(value) && integer(value.sequence, 1, Number.MAX_SAFE_INTEGER)
    case 'hero-stop': return keys(value, ['type', 'sequence']) && integer(value.sequence, 1, Number.MAX_SAFE_INTEGER)
    case 'hero-skill': return keys(value, ['type', 'x', 'z', 'skill'])
      && isFieldPoint(value) && integer(value.skill, 0, 3)
    case 'hero-recall': return keys(value, ['type'])
    case 'hero-gear': return keys(value, ['type', 'gear']) && member(HERO_GEAR, value.gear)
    case 'hero-rank': return keys(value, ['type', 'skill']) && integer(value.skill, 0, 2)
    case 'hero-flash': return keys(value, ['type', 'x', 'z']) && isFieldPoint(value)
    case 'composition': return keys(value, ['type', 'composition']) && isComposition(value.composition)
    case 'posture': return keys(value, ['type', 'posture']) && (value.posture === 'hold' || value.posture === 'march')
    case 'purchase': return keys(value, ['type', 'purchase']) && isPurchase(value.purchase)
    case 'ability': return keys(value, ['type', 'ability', 'x', 'slot']) && member(ABILITIES, value.ability)
      && (value.x === undefined || (typeof value.x === 'number' && Number.isFinite(value.x) && Math.abs(value.x) <= 65))
      && (value.slot === undefined || member(SLOTS, value.slot))
    case 'orders': return keys(value, ['type', 'orders', 'clear']) && isStandingOrders(value.orders)
      && (value.clear === undefined || (Array.isArray(value.clear) && value.clear.length <= ORDER_CLEARS.length
        && new Set(value.clear).size === value.clear.length && value.clear.every(scope => member(ORDER_CLEARS, scope as OrderClear))))
    case 'undo':
    case 'release': return keys(value, ['type'])
    default: return false
  }
}

function isFieldPoint(value: Record<string, unknown>) {
  return typeof value.x === 'number' && Math.abs(value.x) <= KEEP_X
    && typeof value.z === 'number' && Math.abs(value.z) <= HERO_DEPTH
}

export function isHeroKind(value: unknown) {
  return member(HERO_KINDS, value)
}
