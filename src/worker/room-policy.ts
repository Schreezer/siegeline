import type { Side } from '../game/types.js'

export type RoomType = 'quick' | 'invite' | 'solo'
export type WaitingExpiry = 'close-host' | 'close-opponent' | 'clear-guest'

// Quick matches must not wait on a guest who never connected. An invite room
// keeps the host waiting and frees the guest seat for someone else.
export function waitingExpiryAction(type: RoomType, side: Side): WaitingExpiry {
  if (type === 'quick') return side === 0 ? 'close-host' : 'close-opponent'
  return side === 0 ? 'close-host' : 'clear-guest'
}
