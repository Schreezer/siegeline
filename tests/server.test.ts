import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { WebSocket } from 'ws'
import { DIFFICULTIES, type Difficulty } from '../src/game/difficulty.js'
import type { ClientMessage, ServerMessage } from '../src/game/protocol.js'
import type { GeneralReply } from '../src/game/types.js'
import { createSiegelineServer, type GeneralAdapter, type SiegelineServerOptions } from '../src/server/index.js'

const silentLogger = { error() {}, warn() {} }
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

type SeatMessage = Extract<ServerMessage, { type: 'seat' }>
type StateMessage = Extract<ServerMessage, { type: 'state' }>

class TestClient {
  readonly socket: WebSocket
  readonly closed: Promise<void>
  private inbox: ServerMessage[] = []
  private waiters: {
    matches: (message: ServerMessage) => boolean
    resolve: (message: ServerMessage) => void
    reject: (error: Error) => void
    timer: NodeJS.Timeout
  }[] = []

  private constructor(socket: WebSocket) {
    this.socket = socket
    this.closed = new Promise(resolve => socket.once('close', () => resolve()))
    socket.on('message', data => {
      const message = JSON.parse(data.toString()) as ServerMessage
      const index = this.waiters.findIndex(waiter => waiter.matches(message))
      if (index >= 0) {
        const [waiter] = this.waiters.splice(index, 1)
        clearTimeout(waiter.timer)
        waiter.resolve(message)
      } else {
        this.inbox.push(message)
      }
    })
    socket.on('close', () => {
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer)
        waiter.reject(new Error('WebSocket closed'))
      }
    })
  }

  static async connect(url: string, options: ConstructorParameters<typeof WebSocket>[2] = {}) {
    const socket = new WebSocket(url, options)
    const client = new TestClient(socket)
    await new Promise<void>((resolve, reject) => {
      const open = () => {
        socket.off('error', failure)
        resolve()
      }
      const failure = (error: Error) => {
        socket.off('open', open)
        reject(error)
      }
      socket.once('open', open)
      socket.once('error', failure)
    })
    return client
  }

  send(message: ClientMessage | Record<string, unknown>) {
    this.socket.send(JSON.stringify(message))
  }

  raw(text: string) {
    this.socket.send(text)
  }

  seen(type: ServerMessage['type']) {
    return this.inbox.some(message => message.type === type)
  }

  count(type: ServerMessage['type']) {
    return this.inbox.filter(message => message.type === type).length
  }

  async wait<K extends ServerMessage['type']>(
    type: K,
    predicate: (message: Extract<ServerMessage, { type: K }>) => boolean = () => true,
    timeoutMs = 2_000,
  ): Promise<Extract<ServerMessage, { type: K }>> {
    type Message = Extract<ServerMessage, { type: K }>
    const matches = (message: ServerMessage) => message.type === type && predicate(message as Message)
    const index = this.inbox.findIndex(matches)
    if (index >= 0) return this.inbox.splice(index, 1)[0] as Message
    return new Promise<Message>((resolve, reject) => {
      const timer = setTimeout(() => {
        const waiterIndex = this.waiters.findIndex(waiter => waiter.resolve === resolveAsServerMessage)
        if (waiterIndex >= 0) this.waiters.splice(waiterIndex, 1)
        reject(new Error(`Timed out waiting for ${type}; inbox had ${this.inbox.map(message => message.type).join(', ') || 'nothing'}`))
      }, timeoutMs)
      const resolveAsServerMessage = (message: ServerMessage) => resolve(message as Message)
      this.waiters.push({ matches, resolve: resolveAsServerMessage, reject, timer })
    })
  }

  close() {
    if (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING) this.socket.close()
    return this.closed
  }

  terminate() {
    this.socket.terminate()
    return this.closed
  }
}

