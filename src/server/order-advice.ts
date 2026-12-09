import {
  HOLD_UPKEEP, TURRET_NAMES, compositionCost, compositionSlots, isEndgame, otherSide,
  rebuildCost, rebuildTicks, turretSafe, unitCost, upgradeCost, waveSlots,
} from '../game/catalog.js'
import { previewOrders } from '../game/orders.js'
import { fieldCounts, scoutingView, suggestedCounter, unitLabel, type ScoutField } from '../game/scout.js'
import { heldWaveCount } from '../game/sim.js'
import type { Side, Tier } from '../game/types.js'
import { normalizeOrder } from './order-candidates.js'

const ADVICE_QUESTIONS = [
  /^what (?:now|next|do you (?:recommend|suggest))$/,
  /^what (?:should|can) (?:i|we) do(?: (?:right now|now|next|here|to win))?$/,
  /^how (?:do|can|should) (?:i|we) win(?: (?:this|the match|the game))?$/,
  /^(?:any|got any|do you have any|give me(?: some)?) (?:advice|tips|suggestions)(?: for me)?$/,
  /^what(?: is|'s) (?:my|our|the) (?:best |next |best next )?move$/,
]

export function isAdviceQuestion(text: string) {
  const question = normalizeOrder(text).replace(/’/g, "'").replace(/[?!.]+$/, '').trim()
  return ADVICE_QUESTIONS.some(pattern => pattern.test(question))
}

export function orderAdvice(state: ScoutField, side: Side) {
  const field = scoutingView(state, side)
  const { own: player, phase } = field
  const enemy = otherSide(side)
  const counts = fieldCounts(field, enemy)
  const plan = previewOrders(player)
  const condition = plan.conditions?.find(rule => counts[rule.unit] >= rule.atLeast)
  const draft = condition?.composition ?? plan.composition ?? player.composition
  const cost = compositionCost(draft, player.doctrine, phase)
  const capacity = waveSlots(player.keep)
  const keepCost = upgradeCost(player, 'keep')
  const tips: string[] = []
  let gold = player.gold

  if (keepCost !== undefined && gold >= keepCost && gold > 2 * cost) {
    const nextKeep = (player.keep + 1) as Tier
    tips.push(`Upgrade to Keep ${'I'.repeat(nextKeep)} for ${keepCost} gold to unlock ${waveSlots(nextKeep) - capacity} more wave slots.`)
    gold -= keepCost
  }

  const freeSlots = capacity - compositionSlots(draft)
  const footmanCost = unitCost('footman', player.doctrine, phase)
  const extra = Math.min(freeSlots, Math.floor((gold - cost) / footmanCost))
  if (extra > 0) {
    tips.push(`Add ${extra} ${unitLabel('footman', extra)} to use ${extra === freeSlots ? 'all' : 'some'} of your ${freeSlots} open wave ${freeSlots === 1 ? 'slot' : 'slots'}.`)
    gold -= extra * footmanCost
  }

  const held = heldWaveCount(field, side, true)
  if (held >= 3 && (!plan.releaseAt || held < plan.releaseAt)) {
    tips.push(`Release your ${held} held formations. They're cutting gold income by ${Math.min(100, Math.round(100 * HOLD_UPKEEP * held))}%.`)
  }

  if (!isEndgame(phase)) {
    const hero = field.heroes?.[enemy]
    const turret = field.turrets[side].find(({ destroyedAt, slot, kind, tier }) => destroyedAt !== null
      && field.tick - destroyedAt >= rebuildTicks(player.doctrine)
      && gold >= rebuildCost(kind, tier)
      && turretSafe(field.units, side, slot, kind, tier, hero && hero.hp > 0 ? hero : null))
    if (turret) tips.push(`Rebuild the ${TURRET_NAMES[turret.slot]} turret for ${rebuildCost(turret.kind, turret.tier)} gold.`)
  }

  const counter = suggestedCounter(counts, player.keep)
  if (counter && (draft[counter.unit] ?? 0) < counter.count) {
    tips.push(`Try ${counter.count} ${unitLabel(counter.unit, counter.count)} to ${counter.reason}.`)
  }

  return tips.slice(0, 2).join(' ') || 'Send your next wave toward the enemy Keep.'
}
