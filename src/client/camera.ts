import * as T from 'three'
import { KEEP_X } from '../game/catalog.js'
import { HERO_DEPTH } from '../game/heroes.js'
import type { HeroPoint } from '../game/types.js'

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const MIN_DISTANCE = 28
const MAX_DISTANCE = 57
const NORMAL_DISTANCE = 43
const CORRIDOR = 15

export interface ArenaInput {
  move?(point: HeroPoint): void
  cast?(point: HeroPoint): boolean
}

export function battleCamera() {
  const camera = new T.PerspectiveCamera(43, 1, .2, 250)
  const center = new T.Vector2()
  const goal = new T.Vector2()
  const ndc = new T.Vector2()
  const point = new T.Vector3()
  const ray = new T.Raycaster()
  const ground = new T.Plane(new T.Vector3(0, 1, 0))
  let distance = 113
  let scale = distance
  let following = false
  let active = false
  let changed = true

  function place() {
    camera.position.set(center.x - distance * .24, distance * .77, center.y + distance * .59)
    camera.lookAt(center.x, 0, center.y)
    camera.updateMatrixWorld()
  }
  function moveTo(target: HeroPoint) {
    goal.set(clamp(target.x, -KEEP_X, KEEP_X), clamp(target.z, -CORRIDOR, CORRIDOR))
  }
  function groundPoint(clientX: number, clientY: number, viewport: DOMRect): HeroPoint | undefined {
    ndc.set((clientX - viewport.left) / viewport.width * 2 - 1, 1 - (clientY - viewport.top) / viewport.height * 2)
    ray.setFromCamera(ndc, camera)
    if (!ray.ray.intersectPlane(ground, point)) return
    return { x: point.x, z: point.z }
  }
  place()
  return {
    camera, groundPoint,
    resize(width: number, height: number) {
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      changed = true
    },
    enter(match: boolean, target: HeroPoint, hero: boolean) {
      active = match
      following = match && hero
      moveTo(target)
      center.copy(goal)
      distance = scale = active ? NORMAL_DISTANCE : 113
      place()
      changed = true
    },
    focus(target: HeroPoint) { following = false; moveTo(target) },
    drag(x: number, z: number) { following = false; moveTo({ x: goal.x + x, z: goal.y + z }) },
    zoom(close: boolean) { if (active) scale = close ? MIN_DISTANCE + 4 : NORMAL_DISTANCE },
    wheel(amount: number) { if (active) scale = clamp(scale * Math.exp(clamp(amount, -150, 150) * .0016), MIN_DISTANCE, MAX_DISTANCE) },
    viewport() { return { x: center.x, z: center.y } },
    isFollowing() { return following },
    setFollow(value: boolean) { following = value },
    update(delta: number, hero?: HeroPoint) {
      if (following && hero) moveTo(hero)
      if (Math.abs(scale - distance) < .002 && center.distanceToSquared(goal) < .00001 && !changed) return false
      center.lerp(goal, 1 - Math.exp(-delta * (following ? 14 : 17)))
      distance += (scale - distance) * (1 - Math.exp(-delta * 12))
      place()
      changed = false
      return true
    },
  }
}

export function bindBattleInput(
  canvas: HTMLCanvasElement,
  view: ReturnType<typeof battleCamera>,
  active: () => boolean,
  select: (point: HeroPoint, button: number, touch: boolean) => void,
  cursor: (point?: HeroPoint) => void,
) {
  let press: { id: number; startX: number; startY: number; x: number; y: number; panning: boolean } | undefined
  let edge: HeroPoint | undefined
  let edgeReadyAt = 0
  const screenPoint = (event: PointerEvent) => view.groundPoint(event.clientX, event.clientY, canvas.getBoundingClientRect())
  const handlers = new AbortController()
  const { signal } = handlers
  canvas.addEventListener('contextmenu', event => { if (active()) event.preventDefault() }, { signal })
  canvas.addEventListener('wheel', event => {
    if (!active()) return
    event.preventDefault()
    view.wheel(event.deltaY)
    cursor()
  }, { passive: false, signal })
  canvas.addEventListener('pointerdown', event => {
    if (!active() || !event.isPrimary) return
    press = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, panning: false }
    canvas.setPointerCapture(event.pointerId)
    edge = undefined
    if (event.button !== 0) event.preventDefault()
  }, { signal })
  canvas.addEventListener('pointermove', event => {
    if (!active()) return
    const rect = canvas.getBoundingClientRect()
    if (press?.id === event.pointerId && (event.pointerType === 'touch' || event.buttons === 4 || (event.buttons === 1 && event.altKey))) {
      if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > 6) press.panning = true
      if (press.panning) {
        const previous = view.groundPoint(press.x, press.y, rect)
        const current = screenPoint(event)
        if (previous && current) view.drag(previous.x - current.x, previous.z - current.z)
        cursor()
      }
      press.x = event.clientX
      press.y = event.clientY
      if (press.panning) return
    }
    if (!press && event.pointerType === 'mouse' && !view.isFollowing()) {
      const dx = (event.clientX - rect.left) / rect.width
      const dy = (event.clientY - rect.top) / rect.height
      const horizontal = dx < .035 ? -1 : dx > .965 ? 1 : 0
      const vertical = dy < .045 ? -1 : dy > .955 ? 1 : 0
      if (!edge && (horizontal || vertical)) edgeReadyAt = performance.now() + 175
      edge = horizontal || vertical ? { x: horizontal, z: vertical } : undefined
    }
    cursor(screenPoint(event))
  }, { signal })
  canvas.addEventListener('pointerleave', () => { if (!press) { edge = undefined; cursor() } }, { signal })
  canvas.addEventListener('pointercancel', () => { edge = undefined; press = undefined; cursor() }, { signal })
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== press?.id) return
    const { panning } = press
    press = undefined
    if (!active() || panning || event.button === 1) return
    const point = screenPoint(event)
    if (!point) return
    select({ x: clamp(point.x, -KEEP_X, KEEP_X), z: clamp(point.z, -HERO_DEPTH, HERO_DEPTH) }, event.button, event.pointerType === 'touch')
  }, { signal })
  return {
    step(time: number, delta: number) {
      if (edge && active() && !view.isFollowing() && time >= edgeReadyAt) view.drag(edge.x * 24 * delta, edge.z * 17 * delta)
    },
    dispose() { handlers.abort() },
  }
}
