export const BUDGET_WINDOW_MS = 60_000

export interface BudgetEntry {
  used: number
  expires: number
}

export type BudgetStore = Record<string, BudgetEntry | undefined>

export interface BudgetResult {
  allowed: boolean
  retryAfterMs: number
}

export function takeBudget(store: BudgetStore, key: string, limit: number, now: number, windowMs = BUDGET_WINDOW_MS): BudgetResult {
  const current = store[key]
  const entry = current && current.expires > now ? current : { used: 0, expires: now + windowMs }
  if (entry.used >= limit) {
    store[key] = entry
    return { allowed: false, retryAfterMs: Math.max(0, entry.expires - now) }
  }
  store[key] = { used: entry.used + 1, expires: entry.expires }
  return { allowed: true, retryAfterMs: 0 }
}

export function busyMessage(kind: 'general' | 'voice', retryAfterMs: number) {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000))
  return `${kind === 'general' ? 'General' : 'Voice'} is busy, try again in ${seconds}s.`
}
