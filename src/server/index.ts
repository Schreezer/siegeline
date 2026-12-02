import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { TICK_RATE, otherSide } from '../game/catalog.js'
import { isDifficulty, type Difficulty } from '../game/difficulty.js'
import { finishGame } from '../game/outcome.js'
import { matchView, type ClientMessage, type LobbyOptions, type MatchView, type ServerMessage } from '../game/protocol.js'
import { applyCommand, createGame, stepGame } from '../game/sim.js'
import { HERO_KINDS, type Command, type GameState, type GeneralReply, type HeroKind, type Personality, type Side } from '../game/types.js'
import { isHeroKind } from '../game/validate.js'
import { generalEnabled, generalOrder, generalScout } from './general.js'
import { transcribeOrder, transcriptionEnabled } from './openai.js'
import { createRival } from './rival.js'

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const ROOM_LENGTH = 6
const DEFAULT_PORT = 8787
const SWEEP_INTERVAL_MS = 5_000
const HEARTBEAT_INTERVAL_MS = 30_000
const MAX_MESSAGE_BYTES = 16 * 1024
const MAX_GENERAL_TEXT = 1_000
const MAX_GENERAL_MESSAGE = 600
const MAX_VOICE_BYTES = 192 * 1024
const VOICE_FORMATS = {
  'audio/webm': { extension: 'webm', signature: '1a45dfa3', offset: 0 },
  'audio/mp4': { extension: 'm4a', signature: '66747970', offset: 4 },
  'audio/ogg': { extension: 'ogg', signature: '4f676753', offset: 0 },
  'audio/wav': { extension: 'wav', signature: '57415645', offset: 8 },
}

export interface GeneralAdapter {
  enabled(): boolean
  order(state: MatchView, side: Side, text: string, personality: Personality): Promise<GeneralReply>
  scout?(state: MatchView, side: Side): Promise<GeneralReply>
}

export interface SiegelineServerOptions {
  host?: string
  port?: number
  staticDir?: string
  serveStatic?: boolean
  allowedOrigins?: string[]
  allowLanOrigins?: boolean
  tokenSecret?: string | Buffer
  disconnectGraceMs?: number
  waitingRoomMs?: number
  finishedRoomMs?: number
  queueTimeoutMs?: number
  maxPayload?: number
  maxConnectionsPerIp?: number
  maxConnections?: number
  maxRooms?: number
  roomCreatesPerMinute?: number
  messagesPerWindow?: number
  commandsPerWindow?: number
  generalRateLimitMs?: number
  general?: GeneralAdapter
  transcription?: { enabled: () => boolean; transcribe: typeof transcribeOrder }
  rivalFactory?: typeof createRival
  logger?: Pick<Console, 'error' | 'warn'>
}

export interface SiegelineServerHandle {
  readonly httpServer: Server
  listen(port?: number, host?: string): Promise<void>
  close(): Promise<void>
  address(): string | null
}

interface Seat {
  side: Side
  hero: HeroKind
  token: string
  connection: ClientConnection | null
  disconnectedAt: number | null
  disconnectTimer: NodeJS.Timeout | null
  aiSeq: number
  lastAiAt: number
  lastVoiceAt: number
  voiceInFlight: boolean
}

interface SoloRival {
  difficulty: Difficulty
  controller: ReturnType<typeof createRival>
}

interface Room {
  code: string
  heroes: boolean
  createdAt: number
  finishedAt: number | null
  state: GameState | null
  seats: [Seat | null, Seat | null]
  rival: SoloRival | null
}

interface QueuedConnection {
  connection: ClientConnection
  since: number
  options: LobbyOptions
}

interface ClientConnection {
  id: string
  socket: WebSocket
  ip: string
  alive: boolean
  closed: boolean
  room: Room | null
  seat: Seat | null
  queuedSince: number | null
  messages: number[]
  commands: number[]
  heroMoves: number[]
  invalidMessages: number
}

const defaultGeneral: GeneralAdapter = {
  enabled: generalEnabled,
  order: generalOrder,
  scout: generalScout,
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(value).every(key => allowed.includes(key))
}

function boolEnv(value: string | undefined, fallback: boolean) {
  if (value === undefined || value.trim() === '') return fallback
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase())
}

function listEnv(value: string | undefined) {
  return (value ?? '').split(',').map(item => item.trim()).filter(Boolean)
}

function normalizeIp(ip: string | undefined) {
  return (ip ?? 'unknown').replace(/^::ffff:/, '')
}

function roomCode() {
  let code = ''
  for (let index = 0; index < ROOM_LENGTH; index++) code += ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)]
  return code
}

function validRoomCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z2-9]{6}$/.test(value)
}

function validPersonality(value: unknown): value is Personality {
  return value === 'cautious' || value === 'aggressive' || value === 'economist'
}

