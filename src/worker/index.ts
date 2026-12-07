import { object } from '../game/validate.js'
import { parseClientMessage } from '../server/client-messages.js'
import { accessFor, checkCode, configuredCode, inviteCookie, sessionToken } from './access.js'
import { BodyTooLarge, json, readText, reject, sameOrigin } from './http.js'
import { arenaLobby, matchRoom, openMatch, validRoom, type WorkerEnv } from './rooms.js'

export { ArenaLobby } from './lobby.js'
export { MatchRoom } from './match.js'

async function route(request: Request, env: WorkerEnv) {
  const url = new URL(request.url)
  const path = url.pathname
  if (path === '/api/health') return json({ ok: true, platform: 'cloudflare' })
  if (path !== '/ws' && !path.startsWith('/api/')) return env.ASSETS.fetch(request)
  if (!sameOrigin(request)) return reject(403, 'Open Siegeline directly to play.')

  const secret = configuredCode(env.SIEGE_INVITE_CODE)
  const access = await accessFor(sessionToken(request), secret)
  if (path === '/api/access' && request.method === 'GET') {
    return json({ inviteRequired: true, unlocked: Boolean(access && !access.room), room: access?.room ?? null })
  }
  if (path === '/api/access' && request.method === 'POST') {
    if (!secret) return reject(503, 'Arena access is not configured.')
    const ip = request.headers.get('cf-connecting-ip') ?? 'local'
    if (!await arenaLobby(env).allow('invite:' + ip, 12)) return reject(429, 'Too many attempts. Try again in a minute.')
    let value: unknown
    try { value = JSON.parse(await readText(request, 512)) } catch { return reject(400, 'Enter an invite code.') }
    if (!object(value)) return reject(400, 'Enter an invite code.')
    // A friend's invite link admits its holder to that one room without the arena code.
    if (typeof value.room === 'string' && value.code === undefined) {
      const room = value.room.trim().toUpperCase()
      const invite = validRoom(room) ? await matchRoom(env, room).invitable() : null
      if (!invite) return reject(404, 'That room is not open. Ask your friend for a new code.')
      // A full pass already covers every room, so keep it rather than narrowing it.
      if (access && !access.room) return json({ inviteRequired: true, unlocked: true, room, heroes: invite.heroes })
      return json({ inviteRequired: true, unlocked: false, room, heroes: invite.heroes }, 200, { 'set-cookie': await inviteCookie(request, secret, room, access?.owner) })
    }
    if (typeof value.code !== 'string' || !await checkCode(value.code.trim(), secret)) return reject(401, 'That invite code is incorrect.')
    return json({ inviteRequired: true, unlocked: true, room: null }, 200, { 'set-cookie': await inviteCookie(request, secret, undefined, access?.owner) })
  }

  if (!access) return reject(401, 'Enter the invite code.')
  if (path === '/ws' || path === '/api/transcribe') {
    const room = path === '/ws' ? url.searchParams.get('room')
      : request.headers.get('authorization')?.match(/^Bearer ([A-Z2-9]{6})\.[01]\.[\da-f-]{36}$/)?.[1] ?? null
    if (!validRoom(room)) return reject(400, 'Join an active room first.')
    if (access.room && access.room !== room) return reject(401, 'Enter the arena code to start your own battles.')
    if (path === '/api/transcribe' && request.method !== 'POST') return reject(405, 'Use POST for transcription.')
    const headers = new Headers(request.headers)
    headers.set('x-siege-session', access.token)
    return matchRoom(env, room).fetch(new Request(request, { headers }))
  }

  if (path === '/api/matches') {
    const lobby = arenaLobby(env)
    const queueId = url.searchParams.get('queue')
    if (request.method === 'DELETE' && queueId && /^[\da-f-]{36}$/.test(queueId)) {
      await lobby.cancel(access.owner, queueId)
      return json({ ok: true })
    }
    if (request.method !== 'POST') return reject(405, 'Use POST for arena requests.')
    const message = parseClientMessage(await readText(request, 2048))
    if (access.room && (message?.type !== 'join' || message.room !== access.room)) return reject(401, 'Enter the arena code to start your own battles.')
    if (message?.type === 'join') {
      if (!validRoom(message.room)) return reject(400, 'Enter a valid room code.')
      if (!await lobby.allow('join:' + access.owner, 24)) return reject(429, 'Too many join attempts. Try again in a minute.')
      const seat = await matchRoom(env, message.room).join(access.owner, message.hero)
      return seat ? json({ seat }) : reject(404, 'That room is unavailable.')
    }
    if (message?.type === 'quick') {
      if (!queueId || !/^[\da-f-]{36}$/.test(queueId)) return reject(400, 'Open the quick-match queue again.')
      if (!await lobby.allow('queue:' + access.owner, 45)) return reject(429, 'The queue is busy. Try again in a minute.')
      const seat = await lobby.quick(access.owner, queueId, message)
      return seat ? json({ seat }) : json({ queued: true }, 202)
    }
    if (message?.type === 'create' || message?.type === 'solo') {
      const ip = request.headers.get('cf-connecting-ip') ?? 'local'
      if (!await lobby.allow('rooms:' + ip, 8)) return reject(429, 'Too many rooms created. Try again in a minute.')
      const [seat] = await openMatch(env, access.owner, message)
      return json({ seat })
    }
    return reject(400, 'Choose a match type.')
  }
  return reject(404, 'Not found.')
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env)
    } catch (error) {
      if (error instanceof BodyTooLarge) return reject(413, 'The request is too large.')
      console.error({ event: 'arena_route_failed', path: new URL(request.url).pathname, error: error instanceof Error ? error.name : 'Error' })
      return reject(500, 'The arena is temporarily unavailable.')
    }
  },
} satisfies ExportedHandler<WorkerEnv>
