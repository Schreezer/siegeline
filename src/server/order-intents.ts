import { UNIT, UNIT_KINDS, waveSlots } from '../game/catalog.js'
import { counterUnit } from '../game/counters.js'
import { unitLabel } from '../game/scout.js'
import type { Composition, OrderClear, Personality, StandingOrders, Tier, UnitKind } from '../game/types.js'
import { normalizeOrder, type OrderField } from './order-candidates.js'

export interface IntentPlan {
  orders: StandingOrders
  clear?: OrderClear[]
  notice?: string
}

const ALIASES: Record<string, UnitKind> = {
  footman: 'footman', footmen: 'footman', archer: 'archer', archers: 'archer',
  shieldbearer: 'shieldbearer', shieldbearers: 'shieldbearer', cavalry: 'cavalry',
  horseman: 'cavalry', horsemen: 'cavalry',
  mage: 'mage', mages: 'mage', healer: 'healer', healers: 'healer',
  sapper: 'sapper', sappers: 'sapper', ram: 'ram', rams: 'ram', 'siege ram': 'ram', 'siege rams': 'ram',
}

const QUESTION = /^(?:what|where|when|how|which|who|why|are|is|do|does|did|can|could|should|would|will)\b/
const UNSUPPORTED_ACTION = /\b(?:cast|bombard|rally|recall|use (?:my|our) ability|repair now)\b/
// An explicit formation, purchase or rule request is handled by the candidate
// parser or clarified; the vague-intent layer must not apply only part of it.
const EXPLICIT = /^(?:field|send|deploy|set (?:the |our )?(?:recurring )?formation|swap|queue|if )\b/
// Orders that name a concrete unit, upgrade, structure or count are specific;
// they go to the model so a vague template never overrides what was asked.
const SPECIFIC = /\b(?:\d+|one|two|three|four|five|six|footm[ae]n|archers?|shieldbearers?|cavalry|horsem[ae]n|mages?|healers?|sappers?|rams?|weapons?|armou?r|keep (?:ii|iii|2|3|two|three|level|upgrade)|upgrade|buy|purchase|doctrine|swarm|fortress|turrets?|towers?|tier|frost|mortar|rebuild|refit)\b/

const PATTERNS = {
  allIn: /\ball[ -]?in\b/,
  aggressive: /\b(?:aggress\w*|push|pressure|attack|advance|go hard|offensive|hit them)\b/,
  turtle: /\b(?:turtle|defend\w*|defensive|fortify|hold the line|wall up|dig in|protect)\b/,
  eco: /\b(?:eco|econom\w*|greed\w*|farm\w*|mine|gold|income)\b/,
  siege: /\bsiege (?:their|the|enemy) (?:towers?|turrets?|keep|structures?)\b|\b(?:break|push) through\b|\bpush (?:the|their) (?:towers?|turrets?|keep)\b/,
  save: /\b(?:save|hoard|bank|conserve|stockpile)\b.*\bgold\b|\bgold\b.*\b(?:save|hoard|bank|conserve|stockpile)\b/,
  counter: /\bcounter(?:ing|s)?\s+(?:their |the (?:enemy )?|enemy |those )?((?:siege )?\w+)\b/,
}

function available(kind: UnitKind, keep: Tier) {
  return UNIT[kind].tier <= keep
}

function fit(desired: Composition, keep: Tier, filler: UnitKind | null = 'archer', priority: readonly UnitKind[] = []): Composition {
  const capacity = waveSlots(keep)
  const result: Composition = {}
  let used = 0
  const preferred = new Set(priority)
  const order = [...preferred, ...UNIT_KINDS.filter(kind => !preferred.has(kind))]
  for (const kind of order) {
    const wanted = desired[kind] ?? 0
    if (wanted <= 0 || !available(kind, keep)) continue
    const count = Math.min(wanted, kind === 'ram' ? 1 : 12, Math.floor((capacity - used) / UNIT[kind].slots))
    if (count <= 0) continue
    result[kind] = count
    used += count * UNIT[kind].slots
  }
  if (filler === null) return result
  const fill = available(filler, keep) ? filler : 'footman'
  while (used + UNIT[fill].slots <= capacity && (result[fill] ?? 0) < (fill === 'ram' ? 1 : 12)) {
    result[fill] = (result[fill] ?? 0) + 1
    used += UNIT[fill].slots
  }
  return result
}

function mine(extra: 'armor' | 'weapons' | null = null): StandingOrders['buyQueue'] {
  const queue: NonNullable<StandingOrders['buyQueue']> = [{ kind: 'upgrade', upgrade: 'mine' }]
  if (extra) queue.push({ kind: 'upgrade', upgrade: extra })
  return queue
}

