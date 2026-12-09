export interface ReplyStamp { message: string; tick: number; wave: number }

const clock = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

// The reply is a one-off answer, not live status: show when it arrived and
// flag it as stale once a later wave has deployed.
export function stampReply(previous: ReplyStamp | null, message: string, tick: number, wave: number): ReplyStamp | null {
  if (!message) return null
  return previous && previous.message === message ? previous : { message, tick, wave }
}

export function replyText(stamp: ReplyStamp | null, tickRate: number, currentWave: number) {
  if (!stamp) return { text: '—', stale: false }
  return { text: `${clock(Math.floor(stamp.tick / tickRate))} · ${stamp.message}`, stale: currentWave > stamp.wave }
}
