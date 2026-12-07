import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import type { ClientMessage, ServerMessage } from '../src/game/protocol.js'

type Seat = Extract<ServerMessage, { type: 'seat' }>
type State = Extract<ServerMessage, { type: 'state' }>
const address = process.argv[2]
const invite = process.env.SIEGE_INVITE_CODE
if (!address || !invite) throw new Error('Set SIEGE_INVITE_CODE and pass the arena URL.')
const base = new URL(address).origin
const sockets = new Set<WebSocket>()

async function post(path: string, data: object, cookie?: string) {
  return fetch(base + path, {
    method: 'POST', headers: {
      'content-type': 'application/json', origin: base, ...(cookie && { cookie }),
    },
    body: JSON.stringify(data),
  })
}
async function unlock() {
  const response = await post('/api/access', { code: invite })
  assert.equal(response.status, 200, 'The invite must unlock the arena')
  const cookie = response.headers.get('set-cookie')
  assert.ok(cookie && cookie.includes('HttpOnly'))
  if (base.startsWith('https:')) assert.ok(cookie.includes('Secure'))
  return cookie.split(';', 1)[0]
}
// A friend's room code admits a guest to that room without the arena code.
async function guestPass(room: string) {
  const response = await post('/api/access', { room })
  assert.equal(response.status, 200, 'An open room code must issue a guest pass')
  const result = await response.json() as { unlocked: boolean; room: string; heroes: boolean }
  assert.equal(result.unlocked, false)
  assert.equal(result.room, room)
  const cookie = response.headers.get('set-cookie')
  assert.ok(cookie && cookie.includes('HttpOnly'))
  return cookie.split(';', 1)[0]
}
async function reserve(cookie: string, message: ClientMessage) {
  const response = await post('/api/matches', message, cookie)
  assert.equal(response.status, 200, (response.ok ? '' : await response.text()))
  return (await response.json() as { seat: Seat }).seat
}
function wsUrl(room: string) {
  const url = new URL('/ws', base)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('room', room)
  return url
}
function connect(seat: Seat, cookie: string) {
  const socket = new WebSocket(wsUrl(seat.room), { headers: { cookie, origin: base } })
  sockets.add(socket)
  const inbox: ServerMessage[] = []
  let problem: string | undefined
  socket.on('message', data => inbox.push(JSON.parse(data.toString()) as ServerMessage))
  socket.on('error', error => { problem = error.message })
  socket.on('close', (code, reason) => { problem ??= 'Socket closed ' + code + ': ' + reason })
  socket.on('open', () => socket.send(JSON.stringify({ type: 'resume', room: seat.room, token: seat.token })))
  return {
    socket,
    send: (message: ClientMessage) => socket.send(JSON.stringify(message)),
    async wait<K extends ServerMessage['type']>(type: K, test: (message: Extract<ServerMessage, { type: K }>) => boolean = () => true, timeout = 12_000) {
      const until = Date.now() + timeout
      while (Date.now() < until) {
        const index = inbox.findIndex(message => message.type === type && test(message as Extract<ServerMessage, { type: K }>))
        if (index !== -1) return inbox.splice(index, 1)[0] as Extract<ServerMessage, { type: K }>
        if (type === 'general') {
          const error = inbox.find(message => message.type === 'error' && message.source === 'general')
          if (error?.type === 'error') throw new Error(error.message)
        }
        if (problem) throw new Error(problem)
        await delay(30)
      }
      throw new Error('Timed out waiting for ' + type + ': ' + JSON.stringify(inbox.filter(message => message.type === 'error')))
    },
  }
}
async function noUpgrade(room: string, status: number, cookie?: string) {
  const socket = new WebSocket(wsUrl(room), { headers: { origin: base, ...(cookie && { cookie }) } })
  await new Promise<void>((resolve, reject) => {
    socket.on('error', reject)
    socket.once('open', () => { socket.close(); reject(new Error('Uninvited socket opened')) })
    socket.once('unexpected-response', (request, response) => {
      request.destroy()
      if (response.statusCode === status) resolve()
      else reject(new Error(`Expected HTTP ${status}, received ${response.statusCode}`))
    })
  })
}

