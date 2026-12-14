import * as T from 'three'
import { TICK_RATE } from '../game/catalog.js'
import { HERO, clampDashTarget, lineDirection, type HeroSkillSpec } from '../game/heroes.js'
import type { HeroWindupView, MatchView } from '../game/protocol.js'
import type { GameEvent, HeroKind, HeroPoint, Side } from '../game/types.js'
import { windupProgress, type DashSegment } from './hero-readability.js'

export const HERO_COLORS: Record<HeroKind, number> = {
  vanguard: 0xf4ba71,
  ranger: 0x9ce7a9,
  arcanist: 0xc3a1ff,
  engineer: 0xffaa68,
}
export const ENEMY_EFFECT_COLOR = 0xff6b57
const SHIELD_COLOR = 0x7be8d0
const STUN_COLOR = 0xffd966
const SLOW_COLOR = 0x74caff
const TAUNT_COLOR = 0xff3b3b
const RECALL_COLOR = 0x88e6ff

export interface HeroAimPreview {
  shape: 'circle' | 'line'
  range: number
  radius: number
  length?: number
  width?: number
  dash?: boolean
  color: number
}

export interface HeroMarkerState {
  pose: HeroPoint
  recalling: boolean
  shielded: boolean
  stunned: boolean
  slowed: boolean
  taunting: boolean
}

export function heroAimPreview(kind: HeroKind, skill: HeroSkillSpec): HeroAimPreview {
  return {
    shape: skill.shape ?? 'circle',
    range: skill.range,
    radius: skill.radius ?? (skill.dash ? .9 : .8),
    length: skill.length,
    width: skill.width,
    dash: skill.dash,
    color: HERO_COLORS[kind],
  }
}

interface BurstEffect {
  kind: 'circle' | 'line'
  ring: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  fill: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  start: number
  duration: number
  radius: number
}

interface TrailEffect {
  streak: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  ghosts: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>[]
  start: number
  duration: number
}

interface ZoneEntry {
  disc: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  edge: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  radius: number
  sentry?: {
    group: T.Group
    head: T.Group
    materials: T.Material[]
  }
}

interface WindupEntry {
  discBg: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  discFill: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  discEdge: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  rectBg: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  rectFill: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  rectBorder: T.LineSegments<T.EdgesGeometry, T.LineBasicMaterial>
  active: {
    windup: HeroWindupView
    windupSeconds: number
    color: number
  } | null
}

interface HeroStatusRig {
  recallRing: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  shieldShell: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  shieldWire: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  stunGroup: T.Group
  stunRing: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  stunStars: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>[]
  slowRing: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  slowAura: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  tauntRing: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
  tauntPulse: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>
}

