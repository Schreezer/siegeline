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
  /** Turning points for the chart: turrets, hero kills and Warden claims. `good` is good for the viewer. */
  moments: Moment[]
}
export interface Moment { second: number; kind: 'turret' | 'hero' | 'warden'; good: boolean; label: string }

const SAMPLE_SECONDS = 5

export const freshMatchRecord = (): MatchRecord => ({ samples: [], heroKills: [0, 0], lastEventId: 0, peakArmy: [0, 0], rivalTurrets: ['unknown', 'unknown', 'unknown'], moments: [] })

export function recordView(record: MatchRecord, view: Pick<MatchView, 'tick' | 'side' | 'keeps' | 'events' | 'units'> & Partial<Pick<MatchView, 'turrets'>>) {
  for (const event of view.events) {
    if (event.id <= record.lastEventId) continue
    record.lastEventId = event.id
    if (event.kind === 'heroDown' && event.side !== undefined) record.heroKills[otherSide(event.side)]++
    if (event.side === undefined) continue
    const second = Math.floor(event.tick / TICK_RATE)
    const ours = event.side === view.side
    if (event.kind === 'turretDown') record.moments.push({ second, kind: 'turret', good: !ours, label: ours ? `Your ${event.text.replace(/ turret falls$/, '')} turret fell` : `Enemy ${event.text.replace(/ turret falls$/, '')} turret destroyed` })
    else if (event.kind === 'heroDown') record.moments.push({ second, kind: 'hero', good: !ours, label: ours ? 'Your hero fell' : 'Enemy hero slain' })
    else if (event.kind === 'warden') record.moments.push({ second, kind: 'warden', good: ours, label: ours ? "You claimed the Warden's Blessing" : "Rival claimed the Warden's Blessing" })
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
    const gearRanks = (side: Side) => Object.values(view.heroes?.[side]?.gear ?? {}).reduce((sum, rank) => sum + (rank ?? 0), 0)
    add('Gear ranks bought', gearRanks(you), gearRanks(rival))
    if (view.warden) add('Wardens claimed', view.warden.claims[you], view.warden.claims[rival])
  }
  const keepTier = (side: Side) => view.players[side].keep ?? 1
  add('Keep tier', keepTier(you), keepTier(rival), n => ['I', 'II', 'III', 'IV'][n - 1] ?? String(n))
  return rows
}

/** An SVG line chart of both Keeps' health; unseen stretches of the rival line are dashed. */
export function keepChart(samples: readonly KeepSample[], width = 420, height = 120, moments: readonly Moment[] = []): string {
  if (samples.length < 2) return ''
  const end = Math.max(60, samples.at(-1)!.second)
  const top = moments.length ? 18 : 0
  const x = (second: number) => (second / end * (width - 8) + 4).toFixed(1)
  const y = (percent: number) => (height - 6 - percent / 100 * (height - 12 - top)).toFixed(1)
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
  // A tick every 1, 2 or 5 minutes, whichever gives a readable handful.
  const step = end > 900 ? 300 : end > 360 ? 120 : 60
  const minutes = Array.from({ length: Math.floor((end - 1) / step) }, (_, index) => (index + 1) * step)
  return `<svg viewBox="0 0 ${width} ${height}" class="keep-chart" role="img" aria-label="Keep health over the match">
    <rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="#0d0b0a88"/>
    ${[25, 50, 75].map(level => `<line x1="4" x2="${width - 4}" y1="${y(level)}" y2="${y(level)}" stroke="#ffffff12"/>`).join('')}
    ${[100, 50].map(level => `<text x="7" y="${(Number(y(level)) + 10).toFixed(1)}" fill="#ffffff70" font-size="10">${level}%</text>`).join('')}
    ${minutes.map(second => `<line x1="${x(second)}" x2="${x(second)}" y1="6" y2="${height - 6}" stroke="#ffffff10"/><text x="${x(second)}" y="${height - 9}" fill="#ffffff70" font-size="10" text-anchor="middle">${second / 60}:00</text>`).join('')}
    <path d="${enemyAll}" fill="none" stroke="var(--ember)" stroke-width="1.5" stroke-dasharray="3 4" opacity=".55"/>
    <path d="${enemyKnown}" fill="none" stroke="var(--ember)" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="${ownPath}" fill="none" stroke="var(--mint)" stroke-width="2.4" stroke-linejoin="round"/>
    ${moments.filter(moment => moment.second <= end).map(moment => momentMark(moment, Number(x(moment.second)))).join('')}
  </svg>`
}

function momentMark(moment: Moment, cx: number) {
  const color = moment.good ? 'var(--mint)' : 'var(--ember)'
  const shape = moment.kind === 'turret'
    ? `<rect x="${(cx - 4).toFixed(1)}" y="6" width="8" height="8" rx="1.5"/>`
    : moment.kind === 'warden'
      ? `<path d="M${cx.toFixed(1)} 4.5l5 5.5-5 5.5-5-5.5z"/>`
      : `<circle cx="${cx.toFixed(1)}" cy="10" r="4"/>`
  const minutes = `${Math.floor(moment.second / 60)}:${String(moment.second % 60).padStart(2, '0')}`
  return `<g class="chart-moment" fill="${moment.kind === 'warden' ? (moment.good ? '#b99aff' : '#ff9a7c') : color}" stroke="#0d0b0a" stroke-width="1"><title>${minutes} · ${moment.label}</title>${shape}</g>`
}