function parseClientMessage(text: string): ClientMessage | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!object(value) || typeof value.type !== 'string') return undefined
  switch (value.type) {
    case 'create':
    case 'quick':
      return onlyKeys(value, ['type', 'heroes', 'hero']) && validLobbyOptions(value)
        ? { type: value.type, heroes: value.heroes, hero: value.hero } : undefined
    case 'leave':
    case 'scout':
      return onlyKeys(value, ['type']) ? { type: value.type } : undefined
    case 'solo':
      if (!onlyKeys(value, ['type', 'difficulty', 'heroes', 'hero']) || !isDifficulty(value.difficulty) || !validLobbyOptions(value)) return undefined
      return { type: 'solo', difficulty: value.difficulty, heroes: value.heroes, hero: value.hero }
    case 'join':
      if (!onlyKeys(value, ['type', 'room', 'hero']) || typeof value.room !== 'string' || value.room.length > 12 || !validLobbyOptions(value)) return undefined
      return { type: 'join', room: value.room.trim().toUpperCase(), hero: value.hero }
    case 'resume':
      if (!onlyKeys(value, ['type', 'room', 'token']) || typeof value.room !== 'string' || value.room.length > 12
        || typeof value.token !== 'string' || value.token.length < 20 || value.token.length > 240) return undefined
      return { type: 'resume', room: value.room.trim().toUpperCase(), token: value.token }
    case 'command':
      if (!onlyKeys(value, ['type', 'command']) || !object(value.command)) return undefined
      return { type: 'command', command: value.command as Command }
    case 'general':
      if (!onlyKeys(value, ['type', 'text', 'personality']) || typeof value.text !== 'string'
        || value.text.trim().length === 0 || value.text.length > MAX_GENERAL_TEXT || !validPersonality(value.personality)) return undefined
      return { type: 'general', text: value.text.trim(), personality: value.personality }
    default:
      return undefined
  }
}

function validLobbyOptions(value: Record<string, unknown>): value is Record<string, unknown> & LobbyOptions {
  return (value.heroes === undefined || typeof value.heroes === 'boolean')
    && (value.hero === undefined || isHeroKind(value.hero))
}

function hitWindow(timestamps: number[], limit: number, windowMs: number, now = Date.now()) {
  while (timestamps.length && now - timestamps[0] >= windowMs) timestamps.shift()
  timestamps.push(now)
  return timestamps.length <= limit
}

function privateHostname(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.local') || host === '::1') return true
  if (/^f[cd][0-9a-f]{2}:/i.test(host) || host.startsWith('fe80:')) return true
  const parts = host.split('.')
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part))) return false
  const octets = parts.map(Number)
  if (octets.some(part => part > 255)) return false
  return octets[0] === 10
    || octets[0] === 127
    || (octets[0] === 169 && octets[1] === 254)
    || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
    || (octets[0] === 192 && octets[1] === 168)
}

function contentType(path: string) {
  switch (extname(path).toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8'
    case '.js': return 'text/javascript; charset=utf-8'
    case '.css': return 'text/css; charset=utf-8'
    case '.json': return 'application/json; charset=utf-8'
    case '.svg': return 'image/svg+xml'
    case '.png': return 'image/png'
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.webp': return 'image/webp'
    case '.ico': return 'image/x-icon'
    case '.woff': return 'font/woff'
    case '.woff2': return 'font/woff2'
    case '.ttf': return 'font/ttf'
    case '.glb': return 'model/gltf-binary'
    case '.mp3': return 'audio/mpeg'
    case '.wav': return 'audio/wav'
    case '.ogg': return 'audio/ogg'
    default: return 'application/octet-stream'
  }
}

function sendJson(response: ServerResponse, status: number, value: unknown) {
  const body = JSON.stringify(value)
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) })
  response.end(body)
}

