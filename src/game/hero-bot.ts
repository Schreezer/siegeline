import { KEEP_X, direction } from './catalog.js'
import { HERO, heroScale, heroSkillUnlocked, type HeroSkillSpec } from './heroes.js'
import { applyCommand } from './sim.js'
import type { GameState, Hero, HeroPoint, HeroSkill, Keep, Side, Turret, Unit } from './types.js'

interface Sightings {
  units: Unit[]
  turrets: Turret[]
  keep?: Keep
  hero?: Pick<Hero, 'x' | 'z' | 'hp' | 'maxHp' | 'kind'>
}

const SKILLS = [0, 1, 2, 3] as const
const distance = (a: HeroPoint, b: HeroPoint) => Math.hypot(a.x - b.x, a.z - b.z)

export function driveHero(state: GameState, side: Side, field: Sightings, adaptation: number) {
  const hero = state.heroes?.[side]
  if (!hero || hero.hp <= 0) return
  const dir = direction(side)
  const allies = state.units.filter(unit => unit.side === side && unit.hp > 0)
  const line = allies
    .map(unit => unit.x * dir)
    .sort((a, b) => b - a)
  const front = line[Math.min(2, line.length - 1)] ?? -27
  const targets = [...field.units, ...(field.hero ? [field.hero] : [])]
  const opponents = targets.filter(target => distance(hero, target) < 11)
  const support = allies.filter(unit => distance(hero, unit) < 10)
  const turret = field.turrets.find(item => item.hp > 0)
  const threatened = opponents.length >= support.length + 2
    || Boolean(turret && Math.abs(hero.x - turret.x) < 11 && support.length < 2)
  const retreat = hero.hp / hero.maxHp < (adaptation > .6 ? .42 : .22) && threatened
  const progress = hero.x * dir
  const offset = hero.kind === 'vanguard' ? 1 : -4
  let goal = Math.min(front + offset, line.length < 2 ? -5 : KEEP_X - 1)
  if (turret && support.length < 2 && turret.x * dir - progress > -2) goal = Math.min(goal, turret.x * dir - 11.5)
  if (retreat) goal = Math.max(-60, progress - 12)
  const destination = { x: goal * dir, z: hero.kind === 'vanguard' ? .5 : 3 }
  if (distance(destination, hero.destination) > 1.3) {
    applyCommand(state, side, { type: 'hero-move', ...destination, sequence: hero.moveSequence + 1 })
  }

  const skillTarget = (skill: HeroSkill): HeroPoint | undefined => {
    const spec: HeroSkillSpec = HERO[hero.kind].skills[skill]
    const radius = spec.radius ?? 3.4
    const inRange = (position: HeroPoint) => distance(hero, position) <= spec.range + .01
    if (spec.heal || spec.turretRepair) {
      const injured = [hero, ...allies].filter(unit => unit.maxHp - unit.hp >= 20)
      const repairs = spec.turretRepair ? state.turrets[side]
        .filter(item => item.hp > 0 && item.maxHp - item.hp >= 45)
        .map(item => ({ ...item, z: 0 })) : []
      let recovery = 32
      let best: HeroPoint | undefined
      const scale = heroScale(hero).skill
      const healAmount = (spec.heal ?? 0) * scale
      const repairAmount = (spec.turretRepair ?? 0) * scale
      for (const candidate of [...injured, ...repairs].filter(inRange)) {
        const heal = injured.reduce((sum, unit) => sum + (distance(candidate, unit) <= radius
          ? Math.min(healAmount, unit.maxHp - unit.hp) : 0), 0)
        const repair = repairs.reduce((sum, item) => sum + (distance(candidate, item) <= radius
          ? Math.min(repairAmount, item.maxHp - item.hp) : 0), 0)
        if (heal + repair > recovery) {
          recovery = heal + repair
          best = candidate
        }
      }
      return best ? { x: best.x, z: best.z } : undefined
    }
    if (spec.range === 0) return opponents.length >= (skill === 3 ? 3 : 2) ? { x: hero.x, z: hero.z } : undefined
    const structures = spec.structureDamage && support.length > 1
      ? [...field.turrets.filter(item => item.hp > 0), ...(field.keep && field.keep.hp > 0 ? [field.keep] : [])].map(item => ({ x: item.x, z: 0 }))
      : []
    const candidates: HeroPoint[] = [...targets, ...structures].filter(inRange)
    let best = skill === 3 ? 1.9 : .62
    let point: HeroPoint | undefined
    for (const candidate of candidates) {
      let score = targets.reduce((sum, target) => sum + (distance(target, candidate) <= radius ? (target === field.hero ? 1.7 : 1) : 0), 0)
      if (structures.some(structure => distance(structure, candidate) <= radius)) score += (spec.structureDamage ?? 0) / 70
      if (score > best) {
        best = score
        point = candidate
      }
    }
    return point ? { x: point.x, z: point.z } : undefined
  }
  for (const skill of SKILLS) {
    const spec = HERO[hero.kind].skills[skill]
    if (!heroSkillUnlocked(hero, skill)) continue
    if (retreat && !(spec.heal !== undefined || spec.turretRepair !== undefined)) continue
    if (hero.cooldowns[skill] > state.tick) continue
    const point = skillTarget(skill)
    if (point && applyCommand(state, side, { type: 'hero-skill', x: point.x, z: point.z, skill }).ok) break
  }
}
