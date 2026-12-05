import * as T from 'three'
import { HERO, type HeroSkillSpec } from '../game/heroes.js'
import { HERO_KINDS, type GameEvent, type HeroKind, type HeroPoint } from '../game/types.js'

const COLORS: Record<HeroKind, number> = { vanguard: 0xf4ba71, ranger: 0x9ce7a9, arcanist: 0xc3a1ff, engineer: 0xffaa68 }
const spells = new Map<string, { kind: HeroKind; spec: HeroSkillSpec }>()
for (const kind of HERO_KINDS) {
  for (const spec of HERO[kind].skills) spells.set(`${HERO[kind].name} casts ${spec.name}`, { kind, spec })
}

export interface HeroAimPreview { range: number; radius: number; color: number }
export function heroAimPreview(kind: HeroKind, skill: HeroSkillSpec): HeroAimPreview {
  return { range: skill.range, radius: skill.radius ?? 0.8, color: COLORS[kind] }
}

export function createHeroEffects(scene: T.Scene) {
  const outline = new T.RingGeometry(.974, 1, 64).rotateX(-Math.PI / 2)
  const boldOutline = new T.RingGeometry(.84, 1, 40).rotateX(-Math.PI / 2)
  const filled = new T.CircleGeometry(1, 48).rotateX(-Math.PI / 2)
  const ring = (geometry: T.BufferGeometry) => new T.Mesh(geometry, new T.MeshBasicMaterial({
    depthWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -2,
  }))
  const range = ring(outline)
  const target = ring(filled)
  const targetEdge = ring(outline)
  const focusRing = ring(boldOutline)
  const recallRings = [ring(boldOutline), ring(boldOutline)] as const
  scene.add(range, target, targetEdge, focusRing, ...recallRings)
  range.visible = target.visible = targetEdge.visible = focusRing.visible = false
  recallRings[0].visible = recallRings[1].visible = false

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
    active.push({ shape, start: time, radius: spell.spec.radius ?? 1 })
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
  function aim(preview: HeroAimPreview | null, hero?: HeroPoint, cursor?: HeroPoint, queued = false) {
    range.visible = Boolean(preview && hero)
    target.visible = Boolean(preview && hero && cursor)
    targetEdge.visible = Boolean(preview && hero && cursor && queued)
    if (!preview || !hero) return
    range.position.set(hero.x, .24, hero.z)
    range.scale.setScalar(preview.range)
    range.material.color.setHex(preview.color)
    range.material.opacity = queued ? .52 : .66
    if (!cursor) return
    const inRange = Math.hypot(hero.x - cursor.x, hero.z - cursor.z) <= preview.range
    target.position.set(cursor.x, .23, cursor.z)
    target.scale.setScalar(preview.radius)
    target.material.color.setHex(queued || inRange ? preview.color : 0xf5b360)
    target.material.opacity = queued ? .2 : inRange ? .21 : .14
    if (queued) {
      targetEdge.position.set(cursor.x, .245, cursor.z)
      targetEdge.scale.setScalar(preview.radius)
      targetEdge.material.color.setHex(preview.color)
      targetEdge.material.opacity = .82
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
    for (const shape of [range, target, targetEdge, focusRing, ...recallRings]) {
      shape.removeFromParent()
      shape.material.dispose()
    }
    outline.dispose()
    boldOutline.dispose()
    filled.dispose()
  }
  return { aim, animate, dispose, event, markers }
}
