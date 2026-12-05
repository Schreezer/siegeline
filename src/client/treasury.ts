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

const rounded = (value: number) => Number(value.toFixed(1))

export function treasuryState({ income, waveCost, heldWaves, gold }: TreasuryInput): TreasuryState {
  const net = rounded(income)
  const cost = Math.round(waveCost)
  const upkeep = heldWaves > 0 ? `upkeep −${Math.round(HOLD_UPKEEP * heldWaves * 100)}%` : null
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
