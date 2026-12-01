import { DOCTRINE, TURRET_NAMES, UNIT, UNIT_KINDS } from '../game/catalog.js'
import type { Composition, StandingOrders } from '../game/types.js'

function formatComposition(value: Composition) {
  return UNIT_KINDS.filter(kind => value[kind]).map(kind => `${value[kind]} ${UNIT[kind].name}`).join(', ') || 'empty wave'
}
export function readback(orders: StandingOrders) {
  const parts: string[] = []
  if (orders.composition) parts.push(`field ${formatComposition(orders.composition)}`)
  if (orders.posture) parts.push(orders.posture === 'hold' ? 'hold at midfield' : 'march through midfield')
  if (orders.releaseAt) parts.push(`release at ${orders.releaseAt} held formations`)
  if (orders.buyQueue?.length) {
    const labels = orders.buyQueue.map(item => {
      if (item.kind === 'upgrade') return item.upgrade
      if (item.kind === 'doctrine') return DOCTRINE[item.doctrine].name
      if (item.kind === 'swap') return `${TURRET_NAMES[item.slot]} to ${item.turret}`
      return `${item.kind === 'rebuild' ? 'rebuild' : 'upgrade'} ${TURRET_NAMES[item.slot]}`
    })
    parts.push(`queue ${labels.join(' → ')}`)
  }
  if (orders.conditions?.length) parts.push(...orders.conditions.map(rule => `at ${rule.atLeast}+ enemy ${UNIT[rule.unit].name}, field ${formatComposition(rule.composition)}`))
  if (orders.rebuild?.length) parts.push(`rebuild ${orders.rebuild.map(slot => TURRET_NAMES[slot]).join(', ')} when clear`)
  return parts.length ? `Next wave · ${parts.join(' · ')}.` : 'Next wave · clear standing instructions.'
}
