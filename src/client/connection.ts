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

type LobbyRequest = Extract<ClientMessage, { type: 'create' | 'quick' | 'solo' | 'join' }>

export function createHostedConnection(
  onMessage: (message: ServerMessage) => void,
  status: (online: boolean, resuming: boolean) => void,
  locked: () => void,
) {
  let socket: WebSocket | undefined
  let seat = savedSeat()
  let admission: AbortController | undefined
  let queue: string | undefined
  let retryTimer = 0
  let queueTimer = 0
  let retries = 0
  let online = false

  function save(next: Seat | null) {
    seat = next
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next))
      else sessionStorage.removeItem(storageKey)
    } catch { /* In-memory seats still work. */ }
  }
  function connect() {
    if (!seat || socket) return
    const endpoint = new URL('/ws', location.href)
    endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    endpoint.searchParams.set('room', seat.room)
    const next = new WebSocket(endpoint)
    socket = next
    next.addEventListener('open', () => {
      if (next !== socket || !seat) return
      online = true
      status(true, true)
      next.send(JSON.stringify({ type: 'resume', room: seat.room, token: seat.token }))
    })
    next.addEventListener('message', event => {
      if (next !== socket) return
      try {
        const message = JSON.parse(event.data) as ServerMessage
        if (message.type === 'seat') { save(message); retries = 0 }
        if (message.type === 'status' && message.status === 'left') save(null)
        onMessage(message)
      } catch (error) {
        console.error('A match update could not be rendered.', error)
      }
    })
    next.addEventListener('close', () => {
      if (next !== socket) return
      socket = undefined
      online = false
      status(false, Boolean(seat))
      if (!seat) return
      if (retries >= 8) {
        save(null)
        onMessage({ type: 'status', status: 'left', message: 'Could not reconnect to the room.' })
        void fetch('/api/access').then(response => response.json()).then(access => {
          if (access.unlocked === false) locked()
        }).catch(() => {})
        return
      }
      retryTimer = window.setTimeout(connect, Math.min(500 * 2 ** retries++, 6000))
    })
  }
  function cancelAdmission() {
    admission?.abort()
    admission = undefined
    window.clearTimeout(queueTimer)
    if (queue) {
      void fetch('/api/matches?queue=' + queue, { method: 'DELETE' }).catch(() => {})
      queue = undefined
    }
  }
  async function requestSeat(message: LobbyRequest, controller: AbortController) {
    try {
      const response = await fetch('/api/matches' + (queue ? '?queue=' + queue : ''), {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(message), signal: controller.signal,
      })
      const result = await response.json() as { seat?: Seat; queued?: boolean; error?: string }
      if (controller.signal.aborted) return
      if (response.status === 401) { locked(); return }
      if (!response.ok) throw new Error(result.error ?? 'The arena is unavailable.')
      if (result.queued) {
        queueTimer = window.setTimeout(() => { void requestSeat(message, controller) }, 2000)
      } else if (result.seat) {
        cancelAdmission()
        save(result.seat)
        connect()
      } else throw new Error('The arena did not return a seat.')
    } catch (error) {
      if (controller.signal.aborted) return
      cancelAdmission()
      onMessage({ type: 'error', source: 'lobby', message: error instanceof Error ? error.message : 'The arena is unavailable.' })
    }
  }
  return {
    connect,
    send(message: ClientMessage) {
      if (message.type === 'create' || message.type === 'quick' || message.type === 'solo' || message.type === 'join') {
        cancelAdmission()
        if (message.type === 'quick') queue = crypto.randomUUID()
        admission = new AbortController()
        void requestSeat(message, admission)
        return true
      }
      if (message.type === 'leave') cancelAdmission()
      if (socket?.readyState !== WebSocket.OPEN) return false
      socket.send(JSON.stringify(message))
      return true
    },
    forget() {
      cancelAdmission()
      save(null)
      window.clearTimeout(retryTimer)
      socket?.close()
      socket = undefined
      online = false
      retries = 0
    },
    get online() { return online },
    get seat() { return seat },
  }
}
