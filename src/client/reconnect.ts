export const RECONNECT_WINDOW_MS = 60_000
export const MAX_RETRY_DELAY_MS = 6_000
export const HEARTBEAT_INTERVAL_MS = 10_000
export const HEARTBEAT_TIMEOUT_MS = 25_000

export function retryDelay(attempt: number, elapsedMs: number): number | null {
  if (elapsedMs >= RECONNECT_WINDOW_MS) return null
  const backoff = Math.min(500 * 2 ** attempt, MAX_RETRY_DELAY_MS)
  return Math.max(0, Math.min(backoff, RECONNECT_WINDOW_MS - elapsedMs))
}

export function heartbeatTimedOut(lastPongAt: number, now: number) {
  return now - lastPongAt >= HEARTBEAT_TIMEOUT_MS
}
