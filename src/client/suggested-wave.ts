import {
  TICK_RATE, UNIT, compositionCost, compositionSlots, waveSlots, waveTicks,
} from '../game/catalog.js'
import type { Composition, Doctrine, Phase, Tier, UnitKind } from '../game/types.js'

export interface WaveContext {
  keep: Tier
  doctrine: Doctrine | null
  phase: Phase
  gold: number
  income: number
}

interface PlanEntry { kind: UnitKind; count: number }

const PLANS: Record<Tier, readonly PlanEntry[]> = {
  1: [{ kind: 'footman', count: 2 }, { kind: 'shieldbearer', count: 1 }, { kind: 'archer', count: 2 }],
  2: [
    { kind: 'footman', count: 2 }, { kind: 'shieldbearer', count: 1 }, { kind: 'archer', count: 2 },
    { kind: 'sapper', count: 1 }, { kind: 'cavalry', count: 1 },
  ],
  3: [
    { kind: 'footman', count: 3 }, { kind: 'shieldbearer', count: 1 }, { kind: 'archer', count: 2 },
    { kind: 'sapper', count: 1 }, { kind: 'ram', count: 1 },
  ],
}
const TRIM_ORDER: readonly UnitKind[] = ['ram', 'mage', 'cavalry', 'sapper', 'archer', 'shieldbearer', 'footman']
const MIN_COUNT: Partial<Record<UnitKind, number>> = { footman: 1 }

export function waveBudget({ income, gold, phase }: Pick<WaveContext, 'income' | 'gold' | 'phase'>) {
  const sustainable = Math.max(0, income) * waveTicks(phase) / TICK_RATE
  // Banked gold only stretches the wave once a full wave's worth is already in hand, so a wave
  // suggested right after a purchase does not deploy short.
  return sustainable + Math.min(Math.max(0, gold - sustainable), sustainable) * .5
}

function removeOne(composition: Composition, kind: UnitKind) {
  const count = composition[kind] ?? 0
  if (count <= (MIN_COUNT[kind] ?? 0)) return false
  if (count === 1) delete composition[kind]
  else composition[kind] = count - 1
  return true
}

export function suggestWave(context: WaveContext): Composition {
  const plan = PLANS[context.keep] ?? PLANS[1]
  const composition: Composition = {}
  for (const entry of plan) {
    if (UNIT[entry.kind].tier > context.keep) continue
    composition[entry.kind] = entry.count
  }
  const capacity = waveSlots(context.keep)
  for (const kind of TRIM_ORDER) {
    while (compositionSlots(composition) > capacity && removeOne(composition, kind)) { /* Fit the wave. */ }
  }
  const budget = waveBudget(context)
  for (const kind of TRIM_ORDER) {
    while (compositionCost(composition, context.doctrine, context.phase) > budget && removeOne(composition, kind)) { /* Fit the income. */ }
  }
  return composition
}

export function waveLabel(composition: Composition) {
  return (Object.keys(composition) as UnitKind[])
    .filter(kind => (composition[kind] ?? 0) > 0)
    .map(kind => `${composition[kind]} ${UNIT[kind].name}`)
    .join(' · ')
}