async function startTestServer(options: SiegelineServerOptions = {}) {
  const server = createSiegelineServer({
    serveStatic: false,
    disconnectGraceMs: 220,
    logger: silentLogger,
    ...options,
  })
  await server.listen(0, '127.0.0.1')
  const address = server.httpServer.address() as AddressInfo
  return {
    server,
    port: address.port,
    ws: `ws://127.0.0.1:${address.port}/ws`,
    http: `http://127.0.0.1:${address.port}`,
  }
}

async function invitePair(url: string) {
  const first = await TestClient.connect(url)
  const second = await TestClient.connect(url)
  await first.wait('hello')
  await second.wait('hello')
  first.send({ type: 'create' })
  const firstSeat = await first.wait('seat')
  assert.equal((await first.wait('status')).type, 'status')
  second.send({ type: 'join', room: firstSeat.room })
  const secondSeat = await second.wait('seat')
  await first.wait('status', message => message.status === 'active')
  await second.wait('status', message => message.status === 'active')
  const firstState = await first.wait('state')
  const secondState = await second.wait('state')
  return { first, second, firstSeat, secondSeat, firstState, secondState }
}

test('invite rooms stay unstarted with one player, then start for two and enforce authoritative commands', async () => {
  const target = await startTestServer()
  const first = await TestClient.connect(target.ws)
  const second = await TestClient.connect(target.ws)
  try {
    await first.wait('hello')
    await second.wait('hello')
    first.send({ type: 'create' })
    const firstSeat = await first.wait('seat')
    const waiting = await first.wait('status')
    assert.equal(waiting.status, 'waiting')
    assert.match(waiting.message ?? '', /Invite code/)
    await delay(150)
    assert.equal(first.seen('state'), false, 'a one-player invite must not start the simulation')

    second.send({ type: 'join', room: firstSeat.room.toLowerCase() })
    const secondSeat = await second.wait('seat')
    assert.equal(secondSeat.room, firstSeat.room)
    assert.notEqual(secondSeat.side, firstSeat.side)
    await first.wait('status', message => message.status === 'active')
    await second.wait('status', message => message.status === 'active')
    const initial = await first.wait('state')
    assert.equal(initial.view.side, firstSeat.side)
    assert.equal(initial.view.heroes, null)
    assert.equal(typeof initial.view.own.gold, 'number')
    assert.equal('gold' in initial.view.players[firstSeat.side === 0 ? 1 : 0], false, 'opponent economy must not leak')

    first.send({ type: 'command', command: { type: 'posture', posture: 'hold' } })
    await first.wait('state', message => message.view.own.posture === 'hold')
    first.send({ type: 'command', command: { type: 'composition', composition: { ram: 1 } } })
    const rejection = await first.wait('error', message => message.source === 'command')
    assert.match(rejection.message, /Keep|requires|Invalid/i)
    await delay(120)
    assert.equal(second.count('error'), 0, 'command errors are private to the offending seat')
  } finally {
    await Promise.allSettled([first.close(), second.close()])
    await target.server.close()
  }
})

