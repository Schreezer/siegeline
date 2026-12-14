import type { Difficulty } from '../game/difficulty.js'
import type { MatchEntry } from './history.js'

/**
 * A ranked ladder against the AI, kept in this browser: six tiers of four divisions, 100 points
 * (LP) a division. Wins against stronger bots pay more and their losses cost less; once a player
 * outranks a bot, beating it is worth little.
 */
export const TIERS = ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'] as const
export type Tier = typeof TIERS[number]
export const RANK_KEY = 'siegeline.rank'
const DIVISION_LP = 100
const TOP = TIERS.length * 4 * DIVISION_LP - 1

/** The tier each bot level is a fair match for. */
const BOT_TIER: Record<Difficulty, number> = { recruit: 0, scout: 1, captain: 2.5, marshal: 4, warlord: 5 }

export interface RankState { points: number; games: number }
export interface Rank { tier: Tier; tierIndex: number; division: 'IV' | 'III' | 'II' | 'I'; lp: number; label: string }

export function rankFor(points: number): Rank {
  const clamped = Math.max(0, Math.min(TOP, Math.floor(points)))
  const tierIndex = Math.floor(clamped / (4 * DIVISION_LP))
  const step = Math.floor((clamped % (4 * DIVISION_LP)) / DIVISION_LP)
  const division = (['IV', 'III', 'II', 'I'] as const)[step]
  const tier = TIERS[tierIndex]
  return { tier, tierIndex, division, lp: clamped % DIVISION_LP, label: `${tier} ${division}` }
}

/** LP won or lost for one finished match, before clamping at zero. */
export function lpChange(points: number, entry: Pick<MatchEntry, 'result' | 'mode' | 'difficulty'>): number {
  if (entry.result === 'draw') return 0
  const tier = rankFor(points).tierIndex
  const fair = entry.mode === 'online' ? tier : BOT_TIER[entry.difficulty ?? 'captain']
  // Positive when the opponent outranks the player.
  const gap = fair - tier
  const win = Math.round(Math.max(3, Math.min(32, 20 + gap * 6)))
  const loss = Math.round(Math.max(8, Math.min(30, 17 - gap * 5)))
  return entry.result === 'victory' ? win : -loss
}

export function readRank(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): RankState {
  try {
    const parsed = JSON.parse(storage?.getItem(RANK_KEY) ?? 'null') as Partial<RankState> | null
    if (parsed && Number.isFinite(parsed.points) && Number.isFinite(parsed.games)) return { points: Math.max(0, Math.min(TOP, parsed.points!)), games: Math.max(0, parsed.games!) }
  } catch { /* fall through */ }
  return { points: 0, games: 0 }
}

export interface RankResult { before: Rank; after: Rank; change: number; promoted: boolean; demoted: boolean; state: RankState }

export function applyRankResult(entry: Pick<MatchEntry, 'result' | 'mode' | 'difficulty'>, storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage): RankResult {
  const current = readRank(storage)
  const change = lpChange(current.points, entry)
  const points = Math.max(0, Math.min(TOP, current.points + change))
  const state = { points, games: current.games + 1 }
  try { storage?.setItem(RANK_KEY, JSON.stringify(state)) } catch { /* Storage full or unavailable. */ }
  const before = rankFor(current.points)
  const after = rankFor(points)
  const order = (rank: Rank) => rank.tierIndex * 4 + ['IV', 'III', 'II', 'I'].indexOf(rank.division)
  return { before, after, change: points - current.points, promoted: order(after) > order(before), demoted: order(after) < order(before), state }
}

const TIER_COLORS: Record<Tier, [string, string]> = {
  Iron: ['#8a8580', '#4a4643'], Bronze: ['#d08a52', '#6b3d1f'], Silver: ['#d6dde3', '#6c7884'],
  Gold: ['#ffd36a', '#8a5a14'], Platinum: ['#8ff0d6', '#226a5c'], Diamond: ['#b4c8ff', '#3b4fa0'],
}

/** A small faceted emblem in the tier's colours. */
export function rankEmblem(rank: Rank, size = 28) {
  const [light, dark] = TIER_COLORS[rank.tier]
  const pips = 4 - ['IV', 'III', 'II', 'I'].indexOf(rank.division)
  return `<svg class="rank-emblem" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true">
    <path d="M24 3l17 10v22L24 45 7 35V13z" fill="${dark}" stroke="${light}" stroke-width="2.4"/>
    <path d="M24 10l11 6.5v15L24 38l-11-6.5v-15z" fill="${light}" opacity=".9"/>
    <path d="M24 10v28M13 16.5l22 15M35 16.5l-22 15" stroke="${dark}" stroke-width="1.2" opacity=".45"/>
    ${Array.from({ length: pips }, (_, index) => `<circle cx="${24 + (index - (pips - 1) / 2) * 5}" cy="43.5" r="1.6" fill="${light}"/>`).join('')}
  </svg>`
}
