import { HERO, HERO_HASTE_MULTIPLIER, heroScale } from '../game/heroes.js'
import type { HeroView } from '../game/protocol.js'
import type { HeroPoint } from '../game/types.js'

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

export function createHeroMotion(initial: HeroView) {
  let remote = initial
  let remoteTick = 0
  const pose = { x: initial.x, z: initial.z }
  let pending: { destination: HeroPoint; sequence: number; at: number } | null = null
  let receivedAt = performance.now()
  return {
    pose,
    queue(destination: HeroPoint, sequence: number) {
      if (sequence > remote.moveSequence) pending = { destination, sequence, at: performance.now() }
    },
    sync(hero: HeroView, tick = remoteTick) {
      receivedAt = performance.now()
      remoteTick = tick
      if ((hero.hp > 0 && remote.hp <= 0) || Math.hypot(hero.x - remote.x, hero.z - remote.z) > 3) {
        pose.x = hero.x
        pose.z = hero.z
        pending = null
      }
      if (hero.hp <= 0 || hero.recalling || hero.stunned || (pending && hero.moveSequence >= pending.sequence)) pending = null
      remote = hero
    },
    update(delta: number, time: number, local: boolean, live: boolean) {
      const from = { ...pose }
      if (local && remote.hp > 0 && !remote.stunned && live) {
        if (pending && time - pending.at > 1400) pending = null
        const target = pending?.destination ?? remote.destination
        const haste = remote.hasteUntil !== undefined && remote.hasteUntil > remoteTick ? HERO_HASTE_MULTIPLIER : 1
        const slow = remote.slowUntil !== undefined && remote.slowUntil > remoteTick ? (remote.slowFactor ?? 1) : 1
        const speed = HERO[remote.kind].speed * heroScale(remote).speed * haste * slow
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
