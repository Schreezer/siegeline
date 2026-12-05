import { UNIT } from './catalog.js'
import type { Tier, UnitKind } from './types.js'

// Preferred answers to a visible enemy formation, in order of preference.
export const COUNTER_UNITS: Record<UnitKind, readonly UnitKind[]> = {
  footman: ['archer'],
  archer: ['cavalry', 'shieldbearer'],
  shieldbearer: ['sapper', 'archer'],
  cavalry: ['shieldbearer'],
  mage: ['cavalry', 'archer'],
  healer: ['cavalry', 'archer'],
  sapper: ['archer', 'cavalry'],
  ram: ['sapper'],
}

const REASONS: Record<UnitKind, (counter: UnitKind) => string> = {
  footman: () => 'punish footmen',
  archer: counter => counter === 'cavalry' ? 'run down archers' : 'soak the archer line',
  shieldbearer: () => 'break shields',
  cavalry: () => 'blunt cavalry',
  mage: counter => counter === 'cavalry' ? 'close on mages' : 'outrange mages',
  healer: () => 'run down healers',
  sapper: () => 'pick off sappers',
  ram: () => 'break the ram',
}

export function counterUnit(kind: UnitKind, keep: Tier): UnitKind {
  return COUNTER_UNITS[kind].find(candidate => UNIT[candidate].tier <= keep) ?? 'archer'
}

export function counterReason(target: UnitKind, counter: UnitKind) {
  return REASONS[target](counter)
}
