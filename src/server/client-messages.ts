import { isDifficulty } from '../game/difficulty.js'
import type { ClientMessage, LobbyOptions } from '../game/protocol.js'
import type { Command, Personality } from '../game/types.js'
import { isHeroKind, object } from '../game/validate.js'

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(value).every(key => allowed.includes(key))
}

const MAX_GENERAL_TEXT = 1_000

export const RATE_LIMITS = {
  messages: { limit: 120, windowMs: 5_000 },
  commands: { limit: 15, windowMs: 5_000 },
  moves: { limit: 15, windowMs: 1_000 },
} as const

function validPersonality(value: unknown): value is Personality {
  return value === 'cautious' || value === 'aggressive' || value === 'economist'
}

// A solo pause lapses on its own so an abandoned tab cannot hold a room forever.
export const SOLO_PAUSE_MAX_MS = 3 * 60_000

export function parseClientMessage(text: string): ClientMessage | undefined {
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
    case 'ping':
      return onlyKeys(value, ['type']) ? { type: value.type } : undefined
    case 'pause':
      return onlyKeys(value, ['type', 'paused']) && typeof value.paused === 'boolean' ? { type: 'pause', paused: value.paused } : undefined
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

export function hitWindow(timestamps: number[], limit: number, windowMs: number, now = Date.now()) {
  while (timestamps.length && now - timestamps[0] >= windowMs) timestamps.shift()
  timestamps.push(now)
  return timestamps.length <= limit
}
