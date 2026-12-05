import type { ClientMessage, ServerMessage } from '../game/protocol.js'
import type { HeroKind } from '../game/types.js'

export type SeatMessage = Extract<ServerMessage, { type: 'seat' }>
export type OpenMatch = Extract<ClientMessage, { type: 'create' | 'quick' | 'solo' }>
export type JoinMatch = Extract<ClientMessage, { type: 'join' }>
export type MatchRequest = OpenMatch | JoinMatch
export type WorkerEnv = Cloudflare.Env & {
  GENERAL_PROVIDER?: string
  OPENAI_GENERAL_MODEL?: string
  OPENAI_GENERAL_MODE?: string
  OPENAI_DECISIONS_MODEL?: string
  OPENAI_RIVAL_MODEL?: string
  OPENAI_TRANSCRIPTION_MODEL?: string
  ANTHROPIC_API_KEY?: string
  ANTHROPIC_GENERAL_MODEL?: string
  ANTHROPIC_SCOUT_MODEL?: string
  ANTHROPIC_RIVAL_MODEL?: string
}
export const validRoom = (code: string | null): code is string => Boolean(code && /^[A-Z2-9]{6}$/.test(code))
export const matchRoom = (env: WorkerEnv, room: string) => env.MATCHES.getByName(room)
export const arenaLobby = (env: WorkerEnv) => env.LOBBY.getByName('siegeline')

export async function openMatch(env: WorkerEnv, owner: string, order: OpenMatch, rival?: { owner: string; hero?: HeroKind }) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  for (let attempt = 0; attempt < 4; attempt++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => alphabet[byte % alphabet.length]).join('')
    const seats = await matchRoom(env, code).open(code, owner, order, rival)
    if (seats) return seats
  }
  throw new Error('Could not open an arena. Try again.')
}