export function createHeroEffects(scene: T.Scene) {
  const outline = new T.RingGeometry(.95, 1, 64).rotateX(-Math.PI / 2)
  const boldOutline = new T.RingGeometry(.84, 1, 40).rotateX(-Math.PI / 2)
  const filled = new T.CircleGeometry(1, 48).rotateX(-Math.PI / 2)
  const rect = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const rectEdges = new T.EdgesGeometry(rect)
  const shieldGeo = new T.IcosahedronGeometry(1.42, 1)
  const starGeo = new T.OctahedronGeometry(.15, 0)
  const slowAuraGeo = new T.CylinderGeometry(.92, 1.08, 2.2, 14, 1, true)
  const sentryBaseGeo = new T.CylinderGeometry(.32, .46, .58, 6)
  const sentryHeadGeo = new T.OctahedronGeometry(.32, 0)
  const sentryBarrelGeo = new T.BoxGeometry(.14, .14, .7)

  const makeMesh = (geometry: T.BufferGeometry, extra: T.MeshBasicMaterialParameters = {}) => new T.Mesh(
    geometry,
    new T.MeshBasicMaterial({
      depthWrite: false,
      transparent: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      ...extra,
    }),
  )

  const range = makeMesh(outline)
  const target = makeMesh(filled)
  const targetEdge = makeMesh(outline)
  const lineTarget = makeMesh(rect)
  const focusRing = makeMesh(boldOutline)
  scene.add(range, target, targetEdge, lineTarget, focusRing)
  range.visible = target.visible = targetEdge.visible = lineTarget.visible = focusRing.visible = false

  function createStatusRig(): HeroStatusRig {
    const recallRing = makeMesh(boldOutline, { color: RECALL_COLOR })
    const shieldShell = new T.Mesh(shieldGeo, new T.MeshBasicMaterial({
      color: SHIELD_COLOR, transparent: true, opacity: .22, depthWrite: false, side: T.DoubleSide,
    }))
    const shieldWire = new T.Mesh(shieldGeo, new T.MeshBasicMaterial({
      color: SHIELD_COLOR, transparent: true, opacity: .45, depthWrite: false, wireframe: true,
    }))
    const stunGroup = new T.Group()
    const stunRing = makeMesh(boldOutline, { color: STUN_COLOR, opacity: .82, side: T.DoubleSide })
    stunRing.scale.setScalar(.62)
    stunGroup.add(stunRing)
    const stunStars: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>[] = []
    for (let i = 0; i < 3; i++) {
      const star = new T.Mesh(starGeo, new T.MeshBasicMaterial({ color: 0xfff0a3, transparent: true, opacity: .95, depthWrite: false }))
      const angle = (i / 3) * Math.PI * 2
      star.position.set(Math.cos(angle) * .62, .08, Math.sin(angle) * .62)
      stunGroup.add(star)
      stunStars.push(star)
    }
    const slowRing = makeMesh(boldOutline, { color: SLOW_COLOR, opacity: .75 })
    const slowAura = new T.Mesh(slowAuraGeo, new T.MeshBasicMaterial({
      color: SLOW_COLOR, transparent: true, opacity: .18, depthWrite: false, side: T.DoubleSide,
    }))
    const tauntRing = makeMesh(boldOutline, { color: TAUNT_COLOR, opacity: .85 })
    const tauntPulse = makeMesh(outline, { color: TAUNT_COLOR, opacity: .7 })

    for (const obj of [recallRing, shieldShell, shieldWire, stunGroup, slowRing, slowAura, tauntRing, tauntPulse]) {
      obj.visible = false
      scene.add(obj)
    }
    return { recallRing, shieldShell, shieldWire, stunGroup, stunRing, stunStars, slowRing, slowAura, tauntRing, tauntPulse }
  }

  const statusRigs: readonly [HeroStatusRig, HeroStatusRig] = [createStatusRig(), createStatusRig()]
  const zoneMeshes = new Map<number, ZoneEntry>()
  const windupMeshes = new Map<Side, WindupEntry>()
  const bursts: BurstEffect[] = []
  const trails: TrailEffect[] = []
  const knownKinds: [HeroKind | null, HeroKind | null] = [null, null]
  const lastWindupOrigin: [HeroPoint | null, HeroPoint | null] = [null, null]
  let lastViewTick = 0
  let lastViewTime = 0

  function placeRect(mesh: T.Object3D, origin: HeroPoint, to: HeroPoint, side: Side, length: number, width: number, y: number) {
    const { ux, uz } = lineDirection(origin, to, side)
    mesh.position.set(origin.x + ux * (length / 2), y, origin.z + uz * (length / 2))
    mesh.rotation.set(0, -Math.atan2(uz, ux), 0)
    mesh.scale.set(Math.max(.05, length), 1, Math.max(.05, width))
  }

  function buildSentryMarker(color: number) {
    const group = new T.Group()
    const baseMat = new T.MeshStandardMaterial({ color: 0x454a48, roughness: .7, flatShading: true })
    const headMat = new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: .35, roughness: .4, flatShading: true })
    const barrelMat = new T.MeshStandardMaterial({ color: 0x262928, roughness: .5, flatShading: true })
    const base = new T.Mesh(sentryBaseGeo, baseMat)
    base.position.y = .29
    const head = new T.Group()
    head.position.y = .72
    const core = new T.Mesh(sentryHeadGeo, headMat)
    const barrel = new T.Mesh(sentryBarrelGeo, barrelMat)
    barrel.position.set(0, 0, .34)
    head.add(core, barrel)
    group.add(base, head)
    scene.add(group)
    return { group, head, materials: [baseMat, headMat, barrelMat] }
  }

  function event(item: GameEvent, time: number, view?: MatchView) {
    // A level gained flares gold at the hero; a respawn or recall lands with a pale ring at the gate.
    if ((item.kind === 'heroLevel' || item.kind === 'heroRespawn' || item.kind === 'heroRecall') && item.x !== undefined && item.z !== undefined) {
      const color = item.kind === 'heroLevel' ? 0xffd36a : 0x9fe8ff
      const ring = makeMesh(outline, { color, opacity: .95 })
      ring.position.set(item.x, .3, item.z)
      ring.scale.setScalar(.3)
      const fill = makeMesh(filled, { color, opacity: .3 })
      fill.position.set(item.x, .28, item.z)
      fill.scale.setScalar(.3)
      scene.add(ring, fill)
      bursts.push({ kind: 'circle', ring, fill, start: time, duration: item.kind === 'heroLevel' ? 800 : 600, radius: item.kind === 'heroLevel' ? 2.6 : 2 })
      return
    }
    if (item.kind !== 'heroSkill' || item.side === undefined || item.skill === undefined || item.x === undefined || item.z === undefined) return
    const kind = view?.heroes?.[item.side]?.kind ?? knownKinds[item.side]
    if (!kind) return
    const spec = HERO[kind].skills[item.skill]
    const color = HERO_COLORS[kind]
    if (spec.shape === 'line') {
      const origin = lastWindupOrigin[item.side] ?? view?.heroes?.[item.side] ?? { x: item.x, z: item.z }
      const length = spec.length ?? spec.range
      const width = spec.width ?? 1.4
      const fill = makeMesh(rect, { color, opacity: .65 })
      placeRect(fill, origin, { x: item.x, z: item.z }, item.side, length, width, .28)
      const ring = makeMesh(outline, { color, opacity: .85 })
      ring.position.set(item.x, .29, item.z)
      ring.scale.setScalar(.5)
      scene.add(fill, ring)
      bursts.push({ kind: 'line', ring, fill, start: time, duration: 380, radius: width })
      return
    }
    const radius = spec.radius ?? (spec.dash ? 1.1 : 1.4)
    const ring = makeMesh(outline, { color, opacity: .9 })
    ring.position.set(item.x, .27, item.z)
    ring.scale.setScalar(radius * .25)
    const fill = makeMesh(filled, { color, opacity: .36 })
    fill.position.set(item.x, .25, item.z)
    fill.scale.setScalar(radius * .25)
    scene.add(ring, fill)
    bursts.push({ kind: 'circle', ring, fill, start: time, duration: 520, radius })
  }

  function dash(segment: DashSegment, time: number) {
    const dx = segment.to.x - segment.from.x
    const dz = segment.to.z - segment.from.z
    const dist = Math.hypot(dx, dz)
    if (dist <= .05) return
    const color = HERO_COLORS[segment.kind]
    const streak = makeMesh(rect, { color, opacity: .55 })
    streak.position.set((segment.from.x + segment.to.x) / 2, .32, (segment.from.z + segment.to.z) / 2)
    streak.rotation.set(0, -Math.atan2(dz, dx), 0)
    streak.scale.set(dist, 1, .68)
    scene.add(streak)
    const ghosts: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>[] = []
    for (const frac of [.18, .54]) {
      const ghost = makeMesh(filled, { color, opacity: .38 })
      ghost.position.set(segment.from.x + dx * frac, .3, segment.from.z + dz * frac)
      ghost.scale.setScalar(.62)
      scene.add(ghost)
      ghosts.push(ghost)
    }
    trails.push({ streak, ghosts, start: time, duration: 420 })
  }

  function updateWindups(time: number) {
    const subTick = lastViewTime > 0 ? Math.max(0, Math.min(1, (time - lastViewTime) / (1000 / TICK_RATE))) : 0
    let anyActive = false
    for (const [side, entry] of windupMeshes) {
      if (!entry.active) continue
      anyActive = true
      const { windup, windupSeconds, color } = entry.active
      const progress = windupProgress(lastViewTick, windup.resolveAt, windupSeconds, subTick)
      if (windup.shape === 'line' && windup.originX !== undefined && windup.originZ !== undefined) {
        const origin = { x: windup.originX, z: windup.originZ }
        const length = windup.length ?? 10
        const width = windup.width ?? 1.4
        entry.discBg.visible = entry.discFill.visible = entry.discEdge.visible = false
        entry.rectBg.visible = entry.rectFill.visible = entry.rectBorder.visible = true
        placeRect(entry.rectBg, origin, windup, side, length, width, .24)
        entry.rectBg.material.color.setHex(color)
        entry.rectBg.material.opacity = .14
        placeRect(entry.rectFill, origin, windup, side, length * Math.max(.05, progress), width * .92, .255)
        entry.rectFill.material.color.setHex(color)
        entry.rectFill.material.opacity = .26 + progress * .34
        placeRect(entry.rectBorder, origin, windup, side, length, width, .265)
        entry.rectBorder.material.color.setHex(color)
        entry.rectBorder.material.opacity = .84
      } else {
        const radius = windup.radius ?? 1
        entry.rectBg.visible = entry.rectFill.visible = entry.rectBorder.visible = false
        entry.discBg.visible = entry.discFill.visible = entry.discEdge.visible = true
        entry.discBg.position.set(windup.x, .24, windup.z)
        entry.discBg.scale.setScalar(radius)
        entry.discBg.material.color.setHex(color)
        entry.discBg.material.opacity = .14
        entry.discFill.position.set(windup.x, .255, windup.z)
        entry.discFill.scale.setScalar(radius * Math.max(.08, progress))
        entry.discFill.material.color.setHex(color)
        entry.discFill.material.opacity = .22 + progress * .32
        entry.discEdge.position.set(windup.x, .265, windup.z)
        entry.discEdge.scale.setScalar(radius)
        entry.discEdge.material.color.setHex(color)
        entry.discEdge.material.opacity = .82
      }
    }
    return anyActive
  }

  function animate(time: number) {
    for (let index = bursts.length - 1; index >= 0; index--) {
      const burst = bursts[index]
      const elapsed = Math.max(0, (time - burst.start) / burst.duration)
      if (elapsed >= 1) {
        burst.ring.removeFromParent()
        burst.ring.material.dispose()
        burst.fill.removeFromParent()
        burst.fill.material.dispose()
        bursts.splice(index, 1)
      } else if (burst.kind === 'line') {
        burst.fill.material.opacity = (1 - elapsed) * .68
        burst.ring.scale.setScalar(burst.radius * (.4 + elapsed * .9))
        burst.ring.material.opacity = (1 - elapsed) * .8
      } else {
        const grow = .28 + Math.sqrt(elapsed) * .82
        burst.ring.scale.setScalar(burst.radius * grow)
        burst.ring.material.opacity = (1 - elapsed) * .88
        burst.fill.scale.setScalar(burst.radius * (.35 + elapsed * .65))
        burst.fill.material.opacity = (1 - elapsed) * (1 - elapsed) * .4
      }
    }

    for (let index = trails.length - 1; index >= 0; index--) {
      const trail = trails[index]
      const elapsed = Math.max(0, (time - trail.start) / trail.duration)
      if (elapsed >= 1) {
        trail.streak.removeFromParent()
        trail.streak.material.dispose()
        for (const ghost of trail.ghosts) {
          ghost.removeFromParent()
          ghost.material.dispose()
        }
        trails.splice(index, 1)
      } else {
        const fade = 1 - elapsed
        trail.streak.material.opacity = fade * .52
        for (const ghost of trail.ghosts) {
          ghost.scale.setScalar(.62 * (.55 + fade * .45))
          ghost.material.opacity = fade * .36
        }
      }
    }

    const pulse = .5 + .5 * Math.sin(time / 180)
    for (const entry of zoneMeshes.values()) {
      entry.edge.material.opacity = .46 + pulse * .38
      entry.edge.scale.setScalar(entry.radius * (.985 + (pulse - .5) * .03))
      if (entry.sentry) entry.sentry.head.rotation.y = time / 460
    }

    const activeWindups = updateWindups(time)
    return bursts.length > 0 || trails.length > 0 || zoneMeshes.size > 0 || activeWindups
  }

  function aim(preview: HeroAimPreview | null, hero?: HeroPoint, cursor?: HeroPoint, queued = false, side: Side = 0) {
    range.visible = Boolean(preview && hero && preview.range > 0)
    target.visible = false
    targetEdge.visible = false
    lineTarget.visible = false
    if (!preview || !hero) return
    if (preview.range > 0) {
      range.position.set(hero.x, .24, hero.z)
      range.scale.setScalar(preview.range)
      range.material.color.setHex(preview.color)
      range.material.opacity = queued ? .52 : .66
    }
    if (!cursor) return
    if (preview.shape === 'line') {
      lineTarget.visible = true
      placeRect(lineTarget, hero, cursor, side, preview.length ?? preview.range, preview.width ?? 1.4, .235)
      lineTarget.material.color.setHex(preview.color)
      lineTarget.material.opacity = queued ? .28 : .24
      return
    }
    const point = preview.dash ? clampDashTarget(hero, cursor, preview.range) : cursor
    const inRange = preview.dash || Math.hypot(hero.x - cursor.x, hero.z - cursor.z) <= preview.range
    target.visible = true
    targetEdge.visible = queued
    target.position.set(point.x, .23, point.z)
    target.scale.setScalar(preview.radius)
    target.material.color.setHex(queued || inRange ? preview.color : 0xf5b360)
    target.material.opacity = queued ? .2 : inRange ? .21 : .14
    if (queued) {
      targetEdge.position.set(point.x, .245, point.z)
      targetEdge.scale.setScalar(preview.radius)
      targetEdge.material.color.setHex(preview.color)
      targetEdge.material.opacity = .82
    }
  }

  function overlays(view: MatchView, time = performance.now()) {
    lastViewTick = view.tick
    lastViewTime = time
    for (const side of [0, 1] as const) {
      const hero = view.heroes?.[side]
      if (hero) knownKinds[side] = hero.kind
    }

    const activeZones = new Set<number>()
    for (const zone of view.heroZones) {
      activeZones.add(zone.id)
      const color = zone.side === view.side ? HERO_COLORS[zone.kind] : ENEMY_EFFECT_COLOR
      let entry = zoneMeshes.get(zone.id)
      if (!entry) {
        const disc = makeMesh(filled)
        const edge = makeMesh(outline)
        scene.add(disc, edge)
        entry = {
          disc,
          edge,
          radius: zone.radius,
          ...(zone.sentry ? { sentry: buildSentryMarker(color) } : {}),
        }
        zoneMeshes.set(zone.id, entry)
      }
      entry.radius = zone.radius
      entry.disc.position.set(zone.x, .21, zone.z)
      entry.disc.scale.setScalar(zone.radius)
      entry.disc.material.color.setHex(color)
      entry.disc.material.opacity = zone.sentry ? .11 : .16
      entry.edge.position.set(zone.x, .22, zone.z)
      entry.edge.scale.setScalar(zone.radius)
      entry.edge.material.color.setHex(color)
      entry.edge.material.opacity = .62
      if (entry.sentry) entry.sentry.group.position.set(zone.x, .15, zone.z)
    }
    for (const [id, entry] of zoneMeshes) {
      if (activeZones.has(id)) continue
      entry.disc.removeFromParent()
      entry.disc.material.dispose()
      entry.edge.removeFromParent()
      entry.edge.material.dispose()
      if (entry.sentry) {
        entry.sentry.group.removeFromParent()
        for (const mat of entry.sentry.materials) mat.dispose()
      }
      zoneMeshes.delete(id)
    }

    for (const side of [0, 1] as const) {
      const hero = view.heroes?.[side]
      const windup: HeroWindupView | undefined = hero?.windup
      let entry = windupMeshes.get(side)
      if (!windup || !hero) {
        if (entry) {
          entry.active = null
          entry.discBg.visible = entry.discFill.visible = entry.discEdge.visible = false
          entry.rectBg.visible = entry.rectFill.visible = entry.rectBorder.visible = false
        }
        continue
      }
      if (windup.shape === 'line' && windup.originX !== undefined && windup.originZ !== undefined) {
        lastWindupOrigin[side] = { x: windup.originX, z: windup.originZ }
      }
      if (!entry) {
        const discBg = makeMesh(filled)
        const discFill = makeMesh(filled)
        const discEdge = makeMesh(outline)
        const rectBg = makeMesh(rect)
        const rectFill = makeMesh(rect)
        const rectBorder = new T.LineSegments(rectEdges, new T.LineBasicMaterial({ transparent: true, opacity: .84, depthWrite: false }))
        scene.add(discBg, discFill, discEdge, rectBg, rectFill, rectBorder)
        entry = { discBg, discFill, discEdge, rectBg, rectFill, rectBorder, active: null }
        windupMeshes.set(side, entry)
      }
      const spec = HERO[hero.kind].skills[windup.skill]
      entry.active = {
        windup,
        windupSeconds: spec.windup ?? .5,
        color: side === view.side ? HERO_COLORS[hero.kind] : ENEMY_EFFECT_COLOR,
      }
    }
    updateWindups(time)
  }

  function markers(
    focusPoint: HeroPoint | undefined,
    heroes: readonly [HeroMarkerState | null, HeroMarkerState | null],
    time: number,
  ) {
    focusRing.visible = Boolean(focusPoint)
    if (focusPoint) {
      focusRing.position.set(focusPoint.x, .25, focusPoint.z)
      focusRing.scale.setScalar(1.15 + Math.sin(time / 140) * .08)
      focusRing.material.color.setHex(0xff7a63)
      focusRing.material.opacity = .85
    }
    for (const side of [0, 1] as const) {
      const state = heroes[side]
      const rig = statusRigs[side]
      if (!state) {
        rig.recallRing.visible = rig.shieldShell.visible = rig.shieldWire.visible = false
        rig.stunGroup.visible = rig.slowRing.visible = rig.slowAura.visible = false
        rig.tauntRing.visible = rig.tauntPulse.visible = false
        continue
      }
      const { pose } = state

      rig.recallRing.visible = state.recalling
      if (state.recalling) {
        rig.recallRing.position.set(pose.x, .26, pose.z)
        rig.recallRing.scale.setScalar(1.45 + Math.sin(time / 120) * .15)
        rig.recallRing.material.opacity = .6 + Math.sin(time / 120) * .2
      }

      rig.shieldShell.visible = rig.shieldWire.visible = state.shielded
      if (state.shielded) {
        const scale = 1 + Math.sin(time / 200) * .04
        rig.shieldShell.position.set(pose.x, 1.85, pose.z)
        rig.shieldShell.scale.setScalar(scale)
        rig.shieldShell.material.opacity = .18 + Math.sin(time / 200) * .05
        rig.shieldWire.position.set(pose.x, 1.85, pose.z)
        rig.shieldWire.scale.setScalar(scale * 1.01)
        rig.shieldWire.rotation.y = time / 1100
      }

      rig.stunGroup.visible = state.stunned
      if (state.stunned) {
        rig.stunGroup.position.set(pose.x, 3.68, pose.z)
        rig.stunGroup.rotation.y = time / 220
        for (let i = 0; i < rig.stunStars.length; i++) {
          rig.stunStars[i].rotation.y = time / 140 + i
        }
      }

      rig.slowRing.visible = rig.slowAura.visible = state.slowed
      if (state.slowed) {
        rig.slowRing.position.set(pose.x, .235, pose.z)
        rig.slowRing.scale.setScalar(1.22 + Math.sin(time / 240) * .05)
        rig.slowAura.position.set(pose.x, 1.25, pose.z)
        rig.slowAura.rotation.y = -time / 900
      }

      rig.tauntRing.visible = rig.tauntPulse.visible = state.taunting
      if (state.taunting) {
        const wave = (time % 750) / 750
        rig.tauntRing.position.set(pose.x, .27, pose.z)
        rig.tauntRing.scale.setScalar(1.85 + Math.sin(time / 110) * .14)
        rig.tauntRing.material.opacity = .78 + Math.sin(time / 110) * .15
        rig.tauntPulse.position.set(pose.x, .275, pose.z)
        rig.tauntPulse.scale.setScalar(1.4 + wave * 1.35)
        rig.tauntPulse.material.opacity = (1 - wave) * .72
      }
    }
  }

  function reset() {
    knownKinds[0] = knownKinds[1] = null
    lastWindupOrigin[0] = lastWindupOrigin[1] = null
    for (const burst of bursts) {
      burst.ring.removeFromParent()
      burst.ring.material.dispose()
      burst.fill.removeFromParent()
      burst.fill.material.dispose()
    }
    bursts.length = 0
    for (const trail of trails) {
      trail.streak.removeFromParent()
      trail.streak.material.dispose()
      for (const ghost of trail.ghosts) {
        ghost.removeFromParent()
        ghost.material.dispose()
      }
    }
    trails.length = 0
  }

  function dispose() {
    reset()
    for (const entry of zoneMeshes.values()) {
      entry.disc.removeFromParent()
      entry.disc.material.dispose()
      entry.edge.removeFromParent()
      entry.edge.material.dispose()
      if (entry.sentry) {
        entry.sentry.group.removeFromParent()
        for (const mat of entry.sentry.materials) mat.dispose()
      }
    }
    zoneMeshes.clear()
    for (const entry of windupMeshes.values()) {
      for (const item of [entry.discBg, entry.discFill, entry.discEdge, entry.rectBg, entry.rectFill, entry.rectBorder]) {
        item.removeFromParent()
        item.material.dispose()
      }
    }
    windupMeshes.clear()
    for (const rig of statusRigs) {
      for (const item of [rig.recallRing, rig.shieldShell, rig.shieldWire, rig.slowRing, rig.slowAura, rig.tauntRing, rig.tauntPulse]) {
        item.removeFromParent()
        item.material.dispose()
      }
      rig.stunGroup.removeFromParent()
      rig.stunRing.material.dispose()
      for (const star of rig.stunStars) star.material.dispose()
    }
    for (const shape of [range, target, targetEdge, lineTarget, focusRing]) {
      shape.removeFromParent()
      shape.material.dispose()
    }
    outline.dispose()
    boldOutline.dispose()
    filled.dispose()
    rect.dispose()
    rectEdges.dispose()
    shieldGeo.dispose()
    starGeo.dispose()
    slowAuraGeo.dispose()
    sentryBaseGeo.dispose()
    sentryHeadGeo.dispose()
    sentryBarrelGeo.dispose()
  }

  return { aim, animate, dash, dispose, event, markers, overlays, reset }
}
