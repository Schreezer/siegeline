import * as T from 'three'
import { HERO, clampDashTarget, lineDirection, type HeroSkillSpec } from '../game/heroes.js'
import type { HeroWindupView, MatchView } from '../game/protocol.js'
import { HERO_KINDS, type GameEvent, type HeroKind, type HeroPoint, type Side } from '../game/types.js'

const COLORS: Record<HeroKind, number> = { vanguard: 0xf4ba71, ranger: 0x9ce7a9, arcanist: 0xc3a1ff, engineer: 0xffaa68 }
const ENEMY_COLOR = 0xff6b57
const spells = new Map<string, { kind: HeroKind; spec: HeroSkillSpec }>()
for (const kind of HERO_KINDS) {
  for (const spec of HERO[kind].skills) spells.set(`${HERO[kind].name} casts ${spec.name}`, { kind, spec })
}

export interface HeroAimPreview {
  shape: 'circle' | 'line'
  range: number
  radius: number
  length?: number
  width?: number
  dash?: boolean
  color: number
}
export function heroAimPreview(kind: HeroKind, skill: HeroSkillSpec): HeroAimPreview {
  return {
    shape: skill.shape ?? 'circle',
    range: skill.range,
    radius: skill.radius ?? (skill.dash ? .9 : .8),
    length: skill.length,
    width: skill.width,
    dash: skill.dash,
    color: COLORS[kind],
  }
}