export function createSiegelineServer(options: SiegelineServerOptions = {}): SiegelineServerHandle {
  const logger = options.logger ?? console
  const general = options.general ?? defaultGeneral
  const transcription = options.transcription ?? { enabled: transcriptionEnabled, transcribe: transcribeOrder }
  const rivalFactory = options.rivalFactory ?? createRival
  const tokenSecret = typeof options.tokenSecret === 'string'
    ? Buffer.from(options.tokenSecret)
    : options.tokenSecret ?? randomBytes(32)
  const maxPayload = options.maxPayload ?? MAX_MESSAGE_BYTES
  const disconnectGraceMs = options.disconnectGraceMs ?? 45_000
  const waitingRoomMs = options.waitingRoomMs ?? 15 * 60_000
  const finishedRoomMs = options.finishedRoomMs ?? 5 * 60_000
  const queueTimeoutMs = options.queueTimeoutMs ?? 10 * 60_000
  const maxConnections = options.maxConnections ?? 500
  const maxConnectionsPerIp = options.maxConnectionsPerIp ?? 20
  const maxRooms = options.maxRooms ?? 200
  const roomCreatesPerMinute = options.roomCreatesPerMinute ?? 8
  const messagesPerWindow = options.messagesPerWindow ?? 40
  const commandsPerWindow = options.commandsPerWindow ?? 15
  const generalRateLimitMs = options.generalRateLimitMs ?? 5_000
  const staticDir = resolve(options.staticDir ?? 'dist')
  const serveStatic = options.serveStatic ?? boolEnv(process.env.SIEGE_SERVE_STATIC, true)
  const allowedOrigins = new Set([
    ...listEnv(process.env.SIEGE_ALLOWED_ORIGINS),
    ...listEnv(process.env.ALLOWED_ORIGINS),
    ...(options.allowedOrigins ?? []),
  ].map(origin => origin.replace(/\/$/, '').toLowerCase()))
  const allowLanOrigins = options.allowLanOrigins ?? boolEnv(process.env.SIEGE_ALLOW_LAN_ORIGINS, false)

  const rooms = new Map<string, Room>()
  const connections = new Set<ClientConnection>()
  const queue: QueuedConnection[] = []
  const connectionsByIp = new Map<string, number>()
  const roomCreatesByIp = new Map<string, number[]>()
  const voiceRequests: number[] = []
  let shuttingDown = false
  let closePromise: Promise<void> | null = null

  function signToken(room: string, side: Side) {
    const nonce = randomBytes(18).toString('base64url')
    const payload = `${room}.${side}.${nonce}`
    const signature = createHmac('sha256', tokenSecret).update(payload).digest('base64url')
    return `${payload}.${signature}`
  }

  function tokenSignatureValid(token: string) {
    const parts = token.split('.')
    if (parts.length !== 4 || !validRoomCode(parts[0]) || (parts[1] !== '0' && parts[1] !== '1')) return false
    if (!/^[A-Za-z0-9_-]{10,64}$/.test(parts[2]) || !/^[A-Za-z0-9_-]{32,64}$/.test(parts[3])) return false
    const payload = parts.slice(0, 3).join('.')
    const expected = Buffer.from(createHmac('sha256', tokenSecret).update(payload).digest('base64url'))
    const actual = Buffer.from(parts[3])
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  }

  function send(socket: WebSocket | null | undefined, message: ServerMessage) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return
    if (message.type === 'state' && socket.bufferedAmount > 1024 * 1024) return
    try {
      socket.send(JSON.stringify(message))
    } catch (error) {
      logger.warn(`WebSocket send failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }

  function sendError(connection: ClientConnection, message: string, source?: 'general' | 'command' | 'lobby') {
    send(connection.socket, { type: 'error', message, source })
  }

  function broadcastStatus(room: Room, status: 'waiting' | 'queued' | 'active' | 'opponent-away' | 'left', message?: string) {
    for (const seat of room.seats) if (seat?.connection) send(seat.connection.socket, { type: 'status', status, message })
  }

  function sendStateToSeat(room: Room, seat: Seat) {
    if (!room.state || !seat.connection) return
    send(seat.connection.socket, { type: 'state', view: matchView(room.state, seat.side) })
  }

  function broadcastState(room: Room) {
    for (const seat of room.seats) if (seat) sendStateToSeat(room, seat)
  }

  function otherSeat(room: Room, seat: Seat) {
    return room.seats[otherSide(seat.side)]
  }

  function removeFromQueue(connection: ClientConnection) {
    const index = queue.findIndex(entry => entry.connection === connection)
    if (index >= 0) queue.splice(index, 1)
    connection.queuedSince = null
  }

  function clearSeatTimer(seat: Seat) {
    if (seat.disconnectTimer) clearTimeout(seat.disconnectTimer)
    seat.disconnectTimer = null
  }

  function detachConnection(connection: ClientConnection) {
    if (connection.seat && connection.seat.connection === connection) connection.seat.connection = null
    connection.room = null
    connection.seat = null
  }

  function deleteRoom(room: Room) {
    room.rival?.controller.dispose()
    for (const seat of room.seats) {
      if (!seat) continue
      clearSeatTimer(seat)
      if (seat.connection) {
        seat.connection.room = null
        seat.connection.seat = null
        seat.connection = null
      }
    }
    rooms.delete(room.code)
  }

  function newRoomCode() {
    for (let attempts = 0; attempts < 100; attempts++) {
      const code = roomCode()
      if (!rooms.has(code)) return code
    }
    throw new Error('Unable to allocate a room code.')
  }

  function makeSeat(side: Side, roomCodeValue: string, hero: HeroKind = 'vanguard'): Seat {
    return {
      side, hero,
      token: signToken(roomCodeValue, side),
      connection: null,
      disconnectedAt: null,
      disconnectTimer: null,
      aiSeq: 0,
      lastAiAt: 0,
      lastVoiceAt: 0,
      voiceInFlight: false,
    }
  }

  function makeBotSeat(side: Side): Seat {
    return {
      side, hero: HERO_KINDS[randomInt(HERO_KINDS.length)],
      token: '',
      connection: null,
      disconnectedAt: null,
      disconnectTimer: null,
      aiSeq: 0,
      lastAiAt: 0,
      lastVoiceAt: 0,
      voiceInFlight: false,
    }
  }

  function attachToSeat(connection: ClientConnection, room: Room, seat: Seat) {
    if (seat.connection && seat.connection !== connection) {
      const previous = seat.connection
      seat.connection = null
      previous.room = null
      previous.seat = null
      try {
        previous.socket.close(4000, 'Session resumed elsewhere')
      } catch {
        // The close event will clean up the previous connection.
      }
    }
    clearSeatTimer(seat)
    seat.disconnectedAt = null
    seat.connection = connection
    connection.room = room
    connection.seat = seat
    removeFromQueue(connection)
    send(connection.socket, { type: 'seat', room: room.code, token: seat.token, side: seat.side, heroes: room.heroes })
  }

  function activateRoom(room: Room) {
    if (room.state) return
    room.state = createGame({
      heroes: room.heroes,
      heroClasses: [room.seats[0]?.hero ?? 'vanguard', room.seats[1]?.hero ?? 'vanguard'],
    })
    broadcastStatus(room, 'active')
    broadcastState(room)
  }

  function connectionIpBudget(ip: string) {
    const timestamps = roomCreatesByIp.get(ip) ?? []
    roomCreatesByIp.set(ip, timestamps)
    return hitWindow(timestamps, roomCreatesPerMinute, 60_000)
  }

  function createInviteRoom(connection: ClientConnection, options: LobbyOptions) {
    if (rooms.size >= maxRooms) {
      sendError(connection, 'The server is full. Try again later.', 'lobby')
      return
    }
    if (!connectionIpBudget(connection.ip)) {
      sendError(connection, 'Too many rooms created. Try again later.', 'lobby')
      return
    }
    const code = newRoomCode()
    const room: Room = { code, heroes: Boolean(options.heroes), createdAt: Date.now(), finishedAt: null, state: null, seats: [null, null], rival: null }
    const side = randomInt(2) as Side
    const seat = makeSeat(side, code, options.hero)
    room.seats[side] = seat
    rooms.set(code, room)
    attachToSeat(connection, room, seat)
    send(connection.socket, { type: 'status', status: 'waiting', message: `Invite code ${code} · ${room.heroes ? 'Heroes' : 'Army only'}` })
  }

  function startSoloRoom(connection: ClientConnection, difficulty: Difficulty, options: LobbyOptions) {
    if (rooms.size >= maxRooms) {
      sendError(connection, 'The server is full. Try again later.', 'lobby')
      return
    }
    if (!connectionIpBudget(connection.ip)) {
      sendError(connection, 'Too many rooms created. Try again later.', 'lobby')
      return
    }
    const code = newRoomCode()
    const room: Room = { code, heroes: Boolean(options.heroes), createdAt: Date.now(), finishedAt: null, state: null, seats: [null, null], rival: null }
    const seat = makeSeat(0, code, options.hero)
    room.seats[0] = seat
    room.seats[1] = makeBotSeat(1)
    room.rival = {
      difficulty,
      controller: rivalFactory(difficulty, randomInt(0x100000000)),
    }
    rooms.set(code, room)
    attachToSeat(connection, room, seat)
    activateRoom(room)
  }

  function pairQueued(first: QueuedConnection, second: QueuedConnection) {
    if (rooms.size >= maxRooms) {
      sendError(first.connection, 'The server is full. Try again later.', 'lobby')
      sendError(second.connection, 'The server is full. Try again later.', 'lobby')
      return
    }
    const code = newRoomCode()
    const room: Room = { code, heroes: Boolean(first.options.heroes), createdAt: Date.now(), finishedAt: null, state: null, seats: [null, null], rival: null }
    const firstSide = randomInt(2) as Side
    const secondSide = otherSide(firstSide)
    room.seats[firstSide] = makeSeat(firstSide, code, first.options.hero)
    room.seats[secondSide] = makeSeat(secondSide, code, second.options.hero)
    rooms.set(code, room)
    attachToSeat(first.connection, room, room.seats[firstSide]!)
    attachToSeat(second.connection, room, room.seats[secondSide]!)
    activateRoom(room)
  }

  function pumpQueue() {
    for (const heroes of [false, true]) {
      const pair = queue.filter(entry => Boolean(entry.options.heroes) === heroes
        && !entry.connection.closed && !entry.connection.room).slice(0, 2)
      if (pair.length < 2) continue
      const [first, second] = pair
      removeFromQueue(first.connection)
      removeFromQueue(second.connection)
      pairQueued(first, second)
    }
  }

  function joinQueue(connection: ClientConnection, options: LobbyOptions) {
    if (queue.some(entry => entry.connection === connection)) {
      sendError(connection, 'You are already in the quick queue.', 'lobby')
      return
    }
    connection.queuedSince = Date.now()
    queue.push({ connection, since: connection.queuedSince, options })
    send(connection.socket, { type: 'status', status: 'queued', message: options.heroes ? 'Looking for a hero match…' : 'Looking for an army-only match…' })
    pumpQueue()
  }

  function joinRoom(connection: ClientConnection, code: string, hero?: HeroKind) {
    if (!validRoomCode(code)) {
      sendError(connection, 'Enter a valid six-letter room code.', 'lobby')
      return
    }
    const room = rooms.get(code)
    if (!room || room.state || (room.seats[0] && room.seats[1])) {
      sendError(connection, 'That room is unavailable.', 'lobby')
      return
    }
    const side = (room.seats[0] ? 1 : 0) as Side
    const seat = makeSeat(side, code, hero)
    room.seats[side] = seat
    attachToSeat(connection, room, seat)
    activateRoom(room)
  }

  function statusFor(room: Room, seat: Seat): 'waiting' | 'active' | 'opponent-away' {
    if (!room.state) return 'waiting'
    const opponent = otherSeat(room, seat)
    if (opponent && room.rival && opponent.side === 1) return 'active'
    return opponent?.connection ? 'active' : 'opponent-away'
  }

  function resumeSeat(connection: ClientConnection, code: string, token: string) {
    if (!validRoomCode(code) || !tokenSignatureValid(token)) {
      sendError(connection, 'The resume token is invalid.', 'lobby')
      return
    }
    const room = rooms.get(code)
    const seat = room?.seats.find(candidate => candidate?.token === token)
    if (!room || !seat) {
      sendError(connection, 'That seat is no longer available.', 'lobby')
      return
    }
    attachToSeat(connection, room, seat)
    send(connection.socket, { type: 'status', status: statusFor(room, seat) })
    sendStateToSeat(room, seat)
    const opponent = otherSeat(room, seat)
    if (room.state && opponent?.connection) send(opponent.connection.socket, { type: 'status', status: 'active' })
  }

  function finishByAbsence(room: Room, seat: Seat) {
    if (!rooms.has(room.code) || seat.connection) return
    if (room.state && room.state.winner === null) {
      finishGame(room.state, otherSide(seat.side), 'forfeit', 'The opponent disconnected')
      room.finishedAt = Date.now()
      broadcastState(room)
    }
    const opponent = otherSeat(room, seat)
    if (opponent?.connection) {
      send(opponent.connection.socket, { type: 'status', status: 'left', message: 'The opponent did not reconnect.' })
    }
    if (!room.state) deleteRoom(room)
  }

  function scheduleDisconnectTimer(room: Room, seat: Seat) {
    clearSeatTimer(seat)
    seat.disconnectedAt = Date.now()
    seat.disconnectTimer = setTimeout(() => finishByAbsence(room, seat), disconnectGraceMs)
    seat.disconnectTimer.unref()
  }

  function leave(connection: ClientConnection) {
    if (connection.queuedSince !== null) {
      removeFromQueue(connection)
      send(connection.socket, { type: 'status', status: 'left', message: 'Left the quick queue.' })
      return
    }
    const room = connection.room
    const seat = connection.seat
    if (!room || !seat) {
      send(connection.socket, { type: 'status', status: 'left' })
      return
    }
    detachConnection(connection)
    clearSeatTimer(seat)
    if (room.state && room.state.winner === null) {
      finishGame(room.state, otherSide(seat.side), 'forfeit', 'The opponent left the match')
      broadcastState(room)
    }
    for (const other of room.seats) {
      if (!other || other === seat) continue
      if (other.connection) send(other.connection.socket, { type: 'status', status: 'left', message: 'The opponent left the match.' })
    }
    send(connection.socket, { type: 'status', status: 'left', message: 'You left the match.' })
    deleteRoom(room)
  }

  function commandRateAllowed(connection: ClientConnection) {
    return hitWindow(connection.commands, commandsPerWindow, 5_000)
  }

  function handleCommand(connection: ClientConnection, command: unknown) {
    const room = connection.room
    const seat = connection.seat
    if (!room?.state || !seat) {
      sendError(connection, 'Join a match before issuing orders.', 'command')
      return
    }
    const moving = object(command) && (command.type === 'hero-move' || command.type === 'hero-stop')
    if (!(moving ? hitWindow(connection.heroMoves, 15, 1_000) : commandRateAllowed(connection))) {
      sendError(connection, 'Too many orders. Slow down.', 'command')
      return
    }
    const result = applyCommand(room.state, seat.side, command)
    if (!result.ok) sendError(connection, result.reason, 'command')
  }

  function sanitizeReply(value: unknown): GeneralReply {
    if (!object(value) || typeof value.message !== 'string') throw new Error('The general returned an unreadable response.')
    const message = value.message.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_GENERAL_MESSAGE)
    if (!message) throw new Error('The general returned an unreadable response.')
    const reply: GeneralReply = { message }
    if (value.orders !== undefined) reply.orders = value.orders as GeneralReply['orders']
    return reply
  }

  function aiSeat(connection: ClientConnection) {
    const room = connection.room
    const seat = connection.seat
    if (!room?.state || !seat) {
      sendError(connection, 'Join a match before consulting the general.', 'general')
      return null
    }
    if (room.state.winner !== null) {
      sendError(connection, 'The match is over.', 'general')
      return null
    }
    const now = Date.now()
    if (now - seat.lastAiAt < generalRateLimitMs) {
      const wait = Math.ceil((generalRateLimitMs - (now - seat.lastAiAt)) / 1000)
      sendError(connection, `The general needs ${wait} more ${wait === 1 ? 'second' : 'seconds'}.`, 'general')
      return null
    }
    seat.lastAiAt = now
    return { room, seat, state: room.state }
  }

  function handleAiRequest(connection: ClientConnection, kind: 'general' | 'scout', text?: string, personality?: Personality) {
    if (kind === 'general' && !general.enabled()) {
      sendError(connection, 'The general is disabled on this server.', 'general')
      return
    }
    const context = aiSeat(connection)
    if (!context) return
    const { room, seat, state } = context
    const seq = ++seat.aiSeq
    const snapshot = structuredClone(matchView(state, seat.side))
    const currentState = () => {
      const live = room.state
      if (seat.connection === connection && connection.room === room && seat.aiSeq === seq
        && connection.socket.readyState === WebSocket.OPEN && live?.winner === null) return live
    }
    void Promise.resolve().then(() => kind === 'general'
      ? general.order(snapshot, seat.side, text!, personality!)
      : general.scout?.(snapshot, seat.side) ?? { message: 'No scout report is available.' }
    ).then(value => {
      const liveState = currentState()
      if (!liveState) return
      const reply = sanitizeReply(value)
      if (kind === 'general' && reply.orders !== undefined) {
        const result = applyCommand(liveState, seat.side, { type: 'orders', orders: reply.orders })
        if (!result.ok) {
          sendError(connection, `The general's order was rejected: ${result.reason}`, 'general')
          return
        }
      }
      send(connection.socket, { type: 'general', reply })
    }).catch(error => {
      if (currentState()) {
        sendError(connection, error instanceof Error ? error.message : 'The general is unavailable.', 'general')
      }
    })
  }

  function invalidMessage(connection: ClientConnection, message = 'Invalid message.') {
    connection.invalidMessages++
    sendError(connection, message, 'lobby')
    if (connection.invalidMessages >= 8) {
      connection.socket.close(1008, 'Too many invalid messages')
    }
  }

  function handleMessage(connection: ClientConnection, data: RawData, isBinary: boolean) {
    if (isBinary) {
      invalidMessage(connection, 'Binary messages are not accepted.')
      return
    }
    const text = Buffer.isBuffer(data)
      ? data.toString('utf8')
      : Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.from(data).toString('utf8')
    if (!hitWindow(connection.messages, messagesPerWindow, 5_000)) {
      sendError(connection, 'Message rate limit exceeded.', 'lobby')
      connection.socket.close(1008, 'Message rate limit exceeded')
      return
    }
    if (Buffer.byteLength(text) > maxPayload) {
      connection.socket.close(1009, 'Message too large')
      return
    }
    const message = parseClientMessage(text)
    if (!message) {
      invalidMessage(connection)
      return
    }
    const lobbyBusy = () => {
      if (!connection.room && connection.queuedSince === null) return false
      sendError(connection, 'Leave the current match or queue first.', 'lobby')
      return true
    }
    switch (message.type) {
      case 'create':
        if (!lobbyBusy()) createInviteRoom(connection, message)
        return
      case 'quick':
        if (!lobbyBusy()) joinQueue(connection, message)
        return
      case 'solo':
        if (!lobbyBusy()) startSoloRoom(connection, message.difficulty, message)
        return
      case 'join':
        if (!lobbyBusy()) joinRoom(connection, message.room, message.hero)
        return
      case 'resume':
        if (connection.room || connection.queuedSince !== null) {
          sendError(connection, 'Leave the current match or queue first.', 'lobby')
          return
        }
        resumeSeat(connection, message.room, message.token)
        return
      case 'leave':
        leave(connection)
        return
      case 'command':
        handleCommand(connection, message.command)
        return
      case 'general':
        handleAiRequest(connection, 'general', message.text, message.personality)
        return
      case 'scout':
        handleAiRequest(connection, 'scout')
        return
    }
  }

  function handleClose(connection: ClientConnection) {
    if (connection.closed) return
    connection.closed = true
    connections.delete(connection)
    const count = connectionsByIp.get(connection.ip) ?? 0
    if (count <= 1) connectionsByIp.delete(connection.ip)
    else connectionsByIp.set(connection.ip, count - 1)
    removeFromQueue(connection)
    const room = connection.room
    const seat = connection.seat
    connection.room = null
    connection.seat = null
    if (!room || !seat || shuttingDown) return
    if (seat.connection !== connection) return
    seat.connection = null
    scheduleDisconnectTimer(room, seat)
    const opponent = otherSeat(room, seat)
    if (room.state && opponent?.connection) {
      send(opponent.connection.socket, { type: 'status', status: 'opponent-away', message: 'The opponent disconnected. Waiting for them to reconnect.' })
    }
  }

  function sendRivalLine(room: Room, message: string) {
    if (!room.rival || !message) return
    for (const seat of room.seats) {
      if (seat?.connection && seat.side !== 1) send(seat.connection.socket, { type: 'rival', message })
    }
  }

  function tickGames() {
    if (shuttingDown) return
    for (const room of rooms.values()) {
      const state = room.state
      if (!state || state.winner !== null) continue
      if (room.rival) {
        try {
          room.rival.controller.step(state, line => sendRivalLine(room, line))
        } catch (error) {
          logger.error(`Rival controller failed in room ${room.code}: ${error instanceof Error ? error.stack ?? error.message : 'unknown error'}`)
        }
      }
      try {
        stepGame(state)
      } catch (error) {
        logger.error(`Simulation failed in room ${room.code}: ${error instanceof Error ? error.stack ?? error.message : 'unknown error'}`)
        finishGame(state, 'draw', 'interrupted', 'The match ended because of a server error')
      }
      broadcastState(room)
      if (state.winner !== null && room.finishedAt === null) room.finishedAt = Date.now()
    }
  }

  function sweep() {
    if (shuttingDown) return
    const now = Date.now()
    for (let index = queue.length - 1; index >= 0; index--) {
      const entry = queue[index]
      if (entry.connection.closed || entry.connection.room || now - entry.since > queueTimeoutMs) {
        queue.splice(index, 1)
        entry.connection.queuedSince = null
        if (!entry.connection.closed && !entry.connection.room) {
          send(entry.connection.socket, { type: 'status', status: 'left', message: 'The quick queue timed out.' })
        }
      }
    }
    for (const [ip, timestamps] of roomCreatesByIp) {
      while (timestamps.length && now - timestamps[0] >= 60_000) timestamps.shift()
      if (!timestamps.length) roomCreatesByIp.delete(ip)
    }
    for (const room of [...rooms.values()]) {
      if (!room.state && now - room.createdAt > waitingRoomMs) {
        broadcastStatus(room, 'left', 'The invite expired.')
        deleteRoom(room)
        continue
      }
      if (room.finishedAt !== null && now - room.finishedAt > finishedRoomMs) {
        broadcastStatus(room, 'left', 'The finished match closed.')
        deleteRoom(room)
      }
    }
  }

  function originAllowed(request: IncomingMessage) {
    const originHeader = request.headers.origin
    if (!originHeader) return true
    if (Array.isArray(originHeader)) return false
    if (originHeader === 'null') return false
    let origin: URL
    try {
      origin = new URL(originHeader)
    } catch {
      return false
    }
    if (origin.protocol !== 'http:' && origin.protocol !== 'https:') return false
    const host = request.headers.host
    if (host && origin.host.toLowerCase() === host.toLowerCase()) return true
    const originText = origin.origin.toLowerCase().replace(/\/$/, '')
    if (allowedOrigins.has(originText) || allowedOrigins.has(origin.host.toLowerCase()) || allowedOrigins.has(origin.hostname.toLowerCase())) return true
    return allowLanOrigins && privateHostname(origin.hostname)
  }

  async function serveTranscription(request: IncomingMessage, response: ServerResponse) {
    response.setHeader('cache-control', 'no-store')
    const reject = (status: number, message: string) => sendJson(response, status, { error: message })
    if (request.method !== 'POST') {
      response.setHeader('allow', 'POST')
      return reject(405, 'Use POST for transcription.')
    }
    if (!originAllowed(request)) return reject(403, 'This origin cannot use voice orders.')
    if (!transcription.enabled() || !general.enabled()) return reject(503, 'Voice transcription is disabled.')

    const token = request.headers.authorization?.match(/^Bearer ([\w.-]{1,140})$/)?.[1]
    if (!token || !tokenSignatureValid(token)) return reject(401, 'Join a match before using voice orders.')
    const [roomId, side] = token.split('.')
    const room = rooms.get(roomId)
    const seat = room?.seats[side === '0' ? 0 : 1]
    const connection = seat?.connection
    if (!seat || seat.token !== token || !connection || !room?.state || room.state.winner !== null) {
      return reject(401, 'Join an active match before using voice orders.')
    }

    const mime = request.headers['content-type']?.split(';')[0] ?? ''
    const format = Object.hasOwn(VOICE_FORMATS, mime) ? VOICE_FORMATS[mime as keyof typeof VOICE_FORMATS] : undefined
    if (!format || request.headers['content-encoding']) return reject(415, 'This recording format is unsupported.')
    if (Number(request.headers['content-length']) > MAX_VOICE_BYTES) return reject(413, 'The recording is too long.')
    if (seat.voiceInFlight || Date.now() - seat.lastVoiceAt < 3_000) return reject(429, 'Wait a moment before recording again.')

    seat.voiceInFlight = true
    seat.lastVoiceAt = Date.now()
    const controller = new AbortController()
    const abort = () => controller.abort()
    response.once('close', abort)
    const uploadTimeout = setTimeout(() => request.destroy(), 8_000)
    try {
      const chunks: Buffer[] = []
      let length = 0
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        length += buffer.length
        if (length > MAX_VOICE_BYTES) {
          response.setHeader('connection', 'close')
          return reject(413, 'The recording is too long.')
        }
        chunks.push(buffer)
      }
      clearTimeout(uploadTimeout)
      const audio = Buffer.concat(chunks, length)
      if (length < 64 || audio.subarray(format.offset, format.offset + 4).toString('hex') !== format.signature) {
        return reject(400, 'The microphone did not produce a supported recording.')
      }
      if (!hitWindow(voiceRequests, 30, 60_000)) return reject(429, 'Voice is busy. Try typing your order.')
      const text = await transcription.transcribe(new Blob([new Uint8Array(audio)], { type: mime }), `order.${format.extension}`, controller.signal)
      if (seat.connection !== connection || room.state.winner !== null) return reject(409, 'This match has ended.')
      if (!response.destroyed) sendJson(response, 200, { text: text.slice(0, 420) })
    } catch (error) {
      if (!response.destroyed && !response.headersSent) reject(502, error instanceof Error ? error.message : 'Voice transcription failed.')
    } finally {
      clearTimeout(uploadTimeout)
      response.off('close', abort)
      seat.voiceInFlight = false
    }
  }

  async function serveStaticFile(request: IncomingMessage, response: ServerResponse, url: URL) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' })
      response.end()
      return
    }
    let pathname: string
    try {
      pathname = decodeURIComponent(url.pathname)
    } catch {
      response.writeHead(400)
      response.end('Bad request')
      return
    }
    let filePath = resolve(staticDir, `.${pathname}`)
    if (filePath !== staticDir && !filePath.startsWith(`${staticDir}${sep}`)) {
      response.writeHead(403)
      response.end('Forbidden')
      return
    }
    let fileStat
    try {
      fileStat = await stat(filePath)
      if (fileStat.isDirectory()) throw new Error('directory')
    } catch {
      if (extname(pathname)) {
        response.writeHead(404)
        response.end('Not found')
        return
      }
      filePath = resolve(staticDir, 'index.html')
      try {
        fileStat = await stat(filePath)
      } catch {
        response.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
        response.end('The client has not been built. Run npm run build first.')
        return
      }
    }
    const isHtml = filePath.endsWith(`${sep}index.html`) || extname(filePath) === '.html'
    response.writeHead(200, {
      'content-type': contentType(filePath),
      'content-length': fileStat.size,
      'cache-control': isHtml || extname(filePath) === '.json' ? 'no-cache' : /-[a-zA-Z0-9_-]{8}\.(js|css)$/.test(filePath) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    })
    if (request.method === 'HEAD') {
      response.end()
      return
    }
    const stream = createReadStream(filePath)
    stream.on('error', () => {
      if (!response.headersSent) response.writeHead(500)
      response.end()
    })
    stream.pipe(response)
  }

  const httpServer = createHttpServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname === '/api/health') {
      sendJson(response, 200, { ok: true })
      return
    }
    if (url.pathname === '/api/transcribe') {
      void serveTranscription(request, response).catch(() => {
        if (!response.destroyed && !response.headersSent) sendJson(response, 500, { error: 'Voice transcription failed.' })
      })
      return
    }
    if (!serveStatic) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('Not found')
      return
    }
    void serveStaticFile(request, response, url).catch(error => {
      logger.error(`Static file response failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      if (!response.headersSent) response.writeHead(500)
      response.end()
    })
  })

  const wss = new WebSocketServer({ noServer: true, maxPayload })
  httpServer.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }
    if (!originAllowed(request)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(request, socket, head, ws => {
      wss.emit('connection', ws, request)
    })
  })

  wss.on('connection', (socket: WebSocket, request: IncomingMessage) => {
    const ip = normalizeIp(request.socket.remoteAddress)
    const ipCount = connectionsByIp.get(ip) ?? 0
    if (connections.size >= maxConnections || ipCount >= maxConnectionsPerIp) {
      socket.close(1008, 'Connection limit reached')
      return
    }
    connectionsByIp.set(ip, ipCount + 1)
    const connection: ClientConnection = {
      id: randomBytes(8).toString('base64url'),
      socket,
      ip,
      alive: true,
      closed: false,
      room: null,
      seat: null,
      queuedSince: null,
      messages: [],
      commands: [],
      heroMoves: [],
      invalidMessages: 0,
    }
    connections.add(connection)
    socket.on('pong', () => {
      connection.alive = true
    })
    socket.on('message', (data, isBinary) => handleMessage(connection, data, isBinary))
    socket.on('close', () => handleClose(connection))
    socket.on('error', () => {
      // close follows the error and performs the authoritative cleanup
    })
    send(socket, { type: 'hello', generalEnabled: general.enabled(), transcriptionEnabled: transcription.enabled() })
  })

  const tickInterval = setInterval(tickGames, 1000 / TICK_RATE)
  const sweepInterval = setInterval(sweep, SWEEP_INTERVAL_MS)
  const heartbeatInterval = setInterval(() => {
    for (const connection of connections) {
      if (!connection.alive) {
        connection.socket.terminate()
        continue
      }
      connection.alive = false
      try {
        connection.socket.ping()
      } catch {
        connection.socket.terminate()
      }
    }
  }, HEARTBEAT_INTERVAL_MS)
  tickInterval.unref()
  sweepInterval.unref()
  heartbeatInterval.unref()

  function close() {
    if (closePromise) return closePromise
    shuttingDown = true
    closePromise = (async () => {
      clearInterval(tickInterval)
      clearInterval(sweepInterval)
      clearInterval(heartbeatInterval)
      for (const room of rooms.values()) {
        room.rival?.controller.dispose()
        for (const seat of room.seats) if (seat) clearSeatTimer(seat)
      }
      rooms.clear()
      queue.length = 0
      for (const connection of [...connections]) {
        try {
          connection.socket.terminate()
        } catch {
          // Best effort shutdown.
        }
      }
      await new Promise<void>(resolve => {
        if (!httpServer.listening) {
          resolve()
          return
        }
        httpServer.close(() => resolve())
        httpServer.closeAllConnections?.()
      })
      await new Promise<void>(resolve => wss.close(() => resolve()))
      connections.clear()
      connectionsByIp.clear()
      roomCreatesByIp.clear()
    })()
    return closePromise
  }

  return {
    httpServer,
    async listen(port = options.port ?? Number(process.env.SIEGE_PORT ?? process.env.PORT ?? DEFAULT_PORT), host = options.host ?? process.env.SIEGE_HOST ?? '0.0.0.0') {
      if (httpServer.listening) throw new Error('The server is already listening.')
      await new Promise<void>((resolveListen, rejectListen) => {
        const onError = (error: Error) => rejectListen(error)
        httpServer.once('error', onError)
        httpServer.listen(port, host, () => {
          httpServer.off('error', onError)
          resolveListen()
        })
      })
    },
    close,
    address() {
      const address = httpServer.address()
      if (!address || typeof address === 'string') return null
      return `${address.address}:${address.port}`
    },
  }
}

async function main() {
  const server = createSiegelineServer()
  await server.listen()
  const address = server.httpServer.address()
  const port = address && typeof address === 'object' ? address.port : DEFAULT_PORT
  console.log(`Siegeline server listening on port ${port}`)
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void server.close().then(() => process.exit(0))
    })
  }
}

const entrypoint = process.argv[1] ? resolve(process.argv[1]) : ''
if (entrypoint && fileURLToPath(import.meta.url) === entrypoint) {
  void main().catch(error => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
