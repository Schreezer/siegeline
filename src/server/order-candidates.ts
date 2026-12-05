import { DOCTRINES, TURRET_KINDS, TURRET_NAMES, UPGRADES } from '../game/catalog.js'
import type { Composition, Condition, Doctrine, Phase, Player, Purchase, StandingOrders, TurretKind, TurretSlot, UnitKind, Upgrade } from '../game/types.js'

export type OrderField = {
  phase: Phase
  waveSeconds: number
  secondsUntilWave?: number
  own: Pick<Player, 'composition' | 'keep' | 'posture'>
    & Partial<Pick<Player, 'gold' | 'doctrine' | 'mine' | 'weapons' | 'armor' | 'orders' | 'pendingOrders'>>
  enemy?: {
    keep?: number | null
    units?: Partial<Record<UnitKind, number>>
    held?: number
    midfieldUnits?: number
    doctrine?: Doctrine | null
  }
}

const unitNames: Record<string, UnitKind> = {
  footman: 'footman', footmen: 'footman', archer: 'archer', archers: 'archer',
  shieldbearer: 'shieldbearer', shieldbearers: 'shieldbearer', cavalry: 'cavalry',
  mage: 'mage', mages: 'mage', healer: 'healer', healers: 'healer',
  sapper: 'sapper', sappers: 'sapper', ram: 'ram', rams: 'ram', 'siege ram': 'ram', 'siege rams': 'ram',
}
const numbers = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

export function normalizeOrder(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|both)\b/g,
      word => word === 'both' ? '2' : String(numbers.indexOf(word)))
    .replace(/\bshield[ -]bearers?\b/g, word => word.replace(/[ -]/, ''))
}

function troopCount(text: string): [UnitKind, number] | undefined {
  const match = /^(\d{1,4}) ([a-z ]+)$/.exec(text)
  if (match && Object.hasOwn(unitNames, match[2])) return [unitNames[match[2]], Number(match[1])]
}

function formation(text: string): Composition | undefined {
  const composition: Composition = {}
  for (const part of text.split(/,\s*(?:and\s+)?|\s+and\s+/)) {
    const troop = troopCount(part)
    if (!troop || Object.hasOwn(composition, troop[0])) return
    composition[troop[0]] = troop[1]
  }
  return composition
}

function conditionClause(text: string): Condition | undefined {
  const counter = /^if (?:there are |they have )?at least (.+?), (?:field|deploy|send) (.+?)(?:\. otherwise keep the (?:normal|current) (?:draft|formation))?$/.exec(text)
  if (!counter) return
  const target = troopCount(counter[1].replace(/^(\d+) (?:visible )?enemy /, '$1 '))
  const composition = formation(counter[2])
  if (target && composition) return { unit: target[0], atLeast: target[1], composition }
}

function purchaseItem(text: string): Purchase | undefined {
  const upgrade = /^(?:1 )?([a-z]+) upgrade$/.exec(text)?.[1]
  if (upgrade && (UPGRADES as readonly string[]).includes(upgrade)) return { kind: 'upgrade', upgrade: upgrade as Upgrade }
  const doctrine = /^(?:adopt |choose |pick )?(?:the )?(swarm|siege|fortress) doctrine$/.exec(text)?.[1]
  if (doctrine && (DOCTRINES as readonly string[]).includes(doctrine)) return { kind: 'doctrine', doctrine: doctrine as Doctrine }
  const slotName = /^(?:upgrade |rebuild )?(?:the |our )?(outer|inner|gate)(?: turret)?(?: upgrade)?$/.exec(text)?.[1]
  if (slotName) {
    const slot = TURRET_NAMES.findIndex(name => name.toLowerCase() === slotName) as TurretSlot
    return text.startsWith('rebuild') ? { kind: 'rebuild', slot } : { kind: 'turret-upgrade', slot }
  }
  const swap = /^(?:refit|swap) (?:the |our )?(outer|inner|gate)(?: turret)? (?:to|with) (arrow|mortar|frost)$/.exec(text)
  if (swap && (TURRET_KINDS as readonly string[]).includes(swap[2])) {
    return { kind: 'swap', slot: TURRET_NAMES.findIndex(name => name.toLowerCase() === swap[1]) as TurretSlot, turret: swap[2] as TurretKind }
  }
}

function postureOrder(text: string): StandingOrders | undefined {
  if (/^(?:(?:have )?(?:our |every )?(?:next |future )?waves? )?march(?: (?:on|through|straight through) midfield)?$/.test(text)) return { posture: 'march' }
  const hold = /^hold at midfield(?:,? and release (?:when|once|after) (\d{1,2}) (?:waves|formations)(?: (?:arrive|are there|have arrived|are ready))?)?$/.exec(text)
  if (hold) return hold[1] === undefined ? { posture: 'hold' } : { posture: 'hold', releaseAt: Number(hold[1]) }
}

export function candidateOrder(text: string, field: OrderField): StandingOrders | undefined {
  const request = normalizeOrder(text).replace(/[.!]$/, '')
  const posture = postureOrder(request)
  if (posture) return posture

  const draft = /^(?:field |send |deploy |set (?:the |our )?(?:recurring )?formation to )(.+?)(?: now)?$/.exec(request)
  if (draft) {
    const [units, postureClause, ...extra] = draft[1].split(/, (?:and )?(?=hold at midfield\b)/)
    if (extra.length) return
    const composition = formation(units)
    const posture = postureClause === undefined ? {} : postureOrder(postureClause)
    return composition && posture ? { composition, ...posture } : undefined
  }

  const swap = /^swap (.+) for (.+?)(?:,? and keep the rest of the formation)?$/.exec(request)
  if (swap) {
    const from = troopCount(swap[1])
    const to = troopCount(swap[2])
    if (!from || !to || from[0] === to[0]) return
    const composition = { ...field.own.composition }
    composition[from[0]] = (composition[from[0]] ?? 0) - from[1]
    composition[to[0]] = (composition[to[0]] ?? 0) + to[1]
    return { composition }
  }

  const clauses = request.split(/[,;]\s*(?:and\s+)?(?=if\b)/)
  if (clauses.length > 1) {
    if (clauses.length > 4) return
    const conditions = clauses.map(conditionClause)
    if (conditions.every((rule): rule is Condition => rule !== undefined)) return { conditions }
    return
  }
  const condition = conditionClause(request)
  if (condition) return { conditions: [condition] }

  const queue = /^queue (.+)$/.exec(request)
  if (queue) {
    const items = queue[1].split(/,?\s+then\s+/)
    if (items.length > 8) return
    const purchases = items.map(purchaseItem)
    if (purchases.every((purchase): purchase is Purchase => purchase !== undefined)) return { buyQueue: purchases }
    return
  }

  const rebuild = /^rebuild (?:our |the )?(outer|inner|gate) turret (?:whenever|when) (?:it is )?(?:down, )?safe and affordable$/.exec(request)
  if (rebuild) {
    const slot = TURRET_NAMES.findIndex(name => name.toLowerCase() === rebuild[1]) as TurretSlot
    return { rebuild: [slot] }
  }
}
