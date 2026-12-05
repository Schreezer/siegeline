import type { ClientMessage, ServerMessage } from '../game/protocol.js'
import { HEARTBEAT_INTERVAL_MS, heartbeatTimedOut, retryDelay } from './reconnect.js'

const storageKey = 'siegeline-seat'
const LOST_MESSAGE = 'Connection lost. Reload to rejoin.'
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
  let heartbeatTimer = 0
  let lastPongAt = 0
  let reconnectStartedAt = 0
  let lost = false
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
  function stopHeartbeat() {
    window.clearInterval(heartbeatTimer)
    heartbeatTimer = 0
  }
  function startHeartbeat(next: WebSocket) {
    stopHeartbeat()
    lastPongAt = Date.now()
    const timer = window.setInterval(() => {
      if (next !== socket) { window.clearInterval(timer); return }
      try { next.send(JSON.stringify({ type: 'ping' })) } catch { stopHeartbeat(); next.close(4000, 'Heartbeat lost'); return }
      // A throttled background tab can fire this interval late. Only close the
      // socket when nothing at all has arrived recently, after the ping is out.
      if (heartbeatTimedOut(lastPongAt, Date.now())) {
        stopHeartbeat()
        next.close(4000, 'Heartbeat lost')
      }
    }, HEARTBEAT_INTERVAL_MS)
    heartbeatTimer = timer
  }
  function lostConnection() {
    lost = true
    save(null)
    waiting = []
    status(false, false)
    onMessage({ type: 'status', status: 'lost', message: LOST_MESSAGE })
  }
  function scheduleRetry() {
    if (lost) return
    const now = Date.now()
    if (!reconnectStartedAt) reconnectStartedAt = now
    const delay = retryDelay(retry++, now - reconnectStartedAt)
    window.clearTimeout(retryTimer)
    if (delay === null) { lostConnection(); return }
    retryTimer = window.setTimeout(connect, delay)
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
      reconnectStartedAt = 0
      lost = false
      status(true, Boolean(seat))
      startHeartbeat(next)
      const desired = waiting
      waiting = []
      if (seat && !desired.some(message => message.type === 'join' || message.type === 'quick' || message.type === 'create' || message.type === 'solo')) {
        transmit({ type: 'resume', room: seat.room, token: seat.token })
      }
      for (const message of desired) transmit(message)
    })
    next.addEventListener('message', event => {
      if (next !== socket) return
      // Every inbound message proves the peer is alive, not only a pong.
      lastPongAt = Date.now()
      try {
        const message = JSON.parse(event.data) as ServerMessage
        if (message.type === 'pong') return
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
      stopHeartbeat()
      status(false, Boolean(seat))
      if (seat || waiting.length) scheduleRetry()
    })
  }
  return {
    connect,
    send(message: ClientMessage) {
      if (socket?.readyState === WebSocket.OPEN) {
        transmit(message)
        return true
      }
      if (message.type === 'command' || message.type === 'general' || message.type === 'scout' || message.type === 'pause' || message.type === 'ping') return false
      if (message.type !== 'leave') {
        waiting = [message]
        reconnectStartedAt = 0
        lost = false
        connect()
      }
      return false
    },
    forget() {
      save(null)
      waiting = []
      reconnectStartedAt = 0
      lost = false
      // The socket stays open in Node mode, so keep its heartbeat running for
      // the next match. Only stop it when the socket is gone.
      if (socket?.readyState !== WebSocket.OPEN) stopHeartbeat()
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
  let heartbeatTimer = 0
  let lastPongAt = 0
  let reconnectStartedAt = 0
  let retries = 0
  let lost = false
  let online = false

  function save(next: Seat | null) {
    seat = next
    if (next) reconnectStartedAt = 0
    try {
      if (next) sessionStorage.setItem(storageKey, JSON.stringify(next))
      else sessionStorage.removeItem(storageKey)
    } catch { /* In-memory seats still work. */ }
  }
  function stopHeartbeat() {
    window.clearInterval(heartbeatTimer)
    heartbeatTimer = 0
  }
  function startHeartbeat(next: WebSocket) {
    stopHeartbeat()
    lastPongAt = Date.now()
    const timer = window.setInterval(() => {
      if (next !== socket) { window.clearInterval(timer); return }
      try { next.send(JSON.stringify({ type: 'ping' })) } catch { stopHeartbeat(); next.close(4000, 'Heartbeat lost'); return }
      // A throttled background tab can fire this interval late. Only close the
      // socket when nothing at all has arrived recently, after the ping is out.
      if (heartbeatTimedOut(lastPongAt, Date.now())) {
        stopHeartbeat()
        next.close(4000, 'Heartbeat lost')
      }
    }, HEARTBEAT_INTERVAL_MS)
    heartbeatTimer = timer
  }
  function lostConnection() {
    lost = true
    save(null)
    status(false, false)
    onMessage({ type: 'status', status: 'lost', message: LOST_MESSAGE })
    void fetch('/api/access').then(response => response.json()).then(access => {
      if (access.unlocked === false) locked()
    }).catch(() => {})
  }
  function scheduleRetry() {
    if (lost || !seat) return
    const now = Date.now()
    if (!reconnectStartedAt) reconnectStartedAt = now
    const delay = retryDelay(retries++, now - reconnectStartedAt)
    window.clearTimeout(retryTimer)
    if (delay === null) { lostConnection(); return }
    retryTimer = window.setTimeout(connect, delay)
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
      retries = 0
      reconnectStartedAt = 0
      lost = false
      status(true, true)
      startHeartbeat(next)
      next.send(JSON.stringify({ type: 'resume', room: seat.room, token: seat.token }))
    })
    next.addEventListener('message', event => {
      if (next !== socket) return
      // Every inbound message proves the peer is alive, not only a pong.
      lastPongAt = Date.now()
      try {
        const message = JSON.parse(event.data) as ServerMessage
        if (message.type === 'pong') return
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
      stopHeartbeat()
      status(false, Boolean(seat))
      scheduleRetry()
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
        reconnectStartedAt = 0
        lost = false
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
      reconnectStartedAt = 0
      lost = false
      stopHeartbeat()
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
