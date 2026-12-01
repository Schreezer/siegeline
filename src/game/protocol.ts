import type { Command, GameState, GeneralReply, Pair, Personality, Player, Side } from './types.js'

export type Difficulty = 'scout' | 'captain' | 'marshal'
export type PublicPlayer = Pick<Player, 'keep' | 'doctrine' | 'stats'>
export interface MatchView extends Omit<GameState, 'players' | 'nextId'> {
  side: Side
  own: Player
  players: Pair<PublicPlayer>
}
export type ClientMessage =
  | { type: 'create' | 'quick' | 'leave' }
  | { type: 'solo'; difficulty: Difficulty }
  | { type: 'join'; room: string }
  | { type: 'resume'; room: string; token: string }
  | { type: 'command'; command: Command }
  | { type: 'general'; text: string; personality: Personality }
  | { type: 'scout' }
export type ServerMessage =
  | { type: 'hello'; generalEnabled: boolean; transcriptionEnabled?: boolean }
  | { type: 'seat'; room: string; token: string; side: Side }
  | { type: 'status'; status: 'waiting' | 'queued' | 'active' | 'opponent-away' | 'left'; message?: string }
  | { type: 'state'; view: MatchView }
  | { type: 'general'; reply: GeneralReply }
  | { type: 'rival'; message: string }
  | { type: 'error'; message: string; source?: 'general' | 'command' | 'lobby' }

export function matchView(state: GameState, side: Side): MatchView {
  const { players, nextId: _nextId, ...field } = state
  return {
    ...field,
    events: field.events.filter(event => (event.kind !== 'orders' && event.kind !== 'starved') || event.side === side),
    side,
    own: players[side],
    players: players.map(({ keep, doctrine, stats }) => ({ keep, doctrine, stats })) as Pair<PublicPlayer>,
  }
}