test('hero invites keep class and movement private until the opponent has vision', async () => {
  let playerSnapshot: StateMessage['view'] | null = null
  const target = await startTestServer({
    general: {
      enabled: () => true,
      order: async state => {
        playerSnapshot = state
        return { message: 'Holding.', orders: { posture: 'hold' } }
      },
    },
  })
  const host = await TestClient.connect(target.ws)
  const guest = await TestClient.connect(target.ws)
  try {
    host.send({ type: 'create', heroes: true, hero: 'ranger' })
    const seat = await host.wait('seat')
    assert.equal(seat.heroes, true)
    guest.send({ type: 'join', room: seat.room, hero: 'arcanist' })
    const other = await guest.wait('seat')
    const initial = (await host.wait('state')).view
    const opposite = (await guest.wait('state')).view
    assert.equal(initial.heroes?.[seat.side]?.kind, 'ranger')
    assert.equal(opposite.heroes?.[other.side]?.kind, 'arcanist')
    assert.equal(initial.heroes?.[other.side], null)
    assert.equal(initial.keeps[other.side].visible, false)
    assert.equal(initial.turrets[other.side].every(turret => !turret.visible), true)
    assert.deepEqual(initial.players[other.side], {})

    host.send({ type: 'command', command: { type: 'hero-move', x: 0, z: 5, sequence: 5 } })
    const position = initial.heroes![seat.side]!.x
    const moving = await host.wait('state', ({ view }) => {
      const hero = view.heroes![seat.side]!
      return hero.moveSequence === 5 && hero.x !== position
    })
    assert.ok(Math.abs(moving.view.heroes![seat.side]!.x) < Math.abs(position))
    host.send({ type: 'general', text: 'Hold our troops', personality: 'cautious' })
    const line = await host.wait('general')
    assert.deepEqual(line.reply.orders, { posture: 'hold' })
    const snapshot = playerSnapshot as StateMessage['view'] | null
    assert.equal(snapshot?.heroes?.[other.side], null)
    assert.equal(snapshot?.keeps[other.side].visible, false)
  } finally {
    await Promise.allSettled([host.close(), guest.close()])
    await target.server.close()
  }
})

test('quick match only pairs players who selected the same hero setting', async () => {
  const target = await startTestServer()
  const army = await TestClient.connect(target.ws)
  const first = await TestClient.connect(target.ws)
  const second = await TestClient.connect(target.ws)
  try {
    army.send({ type: 'quick' })
    await army.wait('status', message => message.status === 'queued')
    first.send({ type: 'quick', heroes: true, hero: 'engineer' })
    await first.wait('status', message => message.status === 'queued')
    second.send({ type: 'quick', heroes: true, hero: 'vanguard' })
    const left = await first.wait('seat')
    const right = await second.wait('seat')
    assert.equal(left.room, right.room)
    assert.equal(left.heroes, true)
    assert.equal((await first.wait('state')).view.heroes?.[left.side]?.kind, 'engineer')
    assert.equal(army.seen('seat'), false)
  } finally {
    await Promise.allSettled([army.close(), first.close(), second.close()])
    await target.server.close()
  }
})

test('quick queue pairs two waiting players into the same active room', async () => {
  const target = await startTestServer()
  const first = await TestClient.connect(target.ws)
  const second = await TestClient.connect(target.ws)
  try {
    await first.wait('hello')
    await second.wait('hello')
    first.send({ type: 'quick' })
    assert.equal((await first.wait('status')).status, 'queued')
    second.send({ type: 'quick' })
    const firstSeat = await first.wait('seat')
    const secondSeat = await second.wait('seat')
    assert.equal(firstSeat.room, secondSeat.room)
    assert.notEqual(firstSeat.side, secondSeat.side)
    await first.wait('status', message => message.status === 'active')
    await second.wait('status', message => message.status === 'active')
    await first.wait('state')
    await second.wait('state')
  } finally {
    await Promise.allSettled([first.close(), second.close()])
    await target.server.close()
  }
})

test('signed seat tokens resume a disconnected seat inside the grace period', async () => {
  const target = await startTestServer()
  const pair = await invitePair(target.ws)
  const replacement = await TestClient.connect(target.ws)
  try {
    await pair.first.terminate()
    await pair.second.wait('status', message => message.status === 'opponent-away')

    const invalidToken = `${pair.firstSeat.token.slice(0, -1)}${pair.firstSeat.token.endsWith('A') ? 'B' : 'A'}`
    replacement.send({ type: 'resume', room: pair.firstSeat.room, token: invalidToken })
    const invalid = await replacement.wait('error', message => message.source === 'lobby')
    assert.match(invalid.message, /invalid/i)

    replacement.send({ type: 'resume', room: pair.firstSeat.room, token: pair.firstSeat.token })
    const seat = await replacement.wait('seat')
    assert.equal(seat.side, pair.firstSeat.side)
    assert.equal(seat.token, pair.firstSeat.token)
    await replacement.wait('status', message => message.status === 'active')
    await replacement.wait('state')
    await pair.second.wait('status', message => message.status === 'active')
  } finally {
    await Promise.allSettled([pair.second.close(), replacement.close()])
    await target.server.close()
  }
})

