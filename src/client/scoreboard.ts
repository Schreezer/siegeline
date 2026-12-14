import { DOCTRINE, TURRET_NAMES, otherSide } from '../game/catalog.js'
import { HERO, HERO_GEAR, HERO_GEAR_SPEC, gearRank, heroBountyGold, heroShutdownGold } from '../game/heroes.js'
import type { HeroView, MatchView } from '../game/protocol.js'
import { gearIcon } from './skill-icons.js'
import type { MatchRecord } from './match-stats.js'

const ROMAN = ['', 'I', 'II', 'III', 'IV']

function gearStrip(hero: HeroView) {
  const owned = HERO_GEAR.filter(gear => gearRank(hero, gear) > 0)
  if (!owned.length) return '<span class="sb-none">None</span>'
  return owned.map(gear => `<span class="sb-gear" title="${HERO_GEAR_SPEC[gear].name} ${ROMAN[gearRank(hero, gear)]}"><i>${gearIcon(gear)}</i>${ROMAN[gearRank(hero, gear)]}</span>`).join('')
}

/**
 * The hold-Tab overview: everything about your side, and only what you have seen of the rival's.
 */
export function scoreboardHtml(view: MatchView, record: MatchRecord, rivalLabel: string, rivalLastSeen: HeroView | null = null) {
  const you = view.side
  const rival = otherSide(you)
  const own = view.own
  const rivalPublic = view.players[rival]
  const unknown = '<span class="sb-unknown" title="Not seen">?</span>'
  const ownTurrets = view.turrets[you].map(turret => turret.hp > 0 ? 'up' : 'down')
  const pips = (states: readonly string[]) => states.map((state, slot) => `<i class="sb-pip sb-${state}" title="${TURRET_NAMES[slot as 0 | 1 | 2]}: ${state === 'unknown' ? 'not seen' : state === 'up' ? 'standing' : 'destroyed'}"></i>`).join('')
  const units = view.units.filter(unit => unit.side === you).length
  const rivalUnits = view.units.length - units
  const ownHero = view.heroes?.[you]
  const rivalNow = view.heroes?.[rival]
  // A rival hero out of sight shows as last seen rather than unknown.
  const rivalHero = rivalNow ?? (rivalLastSeen && rivalLastSeen.side === rival ? rivalLastSeen : null)
  const stale = (html: string) => rivalNow ? html : `${html} <span class="sb-unknown" title="Last seen">·</span>`
  const rows: [string, string, string][] = [
    ['Keep', ROMAN[own.keep] ?? String(own.keep), rivalPublic.keep ? ROMAN[rivalPublic.keep] ?? String(rivalPublic.keep) : unknown],
    ['Doctrine', own.doctrine ? DOCTRINE[own.doctrine].name : '—', rivalPublic.doctrine ? DOCTRINE[rivalPublic.doctrine].name : unknown],
    ['Weapons · Armor', `${own.weapons} · ${own.armor}`, unknown],
    ['Mine', String(own.mine), unknown],
    ['Turrets', pips(ownTurrets), pips(record.rivalTurrets)],
    ['Turrets destroyed', String(own.stats.turretKills), String(ownTurrets.filter(state => state === 'down').length)],
    ['Troops on the field', String(units), `${rivalUnits} seen`],
  ]
  if (view.heroes) {
    rows.push(['Hero', ownHero ? `${HERO[ownHero.kind].name} · Lv ${ownHero.level}` : '—', rivalHero ? stale(`${HERO[rivalHero.kind].name} · Lv ${rivalHero.level}`) : unknown])
    const bounty = (hero: HeroView) => `${heroBountyGold(hero.level) + heroShutdownGold(hero.streak)}g${hero.streak && hero.streak >= 2 ? ` · streak ${hero.streak}` : ''}`
    rows.push(['Bounty', ownHero ? bounty(ownHero) : '—', rivalHero ? stale(bounty(rivalHero)) : unknown])
    rows.push(['Gear', ownHero ? gearStrip(ownHero) : '—', rivalHero ? stale(gearStrip(rivalHero)) : unknown])
    rows.push(['Heroes slain', String(record.heroKills[you]), String(record.heroKills[rival])])
    if (view.warden) rows.push(['Wardens claimed', String(view.warden.claims[you]), String(view.warden.claims[rival])])
  }
  return `<header><span class="sb-you">You</span><strong>Scoreboard</strong><span class="sb-rival">${rivalLabel}</span></header>
    <table>${rows.map(([label, a, b]) => `<tr><td>${a}</td><th>${label}</th><td>${b}</td></tr>`).join('')}</table>
    <p>Hold Tab · the rival's column shows only what your scouts have seen, and · marks a last sighting</p>`
}
