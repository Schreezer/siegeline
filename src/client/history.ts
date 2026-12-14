import type { Difficulty } from '../game/difficulty.js'
import type { HeroKind } from '../game/types.js'

/** Finished matches kept in this browser, newest first, for the lobby's record and history. */
export interface MatchEntry {
  at: number
  result: 'victory' | 'defeat' | 'draw'
  mode: 'ai' | 'online'
  difficulty?: Difficulty
  hero?: HeroKind
  seconds: number
  keepDamage: number
  turrets: number
}

export const HISTORY_KEY = 'siegeline.history'
export const HISTORY_LIMIT = 30

export function readHistory(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): MatchEntry[] {
  try {
    const parsed = JSON.parse(storage?.getItem(HISTORY_KEY) ?? '[]') as unknown
    return Array.isArray(parsed) ? parsed.filter(isEntry).slice(0, HISTORY_LIMIT) : []
  } catch {
    return []
  }
}

export function addHistory(entry: MatchEntry, storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {
  const next = [entry, ...readHistory(storage)].slice(0, HISTORY_LIMIT)
  try { storage?.setItem(HISTORY_KEY, JSON.stringify(next)) } catch { /* Storage full or unavailable. */ }
  return next
}

function isEntry(value: unknown): value is MatchEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<MatchEntry>
  return typeof entry.at === 'number' && (entry.result === 'victory' || entry.result === 'defeat' || entry.result === 'draw')
    && (entry.mode === 'ai' || entry.mode === 'online') && typeof entry.seconds === 'number'
}

export interface RecordSummary { wins: number; losses: number; draws: number; streak: { result: MatchEntry['result']; count: number } | null }

export function summarize(entries: readonly MatchEntry[], filter: (entry: MatchEntry) => boolean = () => true): RecordSummary {
  const list = entries.filter(filter)
  const summary: RecordSummary = { wins: 0, losses: 0, draws: 0, streak: null }
  for (const entry of list) {
    if (entry.result === 'victory') summary.wins++
    else if (entry.result === 'defeat') summary.losses++
    else summary.draws++
  }
  const first = list[0]
  if (first) {
    let count = 0
    while (count < list.length && list[count]!.result === first.result) count++
    summary.streak = { result: first.result, count }
  }
  return summary
}