test('a disconnected player forfeits when the reconnect grace expires', async () => {
  const target = await startTestServer({ disconnectGraceMs: 180 })
  const pair = await invitePair(target.ws)
  try {
    await pair.first.terminate()
    await pair.second.wait('status', message => message.status === 'opponent-away')
    const final = await pair.second.wait('state', message => message.view.winner !== null, 2_500)
    assert.equal(final.view.winner, pair.secondSeat.side)
    await pair.second.wait('status', message => message.status === 'left')
  } finally {
    await pair.second.close()
    await target.server.close()
  }
})

test('the general is rate-limited, private, and its orders are applied only after current-state validation', async () => {
  let calls = 0
  const general: GeneralAdapter = {
    enabled: () => true,
    async order(state, side, text, personality) {
      calls++
      assert.equal(text, 'hold the line')
      assert.equal(personality, 'cautious')
      assert.equal(typeof state.tick, 'number')
      assert.equal(typeof side, 'number')
      return { message: 'Holding at midfield.', orders: { posture: 'hold' } }
    },
  }
  const target = await startTestServer({ general, generalRateLimitMs: 5_000 })
  const pair = await invitePair(target.ws)
  try {
    pair.first.send({ type: 'general', text: 'hold the line', personality: 'cautious' })
    pair.first.send({ type: 'general', text: 'hold the line', personality: 'cautious' })
    const reply = await pair.first.wait('general')
    assert.equal(reply.reply.message, 'Holding at midfield.')
    assert.deepEqual(reply.reply.orders, { posture: 'hold' })
    const limited = await pair.first.wait('error', message => message.source === 'general')
    assert.match(limited.message, /needs|second/i)
    assert.equal(calls, 1, 'the second request must not reach the model')
    await pair.first.wait('state', message => message.view.own.pendingOrders?.posture === 'hold')
    await delay(120)
    assert.equal(pair.second.count('general'), 0, 'general replies must not be broadcast to the opponent')
  } finally {
    await Promise.allSettled([pair.first.close(), pair.second.close()])
    await target.server.close()
  }
})

test('invalid general orders are rejected against the live state and never mutate it', async () => {
  const general: GeneralAdapter = {
    enabled: () => true,
    order: async () => ({ message: 'An impossible plan.', orders: { posture: 'hold', releaseAt: 99 } }),
    scout: async () => ({ message: 'No enemy troops are on the field.' }),
  }
  const target = await startTestServer({ general, generalRateLimitMs: 20 })
  const pair = await invitePair(target.ws)
  try {
    pair.first.send({ type: 'general', text: 'do something impossible', personality: 'aggressive' })
    const rejection = await pair.first.wait('error', message => message.source === 'general')
    assert.match(rejection.message, /rejected/i)
    const state = await pair.first.wait('state')
    assert.equal(state.view.own.pendingOrders, null)
    assert.equal(state.view.own.posture, 'march')
    assert.equal(pair.first.count('general'), 0)

    await delay(35)
    pair.first.send({ type: 'scout' })
    const scout = await pair.first.wait('general')
    assert.match(scout.reply.message, /in sight/)
    assert.equal(scout.reply.orders, undefined)
  } finally {
    await Promise.allSettled([pair.first.close(), pair.second.close()])
    await target.server.close()
  }
})

