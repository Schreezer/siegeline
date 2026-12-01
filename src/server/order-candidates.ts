import { TURRET_NAMES, UPGRADES } from '../game/catalog.js'
import type { Composition, Phase, Player, StandingOrders, TurretSlot, UnitKind, Upgrade } from '../game/types.js'

export type OrderField = {
  phase: Phase
  waveSeconds: number
  own: Pick<Player, 'composition' | 'keep' | 'posture'>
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

  const counter = /^if (?:there are |they have )?at least (.+?), (?:field|deploy|send) (.+?)(?:\. otherwise keep the (?:normal|current) (?:draft|formation))?$/.exec(request)
  if (counter) {
    const target = troopCount(counter[1].replace(/^(\d+) (?:visible )?enemy /, '$1 '))
    const composition = formation(counter[2])
    if (target && composition) return { conditions: [{ unit: target[0], atLeast: target[1], composition }] }
    return
  }

  const queue = /^queue (.+)$/.exec(request)
  if (queue) {
    const items = queue[1].split(/,?\s+then\s+/)
    if (items.length > 3) return
    const upgrades = items.map(item => /^(?:1 )?([a-z]+) upgrade$/.exec(item)?.[1])
    if (upgrades.every((upgrade): upgrade is Upgrade => UPGRADES.some(kind => kind === upgrade))) {
      return { buyQueue: upgrades.map(upgrade => ({ kind: 'upgrade', upgrade })) }
    }
    return
  }

  const rebuild = /^rebuild (?:our |the )?(outer|inner|gate) turret (?:whenever|when) (?:it is )?(?:down, )?safe and affordable$/.exec(request)
  if (rebuild) {
    const slot = TURRET_NAMES.findIndex(name => name.toLowerCase() === rebuild[1]) as TurretSlot
    return { rebuild: [slot] }
  }
}
