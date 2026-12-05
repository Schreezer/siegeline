import { KEEP_X, direction } from './catalog.js'
import { HERO, HERO_DEPTH, heroScale, heroSkillUnlocked, isHeroStunned, pointInLine, type HeroSkillSpec } from './heroes.js'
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
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const clampPoint = (point: HeroPoint): HeroPoint => ({
  x: clamp(point.x, -KEEP_X, KEEP_X),
  z: clamp(point.z, -HERO_DEPTH, HERO_DEPTH),
})

export function driveHero(state: GameState, side: Side, field: Sightings, adaptation: number) {
  const hero = state.heroes?.[side]
  if (!hero || hero.hp <= 0 || isHeroStunned(hero, state.tick)) return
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
  const hpRatio = hero.hp / hero.maxHp
  const retreat = hpRatio < (adaptation > .6 ? .46 : .26) && (threatened || opponents.length >= 3)
  const progress = hero.x * dir
  const offset = hero.kind === 'vanguard' ? -1.5 : -4
  let goal = Math.min(front + offset, line.length < 2 ? -5 : KEEP_X - 1)
  if (turret && support.length < 2 && turret.x * dir - progress > -2) goal = Math.min(goal, turret.x * dir - 11.5)
  if (retreat) goal = Math.max(-60, progress - 12)
  const destination = clampPoint({ x: goal * dir, z: hero.kind === 'vanguard' ? .5 : 3 })
  const selfRooted = Boolean(hero.pendingCast && HERO[hero.kind].skills[hero.pendingCast.skill].selfRoot)
  if (!selfRooted && distance(destination, hero.destination) > 1.3) {
    applyCommand(state, side, { type: 'hero-move', ...destination, sequence: hero.moveSequence + 1 })
  }
  if (hero.pendingCast) return

  const skillTarget = (skill: HeroSkill): HeroPoint | undefined => {
    const spec: HeroSkillSpec = HERO[hero.kind].skills[skill]
    const radius = spec.radius ?? 3.4
    const inRange = (position: HeroPoint) => distance(hero, position) <= spec.range + .01

    if (spec.range === 0) {
      if (spec.shield || spec.heal) {
        const hurtSelf = hpRatio < .8 && opponents.length > 0
        const injuredAllies = allies
          .filter(unit => distance(hero, unit) <= radius + .01)
          .reduce((sum, unit) => sum + Math.max(0, unit.maxHp - unit.hp), 0)
        return retreat || hurtSelf || injuredAllies >= 30 ? { x: hero.x, z: hero.z } : undefined
      }
      if (retreat) return undefined
      const nearby = targets.filter(target => distance(hero, target) <= radius + .01)
      const heroNear = Boolean(field.hero && distance(hero, field.hero) <= radius + .01)
      return nearby.length >= (skill === 3 ? 2 : 2) || (heroNear && opponents.length >= 1)
        ? { x: hero.x, z: hero.z } : undefined
    }

    if (spec.dash) {
      if (retreat) {
        return opponents.length > 0
          ? clampPoint({ x: hero.x - dir * spec.range, z: hero.z })
          : undefined
      }
      if (hpRatio < .72) return undefined
      if (spec.unitDamage || spec.heroDamage || spec.stun) {
        if (support.length < 2) return undefined
        const safe = (position: HeroPoint) => !turret || support.length >= 3 || Math.abs(position.x - turret.x) > 11.5
        const candidates = targets.filter(target => inRange(target) && safe(target))
        let best = 1.6
        let point: HeroPoint | undefined
        for (const candidate of candidates) {
          const score = targets.reduce((sum, target) => sum + (distance(target, candidate) <= radius ? (target === field.hero ? 1.8 : 1) : 0), 0)
          if (score > best) {
            best = score
            point = candidate
          }
        }
        return point ? clampPoint({ x: point.x, z: point.z }) : undefined
      }
      if (spec.empower) {
        const target = targets
          .filter(item => distance(hero, item) <= HERO[hero.kind].attack.range + 2)
          .sort((a, b) => distance(hero, a) - distance(hero, b))[0]
        if (!target) return undefined
        const safe = !turret || support.length >= 2 || Math.abs(hero.x - turret.x) > 11.5
        if (!safe) return undefined
        const sideStep = hero.z >= 0 ? -1.8 : 1.8
        return clampPoint({ x: hero.x + (distance(hero, target) > HERO[hero.kind].attack.range ? dir * 2.5 : -dir * 1.5), z: hero.z + sideStep })
      }
      return undefined
    }

    if (spec.heal || spec.turretRepair) {
      const injured = allies.filter(unit => unit.maxHp - unit.hp >= 20)
      const repairs = spec.turretRepair ? state.turrets[side]
        .filter(item => item.hp > 0 && item.maxHp - item.hp >= 45)
        .map(item => ({ x: item.x, z: 0, missing: item.maxHp - item.hp })) : []
      let recovery = 32
      let best: HeroPoint | undefined
      const scale = heroScale(hero).skill
      const healAmount = (spec.heal ?? 0) * scale
      const repairAmount = (spec.turretRepair ?? 0) * scale
      for (const candidate of [...injured, ...repairs].filter(inRange)) {
        const heal = injured.reduce((sum, unit) => sum + (distance(candidate, unit) <= radius
          ? Math.min(healAmount, unit.maxHp - unit.hp) : 0), 0)
        const repair = repairs.reduce((sum, item) => sum + (distance(candidate, item) <= radius
          ? Math.min(repairAmount, item.missing) : 0), 0)
        if (heal + repair > recovery) {
          recovery = heal + repair
          best = candidate
        }
      }
      if (best) return clampPoint({ x: best.x, z: best.z })
      if (spec.shield && (retreat || (hpRatio < .75 && opponents.length > 0))) return { x: hero.x, z: hero.z }
      return undefined
    }

    if (retreat) return undefined

    if (spec.shape === 'line') {
      const length = spec.length ?? spec.range
      const width = spec.width ?? 1.4
      const candidates = targets.filter(target => distance(hero, target) <= length + .01)
      let best = .62
      let point: HeroPoint | undefined
      for (const candidate of candidates) {
        const score = targets.reduce((sum, target) => sum + (pointInLine(hero, candidate, side, length, width, target).hit ? (target === field.hero ? 1.7 : 1) : 0), 0)
        if (score > best) {
          best = score
          point = candidate
        }
      }
      return point ? clampPoint({ x: point.x, z: point.z }) : undefined
    }

    if (spec.zone?.sentry) {
      const near = targets.filter(target => distance(hero, target) <= spec.range + radius * .65)
      if (!near.length) return undefined
      const anchor = near.sort((a, b) => distance(hero, a) - distance(hero, b))[0]
      const gap = distance(hero, anchor)
      const ratio = gap > spec.range && gap > .01 ? spec.range / gap : .65
      const place = clampPoint({ x: hero.x + (anchor.x - hero.x) * ratio, z: hero.z + (anchor.z - hero.z) * ratio })
      const duplicate = state.heroZones.some(zone => zone.side === side && zone.sentry && distance(zone, place) < 4)
      return duplicate ? undefined : place
    }

    const structures = spec.structureDamage && support.length > 1
      ? [...field.turrets.filter(item => item.hp > 0), ...(field.keep && field.keep.hp > 0 ? [field.keep] : [])].map(item => ({ x: item.x, z: 0 }))
      : []
    const candidates: HeroPoint[] = [...targets, ...structures].filter(inRange)
    let best = skill === 3 ? 1.9 : spec.zone ? 1.2 : .62
    let point: HeroPoint | undefined
    for (const candidate of candidates) {
      const heroWeight = spec.zone?.rootOnEnter ? 2 : 1.7
      let score = targets.reduce((sum, target) => sum + (distance(target, candidate) <= radius ? (target === field.hero ? heroWeight : 1) : 0), 0)
      if (structures.some(structure => distance(structure, candidate) <= radius)) score += (spec.structureDamage ?? 0) / 70
      if (score > best) {
        best = score
        point = candidate
      }
    }
    return point ? clampPoint({ x: point.x, z: point.z }) : undefined
  }

  for (const skill of SKILLS) {
    const spec = HERO[hero.kind].skills[skill]
    if (!heroSkillUnlocked(hero, skill)) continue
    if (retreat && !(spec.heal !== undefined || spec.turretRepair !== undefined || spec.shield !== undefined || spec.dash)) continue
    if (hero.cooldowns[skill] > state.tick) continue
    const point = skillTarget(skill)
    if (point && applyCommand(state, side, { type: 'hero-skill', x: point.x, z: point.z, skill }).ok) break
  }
}
