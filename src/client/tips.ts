import { ABILITY, UNIT, TICK_RATE } from '../game/catalog.js'
import { COUNTER_UNITS } from '../game/counters.js'
import { HERO, HERO_GEAR_MAX_RANK, HERO_GEAR_SPEC, HERO_ULT_UNLOCK_LEVEL } from '../game/heroes.js'
import type { Ability, HeroGear, HeroKind, UnitKind } from '../game/types.js'
import { gearSummary } from './hero-hud.js'
import { registerTip } from './tooltip.js'

const KEYS = 'QWER'
const list = (kinds: readonly UnitKind[]) => kinds.map(kind => UNIT[kind].name).join(', ')

/** Rich hover cards for hero skills, unit cards and command abilities. */
export function registerGameTips() {
  registerTip('.hero-skills button[data-skill]', element => {
    const kind = element.closest<HTMLElement>('.hero-hud')?.dataset.kind as HeroKind | undefined
    const index = Number(element.dataset.skill)
    if (!kind || !(index in HERO[kind].skills)) return null
    const skill = HERO[kind].skills[index as 0 | 1 | 2 | 3]
    const stats: [string, string][] = [['Cooldown', `${skill.cooldown}s`]]
    if (skill.range) stats.push(['Range', String(skill.range)])
    if (index === 3) stats.push(['Unlocks', `Level ${HERO_ULT_UNLOCK_LEVEL}`])
    return { title: skill.name, meta: `${KEYS[index]}${index === 3 ? ' · Ultimate' : ''}`, stats, body: skill.description.replace(/^Ultimate: /, ''), status: element.dataset.reason || undefined }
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
