import * as T from 'three'
import { KEEP_X } from '../game/catalog.js'
import { HERO_DEPTH } from '../game/heroes.js'
import type { HeroPoint } from '../game/types.js'

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const MIN_DISTANCE = 28
const MAX_DISTANCE = 57
const NORMAL_DISTANCE = 43
const CORRIDOR = 15
const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

// Screen space the HUD covers, in pixels: the battlefield is framed in what is left, so a phone's
// top strip and an open drawer do not sit on the lane. One setting for every camera.
let insetTop = 0
let insetBottom = 0
const insetListeners = new Set<() => void>()
export function setViewInsets(top: number, bottom: number) {
  top = Math.max(0, Math.round(top))
  bottom = Math.max(0, Math.round(bottom))
  if (top === insetTop && bottom === insetBottom) return
  insetTop = top
  insetBottom = bottom
  for (const listener of insetListeners) listener()
}

/** The current HUD insets, for overlays that should stay out from under the HUD. */
export function viewInsets() { return { top: insetTop, bottom: insetBottom } }

// A phone held sideways is a short, wide window under a lot of HUD. Army-only players, who watch the
// whole lane rather than one hero, get a slightly farther camera there so the keep and towers fit.
let armyDistanceScale = 1
export function setArmyDistanceScale(scale: number) { armyDistanceScale = clamp(scale, 1, MAX_DISTANCE / NORMAL_DISTANCE) }

export interface ArenaInput {
  move?(point: HeroPoint, allowAttack?: boolean): void
  cast?(point: HeroPoint): boolean
  frame?(time: number, delta: number): void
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
  let overview = false
  let width = 1
  let height = 1
  // Pixels the picture is lifted by to centre it between the insets; eased so a drawer slides the view.
  let lift = 0
  let liftGoal = 0