test('a synchronous general failure leaves the server available for later orders', async () => {
  let calls = 0
  const target = await startTestServer({
    generalRateLimitMs: 1,
    general: {
      enabled: () => true,
      order: () => {
        if (++calls === 1) throw new Error('The general is temporarily unavailable.')
        return Promise.resolve({ message: 'Holding at midfield.', orders: { posture: 'hold' } })
      },
    },
  })
  const pair = await invitePair(target.ws)
  try {
    const request = { type: 'general', text: 'Hold at midfield.', personality: 'cautious' } as const
    pair.first.send(request)
    assert.match((await pair.first.wait('error', message => message.source === 'general')).message, /temporarily unavailable/)
    await delay(5)
    pair.first.send(request)
    assert.deepEqual((await pair.first.wait('general')).reply.orders, { posture: 'hold' })
  } finally {
    await Promise.allSettled([pair.first.close(), pair.second.close()])
    await target.server.close()
  }
})

test('a disabled general leaves manual orders and scouting available', async () => {
  const target = await startTestServer({
    general: {
      enabled: () => false,
      order: async () => { throw new Error('Disabled general must never be called.') },
      scout: async () => ({ message: 'Enemy formations are off the field.' }),
    },
  })
  const client = await TestClient.connect(target.ws)
  try {
    assert.equal((await client.wait('hello')).generalEnabled, false)
    client.send({ type: 'solo', difficulty: 'captain' })
    await client.wait('status', message => message.status === 'active')
    client.send({ type: 'general', text: 'Hold at midfield.', personality: 'cautious' })
    assert.match((await client.wait('error', message => message.source === 'general')).message, /disabled/)
    client.send({ type: 'command', command: { type: 'posture', posture: 'hold' } })
    await client.wait('state', message => message.view.own.posture === 'hold')
    client.send({ type: 'scout' })
    const scout = await client.wait('general')
    assert.match(scout.reply.message, /in sight/)
    assert.equal(scout.reply.orders, undefined)
  } finally {
    await client.close()
    await target.server.close()
  }
})

test('voice uploads need an active seat and yield a draft without issuing an order', async () => {
  let transcriptions = 0
  let orders = 0
  const target = await startTestServer({
    general: {
      enabled: () => true,
      order: async () => {
        orders++
        return { message: 'Holding at midfield.', orders: { posture: 'hold' } }
      },
    },
    transcription: {
      enabled: () => true,
      transcribe: async (audio, filename) => {
        transcriptions++
        assert.equal(audio.type, 'audio/webm')
        assert.equal(audio.size, 80)
        assert.equal(filename, 'order.webm')
        return 'Hold at midfield.'
      },
    },
  })
  const client = await TestClient.connect(target.ws)
  const audio = new Uint8Array(80)
  audio.set([0x1a, 0x45, 0xdf, 0xa3])
  const upload = (token?: string, body = audio, origin?: string) => fetch(`${target.http}/api/transcribe`, {
    method: 'POST', body,
    headers: { 'Content-Type': 'audio/webm;codecs=opus', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}) },
  })
  try {
    assert.equal((await client.wait('hello')).transcriptionEnabled, true)
    assert.equal((await upload()).status, 401)
    client.send({ type: 'solo', difficulty: 'captain' })
    const { token } = await client.wait('seat')
    await client.wait('status', message => message.status === 'active')
    assert.equal((await upload(token, audio, 'https://other.example')).status, 403)
    assert.equal((await upload(token, new Uint8Array(193 * 1024))).status, 413)
    const valid = await upload(token)
    assert.equal(valid.status, 200)
    assert.equal(valid.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await valid.json(), { text: 'Hold at midfield.' })
    assert.equal((await upload(token)).status, 429)
    assert.equal(transcriptions, 1)
    assert.equal(orders, 0)
    client.send({ type: 'general', text: 'Hold at midfield.', personality: 'cautious' })
    assert.deepEqual((await client.wait('general')).reply.orders, { posture: 'hold' })
    assert.equal(orders, 1)
  } finally {
    await client.close()
    await target.server.close()
  }
})

