import { HOLD_UPKEEP } from '../game/catalog.js'

export interface TreasuryInput {
  income: number
  waveCost: number
  heldWaves: number
  gold: number
}

export interface TreasuryState {
  income: string
  wave: string
  upkeep: string | null
  shortfall: number
  warning: string | null
  summary: string
}

export const UPKEEP_HINT = `Each formation held at midfield costs ${Math.round(HOLD_UPKEEP * 100)}% of your income, up to all of it. Release sends them in.`

const rounded = (value: number) => Number(value.toFixed(1))

export function treasuryState({ income, waveCost, heldWaves, gold }: TreasuryInput): TreasuryState {
  const net = rounded(income)
  const cost = Math.round(waveCost)
  const upkeep = heldWaves > 0 ? `${heldWaves} held · income −${Math.min(100, Math.round(HOLD_UPKEEP * heldWaves * 100))}%` : null
  const shortfall = Math.max(0, Math.ceil(waveCost - gold))
  return {
    income: `+${net}/s`,
    wave: `wave ${cost}g`,
    upkeep,
    shortfall,
    warning: shortfall ? `Short ${shortfall}g · the next wave deploys partly empty` : null,
    summary: [`+${net}/s`, `wave ${cost}g`, upkeep].filter(Boolean).join(' · '),
  }
}

export interface GoldNudgeInput {
  gold: number
  waveCost: number
  usedSlots: number
  capacity: number
  /** Cost of the cheapest single-slot unit. */
  unitCost: number
  /** Cost of the next Keep upgrade, or null at the top tier. */
  keepCost: number | null
  /** Cost of the cheaper available Weapons or Armor level, or null when both are capped by the Keep. */
  forgeCost?: number | null
}

/** Banked gold below this never nags, so the opening 300g stays quiet. */
export const NUDGE_FLOOR = 400

/** One-line hint for gold that is piling up unspent, or null when nothing applies. */
export function goldNudge({ gold, waveCost, usedSlots, capacity, unitCost, keepCost, forgeCost = null }: GoldNudgeInput): string | null {
  if (gold < Math.max(NUDGE_FLOOR, waveCost * 2)) return null
  const free = capacity - usedSlots
  if (free > 0 && gold - waveCost >= unitCost) return `${free} of ${capacity} slots empty — add units or press Suggested wave`
  if (free <= 0 && keepCost !== null && gold >= keepCost) return 'Gold is piling up — upgrade your Keep for more wave slots'
  if (free <= 0 && forgeCost !== null && gold >= forgeCost + waveCost) return 'Gold is piling up — buy Weapons or Armor in the Keep tab'
  if (free <= 0 && keepCost === null && forgeCost === null && gold >= Math.max(NUDGE_FLOOR * 2, waveCost * 5)) return 'Gold is piling up — upgrade turrets in Defenses, or hold waves and release them together'
  return null
}
