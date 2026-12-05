import type { GameState, HeroPoint, HeroZone, Side } from './types.js'

export interface VisionSource extends HeroPoint { radius: number }
export interface Vision { sources: VisionSource[] }
type Field = Pick<GameState, 'units' | 'keeps' | 'turrets' | 'heroes'> & { heroZones?: HeroZone[] }

export function visionFor(state: Field, side: Side): Vision {
  const sources: VisionSource[] = [{ x: state.keeps[side].x, z: 0, radius: 25 }]
  for (const turret of state.turrets[side]) {
    if (turret.hp > 0) sources.push({ x: turret.x, z: 0, radius: 23 })
  }
  for (const unit of state.units) {
    if (unit.side === side && unit.hp > 0) sources.push({ x: unit.x, z: unit.z, radius: 17 })
  }
  const hero = state.heroes?.[side]
  if (hero && hero.hp > 0) sources.push({ x: hero.x, z: hero.z, radius: 19 })
  for (const zone of state.heroZones ?? []) {
    if (zone.side === side && zone.vision && zone.vision > 0) {
      sources.push({ x: zone.x, z: zone.z, radius: zone.vision })
    }
  }
  return { sources }
}

export function inVision(vision: Vision, x: number, z = 0) {
  return vision.sources.some(source => (x - source.x) ** 2 + (z - source.z) ** 2 <= source.radius ** 2)
}

// A unit leaving vision is only confirmed dead when its last position was
// comfortably inside a vision circle, not merely touching the edge.
export const VISION_DEATH_MARGIN = 1.5
export function wellInsideVision(vision: Vision, x: number, z = 0, margin = VISION_DEATH_MARGIN) {
  return vision.sources.some(source => source.radius > margin
    && (x - source.x) ** 2 + (z - source.z) ** 2 <= (source.radius - margin) ** 2)
}

export function visibleEnemies(state: Field, side: Side, vision = visionFor(state, side)) {
  return state.units.filter(unit => unit.side !== side && unit.hp > 0 && inVision(vision, unit.x, unit.z))
}
