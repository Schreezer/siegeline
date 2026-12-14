import { TICK_RATE, otherSide } from '../game/catalog.js'
import { keepDamageDealt } from '../game/outcome.js'
import type { MatchView } from '../game/protocol.js'
import type { Side } from '../game/types.js'

/**
 * Records what the post-match screen needs while the match runs: both Keeps' health over time (the
 * rival's only when seen) and the hero kills, which outlive the view's short event list.
 */
export interface KeepSample { second: number; own: number; enemy: number | null }
export interface MatchRecord {
  samples: KeepSample[]
  heroKills: [number, number]
  lastEventId: number
  peakArmy: [number, number]
  /** What the viewer last saw of each rival turret. */
  rivalTurrets: ('up' | 'down' | 'unknown')[]
}

const SAMPLE_SECONDS = 5

export const freshMatchRecord = (): MatchRecord => ({ samples: [], heroKills: [0, 0], lastEventId: 0, peakArmy: [0, 0], rivalTurrets: ['unknown', 'unknown', 'unknown'] })

export function recordView(record: MatchRecord, view: Pick<MatchView, 'tick' | 'side' | 'keeps' | 'events' | 'units'> & Partial<Pick<MatchView, 'turrets'>>) {
  for (const event of view.events) {
    if (event.id <= record.lastEventId) continue
    record.lastEventId = event.id
    if (event.kind === 'heroDown' && event.side !== undefined) record.heroKills[otherSide(event.side)]++
  }
  view.turrets?.[otherSide(view.side)]?.forEach((turret, slot) => {
    if (turret.visible) record.rivalTurrets[slot] = turret.hp > 0 ? 'up' : 'down'
  })
  const own = view.units.filter(unit => unit.side === view.side).length
  record.peakArmy[view.side] = Math.max(record.peakArmy[view.side], own)
  record.peakArmy[otherSide(view.side)] = Math.max(record.peakArmy[otherSide(view.side)], view.units.length - own)
  const second = Math.floor(view.tick / TICK_RATE)
  const last = record.samples.at(-1)
  if (last && second - last.second < SAMPLE_SECONDS) return
  const percent = (side: Side) => Math.max(0, view.keeps[side].hp / view.keeps[side].maxHp * 100)
  const enemySide = otherSide(view.side)
  record.samples.push({ second, own: percent(view.side), enemy: view.keeps[enemySide].visible ? percent(enemySide) : null })
}

export interface StatRow { label: string; you: string; rival: string; better: 'you' | 'rival' | 'even' }

export function resultRows(view: Pick<MatchView, 'side' | 'players' | 'keeps' | 'heroes'> & Partial<Pick<MatchView, 'warden'>>, record: MatchRecord): StatRow[] {
  const you = view.side
  const rival = otherSide(you)
  const rows: StatRow[] = []
  const add = (label: string, a: number, b: number, format = (n: number) => Math.round(n).toLocaleString()) =>
    rows.push({ label, you: format(a), rival: format(b), better: a > b ? 'you' : b > a ? 'rival' : 'even' })
  const stats = (side: Side) => view.players[side].stats
  add('Keep damage dealt', keepDamageDealt(view, you), keepDamageDealt(view, rival))
  add('Turrets destroyed', stats(you)?.turretKills ?? 0, stats(rival)?.turretKills ?? 0)
  add('Enemies slain', stats(you)?.kills ?? 0, stats(rival)?.kills ?? 0)
  add('Troops fielded', stats(you)?.spawned ?? 0, stats(rival)?.spawned ?? 0)
  add('Largest army seen', record.peakArmy[you], record.peakArmy[rival])
  if (view.heroes?.[you] || view.heroes?.[rival]) {
    add('Heroes slain', record.heroKills[you], record.heroKills[rival])
    add('Hero level', view.heroes?.[you]?.level ?? 0, view.heroes?.[rival]?.level ?? 0)
    if (view.warden) add('Wardens claimed', view.warden.claims[you], view.warden.claims[rival])
  }
  const keepTier = (side: Side) => view.players[side].keep ?? 1
  add('Keep tier', keepTier(you), keepTier(rival), n => ['I', 'II', 'III', 'IV'][n - 1] ?? String(n))
  return rows
}

/** An SVG line chart of both Keeps' health; unseen stretches of the rival line are dashed. */
export function keepChart(samples: readonly KeepSample[], width = 420, height = 120): string {
  if (samples.length < 2) return ''
  const end = Math.max(60, samples.at(-1)!.second)
  const x = (second: number) => (second / end * (width - 8) + 4).toFixed(1)
  const y = (percent: number) => (height - 6 - percent / 100 * (height - 12)).toFixed(1)
  const ownPath = samples.map((sample, index) => `${index ? 'L' : 'M'}${x(sample.second)},${y(sample.own)}`).join('')
  // The rival line holds its last seen value through the fog.
  let seen: number | null = 100
  const enemyPoints = samples.map(sample => {
    const known = sample.enemy !== null
    if (known) seen = sample.enemy
    return { x: x(sample.second), y: y(seen ?? 100), known }
  })
  const enemyKnown = enemyPoints.map((point, index) => `${index && enemyPoints[index - 1]!.known && point.known ? 'L' : 'M'}${point.x},${point.y}`).join('')
  const enemyAll = enemyPoints.map((point, index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join('')
  const minutes = Array.from({ length: Math.floor(end / 300) }, (_, index) => (index + 1) * 300)
  return `<svg viewBox="0 0 ${width} ${height}" class="keep-chart" role="img" aria-label="Keep health over the match">
    <rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="#0d0b0a88"/>
    ${[25, 50, 75].map(level => `<line x1="4" x2="${width - 4}" y1="${y(level)}" y2="${y(level)}" stroke="#ffffff12"/>`).join('')}
    ${minutes.map(second => `<line x1="${x(second)}" x2="${x(second)}" y1="6" y2="${height - 6}" stroke="#ffffff10"/><text x="${x(second)}" y="${height - 9}" fill="#ffffff50" font-size="9" text-anchor="middle">${second / 60}:00</text>`).join('')}
    <path d="${enemyAll}" fill="none" stroke="var(--ember)" stroke-width="1.5" stroke-dasharray="3 4" opacity=".55"/>
    <path d="${enemyKnown}" fill="none" stroke="var(--ember)" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="${ownPath}" fill="none" stroke="var(--mint)" stroke-width="2.4" stroke-linejoin="round"/>
  </svg>`
}
