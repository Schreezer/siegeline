import { ABILITY, UNIT, TICK_RATE } from '../game/catalog.js'
import { COUNTER_UNITS } from '../game/counters.js'
import { HERO, HERO_GEAR_MAX_RANK, HERO_GEAR_SPEC, HERO_ULT_UNLOCK_LEVEL, skillCooldown, skillRankPower } from '../game/heroes.js'
import type { Ability, HeroGear, HeroKind, HeroSkill, UnitKind } from '../game/types.js'
import { gearSummary } from './hero-hud.js'
import { registerTip } from './tooltip.js'

/** No hover and a coarse pointer: a phone or tablet, where keyboard hints mean nothing. */
const touchOnly = () => typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches

const KEYS = 'QWER'
const list = (kinds: readonly UnitKind[]) => kinds.map(kind => UNIT[kind].name).join(', ')

/** Rich hover cards for hero skills, unit cards and command abilities. */
export function registerGameTips() {
  registerTip('.hero-skills button[data-skill]', element => {
    const kind = element.closest<HTMLElement>('.hero-hud')?.dataset.kind as HeroKind | undefined
    const index = Number(element.dataset.skill)
    if (!kind || !(index in HERO[kind].skills)) return null
    const skill = HERO[kind].skills[index as 0 | 1 | 2 | 3]
    const rank = element.querySelectorAll('.skill-pips b.on').length
    const maxRank = index === 3 ? 3 : 4
    // A stand-in hero at the given rank, so the numbers come from the sim's own rules.
    const at = (value: number) => ({ kind, level: index === 3 ? [0, 4, 7, 10][value] ?? 10 : 1, ranks: [value, value, value] as [number, number, number] })
    const cooldown = (value: number) => +skillCooldown(at(value), index as HeroSkill).toFixed(1)
    const power = (value: number) => Math.round((skillRankPower(at(value), index as HeroSkill) - 1) * 100)
    const stats: [string, string][] = [['Cooldown', `${cooldown(Math.max(1, rank))}s`]]
    if (rank) stats.push(['Rank', `${rank}/${maxRank}${power(rank) ? ` · +${power(rank)}%` : ''}`])
    if (rank && rank < maxRank) stats.push(['Next', index === 3 ? `at level ${rank === 1 ? 7 : 10}` : `+${power(rank + 1)}% · ${cooldown(rank + 1)}s`])
    if (skill.range) stats.push(['Range', String(skill.range)])
    if (index === 3) stats.push(['Unlocks', `Level ${HERO_ULT_UNLOCK_LEVEL}`])
    return { title: skill.name, meta: index === 3 ? `${KEYS[index]} · Ultimate` : touchOnly() ? `${KEYS[index]} · tap + to rank up` : `${KEYS[index]} · Shift+${KEYS[index]} ranks up`, stats, body: skill.description.replace(/^Ultimate: /, ''), status: element.dataset.reason || undefined }
  })
  registerTip('.hero-gear button[data-gear]', element => {
    const gear = element.dataset.gear as HeroGear
    const spec = HERO_GEAR_SPEC[gear]
    if (!spec) return null
    const rank = element.querySelectorAll('.gear-pips b.on').length
    const stats: [string, string][] = []
    if (rank) stats.push(['Now', gearSummary(gear, rank)])
    if (rank < HERO_GEAR_MAX_RANK) stats.push([`Rank ${rank + 1}`, `${gearSummary(gear, rank + 1)} · ${spec.costs[rank]}g`])
    return {
      title: spec.name,
      meta: `Gear · rank ${rank} of ${HERO_GEAR_MAX_RANK}`,
      stats,
      body: 'Bought at your gate, or while your hero is down. It costs the same gold as your army.',
      status: element.dataset.reason || undefined,
    }
  })
  registerTip('.slc-unit[data-unit], .slc-unitbadge', element => {
    const kind = element.closest<HTMLElement>('.slc-unit')?.dataset.unit as UnitKind | undefined
    if (!kind || !UNIT[kind]) return null
    const unit = UNIT[kind]
    const counteredBy = COUNTER_UNITS[kind]
    const counters = (Object.keys(COUNTER_UNITS) as UnitKind[]).filter(other => COUNTER_UNITS[other].includes(kind))
    return {
      title: unit.name,
      meta: `${unit.slots} slot${unit.slots === 1 ? '' : 's'} · ${unit.cost}g`,
      stats: [
        ['Health', String(unit.hp)],
        ['Damage', `${unit.damage} / ${(unit.interval / TICK_RATE).toFixed(1)}s`],
        ['Range', String(unit.range)],
        ['Speed', String(unit.speed)],
      ],
      body: `${unit.role}.${counters.length ? ` Strong against ${list(counters)}.` : ''} Weak to ${list(counteredBy)}.`,
      status: element.closest<HTMLElement>('.slc-unit')?.querySelector('.slc-unitnote')?.textContent || undefined,
    }
  })
  registerTip('.slc-ability[data-ability]', element => {
    const kind = element.dataset.ability as Ability
    const ability = ABILITY[kind]
    if (!ability) return null
    return { title: ability.name, meta: `${Math.round(ability.cooldown / TICK_RATE)}s cooldown`, body: `${ability.role}.`, status: element.dataset.reason || undefined }
  })
}
