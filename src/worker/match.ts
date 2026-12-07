import { DurableObject } from 'cloudflare:workers'
import { TICK_RATE, otherSide } from '../game/catalog.js'
import type { Difficulty } from '../game/difficulty.js'
import { finishGame } from '../game/outcome.js'
import { matchView, type ClientMessage, type ServerMessage } from '../game/protocol.js'
import { applyCommand, createGame, normalizeGame, stepGame } from '../game/sim.js'
import { HERO_KINDS, type GameState, type HeroKind, type Pair, type Side } from '../game/types.js'
import { busyMessage, takeBudget, type BudgetStore } from '../server/budget.js'
import { hitWindow, parseClientMessage, RATE_LIMITS, SOLO_PAUSE_MAX_MS } from '../server/client-messages.js'
import { generalEnabled, generalOrder, rivalEnabled, rivalOrder } from '../server/general.js'
import { scoutReport } from '../game/scout.js'
import { transcribeOrder, transcriptionEnabled } from '../server/openai.js'
import { createRival } from '../server/rival.js'
import { accessFor, configuredCode } from './access.js'
import { BodyTooLarge, json, readBody, reject } from './http.js'
import { arenaLobby, type OpenMatch, type SeatMessage, type WorkerEnv } from './rooms.js'
import { waitingExpiryAction, type RoomType } from './room-policy.js'

const GRACE = 45_000
const FIRST_CONNECT = 60_000
const QUICK_GUEST = 30_000
const WAITING = 15 * 60_000
const FINISHED = 5 * 60_000
const TICK_MS = 1000 / TICK_RATE
const ROOM_GENERAL = 20
const ROOM_VOICE = 15
const ROOM_RIVAL = 10
const GLOBAL_GENERAL = 40
const GLOBAL_RIVAL = 10
const GLOBAL_VOICE = 30
const MAX_VOICE_BYTES = 192 * 1024
const voiceFormats = {
  'audio/webm': { extension: 'webm', signature: 0x1a45dfa3, offset: 0 },
  'audio/mp4': { extension: 'm4a', signature: 0x66747970, offset: 4 },
  'audio/ogg': { extension: 'ogg', signature: 0x4f676753, offset: 0 },
  'audio/wav': { extension: 'wav', signature: 0x57415645, offset: 8 },
}

type Seat = SeatMessage & { owner: string; hero: HeroKind; awayUntil: number | null }
type Room = {
  code: string
  type: RoomType
  heroes: boolean
  seats: Pair<Seat | null>
  solo: { difficulty: Difficulty; seed: number; hero: HeroKind } | null
  game: GameState | null
  expires: number
}
type SocketData = { owner: string; access: string; expires: number; side?: Side }
type Limits = { messages: number[]; commands: number[]; moves: number[]; aiAt: number; voiceAt: number; recording: boolean }

function send(socket: WebSocket | undefined, message: ServerMessage) {
  if (socket?.readyState !== WebSocket.OPEN) return
  try { socket.send(JSON.stringify(message)) } catch { /* Socket close handles detachment. */ }
}

