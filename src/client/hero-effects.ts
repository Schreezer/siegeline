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
  const filled = new T.CircleGeometry(1, 48).rotateX(-Math.PI / 2)
  const ring = (geometry: T.BufferGeometry) => new T.Mesh(geometry, new T.MeshBasicMaterial({
    depthWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -2,
  }))
  const range = ring(outline)
  const target = ring(filled)
  scene.add(range, target)
  range.visible = target.visible = false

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
  function aim(preview: HeroAimPreview | null, hero?: HeroPoint, cursor?: HeroPoint) {
    range.visible = Boolean(preview && hero)
    target.visible = Boolean(preview && hero && cursor)
    if (!preview || !hero) return
    range.position.set(hero.x, .24, hero.z)
    range.scale.setScalar(preview.range)
    range.material.color.setHex(preview.color)
    range.material.opacity = .66
    if (!cursor) return
    const inRange = Math.hypot(hero.x - cursor.x, hero.z - cursor.z) <= preview.range
    target.position.set(cursor.x, .23, cursor.z)
    target.scale.setScalar(preview.radius)
    target.material.color.setHex(inRange ? preview.color : 0xf56c60)
    target.material.opacity = inRange ? .21 : .14
  }
  function dispose() {
    for (const { shape } of active) {
      shape.removeFromParent()
      shape.material.dispose()
    }
    for (const shape of [range, target]) {
      shape.removeFromParent()
      shape.material.dispose()
    }
    outline.dispose()
    filled.dispose()
  }
  return { aim, animate, dispose, event }
}