  const normalDistance = () => overview ? NORMAL_DISTANCE * armyDistanceScale : NORMAL_DISTANCE
  function applyLift() {
    if (Math.abs(lift) < .5) camera.clearViewOffset()
    else camera.setViewOffset(width, height, 0, lift, width, height)
    camera.updateProjectionMatrix()
  }
  insetListeners.add(() => {
    liftGoal = (insetBottom - insetTop) / 2
    changed = true
  })
  liftGoal = (insetBottom - insetTop) / 2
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
    resize(nextWidth: number, nextHeight: number) {
      width = nextWidth
      height = nextHeight
      camera.aspect = width / height
      applyLift()
      changed = true
    },
    enter(match: boolean, target: HeroPoint, hero: boolean) {
      active = match
      following = match && hero
      moveTo(target)
      center.copy(goal)
      overview = match && !hero
      distance = scale = active ? normalDistance() : 113
      place()
      changed = true
    },
    focus(target: HeroPoint) { following = false; moveTo(target) },
    drag(x: number, z: number) { following = false; moveTo({ x: goal.x + x, z: goal.y + z }) },
    screenDirection(horizontal: number, vertical: number): HeroPoint {
      const length = Math.hypot(horizontal, vertical) * Math.hypot(.59, .24)
      return length ? { x: (.59 * horizontal - .24 * vertical) / length, z: (.24 * horizontal + .59 * vertical) / length } : { x: 0, z: 0 }
    },
    zoom(close: boolean) { if (active) scale = close ? MIN_DISTANCE + 4 : normalDistance() },
    zoomBy(factor: number) { if (active && Number.isFinite(factor) && factor > 0) scale = clamp(scale * factor, MIN_DISTANCE, MAX_DISTANCE) },
    wheel(amount: number) { if (active) scale = clamp(scale * Math.exp(clamp(amount, -150, 150) * .0016), MIN_DISTANCE, MAX_DISTANCE) },
    viewport() { return { x: center.x, z: center.y } },
    isFollowing() { return following },
    setFollow(value: boolean) { following = value },
    update(delta: number, hero?: HeroPoint) {
      if (following && hero) moveTo(hero)
      if (Math.abs(liftGoal - lift) > .05) {
        lift = reducedMotion?.matches ? liftGoal : lift + (liftGoal - lift) * (1 - Math.exp(-delta * 10))
        if (Math.abs(liftGoal - lift) <= .05) lift = liftGoal
        applyLift()
        changed = true
      }
      if (Math.abs(scale - distance) < .002 && center.distanceToSquared(goal) < .00001 && !changed) return false
      if (reducedMotion?.matches) {
        center.copy(goal)
        distance = scale
      } else {
        center.lerp(goal, 1 - Math.exp(-delta * (following ? 14 : 17)))
        distance += (scale - distance) * (1 - Math.exp(-delta * 12))
      }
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
  steer: (point: HeroPoint) => void,
  canSteer: () => boolean,
) {
  let press: { id: number; startX: number; startY: number; x: number; y: number; mode: 'pan' | 'steer'; dragging: boolean } | undefined
  const touches = new Map<number, { x: number; y: number }>()
  let pinchDistance = 0
  let pinched = false
  let edge: HeroPoint | undefined
  let edgeReadyAt = 0
  let nextSteerAt = 0
  let lastDestination: HeroPoint | undefined
  const screenPoint = (event: PointerEvent) => view.groundPoint(event.clientX, event.clientY, canvas.getBoundingClientRect())
  const fieldPoint = (point: HeroPoint) => ({ x: clamp(point.x, -KEEP_X, KEEP_X), z: clamp(point.z, -HERO_DEPTH, HERO_DEPTH) })
  function steerTo(point: HeroPoint | undefined, time: number) {
    if (!point || !canSteer()) return
    const to = fieldPoint(point)
    if (lastDestination && Math.hypot(lastDestination.x - to.x, lastDestination.z - to.z) < .18) return
    lastDestination = to
    nextSteerAt = time + 200
    steer(to)
  }
  function cancelPress() {
    edge = undefined
    press = undefined
    canvas.classList.remove('drag-panning')
    cursor()
  }
  function touchSpan() {
    const [first, second] = [...touches.values()]
    return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0
  }
  function releaseTouch(pointerId: number) {
    touches.delete(pointerId)
    if (touches.size < 2) pinchDistance = 0
    if (touches.size === 0) pinched = false
  }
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
    if (!active()) return
    if (event.pointerType === 'touch') {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (touches.size === 2) {
        cancelPress()
        pinched = true
        pinchDistance = touchSpan()
        canvas.setPointerCapture(event.pointerId)
        return
      }
      if (touches.size > 2) return
    }
    if (!event.isPrimary || press || event.button > 2) return
    const mode = !event.altKey && canSteer() && (event.button === 2 || event.button === 0 && view.isFollowing()) ? 'steer' : 'pan'
    press = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, mode, dragging: false }
    lastDestination = undefined
    canvas.setPointerCapture(event.pointerId)
    edge = undefined
    if (event.button !== 0) event.preventDefault()
  }, { signal })
  canvas.addEventListener('pointermove', event => {
    if (!active()) return
    const rect = canvas.getBoundingClientRect()
    if (event.pointerType === 'touch' && touches.has(event.pointerId)) {
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY })
      if (touches.size >= 2) {
        const span = touchSpan()
        if (pinchDistance > 0 && span > 0) view.zoomBy(pinchDistance / span)
        pinchDistance = span
        cursor()
        return
      }
    }
    if (press?.id === event.pointerId) {
      if (!press.dragging && Math.hypot(event.clientX - press.startX, event.clientY - press.startY) > 6) {
        press.dragging = true
        if (press.mode === 'pan') canvas.classList.add('drag-panning')
      }
      if (press.dragging) {
        if (press.mode === 'pan') {
          const previous = view.groundPoint(press.x, press.y, rect)
          const current = screenPoint(event)
          if (previous && current) view.drag(previous.x - current.x, previous.z - current.z)
        } else if (performance.now() >= nextSteerAt) steerTo(screenPoint(event), performance.now())
        cursor()
        press.x = event.clientX
        press.y = event.clientY
        return
      }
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
  canvas.addEventListener('pointercancel', event => {
    if (event.pointerType === 'touch') releaseTouch(event.pointerId)
    cancelPress()
  }, { signal })
  canvas.addEventListener('lostpointercapture', event => {
    if (event.pointerType === 'touch') releaseTouch(event.pointerId)
    if (press) cancelPress()
  }, { signal })
  window.addEventListener('blur', () => {
    touches.clear()
    pinchDistance = 0
    pinched = false
    cancelPress()
  }, { signal })
  canvas.addEventListener('pointerup', event => {
    if (event.pointerType === 'touch') {
      const wasPinching = pinched
      releaseTouch(event.pointerId)
      if (wasPinching) return
    }
    if (event.pointerId !== press?.id) return
    const { dragging, mode } = press
    cancelPress()
    if (!active() || event.button === 1) return
    const point = screenPoint(event)
    if (!point) return
    if (dragging) {
      if (mode === 'steer') steerTo(point, performance.now())
      return
    }
    select(fieldPoint(point), event.button, event.pointerType === 'touch')
  }, { signal })
  return {
    step(time: number, delta: number) {
      if (edge && active() && !view.isFollowing() && time >= edgeReadyAt) view.drag(edge.x * 24 * delta, edge.z * 17 * delta)
      if (press?.dragging && press.mode === 'steer' && active() && time >= nextSteerAt) {
        steerTo(view.groundPoint(press.x, press.y, canvas.getBoundingClientRect()), time)
      }
    },
    dispose() { handlers.abort() },
  }
}
