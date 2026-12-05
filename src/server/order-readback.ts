import { DOCTRINE, TURRET_NAMES, UNIT, UNIT_KINDS, compositionCost, compositionSlots, waveSlots } from '../game/catalog.js'
import type { Composition, Doctrine, Phase, StandingOrders, Tier } from '../game/types.js'

export interface ReadbackContext {
  keep?: Tier
  doctrine?: Doctrine | null
  phase?: Phase
  composition?: Composition
  previous?: StandingOrders
  secondsUntilWave?: number
}

function formatComposition(value: Composition) {
  return UNIT_KINDS.filter(kind => value[kind]).map(kind => `${value[kind]} ${UNIT[kind].name}`).join(', ') || 'empty wave'
}
function compositionKey(value: Composition) {
  return UNIT_KINDS.map(kind => `${kind}=${value[kind] ?? 0}`).join(',')
}
function sameComposition(a: Composition | undefined, b: Composition | undefined) {
  return compositionKey(a ?? {}) === compositionKey(b ?? {})
}
function plural(count: number) {
  return count === 1 ? '' : 's'
}
function describeChanges(previous: StandingOrders | undefined, orders: StandingOrders) {
  if (!previous) return ''
  const changes: string[] = []
  if (previous.composition && orders.composition && !sameComposition(previous.composition, orders.composition)) changes.push('replaced the draft')
  if (previous.posture && orders.posture && previous.posture !== orders.posture) changes.push(`switched to ${orders.posture}`)
  if (previous.buyQueue?.length) {
    if (!orders.buyQueue?.length) changes.push(`dropped the ${previous.buyQueue.length}-step buy queue`)
    else if (JSON.stringify(previous.buyQueue) !== JSON.stringify(orders.buyQueue)) changes.push(`replaced the buy queue with ${orders.buyQueue.length} step${plural(orders.buyQueue.length)}`)
  }
  const previousRules = new Set((previous.conditions ?? []).map(rule => `${rule.unit}:${rule.atLeast}:${compositionKey(rule.composition)}`))
  const nextRules = new Set((orders.conditions ?? []).map(rule => `${rule.unit}:${rule.atLeast}:${compositionKey(rule.composition)}`))
  const added = [...nextRules].filter(rule => !previousRules.has(rule)).length
  const dropped = [...previousRules].filter(rule => !nextRules.has(rule)).length
  if (dropped) changes.push(`dropped ${dropped} rule${plural(dropped)}`)
  if (added) changes.push(`added ${added} rule${plural(added)}`)
  if (previous.rebuild?.length && !orders.rebuild?.length) changes.push('dropped the rebuild list')
  return changes.length ? `Changed: ${changes.join(', ')}.` : ''
}

export function readback(orders: StandingOrders, context: ReadbackContext = {}) {
  const parts: string[] = []
  if (orders.composition) parts.push(`field ${formatComposition(orders.composition)}`)
  const composition = orders.composition ?? context.composition
  if (composition) {
    const slots = compositionSlots(composition)
    const capacity = context.keep === undefined ? '' : `/${waveSlots(context.keep)}`
    parts.push(`${slots}${capacity} slots · ${compositionCost(composition, context.doctrine ?? null, context.phase ?? 'opening')}g/wave`)
  }
  if (orders.posture) parts.push(orders.posture === 'hold' ? 'hold at midfield' : 'march through midfield')
  if (orders.releaseAt) parts.push(`release at ${orders.releaseAt} held formation${plural(orders.releaseAt)}`)
  if (orders.buyQueue?.length) {
    const labels = orders.buyQueue.map(item => {
      if (item.kind === 'upgrade') return item.upgrade
      if (item.kind === 'doctrine') return DOCTRINE[item.doctrine].name
      if (item.kind === 'swap') return `${TURRET_NAMES[item.slot]} to ${item.turret}`
      return `${item.kind === 'rebuild' ? 'rebuild' : 'upgrade'} ${TURRET_NAMES[item.slot]}`
    })
    parts.push(`queue ${labels.join(' → ')}`)
  } else if (orders.buyQueue && !orders.buyQueue.length) parts.push('clear the buy queue')
  if (orders.conditions?.length) parts.push(...orders.conditions.map(rule => `at ${rule.atLeast}+ enemy ${UNIT[rule.unit].name}, field ${formatComposition(rule.composition)}`))
  if (orders.rebuild?.length) parts.push(`rebuild ${orders.rebuild.map(slot => TURRET_NAMES[slot]).join(', ')} when clear`)
  else if (orders.rebuild && !orders.rebuild.length) parts.push('clear the rebuild list')
  const when = context.secondsUntilWave === undefined ? 'Next wave' : `Next wave in ${context.secondsUntilWave}s`
  const body = parts.length ? parts.join(' · ') : 'clear standing instructions'
  const changes = describeChanges(context.previous, orders)
  return `${when} · ${body}.${changes ? ` ${changes}` : ''}`
}