export function createHeroEffects(scene: T.Scene) {
  const outline = new T.RingGeometry(.974, 1, 64).rotateX(-Math.PI / 2)
  const boldOutline = new T.RingGeometry(.84, 1, 40).rotateX(-Math.PI / 2)
  const filled = new T.CircleGeometry(1, 48).rotateX(-Math.PI / 2)
  const rect = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const ring = (geometry: T.BufferGeometry) => new T.Mesh(geometry, new T.MeshBasicMaterial({
    depthWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -2,
  }))
  const range = ring(outline)
  const target = ring(filled)
  const targetEdge = ring(outline)
  const lineTarget = ring(rect)
  const focusRing = ring(boldOutline)
  const recallRings = [ring(boldOutline), ring(boldOutline)] as const
  const zoneMeshes = new Map<number, { disc: ReturnType<typeof ring>; edge: ReturnType<typeof ring> }>()
  const windupMeshes = new Map<Side, { disc: ReturnType<typeof ring>; rect: ReturnType<typeof ring> }>()
  scene.add(range, target, targetEdge, lineTarget, focusRing, ...recallRings)
  range.visible = target.visible = targetEdge.visible = lineTarget.visible = focusRing.visible = false
  recallRings[0].visible = recallRings[1].visible = false

  function placeRect(mesh: ReturnType<typeof ring>, origin: HeroPoint, to: HeroPoint, side: Side, length: number, width: number, y: number) {
    const { ux, uz } = lineDirection(origin, to, side)
    mesh.position.set(origin.x + ux * (length / 2), y, origin.z + uz * (length / 2))
    mesh.rotation.set(0, -Math.atan2(uz, ux), 0)
    mesh.scale.set(length, 1, width)
  }

  const active: { shape: ReturnType<typeof ring>; start: number; radius: number }[] = []
  function event(item: GameEvent, time: number) {
    if (item.kind !== 'heroSkill' || item.x === undefined || item.z === undefined) return
    const spell = spells.get(item.text)
    if (!spell) return
    const shape = ring(outline)
    shape.position.set(item.x, .24, item.z)
    shape.material.color.setHex(COLORS[spell.kind])
    shape.scale.setScalar(.3)
    scene.add(shape)
    active.push({ shape, start: time, radius: spell.spec.radius ?? (spell.spec.shape === 'line' ? 1.8 : 1.2) })
  }
  function animate(time: number) {
    for (let index = active.length - 1; index >= 0; index--) {
      const { shape, start, radius } = active[index]
      const elapsed = Math.max(0, (time - start) / 530)
      if (elapsed >= 1) {
        shape.removeFromParent()
        shape.material.dispose()
        active.splice(index, 1)
      } else {
        shape.scale.setScalar(radius * (.25 + Math.sqrt(elapsed) * .9))
        shape.material.opacity = (1 - elapsed) * .87
      }
    }
    return active.length > 0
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
  function overlays(view: MatchView) {
    const activeZones = new Set<number>()
    for (const zone of view.heroZones) {
      activeZones.add(zone.id)
      let pair = zoneMeshes.get(zone.id)
      if (!pair) {
        pair = { disc: ring(filled), edge: ring(outline) }
        scene.add(pair.disc, pair.edge)
        zoneMeshes.set(zone.id, pair)
      }
      const color = zone.side === view.side ? COLORS[zone.kind] : ENEMY_COLOR
      pair.disc.position.set(zone.x, .21, zone.z)
      pair.disc.scale.setScalar(zone.radius)
      pair.disc.material.color.setHex(color)
      pair.disc.material.opacity = .16
      pair.edge.position.set(zone.x, .22, zone.z)
      pair.edge.scale.setScalar(zone.radius)
      pair.edge.material.color.setHex(color)
      pair.edge.material.opacity = .62
    }
    for (const [id, pair] of zoneMeshes) {
      if (activeZones.has(id)) continue
      pair.disc.removeFromParent()
      pair.disc.material.dispose()
      pair.edge.removeFromParent()
      pair.edge.material.dispose()
      zoneMeshes.delete(id)
    }

    for (const side of [0, 1] as const) {
      const hero = view.heroes?.[side]
      const windup: HeroWindupView | undefined = hero?.windup
      let pair = windupMeshes.get(side)
      if (!windup) {
        if (pair) {
          pair.disc.visible = false
          pair.rect.visible = false
        }
        continue
      }
      if (!pair) {
        pair = { disc: ring(filled), rect: ring(rect) }
        scene.add(pair.disc, pair.rect)
        windupMeshes.set(side, pair)
      }
      const color = side === view.side ? COLORS[hero!.kind] : ENEMY_COLOR
      if (windup.shape === 'line' && windup.originX !== undefined && windup.originZ !== undefined) {
        pair.disc.visible = false
        pair.rect.visible = true
        placeRect(pair.rect, { x: windup.originX, z: windup.originZ }, windup, side, windup.length ?? 10, windup.width ?? 1.4, .255)
        pair.rect.material.color.setHex(color)
        pair.rect.material.opacity = .32
      } else {
        pair.rect.visible = false
        pair.disc.visible = true
        pair.disc.position.set(windup.x, .255, windup.z)
        pair.disc.scale.setScalar(windup.radius ?? 1)
        pair.disc.material.color.setHex(color)
        pair.disc.material.opacity = .28
      }
    }
  }
  function markers(focusPoint: HeroPoint | undefined, recalling: readonly [HeroPoint | null, HeroPoint | null], time: number) {
    focusRing.visible = Boolean(focusPoint)
    if (focusPoint) {
      focusRing.position.set(focusPoint.x, .25, focusPoint.z)
      focusRing.scale.setScalar(1.15 + Math.sin(time / 140) * .08)
      focusRing.material.color.setHex(0xff7a63)
      focusRing.material.opacity = .85
    }
    for (let i = 0; i < 2; i++) {
      const pos = recalling[i]
      const mesh = recallRings[i]
      mesh.visible = Boolean(pos)
      if (!pos) continue
      mesh.position.set(pos.x, .26, pos.z)
      mesh.scale.setScalar(1.45 + Math.sin(time / 120) * .15)
      mesh.material.color.setHex(0x88e6ff)
      mesh.material.opacity = .6 + Math.sin(time / 120) * .2
    }
  }
  function dispose() {
    for (const { shape } of active) {
      shape.removeFromParent()
      shape.material.dispose()
    }
    for (const pair of zoneMeshes.values()) {
      pair.disc.removeFromParent()
      pair.disc.material.dispose()
      pair.edge.removeFromParent()
      pair.edge.material.dispose()
    }
    zoneMeshes.clear()
    for (const pair of windupMeshes.values()) {
      pair.disc.removeFromParent()
      pair.disc.material.dispose()
      pair.rect.removeFromParent()
      pair.rect.material.dispose()
    }
    windupMeshes.clear()
    for (const shape of [range, target, targetEdge, lineTarget, focusRing, ...recallRings]) {
      shape.removeFromParent()
      shape.material.dispose()
    }
    outline.dispose()
    boldOutline.dispose()
    filled.dispose()
    rect.dispose()
  }
  return { aim, animate, dispose, event, markers, overlays }
}
