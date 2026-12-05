// Render-side snapshot interpolation. The sim publishes at 10 Hz; the arena
// trails the newest snapshot by roughly one tick and slides linearly between
// the last two known positions instead of easing toward each new target.
// Keep the render clock just inside the newest snapshot interval. A delay longer
// than one tick would skip the tail of each interval and reintroduce a 10 Hz pulse.
export const SNAPSHOT_DELAY = 90
const TELEPORT = 3.5
const STALE = 700
const MOVE_EPSILON = .012

export interface Track {
  fromX: number
  fromZ: number
  toX: number
  toZ: number
  fromAt: number
  toAt: number
  lastX: number
  lastZ: number
  movedAt: number
  seeded: boolean
}

export function createTrack(x = 0, z = 0, at = 0): Track {
  return {
    fromX: x, fromZ: z, toX: x, toZ: z,
    fromAt: at, toAt: at, lastX: x, lastZ: z, movedAt: at, seeded: true,
  }
}

export function trackPush(track: Track, x: number, z: number, now: number) {
  const jump = Math.hypot(x - track.lastX, z - track.lastZ)
  if (!track.seeded || jump > TELEPORT || now - track.toAt > STALE) {
    track.fromX = track.toX = track.lastX = x
    track.fromZ = track.toZ = track.lastZ = z
    track.fromAt = track.toAt = now
    track.movedAt = 0
    track.seeded = true
    return { moved: false, snapped: true }
  }
  const moved = jump > MOVE_EPSILON
  track.fromX = track.toX
  track.fromZ = track.toZ
  track.fromAt = track.toAt
  track.toX = x
  track.toZ = z
  track.toAt = now
  track.lastX = x
  track.lastZ = z
  if (moved) track.movedAt = now
  return { moved, snapped: false }
}

export interface Sample { x: number; z: number; t: number }

export function trackSample(track: Track, now: number, out: Sample, delay = SNAPSHOT_DELAY) {
  const span = track.toAt - track.fromAt
  if (span <= 0) {
    out.x = track.toX
    out.z = track.toZ
    out.t = 1
    return out
  }
  const t = Math.max(0, Math.min(1.12, (now - delay - track.fromAt) / span))
  out.x = track.fromX + (track.toX - track.fromX) * t
  out.z = track.fromZ + (track.toZ - track.fromZ) * t
  out.t = t
  return out
}

// A short grace window keeps the walk clip engaged between snapshots so the
// idle/walk cross-fade cannot flip on every tick.
export function trackMoving(track: Track, now: number) {
  return now - track.movedAt < 260
}

export function turnToward(current: number, target: number, dt: number, timeConstant = .085) {
  let diff = (target - current + Math.PI) % (Math.PI * 2)
  if (diff < 0) diff += Math.PI * 2
  diff -= Math.PI
  return current + diff * (1 - Math.exp(-dt / timeConstant))
}

// Unit art is authored facing +X, so rotate the +X axis onto the movement vector.
export function unitHeading(dx: number, dz: number) {
  return Math.atan2(-dz, dx)
}