test('a stale general response is discarded after the requesting seat disconnects', async () => {
  let calls = 0
  let finishOrder: ((reply: GeneralReply) => void) | undefined
  const general: GeneralAdapter = {
    enabled: () => true,
    order: () => {
      calls++
      return new Promise(resolve => {
        finishOrder = resolve
      })
    },
  }
  const target = await startTestServer({ general, disconnectGraceMs: 1_000 })
  const pair = await invitePair(target.ws)
  const replacement = await TestClient.connect(target.ws)
  try {
    pair.first.send({ type: 'general', text: 'hold the line', personality: 'cautious' })
    for (let index = 0; index < 100 && calls === 0; index++) await delay(5)
    assert.equal(calls, 1)
    await pair.first.terminate()
    await pair.second.wait('status', message => message.status === 'opponent-away')
    finishOrder?.({ message: 'Too late.', orders: { posture: 'hold' } })
    await delay(50)

    replacement.send({ type: 'resume', room: pair.firstSeat.room, token: pair.firstSeat.token })
    await replacement.wait('seat')
    const state = await replacement.wait('state')
    assert.equal(state.view.own.pendingOrders, null, 'a response validated after disconnect must not be applied')
    await delay(80)
    assert.equal(replacement.count('general'), 0)
  } finally {
    await Promise.allSettled([pair.second.close(), replacement.close()])
    await target.server.close()
  }
})

test('solo rooms use the server rival controller and keep its messages private', async () => {
  const disposed = new Set<Difficulty>()
  const target = await startTestServer({
    rivalFactory(difficulty) {
      return {
        step(state, announce) {
          if (state.tick === 2) announce(difficulty)
        },
        dispose() { disposed.add(difficulty) },
      }
    },
  })
  try {
    for (const difficulty of DIFFICULTIES) {
      const client = await TestClient.connect(target.ws)
      try {
        await client.wait('hello')
        client.send({ type: 'solo', difficulty })
        assert.equal((await client.wait('seat')).side, 0)
        await client.wait('status', message => message.status === 'active')
        await client.wait('state')
        assert.equal((await client.wait('rival')).message, difficulty)
      } finally {
        await client.close()
      }
    }
  } finally {
    await target.server.close()
  }
  assert.deepEqual(disposed, new Set(DIFFICULTIES), 'room cleanup must dispose every rival controller')
})

test('hostile malformed input is rejected without affecting the room and command flooding is limited', async () => {
  const target = await startTestServer()
  const pair = await invitePair(target.ws)
  try {
    pair.first.raw('{not json')
    const malformed = await pair.first.wait('error', message => message.source === 'lobby')
    assert.match(malformed.message, /Invalid message/i)
    pair.first.send({ type: 'not-a-message' })
    await pair.first.wait('error', message => /Invalid message/i.test(message.message))
    assert.equal(pair.first.socket.readyState, WebSocket.OPEN)

    for (let index = 0; index < 18; index++) {
      pair.first.send({ type: 'command', command: { type: 'posture', posture: index % 2 ? 'march' : 'hold' } })
    }
    const limited = await pair.first.wait('error', message => /Too many orders/i.test(message.message))
    assert.equal(limited.source, 'command')
    const state = await pair.second.wait('state')
    assert.equal(state.view.winner, null)
  } finally {
    await Promise.allSettled([pair.first.close(), pair.second.close()])
    await target.server.close()
  }
})

test('the node server answers client heartbeats with pong', async () => {
  const target = await startTestServer()
  const client = await TestClient.connect(target.ws)
  try {
    await client.wait('hello')
    client.send({ type: 'ping' })
    const pong = await client.wait('pong')
    assert.equal(pong.type, 'pong')
  } finally {
    await client.close()
    await target.server.close()
  }
})

