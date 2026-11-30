import type { ClientMessage, ServerMessage } from '../game/protocol.js'

const storageKey = 'siegeline-seat'
type Seat = Extract<ServerMessage, { type: 'seat' }>
function savedSeat(): Seat | null {
  try {
    const stored = sessionStorage.getItem(storageKey)
    if (stored) {
      const value = JSON.parse(stored)
      if (typeof value.room === 'string' && typeof value.token === 'string') return value
    }
  } catch {
    // Private browsing can make storage unavailable. The live connection still works.
  }
  return null
}
export function createConnection(onMessage: (message: ServerMessage) => void, status: (online: boolean, resuming: boolean) => void) {
  let socket: WebSocket | null = null
  let seat = savedSeat()
  let waiting: ClientMessage[] = []
  let retry = 0
  let retryTimer = 0
  let online = false
  const transmit = (message: ClientMessage) => socket?.send(JSON.stringify(message))
  function save(next: Seat | null) {
    seat = next
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next))
      else sessionStorage.removeItem(storageKey)
    } catch {
      // Reconnect still works from the in-memory seat.
    }
  }
  function connect() {
    if (socket && socket.readyState < WebSocket.CLOSING) return
    const endpoint = new URL('/ws', location.href)
    endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const next = new WebSocket(endpoint)
    socket = next
    next.addEventListener('open', () => {
      if (next !== socket) return
      online = true
      retry = 0
      status(true, Boolean(seat))
      const desired = waiting
      waiting = []
      if (seat && !desired.some(message => message.type === 'join' || message.type === 'quick' || message.type === 'create' || message.type === 'solo')) {
        transmit({ type: 'resume', room: seat.room, token: seat.token })
      }
      for (const message of desired) transmit(message)
    })
    next.addEventListener('message', event => {
      if (next !== socket) return
      try {
        const message = JSON.parse(event.data) as ServerMessage
        if (message.type === 'seat') save(message)
        if (message.type === 'status' && message.status === 'left') save(null)
        onMessage(message)
      } catch (error) {
        console.error('A match update could not be rendered.', error)
      }
    })
    next.addEventListener('close', () => {
      if (next !== socket) return
      socket = null
      online = false
      status(false, Boolean(seat))
      if (seat || waiting.length) {
        window.clearTimeout(retryTimer)
        retryTimer = window.setTimeout(connect, Math.min(500 * 2 ** retry++, 6000))
      }
    })
  }
  return {
    connect,
    send(message: ClientMessage) {
      if (socket?.readyState === WebSocket.OPEN) {
        transmit(message)
        return true
      }
      if (message.type === 'command' || message.type === 'general' || message.type === 'scout') return false
      if (message.type !== 'leave') {
        waiting = [message]
        connect()
      }
      return false
    },
    forget() {
      save(null)
      waiting = []
      window.clearTimeout(retryTimer)
    },
    get online() { return online },
    get seat() { return seat },
  }
}