function pushPlan(keep: Tier, personality: Personality): StandingOrders {
  const desired: Composition = personality === 'aggressive'
    ? { footman: 3, archer: 3, cavalry: keep >= 2 ? 1 : 0, sapper: keep >= 3 ? 1 : 0 }
    : personality === 'cautious'
      ? { footman: 2, archer: 3, shieldbearer: 1, healer: keep >= 2 ? 1 : 0 }
      : { footman: 2, archer: 3, shieldbearer: 1, sapper: keep >= 3 ? 1 : 0 }
  const priority: UnitKind[] = personality === 'cautious' ? ['shieldbearer', 'healer'] : []
  const orders: StandingOrders = { composition: fit(desired, keep, 'archer', priority), posture: 'march' }
  if (personality === 'aggressive') orders.buyQueue = [{ kind: 'upgrade', upgrade: 'weapons' }]
  else if (personality === 'cautious') orders.buyQueue = [{ kind: 'upgrade', upgrade: 'armor' }]
  else orders.buyQueue = mine()
  return orders
}

function allInPlan(keep: Tier, personality: Personality): StandingOrders {
  const desired: Composition = {
    footman: 4, archer: 4, sapper: keep >= 1 ? 1 : 0, cavalry: keep >= 2 ? 1 : 0, ram: keep >= 3 ? 1 : 0,
  }
  const priority: UnitKind[] = personality === 'cautious' ? ['shieldbearer', 'healer'] : []
  const orders: StandingOrders = { composition: fit(desired, keep, 'archer', priority), posture: 'march' }
  if (personality === 'cautious') {
    orders.posture = 'hold'
    orders.releaseAt = 1
  } else if (personality === 'economist') orders.buyQueue = mine()
  else orders.buyQueue = [{ kind: 'upgrade', upgrade: 'weapons' }]
  return orders
}

function turtlePlan(keep: Tier, personality: Personality, eco = false): StandingOrders {
  const desired: Composition = personality === 'aggressive'
    ? { footman: 3, archer: 2, shieldbearer: 1, sapper: keep >= 1 ? 1 : 0 }
    : { footman: 2, archer: 2, shieldbearer: keep >= 1 ? 2 : 0, healer: keep >= 2 ? 1 : 0 }
  const orders: StandingOrders = { composition: fit(desired, keep), posture: 'hold' }
  orders.releaseAt = personality === 'aggressive' ? 1 : personality === 'cautious' ? 3 : 2
  if (eco) orders.buyQueue = personality === 'economist' ? mine() : mine(personality === 'cautious' ? 'armor' : 'weapons')
  else if (personality === 'economist') orders.buyQueue = mine()
  else if (personality === 'cautious') orders.buyQueue = [{ kind: 'upgrade', upgrade: 'armor' }]
  return orders
}

function ecoPlan(keep: Tier, personality: Personality): StandingOrders {
  const desired: Composition = { footman: 2, archer: 3, shieldbearer: 1, healer: keep >= 2 ? 1 : 0 }
  const orders: StandingOrders = { composition: fit(desired, keep), posture: 'hold' }
  orders.releaseAt = personality === 'aggressive' ? 1 : personality === 'cautious' ? 3 : 2
  orders.buyQueue = personality === 'economist'
    ? [{ kind: 'upgrade', upgrade: 'mine' }, { kind: 'upgrade', upgrade: 'mine' }]
    : mine(personality === 'cautious' ? 'armor' : 'weapons')
  return orders
}

function siegePlan(keep: Tier, personality: Personality): StandingOrders {
  const desired: Composition = {
    shieldbearer: keep >= 3 ? 1 : 2,
    sapper: personality === 'aggressive' ? 3 : 2,
    archer: 2,
    ram: keep >= 3 ? 1 : 0,
  }
  const orders: StandingOrders = {
    composition: fit(desired, keep, 'archer', ['sapper', 'ram', 'shieldbearer', 'archer']),
    posture: personality === 'cautious' ? 'hold' : 'march',
  }
  if (personality === 'cautious') orders.releaseAt = 2
  else if (personality === 'economist') orders.buyQueue = mine()
  else orders.buyQueue = [{ kind: 'upgrade', upgrade: 'weapons' }]
  return orders
}