export class MatchRoom extends DurableObject<WorkerEnv> {
  private room: Room | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private rival: ReturnType<typeof createRival> | undefined
  private limits: Pair<Limits> = [this.newLimits(), this.newLimits()]
  private budgets: BudgetStore | undefined
  private nextTickAt = 0
  private soloPausedUntil = 0

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(JSON.stringify({ type: 'ping' }), JSON.stringify({ type: 'pong' })))
    ctx.blockConcurrencyWhile(async () => {
      this.room = await ctx.storage.get<Room>('room')
      if (!this.room) return
      if (this.room.game) normalizeGame(this.room.game)
      this.prepareRival()
      this.startClock()
    })
  }

  async open(code: string, owner: string, order: OpenMatch, rival?: { owner: string; hero?: HeroKind }) {
    if (this.room) return null
    this.budgets = undefined
    await this.ctx.storage.delete('budgets')
    const heroes = Boolean(order.heroes)
    const left = this.makeSeat(code, heroes, 0, owner, order.hero)
    const right = rival
      ? this.makeSeat(code, heroes, 1, rival.owner, rival.hero, order.type === 'quick' ? QUICK_GUEST : FIRST_CONNECT)
      : null
    this.room = {
      code, type: order.type === 'create' ? 'invite' : order.type, heroes, seats: [left, right],
      solo: order.type === 'solo' ? {
        difficulty: order.difficulty,
        seed: crypto.getRandomValues(new Uint32Array(1))[0],
        hero: HERO_KINDS[crypto.getRandomValues(new Uint8Array(1))[0] % HERO_KINDS.length],
      } : null,
      game: null, expires: Date.now() + WAITING,
    }
    await this.persist()
    return [this.publicSeat(left), right && this.publicSeat(right)] as const
  }

  // True while this friend room is still waiting for its guest.
  async invitable(): Promise<{ heroes: boolean } | null> {
    const room = this.room
    return room && room.type === 'invite' && !room.solo && !room.game && room.expires > Date.now() ? { heroes: room.heroes } : null
  }

  async join(owner: string, hero?: HeroKind): Promise<SeatMessage | null> {
    const room = this.room
    if (!room || room.game || room.solo || room.expires <= Date.now()) return null
    const guest = room.seats[1]
    if (guest && (this.socket(1) || (guest.awayUntil ?? Infinity) > Date.now())) return null
    const seat = this.makeSeat(room.code, room.heroes, 1, owner, hero)
    room.seats[1] = seat
    await this.persist()
    return this.publicSeat(seat)
  }

  async fetch(request: Request) {
    const path = new URL(request.url).pathname
    if (path === '/api/transcribe') return this.transcribe(request)
    const room = this.room
    const access = await accessFor(request.headers.get('x-siege-session') ?? undefined, configuredCode(this.env.SIEGE_INVITE_CODE))
    if (!access) return reject(401, 'Enter the invite code.')
    if (!room || room.expires <= Date.now() || !room.seats.some(seat => seat?.owner === access.owner)) return reject(404, 'This room is unavailable.')
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return reject(426, 'Open a WebSocket connection.')
    // Only reserved owners can create an unauthenticated socket, and there are at most two.
    for (const candidate of this.ctx.getWebSockets()) {
      const data = this.attachment(candidate)
      if (data?.owner === access.owner && data.side === undefined) candidate.close(1008, 'Replaced')
    }
    const pair = new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1])
    pair[1].serializeAttachment({ owner: access.owner, access: access.token, expires: access.expires } satisfies SocketData)
    send(pair[1], { type: 'hello', generalEnabled: generalEnabled(this.env), transcriptionEnabled: transcriptionEnabled(this.env) })
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  async webSocketMessage(socket: WebSocket, payload: string | ArrayBuffer) {
    const data = this.attachment(socket)
    if (!data || data.expires <= Date.now()) { socket.close(1008, 'Invite expired'); return }
    const message = typeof payload === 'string' && payload.length <= 16_384 ? parseClientMessage(payload) : undefined
    if (!message) { socket.close(1008, 'Invalid message'); return }
    if (message.type === 'ping') { send(socket, { type: 'pong' }); return }
    if (data.side === undefined) {
      if (message.type !== 'resume') { socket.close(1008, 'Join a seat first'); return }
      await this.attach(socket, data, message)
      return
    }

    const side = data.side
    const room = this.room
    if (!room || this.socket(side) !== socket) return
    const limits = this.limits[side]
    if (!hitWindow(limits.messages, RATE_LIMITS.messages.limit, RATE_LIMITS.messages.windowMs)) { socket.close(1008, 'Slow down'); return }
    if (message.type === 'leave') {
      if (room.game?.winner === null) this.finish(otherSide(side), 'The opponent left the match')
      else if (!room.game) this.closeRoom('The room closed.')
      socket.close(1000, 'Left')
      if (this.room) await this.persist()
      return
    }
    if (message.type === 'pause') {
      if (room.solo && room.game?.winner === null) this.soloPausedUntil = message.paused ? Date.now() + SOLO_PAUSE_MAX_MS : 0
      return
    }
    if (message.type === 'command' && room.game) {
      const move = message.command.type === 'hero-move' || message.command.type === 'hero-stop' || message.command.type === 'hero-attack'
      if (!(move
        ? hitWindow(limits.moves, RATE_LIMITS.moves.limit, RATE_LIMITS.moves.windowMs)
        : hitWindow(limits.commands, RATE_LIMITS.commands.limit, RATE_LIMITS.commands.windowMs))) {
        send(socket, { type: 'error', source: 'command', message: 'Too many orders. Slow down.' })
        return
      }
      const result = applyCommand(room.game, side, message.command)
      if (!result.ok) send(socket, { type: 'error', source: 'command', message: result.reason })
    } else if ((message.type === 'scout' || message.type === 'general') && room.game?.winner === null) {
      await this.respond(socket, data, side, room.game, message)
    }
  }

  async webSocketClose(socket: WebSocket, code: number) {
    const side = this.attachment(socket)?.side
    if (socket.readyState < WebSocket.CLOSED) {
      if (code === 1006 || code === 1011) socket.close(1011, 'Connection lost')
      else socket.close()
    }
    const room = this.room
    if (!room || room.game?.winner != null || side === undefined || this.socket(side)) return
    const seat = room.seats[side]
    if (!seat) return
    seat.awayUntil = Date.now() + GRACE
    if (room.game && !room.solo) this.status()
    if (!this.socket(0) && !this.socket(1)) this.stopClock()
    await this.persist()
  }

  async webSocketError(socket: WebSocket) {
    await this.webSocketClose(socket, 1011)
  }

  async alarm() {
    const room = this.room
    if (!room) return
    const now = Date.now()
    if (room.expires <= now) {
      this.closeRoom('The room expired.')
    } else if (room.game?.winner === null) {
      for (const side of [0, 1] as const) {
        const until = room.seats[side]?.awayUntil
        if (until && until <= now && !this.socket(side)) {
          this.finish(otherSide(side), 'The opponent disconnected')
          break
        }
      }
    } else if (!room.game) {
      for (const side of [0, 1] as const) {
        const seat = room.seats[side]
        if (seat?.awayUntil != null && seat.awayUntil <= now && !this.socket(side)) {
          const action = waitingExpiryAction(room.type, side)
          if (action === 'close-host') {
            this.closeRoom('The host disconnected.')
            break
          }
          if (action === 'close-opponent') {
            this.closeRoom("Opponent didn't connect.")
            break
          }
          // An abandoned invite guest is replaced, not a reason to end the room.
          room.seats[side] = null
        }
      }
    }
    if (this.room) await this.persist()
  }

  private async attach(socket: WebSocket, data: SocketData, message: Extract<ClientMessage, { type: 'resume' }>) {
    const room = this.room
    const seat = room?.seats.find(candidate => candidate?.owner === data.owner && candidate.token === message.token)
    if (!room || !seat || message.room !== room.code || room.expires <= Date.now()
      || (room.game?.winner == null && seat.awayUntil !== null && seat.awayUntil <= Date.now())) {
      send(socket, { type: 'status', status: 'left', message: 'That seat is unavailable.' })
      socket.close(1008, 'Seat unavailable')
      return
    }
    const old = this.socket(seat.side)
    if (old && old !== socket) {
      old.serializeAttachment({ ...this.attachment(old), side: undefined })
      old.close(1000, 'Resumed elsewhere')
    }
    socket.serializeAttachment({ ...data, side: seat.side })
    seat.awayUntil = null
    send(socket, this.publicSeat(seat))
    if (!room.game && (room.solo || (this.socket(0) && this.socket(1)))) {
      room.game = createGame({ heroes: room.heroes, heroClasses: [room.seats[0]!.hero, room.solo?.hero ?? room.seats[1]!.hero] })
      room.expires = Date.now() + 40 * 60_000
      this.prepareRival()
    }
    this.status()
    this.broadcast()
    this.startClock()
    await this.persist()
  }

  private prepareRival() {
    const solo = this.room?.solo
    if (!solo || !this.room?.game || this.rival) return
    this.rival = createRival(solo.difficulty, solo.seed, {
      enabled: () => rivalEnabled(this.env),
      track: work => this.ctx.waitUntil(work),
      order: async (state, side) => {
        const room = await this.budget('rival', ROOM_RIVAL)
        if (!room.allowed) throw new Error(busyMessage('general', room.retryAfterMs))
        if (!await arenaLobby(this.env).allow('general:rival', GLOBAL_RIVAL)) throw new Error(busyMessage('general', 60_000))
        return rivalOrder(state, side, this.env)
      },
    })
  }

  private startClock() {
    if (this.timer || this.room?.game?.winner !== null || (!this.socket(0) && !this.socket(1))) return
    this.nextTickAt = Date.now() + TICK_MS
    this.timer = setInterval(() => this.tick(), TICK_MS)
  }

  private stopClock() {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  private tick() {
    const room = this.room
    const game = room?.game
    if (!room || !game || game.winner !== null) { this.stopClock(); return }
    const now = Date.now()
    if (now < this.soloPausedUntil) {
      this.nextTickAt = now + TICK_MS
      return
    }
    let count = 0
    try {
      while (now >= this.nextTickAt && game.winner === null && count < 10) {
        count++
        this.nextTickAt += TICK_MS
        this.rival?.step(game, message => send(this.socket(0), { type: 'rival', message }))
        stepGame(game)
      }
    } catch {
      console.error({ event: 'simulation_interrupted', room: room.code })
      finishGame(game, 'draw', 'interrupted', 'The match was interrupted')
    }
    if (game.winner !== null) this.endClock()
    if (count || game.winner !== null) this.broadcast()
    if (game.winner !== null || (count && (game.tick % 50) < count)) {
      this.ctx.waitUntil(this.persist().catch(() => console.error({ event: 'room_checkpoint_failed', room: room.code })))
    }
  }

  private async respond(socket: WebSocket, data: SocketData, side: Side, game: GameState, message: Extract<ClientMessage, { type: 'general' | 'scout' }>) {
    const limits = this.limits[side]
    if (Date.now() - limits.aiAt < 5000) {
      send(socket, { type: 'error', source: 'general', message: 'Give the general a few seconds.' })
      return
    }
    limits.aiAt = Date.now()
    const started = limits.aiAt
    const current = () => this.socket(side) === socket && game.winner === null && limits.aiAt === started
    try {
      const access = await accessFor(data.access, configuredCode(this.env.SIEGE_INVITE_CODE))
      if (!access || !current()) return
      if (message.type === 'general') {
        if (!generalEnabled(this.env)) throw new Error('The general is disabled.')
        const room = await this.budget('general', ROOM_GENERAL)
        if (!room.allowed) throw new Error(busyMessage('general', room.retryAfterMs))
        if (!await arenaLobby(this.env).allow('general', GLOBAL_GENERAL)) throw new Error(busyMessage('general', 60_000))
      }
      if (!current()) return
      const snapshot = structuredClone(matchView(game, side))
      const reply = message.type === 'general'
        ? await generalOrder(snapshot, side, message.text, message.personality, this.env)
        : { message: scoutReport(snapshot, side) }
      if (!current()) return
      if (message.type === 'general' && reply.orders) {
        const result = applyCommand(game, side, { type: 'orders', orders: reply.orders, ...(reply.clear ? { clear: reply.clear } : {}) })
        if (!result.ok) throw new Error(result.reason)
        this.ctx.waitUntil(this.persist())
      }
      send(socket, { type: 'general', reply: { ...reply, message: reply.message.slice(0, 600) } })
    } catch (error) {
      if (current()) send(socket, { type: 'error', source: 'general', message: error instanceof Error ? error.message : 'The general is unavailable.' })
    }
  }

  private async transcribe(request: Request) {
    const room = this.room
    const access = await accessFor(request.headers.get('x-siege-session') ?? undefined, configuredCode(this.env.SIEGE_INVITE_CODE))
    const token = request.headers.get('authorization')?.slice(7)
    const seat = room?.seats.find(item => item?.owner === access?.owner && item?.token === token)
    const socket = seat && this.socket(seat.side)
    if (!seat || !socket || room?.game?.winner !== null) return reject(401, 'Join an active match before recording.')
    if (!transcriptionEnabled(this.env) || !generalEnabled(this.env)) return reject(503, 'Voice transcription is disabled.')
    const mime = request.headers.get('content-type')?.split(';')[0]
    const format = mime && Object.hasOwn(voiceFormats, mime) ? voiceFormats[mime as keyof typeof voiceFormats] : undefined
    if (!format || request.headers.has('content-encoding')) return reject(415, 'This recording format is unsupported.')
    const limits = this.limits[seat.side]
    if (limits.recording || Date.now() - limits.voiceAt < 3000) return reject(429, 'Wait a moment before recording again.')
    limits.recording = true
    limits.voiceAt = Date.now()
    try {
      const audio = await readBody(request, MAX_VOICE_BYTES)
      if (audio.length < 64 || new DataView(audio.buffer).getUint32(format.offset) !== format.signature) return reject(400, 'The microphone did not produce a supported recording.')
      if (this.socket(seat.side) !== socket || room.game?.winner !== null) return reject(409, 'This match has ended.')
      const budget = await this.budget('voice', ROOM_VOICE)
      if (!budget.allowed) return reject(429, busyMessage('voice', budget.retryAfterMs))
      if (!await arenaLobby(this.env).allow('voice', GLOBAL_VOICE)) return reject(429, busyMessage('voice', 60_000))
      if (this.socket(seat.side) !== socket || room.game?.winner !== null) return reject(409, 'This match has ended.')
      const result = await transcribeOrder(new Blob([audio], { type: mime }), 'order.' + format.extension, request.signal, fetch, this.env)
      return this.socket(seat.side) === socket && room.game?.winner === null
        ? json({ text: result.slice(0, 420) }) : reject(409, 'This match has ended.')
    } catch (error) {
      return error instanceof BodyTooLarge ? reject(413, 'The recording is too long.')
        : reject(502, error instanceof Error ? error.message : 'Voice transcription failed.')
    } finally {
      limits.recording = false
    }
  }

  private makeSeat(room: string, heroes: boolean, side: Side, owner: string, hero: HeroKind = 'vanguard', connectWindow = FIRST_CONNECT): Seat {
    return { type: 'seat', room, heroes, side, owner, hero, token: `${room}.${side}.${crypto.randomUUID()}`, awayUntil: Date.now() + connectWindow }
  }

  private async budget(key: string, limit: number) {
    if (!this.budgets) this.budgets = await this.ctx.storage.get<BudgetStore>('budgets') ?? {}
    const result = takeBudget(this.budgets, key, limit, Date.now())
    if (result.allowed) await this.ctx.storage.put('budgets', this.budgets)
    return result
  }

  private publicSeat({ owner: _owner, hero: _hero, awayUntil: _awayUntil, ...seat }: Seat): SeatMessage {
    return seat
  }

  private newLimits(): Limits {
    return { messages: [], commands: [], moves: [], aiAt: 0, voiceAt: 0, recording: false }
  }

  private attachment(socket: WebSocket) { return socket.deserializeAttachment() as SocketData | undefined }

  private socket(side: Side) {
    return this.ctx.getWebSockets().find(socket => socket.readyState === WebSocket.OPEN && this.attachment(socket)?.side === side)
  }

  private broadcast() {
    const game = this.room?.game
    if (!game) return
    for (const side of [0, 1] as const) {
      const socket = this.socket(side)
      if (socket) send(socket, { type: 'state', view: matchView(game, side) })
    }
  }

  private status() {
    const room = this.room
    if (!room) return
    for (const side of [0, 1] as const) {
      const status = !room.game ? 'waiting' : room.solo || room.game.winner !== null || this.socket(otherSide(side)) ? 'active' : 'opponent-away'
      send(this.socket(side), { type: 'status', status, ...(status === 'waiting' && { message: `Room code ${room.code} · ${room.heroes ? 'Heroes' : 'Army only'}` }) })
    }
  }

  private finish(winner: Side, message: string) {
    const game = this.room?.game
    if (!game || game.winner !== null) return
    finishGame(game, winner, 'forfeit', message)
    this.endClock()
    this.broadcast()
  }

  private endClock() {
    this.stopClock()
    this.rival?.dispose()
    if (this.room) this.room.expires = Date.now() + FINISHED
  }

  private closeRoom(message: string) {
    this.stopClock()
    this.rival?.dispose()
    this.rival = undefined
    this.budgets = undefined
    this.room = undefined
    for (const socket of this.ctx.getWebSockets()) {
      send(socket, { type: 'status', status: 'left', message })
      socket.close(1000, 'Room closed')
    }
    this.ctx.waitUntil(this.ctx.storage.deleteAll())
  }

  private async persist() {
    const room = this.room
    if (!room) return
    const candidates = !room.game || room.game.winner === null ? room.seats : []
    const deadline = Math.min(room.expires, ...candidates.map(seat => seat?.awayUntil ?? Infinity))
    await Promise.all([
      this.ctx.storage.put('room', room),
      this.ctx.storage.setAlarm(deadline),
    ])
  }
}
