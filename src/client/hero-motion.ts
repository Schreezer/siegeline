import { HERO } from '../game/heroes.js'
import type { Hero, HeroPoint } from '../game/types.js'

function advance(position: HeroPoint, goal: HeroPoint, distance: number) {
  const dx = goal.x - position.x
  const dz = goal.z - position.z
  const gap = Math.hypot(dx, dz)
  if (gap <= distance) { position.x = goal.x; position.z = goal.z }
  else {
    position.x += dx * distance / gap
    position.z += dz * distance / gap
  }
}

export function createHeroMotion(initial: Hero) {
  let remote = initial
  const pose = { x: initial.x, z: initial.z }
  let pending: { destination: HeroPoint; sequence: number; at: number } | null = null
  let receivedAt = performance.now()
  return {
    pose,
    queue(destination: HeroPoint, sequence: number) {
      if (sequence > remote.moveSequence) pending = { destination, sequence, at: performance.now() }
    },
    sync(hero: Hero) {
      receivedAt = performance.now()
      if (hero.hp > 0 && remote.hp <= 0) {
        pose.x = hero.x
        pose.z = hero.z
        pending = null
      }
      if (hero.hp <= 0 || (pending && hero.moveSequence >= pending.sequence)) pending = null
      remote = hero
    },
    update(delta: number, time: number, local: boolean, live: boolean) {
      const from = { ...pose }
      if (local && remote.hp > 0 && live) {
        if (pending && time - pending.at > 1400) pending = null
        const target = pending?.destination ?? remote.destination
        const speed = HERO[remote.kind].speed
        advance(pose, target, speed * delta)
        if (!pending) {
          const reference = { x: remote.x, z: remote.z }
          advance(reference, remote.destination, speed * Math.max(0, Math.min(.15, (time - receivedAt) / 1000 + .075)))
          const error = Math.hypot(reference.x - pose.x, reference.z - pose.z)
          if (error > 2.8) advance(pose, reference, error)
          else if (error > .15) advance(pose, reference, error * (1 - Math.exp(-delta * 8)))
        }
      } else {
        const gap = Math.hypot(remote.x - pose.x, remote.z - pose.z)
        if (gap > 0) advance(pose, remote, gap * (1 - Math.exp(-delta * 13)))
      }
      return { x: pose.x - from.x, z: pose.z - from.z }
    },
  }
}