function savePlan(keep: Tier, personality: Personality): StandingOrders {
  const orders: StandingOrders = {
    // A lean wave: fewer, cheaper troops so gold builds up between deployments.
    composition: fit(personality === 'cautious' ? { footman: 2, archer: 2 } : { footman: 2, archer: 1 }, keep, null),
    posture: 'hold',
    releaseAt: personality === 'cautious' ? 3 : 2,
    buyQueue: [],
  }
  return orders
}

function counterPlan(target: UnitKind, field: OrderField, personality: Personality): IntentPlan {
  const keep = field.own.keep
  const kind = counterUnit(target, keep)
  const count = Math.ceil(waveSlots(keep) / (2 * UNIT[kind].slots))
  const desired: Composition = { [kind]: count }
  if (kind !== 'archer') desired.archer = 2
  if (kind !== 'footman') desired.footman = 1
  if (keep >= 2 && kind !== 'cavalry' && personality !== 'aggressive') desired.healer = 1
  if (keep >= 2 && kind !== 'cavalry' && personality === 'aggressive') desired.cavalry = 1
  const orders: StandingOrders = {
    composition: fit(desired, keep, 'archer', [kind, 'archer', 'footman', 'healer', 'cavalry']),
    posture: personality === 'aggressive' ? 'march' : 'hold',
  }
  if (personality !== 'aggressive') orders.releaseAt = 2
  if (personality === 'economist') orders.buyQueue = mine()
  const sightings = field.enemy?.units
  if (sightings && !sightings[target]) {
    return { orders, notice: `No ${unitLabel(target, 2)} in sight. Drafting ${count} ${unitLabel(kind, count)} in case.` }
  }
  return { orders }
}

const POLITE = '(?:please\\s+)?'
function clearPlan(text: string): IntentPlan | undefined {
  if (new RegExp(`^${POLITE}(?:cancel|clear|drop|reset) (?:all )?(?:my |our )?(?:standing )?orders?$`).test(text)) {
    return { orders: { posture: 'march' }, clear: ['releaseAt', 'buyQueue', 'conditions', 'rebuild'] }
  }
  if (new RegExp(`^${POLITE}(?:clear|empty|drop|remove) (?:the |our )?(?:buy |purchase )?queue$`).test(text)) return { orders: { buyQueue: [] } }
  if (new RegExp(`^${POLITE}(?:drop|clear|remove) (?:all |the |our )?(?:standing )?(?:rules|conditions)$`).test(text)) return { orders: { conditions: [] } }
  if (new RegExp(`^${POLITE}(?:drop|clear|remove) (?:the |our )?rebuild (?:list|queue)$`).test(text)) return { orders: { rebuild: [] } }
}

// Units keep the stance they deployed with, so a march order alone strands
// formations already held at midfield; releaseAt 1 sends them straight away.
function marching(plan: IntentPlan | undefined): IntentPlan | undefined {
  if (plan && !plan.clear && plan.orders.posture === 'march' && plan.orders.releaseAt === undefined) plan.orders.releaseAt = 1
  return plan
}

export function intentOrder(text: string, field: OrderField, personality: Personality): IntentPlan | undefined {
  const request = normalizeOrder(text).replace(/[.!]+$/, '').trim()
  if (!request) return
  // A question is never an order, even when it mentions clearing or dropping.
  if (request.endsWith('?') || QUESTION.test(request)) return
  const cleared = clearPlan(request)
  if (cleared) return cleared
  if (UNSUPPORTED_ACTION.test(request) || EXPLICIT.test(request)) return

  // "Counter their archers" names an enemy unit on purpose; everything else
  // that names something concrete is a specific order, not a vague one.
  const counter = PATTERNS.counter.exec(request)
  const target = counter && Object.hasOwn(ALIASES, counter[1]) ? ALIASES[counter[1]] : undefined
  const remainder = (target ? request.replace(PATTERNS.counter, '') : request).replace(PATTERNS.siege, '')
  if (SPECIFIC.test(remainder)) return
  if (target) return marching(counterPlan(target, field, personality))

  const keep = field.own.keep
  const eco = PATTERNS.eco.test(request)
  const turtle = PATTERNS.turtle.test(request)
  const aggressive = PATTERNS.aggressive.test(request)

  if (PATTERNS.allIn.test(request)) return marching({ orders: allInPlan(keep, personality) })
  if (PATTERNS.save.test(request)) return { orders: savePlan(keep, personality) }
  if (turtle) return { orders: turtlePlan(keep, personality, eco) }
  if (eco) return { orders: ecoPlan(keep, personality) }
  if (PATTERNS.siege.test(request)) return marching({ orders: siegePlan(keep, personality) })
  if (aggressive) return marching({ orders: pushPlan(keep, personality) })
}