test('hero move spam is throttled per move without closing the socket or tripping the message cap', async () => {
  const target = await startTestServer()
  const host = await TestClient.connect(target.ws)
  const guest = await TestClient.connect(target.ws)
  try {
    await host.wait('hello')
    await guest.wait('hello')
    host.send({ type: 'create', heroes: true })
    const seat = await host.wait('seat')
    guest.send({ type: 'join', room: seat.room })
    await guest.wait('seat')
    await host.wait('status', message => message.status === 'active')
    await guest.wait('status', message => message.status === 'active')
    await host.wait('state')

    for (let index = 0; index < 60; index++) {
      host.send({ type: 'command', command: { type: 'hero-move', x: 0, z: 0, sequence: index + 1 } })
    }
    const limited = await host.wait('error', message => /Too many orders/i.test(message.message))
    assert.equal(limited.source, 'command')
    await delay(100)
    assert.equal(host.socket.readyState, WebSocket.OPEN)
    host.send({ type: 'command', command: { type: 'posture', posture: 'hold' } })
    await host.wait('state', message => message.view.own.posture === 'hold')
  } finally {
    await Promise.allSettled([host.close(), guest.close()])
    await target.server.close()
  }
})

test('websocket origins allow the same host and reject unconfigured foreign origins', async () => {
  const target = await startTestServer()
  try {
    await assert.rejects(
      TestClient.connect(target.ws, { origin: 'https://evil.example' }),
      /403|Unexpected server response/,
    )
    const sameHost = await TestClient.connect(target.ws, { origin: `http://127.0.0.1:${target.port}` })
    await sameHost.wait('hello')
    await sameHost.close()
  } finally {
    await target.server.close()
  }
})

test('explicit LAN origin support is opt-in', async () => {
  const target = await startTestServer({ allowLanOrigins: true })
  try {
    const lan = await TestClient.connect(target.ws, { origin: 'http://192.168.1.25:5173' })
    await lan.wait('hello')
    await lan.close()
  } finally {
    await target.server.close()
  }
})

test('production static mode serves the vite build with SPA fallback and safe paths', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'siegeline-static-'))
  try {
    await mkdir(join(directory, 'assets'), { recursive: true })
    await writeFile(join(directory, 'index.html'), '<!doctype html><title>Siegeline</title>')
    await writeFile(join(directory, 'assets', 'app-abcdefgh.js'), 'console.log("siegeline")')
    const target = await startTestServer({ serveStatic: true, staticDir: directory })

    const fallback = await fetch(`${target.http}/multiplayer/room`)
    assert.equal(fallback.status, 200)
    assert.match(await fallback.text(), /Siegeline/)
    assert.equal(fallback.headers.get('cache-control'), 'no-cache')

    const asset = await fetch(`${target.http}/assets/app-abcdefgh.js`)
    assert.equal(asset.status, 200)
    assert.match(asset.headers.get('cache-control') ?? '', /immutable/)
    assert.match(asset.headers.get('content-type') ?? '', /javascript/)

    const traversal = await fetch(`${target.http}/%2e%2e/package.json`)
    assert.ok([403, 404].includes(traversal.status), 'traversal must never serve a file')
    await target.server.close()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('a solo player can hold the server clock while the tutorial is open', async () => {
  const target = await startTestServer({
    general: {
      enabled: () => false,
      order: async () => { throw new Error('Disabled general must never be called.') },
      scout: async () => ({ message: 'Enemy formations are off the field.' }),
    },
  })
  const client = await TestClient.connect(target.ws)
  try {
    await client.wait('hello')
    client.send({ type: 'solo', difficulty: 'captain' })
    await client.wait('status', message => message.status === 'active')
    await client.wait('state', message => message.view.tick > 2)
    client.send({ type: 'pause', paused: true })
    await new Promise(resolve => setTimeout(resolve, 200))
    client.send({ type: 'command', command: { type: 'posture', posture: 'hold' } })
    // Commands still apply, but no new state is broadcast while the clock is held.
    const during = await client.wait('state', message => message.view.own.posture === 'hold', 700).catch(() => null)
    assert.equal(during, null)
    client.send({ type: 'pause', paused: false })
    await client.wait('state', message => message.view.own.posture === 'hold')
  } finally {
    await client.close()
    await target.server.close()
  }
})