try {
  assert.equal((await fetch(base + '/api/health')).status, 200)
  assert.equal((await post('/api/access', { code: 'incorrect-test-code' })).status, 401)
  for (const message of [{ type: 'create' }, { type: 'quick' }, { type: 'join', room: 'ABCDEF' }, { type: 'solo', difficulty: 'captain' }]) {
    assert.equal((await post('/api/matches', message)).status, 401)
  }
  assert.equal((await post('/api/transcribe', {})).status, 401)

  const [first, second] = await Promise.all([unlock(), unlock()])
  const hostSeat = await reserve(first, { type: 'create', heroes: true, hero: 'arcanist' })
  await noUpgrade(hostSeat.room, 401)
  await noUpgrade(hostSeat.room, 404, second)
  assert.equal((await post('/api/access', { room: 'ZZZZZZ' })).status, 404, 'Unknown rooms issue no guest pass')
  const visitor = await guestPass(hostSeat.room)
  for (const message of [{ type: 'create' }, { type: 'solo', difficulty: 'captain' }, { type: 'join', room: 'ABCDEF' }]) {
    assert.equal((await post('/api/matches', message, visitor)).status, 401, 'A guest pass opens only its room')
  }
  const fullAgain = await post('/api/access', { room: hostSeat.room }, first)
  assert.equal(fullAgain.status, 200)
  assert.equal(fullAgain.headers.get('set-cookie'), null, 'A full pass is never narrowed to a room')
  let host = connect(hostSeat, first)
  await host.wait('status', message => message.status === 'waiting')
  if (process.argv.includes('--idle')) await delay(12_000)

  const guestSeat = await reserve(visitor, { type: 'join', room: hostSeat.room, hero: 'ranger' })
  const guest = connect(guestSeat, visitor)
  const [left, right] = await Promise.all([host.wait('state'), guest.wait('state')])
  assert.equal(left.view.side, hostSeat.side)
  assert.equal(right.view.side, guestSeat.side)
  assert.equal(left.view.heroes?.[hostSeat.side]?.kind, 'arcanist')
  assert.equal(right.view.heroes?.[guestSeat.side]?.kind, 'ranger')
  assert.equal(left.view.heroes?.[guestSeat.side], null)
  assert.equal(right.view.heroes?.[hostSeat.side], null)
  assert.equal(left.view.keeps[guestSeat.side].visible, false)

  const moved = (message: State) => (message.view.heroes?.[hostSeat.side]?.moveSequence ?? 0) >= 1
  host.send({ type: 'command', command: { type: 'hero-move', x: 0, z: 0, sequence: 1 } })
  await host.wait('state', message => moved(message) && message.view.heroes?.[hostSeat.side]?.x !== left.view.heroes?.[hostSeat.side]?.x)
  host.socket.terminate()
  await guest.wait('status', message => message.status === 'opponent-away')
  host = connect(hostSeat, first)
  await host.wait('state', moved)
  host.send({ type: 'leave' })
  await guest.wait('state', message => message.view.winner === guestSeat.side)
  guest.socket.close()
  assert.equal((await post('/api/access', { room: hostSeat.room })).status, 404, 'A started room issues no guest pass')
  console.log('Invite gate, room-code guest pass, two-player fog and hero movement, and reconnect passed.')

  const q1 = '/api/matches?queue=' + crypto.randomUUID()
  const q2 = '/api/matches?queue=' + crypto.randomUUID()
  assert.equal((await post(q1, { type: 'quick' }, first)).status, 202)
  const queuedGuest = await post(q2, { type: 'quick' }, second)
  assert.equal(queuedGuest.status, 200)
  const queuedHost = await post(q1, { type: 'quick' }, first)
  assert.equal(queuedHost.status, 200)
  const [paired1, paired2] = await Promise.all([queuedHost.json(), queuedGuest.json()]) as [{ seat: Seat }, { seat: Seat }]
  assert.equal(paired1.seat.room, paired2.seat.room)
  assert.notEqual(paired1.seat.side, paired2.seat.side)
  console.log('Invite-gated quick matchmaking passed.')

  const soloSeat = await reserve(first, { type: 'solo', difficulty: 'captain', heroes: false })
  const solo = connect(soloSeat, first)
  const hello = await solo.wait('hello')
  const useGeneral = process.argv.includes('--general')
  if (useGeneral) {
    assert.equal(hello.generalEnabled, true)
    assert.equal(hello.transcriptionEnabled, true)
  }
  const session = await solo.wait('state', message => message.view.wave >= 1)
  assert.equal(session.view.heroes, null)
  assert.ok(session.view.own.stats.spawned > 0)
  if (useGeneral) {
    solo.send({ type: 'general', personality: 'cautious', text: 'Hold at midfield.' })
    await solo.wait('general', message => message.reply.orders?.posture === 'hold', 25_000)
    await solo.wait('state', message => message.view.own.pendingOrders?.posture === 'hold' || message.view.own.posture === 'hold')
    console.log('A live AI general order was accepted and queued.')
  } else {
    solo.send({ type: 'scout' })
    await solo.wait('general', message => Boolean(message.reply.message))
  }
  const voiceFile = process.argv.find(argument => argument.startsWith('--voice-file='))?.slice('--voice-file='.length)
  if (voiceFile) {
    const voice = await fetch(base + '/api/transcribe', {
      method: 'POST',
      headers: { 'content-type': 'audio/wav', origin: base, cookie: first, authorization: 'Bearer ' + soloSeat.token },
      body: new Uint8Array(await readFile(voiceFile)),
    })
    const reply = await voice.json() as { text?: string; error?: string }
    assert.equal(voice.status, 200, reply.error)
    assert.ok(reply.text?.trim(), 'Expected a transcript for the test recording')
    console.log('Voice transcription returned a transcript for an active seat.')
  }
  solo.send({ type: 'leave' })
  await solo.wait('state', message => message.view.winner !== null)
  console.log('Vs-AI match, first wave and general response passed.')
} finally {
  for (const socket of sockets) {
    if (socket.readyState !== WebSocket.CLOSED) socket.terminate()
  }
}
