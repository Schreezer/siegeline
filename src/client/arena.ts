import * as T from 'three'
import { KEEP_X, TURRET_NAMES, UNIT } from '../game/catalog.js'
import type { MatchView } from '../game/protocol.js'
import type { GameEvent, Side, Strike, TurretSlot, Unit } from '../game/types.js'
import type { DecorationName } from './asset-manifest.js'
import { loadFieldAssets } from './field-assets.js'
import { createFigure, loadFigures } from './figures.js'
import { faction, keepModel, material, piece, turretModel, unitModel } from './geometry.js'

type Target = { x: number; slot?: TurretSlot }
type Marker = { element: HTMLElement; x: number; y: number; z: number }
type UnitMesh = { figure: ReturnType<typeof createFigure>; group: T.Group; model: T.Group; health: T.Mesh; targetX: number; targetZ: number; unit: Unit; hit: number }
type Projectile = { mesh: T.Mesh; start: number; duration: number; from: T.Vector3; to: T.Vector3; arc: number }
type Pulse = { mesh: T.Mesh; start: number; duration: number; x: number; scale: number }
const stone = [0x666453, 0x756d56, 0x84765b, 0x72634e, 0x685c49, 0x8d795c, 0x615743]
const forest = [0x293a30, 0x354737, 0x3e4c36, 0x434832, 0x4a5039, 0x536046]
const dirt = [0x5c5745, 0x625946, 0x655c45, 0x554d40, 0x5d5344, 0x665746, 0x5f553f]
const tint = (side: Side) => side === 0 ? 'mint' : 'ember'
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
function seedRandom(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function terrain(scene: T.Scene, invalidate: () => void) {
  const rng = seedRandom(61256)
  const sample = <TItem,>(values: TItem[]) => values[Math.floor(rng() * values.length)]
  const groundGeometry = new T.PlaneGeometry(260, 220, 68, 56)
  groundGeometry.rotateX(-Math.PI / 2)
  const groundVertices = groundGeometry.attributes.position
  const groundColors = []
  for (let index = 0; index < groundVertices.count; index++) {
    const x = groundVertices.getX(index)
    const z = groundVertices.getZ(index)
    const edge = Math.min(1, Math.max(0, (Math.abs(z) - 8) / 26))
    const y = -.23 + edge * (Math.sin(x * .15 + z * .33) * .55 + Math.cos(z * .43 - x * .11) * .52)
    groundVertices.setY(index, y)
    const color = new T.Color(sample(z < -12 ? forest : dirt))
    groundColors.push(color.r, color.g, color.b)
  }
  groundGeometry.setAttribute('color', new T.Float32BufferAttribute(groundColors, 3))
  groundGeometry.computeVertexNormals()
  const earth = new T.Mesh(groundGeometry, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }))
  earth.receiveShadow = true
  scene.add(earth)

  const tile = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({ roughness: 1, flatShading: true }), 420)
  const dummy = new T.Object3D()
  for (let i = 0; i < 420; i++) {
    const row = i % 6
    const x = (Math.floor(i / 6) - 34.5) * 2.25 + (row % 2) * .8
    dummy.position.set(x, -.10 + rng() * .06, (row - 2.5) * 1.95 + (rng() - .5) * .12)
    dummy.rotation.set(0, (rng() - .5) * .09, 0)
    dummy.scale.set(2.15 - rng() * .10, .20, 1.83 - rng() * .21)
    dummy.updateMatrix()
    tile.setMatrixAt(i, dummy.matrix)
    tile.setColorAt(i, new T.Color(sample(stone)))
  }
  tile.receiveShadow = true
  scene.add(tile)
  for (const z of [-6.12, 6.12]) {
    piece(scene, 'box', 0x8c7550, 0, -.03, z, 153, .10, .22)
    piece(scene, 'box', 0x392e25, 0, -.07, z * 1.065, 153, .08, .16)
  }
  const strata = new T.Group()
  scene.add(strata)
  for (let i = 0; i < 57; i++) {
    const x = rng() * 190 - 95
    const z = -12 - rng() * 46
    const h = 1.1 + rng() * (z < -27 ? 8.5 : 2.7)
    piece(strata, 'sphere', sample([0x414538, 0x4f4e3c, 0x505142, 0x383d36, 0x555344]), x, -h * .20, z, 3 + rng() * 10, h, 3 + rng() * 7, rng() * 6)
  }

  const pebbles = new T.InstancedMesh(new T.DodecahedronGeometry(1, 0), new T.MeshStandardMaterial({ flatShading: true, roughness: 1 }), 135)
  for (let i = 0; i < pebbles.count; i++) {
    const side = rng() < .5 ? -1 : 1
    const x = rng() * 162 - 81
    const z = side * (6.9 + rng() * 18)
    const scale = .14 + rng() * .79
    dummy.position.set(x, -.17 + scale * .12, z)
    dummy.rotation.set(rng(), rng() * 6, rng())
    dummy.scale.set(scale * 1.66, scale * .6, scale)
    dummy.updateMatrix()
    pebbles.setMatrixAt(i, dummy.matrix)
    pebbles.setColorAt(i, new T.Color(sample(stone)))
  }
  pebbles.receiveShadow = true
  scene.add(pebbles)
  const decorations: { name: DecorationName; x: number; z: number; h: number; a: number; fallback?: T.Group }[] = []
  for (let i = 0; i < 62; i++) {
    const x = rng() * 178 - 89
    const z = i < 53 ? -11 - rng() * 42 : 15 + rng() * 11
    if (Math.abs(x) < 8 && z > -16 && z < 16) continue
    const h = 2.0 + rng() * (z < -24 ? 6.6 : 3.25)
    const a = rng() * 6
    const name = rng() < .75 ? 'pine' : 'tree'
    const fallback = new T.Group()
    fallback.position.set(x, -.20, z)
    piece(fallback, 'cylinder', 0x4f3d2d, 0, h * .22, 0, h * .105, h * .44, h * .105)
    for (let level = 0; level < 3; level++) {
      const size = h * (.75 - level * .14)
      piece(fallback, 'cone', sample(forest), 0, h * (.43 + .20 * level), 0, size, h * .55, size, a + level * .2)
    }
    scene.add(fallback)
    decorations.push({ name, x, z, h, a, fallback })
  }
  for (const sx of [-1, 1]) for (let i = 0; i < 5; i++) {
    decorations.push({ name: i < 3 ? 'wall' : 'rock', x: sx * (58 + i * 4), z: -7.9 - (i % 2) * .72, h: i < 3 ? 2.4 : 1.8, a: i < 3 ? 0 : rng() * 6 })
  }
  for (const sx of [-1, 1]) {
    decorations.push(
      { name: 'tent', x: sx * 68, z: 9.7, h: 2.4, a: sx * -.5 },
      { name: 'barrel', x: sx * 60.4, z: 7.9, h: 1.2, a: 0 },
      { name: 'chest', x: sx * 64.8, z: 8.1, h: 1.1, a: sx * .64 },
      { name: 'banner', x: sx * 61.2, z: -7.25, h: 2.9, a: 0 },
      { name: 'pine', x: sx * 57, z: 23.5, h: 5.2, a: sx * 1.3 },
      { name: 'tree', x: sx * 62.8, z: 25.3, h: 6.2, a: sx * 3.1 },
      { name: 'rock', x: sx * 27, z: 17.1, h: .95, a: sx * 1.7 },
    )
  }
  void loadFieldAssets().then(assets => {
    for (const { name, x, z, h, a, fallback } of decorations) {
      const model = assets.decoration(name, h)
      if (!model) continue
      fallback?.removeFromParent()
      model.position.set(x, -.15, z)
      model.rotation.y = a
      scene.add(model)
    }
    invalidate()
  }).catch(() => undefined)

  const disc = new T.Mesh(new T.CylinderGeometry(3.3, 3.3, .21, 8), material(0x635741))
  disc.position.set(0, .10, 0)
  disc.rotation.y = Math.PI / 8
  disc.receiveShadow = true
  scene.add(disc)
  const circle = new T.Mesh(new T.RingGeometry(2.37, 2.53, 40), new T.MeshBasicMaterial({ color: 0xddba7c, transparent: true, opacity: .64, side: T.DoubleSide }))
  circle.position.y = .234
  circle.rotation.x = -Math.PI / 2
  scene.add(circle)
  piece(scene, 'box', 0xd3a96d, 0, .225, 0, 1.26, .03, 1.26, Math.PI / 4)
  piece(scene, 'box', 0x574a39, 0, .24, 0, .89, .04, .89, Math.PI / 4)

  for (const side of [0, 1] as const) {
    const dir = side === 0 ? -1 : 1
    for (const x of [17, 34, 51]) for (const z of [-5.62, 5.62]) {
      piece(scene, 'box', faction[side], dir * x, .05, z, .22, .08, .52)
    }
    for (const z of [-7.25, 7.25]) {
      const x = dir * 44
      piece(scene, 'box', 0x8f7856, x, .82, z, .17, 1.65, .17)
      piece(scene, 'box', 0x625449, x, .19, z, .61, .38, .61)
      piece(scene, 'octa', 0xe5a460, x, 1.80, z, .24, .48, .24)
      piece(scene, 'octa', 0xffce88, x, 1.79, z, .14, .30, .14)
    }
  }
}

export function createArena(root: HTMLElement, select: (target: Target) => void) {
  let renderer: T.WebGLRenderer
  try {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
  } catch {
    return createFallback(root, select)
  }
  renderer.domElement.className = 'arena-canvas'
  renderer.domElement.setAttribute('aria-label', 'Live battlefield')
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.65))
  renderer.shadowMap.enabled = !matchMedia('(max-width: 600px)').matches
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.16
  renderer.outputColorSpace = T.SRGBColorSpace
  root.prepend(renderer.domElement)
  const scene = new T.Scene()
  scene.background = new T.Color(0x434238)
  scene.fog = new T.FogExp2(0x555045, .006)
  scene.add(new T.HemisphereLight(0xffe5bd, 0x655f50, 2.25))
  const sunlight = new T.DirectionalLight(0xffdb9b, 3.2)
  sunlight.position.set(-36, 68, -22)
  sunlight.castShadow = renderer.shadowMap.enabled
  sunlight.shadow.mapSize.set(1024, 1024)
  Object.assign(sunlight.shadow.camera, { left: -83, right: 84, top: 47, bottom: -47, near: 1, far: 150 })
  sunlight.shadow.bias = -.00038
  sunlight.shadow.normalBias = .09
  scene.add(sunlight, sunlight.target)
  let dirty = true
  let markerDirty = true
  terrain(scene, () => { dirty = true; renderer.shadowMap.needsUpdate = true })
  void loadFigures()

  const labels = document.createElement('div')
  labels.className = 'arena-labels'
  root.append(labels)
  const marker = (html: string, x: number, y: number, z: number, kind: string): Marker => {
    const element = document.createElement('div')
    element.className = `field-marker ${kind}`
    element.innerHTML = html
    labels.append(element)
    return { element, x, y, z }
  }
  const centers = [0, 1].map(index => {
    const side = index as Side
    const x = side === 0 ? -KEEP_X : KEEP_X
    const anchor = new T.Group()
    anchor.position.x = x
    keepModel(anchor, side)
    scene.add(anchor)
    return { anchor, marker: marker(`<i></i><span>${side === 0 ? 'VERDANT' : 'EMBER'} KEEP</span><b><em></em></b>`, x, 8.8, 0, `field-keep ${tint(side)}`) }
  })
  const turrets = [0, 1].flatMap(index => [17, 34, 51].map((number, slot) => {
    const side = index as Side
    const x = (side === 0 ? -1 : 1) * number
    return {
      side, slot: slot as TurretSlot, x, lastStrike: -1, model: null as T.Group | null, signature: '',
      marker: marker(`<i></i><span>${TURRET_NAMES[slot]}</span><b><em></em></b>`, x, 5.3, 0, `field-turret ${tint(side)}`),
    }
  }))
  const midpoint = marker('<i></i><span>MIDFIELD</span>', 0, .25, -5, 'field-mid')
  const allMarkers = [midpoint, ...centers.map(center => center.marker), ...turrets.map(turret => turret.marker)]
  const camera = new T.OrthographicCamera(-80, 80, 27, -27, .1, 400)
  const direction = new T.Vector3(0, 62, 84)
  const mouse = new T.Vector2()
  const ray = new T.Raycaster()
  const ground = new T.Plane(new T.Vector3(0, 1, 0))
  const cursor = new T.Vector3()
  const projected = new T.Vector3()
  const units = new Map<number, UnitMesh>()
  const healthGeometry = new T.PlaneGeometry(1.16, .135)
  const healthMaterial = [new T.MeshBasicMaterial({ color: faction[0], side: T.DoubleSide }), new T.MeshBasicMaterial({ color: faction[1], side: T.DoubleSide })]
  const pulses: Pulse[] = []
  const projectiles: Projectile[] = []
  const projectileGeometry = new T.IcosahedronGeometry(.22, 0)
  const bombardMarkers = new Map<string, T.Mesh>()
  const warningMaterial = new T.MeshBasicMaterial({ color: 0xffab72, transparent: true, opacity: .66, side: T.DoubleSide, depthWrite: false })
  const pulseGeometry = new T.RingGeometry(.77, 1, 32)
  const reticle = new T.Mesh(pulseGeometry, new T.MeshBasicMaterial({ transparent: true, opacity: .72, color: 0xffc585, side: T.DoubleSide, depthWrite: false }))
  reticle.rotation.x = -Math.PI / 2
  reticle.position.y = .16
  reticle.visible = false
  scene.add(reticle)
  let latest: MatchView | null = null
  let aiming = false
  let zoom = 1
  let centerX = 0
  let width = 1
  let height = 1
  let lastEvent = 0
  let frame = 0
  let lastTime = 0
  let animatedUntil = 0
  let disposed = false

  function fit() {
    width = Math.max(1, root.clientWidth)
    height = Math.max(1, root.clientHeight)
    const aspect = width / height
    const halfWidth = Math.max(76, 26 * aspect) / zoom
    const halfHeight = halfWidth / aspect
    camera.left = -halfWidth
    camera.right = halfWidth
    camera.top = halfHeight
    camera.bottom = -halfHeight
    const y = aspect < 1.3 ? 3 : 0
    camera.position.copy(direction).add(new T.Vector3(centerX, 0, y))
    camera.lookAt(centerX, 0, y)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    renderer.setSize(width, height, false)
    dirty = markerDirty = true
  }
  const resize = new ResizeObserver(fit)
  resize.observe(root)
  fit()
  function target(event: PointerEvent): Target | null {
    const box = renderer.domElement.getBoundingClientRect()
    mouse.set((event.clientX - box.left) / box.width * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1)
    ray.setFromCamera(mouse, camera)
    if (!ray.ray.intersectPlane(ground, cursor)) return null
    const x = clamp(cursor.x, -KEEP_X, KEEP_X)
    const nearest = turrets.find(turret => turret.side === latest?.side && Math.abs(turret.x - x) < 5)
    return { x, slot: nearest?.slot }
  }
  renderer.domElement.addEventListener('pointermove', event => {
    if (!aiming) return
    const hit = target(event)
    if (!hit) return
    reticle.position.x = hit.x
    reticle.scale.setScalar(3.6)
    reticle.visible = true
    dirty = true
  })
  renderer.domElement.addEventListener('pointerleave', () => { reticle.visible = false; dirty = true })
  renderer.domElement.addEventListener('pointerup', event => {
    if (!aiming) return
    const hit = target(event)
    if (hit) select(hit)
  })
  for (const item of turrets) {
    item.marker.element.addEventListener('pointerup', () => {
      if (aiming) select({ x: item.x, slot: item.side === latest?.side ? item.slot : undefined })
    })
  }
  function pulse(event: GameEvent) {
    if (event.x === undefined || (event.kind !== 'impact' && event.kind !== 'turretDown' && event.kind !== 'release' && event.kind !== 'rebuild')) return
    const mesh = new T.Mesh(pulseGeometry, new T.MeshBasicMaterial({
      color: event.kind === 'turretDown' ? 0xff985e : event.side === undefined ? 0xe1b381 : faction[event.side],
      transparent: true, opacity: .86, side: T.DoubleSide, depthWrite: false,
    }))
    mesh.rotation.x = -Math.PI / 2
    scene.add(mesh)
    pulses.push({ mesh, x: event.x, start: performance.now(), duration: event.kind === 'turretDown' ? 1100 : 580, scale: event.kind === 'impact' ? 5.5 : 4.5 })
  }
  function shoot(x: number, y: number, z: number, hit: Strike, color: number, arc: number) {
    const mesh = new T.Mesh(projectileGeometry, new T.MeshBasicMaterial({ color }))
    mesh.position.set(x, y, z)
    const from = mesh.position.clone()
    const to = new T.Vector3(hit.x, .9, hit.z)
    scene.add(mesh)
    projectiles.push({ mesh, start: performance.now(), duration: arc > 3 ? 440 : 270, from, to, arc })
  }
  function syncBombards(view: MatchView) {
    const current = new Set<string>()
    for (const effect of view.effects) {
      if (effect.ability !== 'bombard' || effect.x === undefined) continue
      const key = `${effect.side}/${effect.until}`
      current.add(key)
      if (bombardMarkers.has(key)) continue
      const ring = new T.Mesh(pulseGeometry, warningMaterial)
      ring.rotation.x = -Math.PI / 2
      ring.position.set(effect.x, .27, 0)
      ring.scale.setScalar(4.2)
      scene.add(ring)
      bombardMarkers.set(key, ring)
    }
    for (const [key, ring] of bombardMarkers) if (!current.has(key)) {
      ring.removeFromParent()
      bombardMarkers.delete(key)
    }
  }
  function update(view: MatchView) {
    if (latest && view.tick < latest.tick) {
      lastEvent = view.events.at(-1)?.id ?? 0
      for (const turret of turrets) turret.lastStrike = -1
    }
    syncBombards(view)
    dirty = true
    if (view.tick > 0 && view.winner === null && view.units.length) animatedUntil = performance.now() + 170
    latest = view
    for (const center of centers) {
      const side = center.anchor.position.x < 0 ? 0 : 1
      const keep = view.keeps[side]
      center.anchor.scale.y = keep.hp > 0 ? 1 + (view.players[side].keep - 1) * .11 : .24
      const y = 8.8 * center.anchor.scale.y
      if (center.marker.y !== y) {
        center.marker.y = y
        markerDirty = true
        renderer.shadowMap.needsUpdate = true
      }
      center.marker.element.querySelector('em')!.style.width = `${Math.max(0, keep.hp / keep.maxHp * 100)}%`
    }
    for (const el of turrets) {
      const turret = view.turrets[el.side][el.slot]
      const signature = `${turret.kind}-${turret.tier}-${turret.hp <= 0}`
      if (signature !== el.signature) {
        el.model?.removeFromParent()
        el.model = turretModel(el.side, turret.kind, turret.tier, turret.hp <= 0)
        el.model.position.x = el.x
        scene.add(el.model)
        el.signature = signature
        markerDirty = true
        renderer.shadowMap.needsUpdate = true
      }
      if (turret.strike && turret.strike.tick > el.lastStrike) {
        el.lastStrike = turret.strike.tick
        if (view.tick - turret.strike.tick < 3) shoot(el.x, 3.4, 0, turret.strike, turret.kind === 'frost' ? 0x97e5f8 : 0xffba6e, turret.kind === 'mortar' ? 5.1 : 1.0)
      }
      el.marker.y = turret.hp > 0 ? 4.35 + (turret.tier - 1) * .45 : 1.18
      el.marker.element.classList.toggle('ruined', turret.hp <= 0)
      el.marker.element.querySelector('em')!.style.width = `${Math.max(0, turret.hp / turret.maxHp * 100)}%`
    }
    const active = new Set<number>()
    for (const unit of view.units) {
      active.add(unit.id)
      let mesh = units.get(unit.id)
      if (!mesh) {
        const group = new T.Group()
        const figure = createFigure(unit.kind, unit.side)
        const model = figure?.model ?? unitModel(unit.kind, unit.side)
        model.scale.setScalar(unit.kind === 'ram' ? 1.2 : 1.48)
        model.rotation.y = unit.side === 0 ? 0 : Math.PI
        group.position.set(unit.x, .15, unit.z)
        group.add(model)
        const health = new T.Mesh(healthGeometry, healthMaterial[unit.side])
        health.position.y = unit.kind === 'cavalry' ? 4.70 : 3.30
        group.add(health)
        scene.add(group)
        mesh = { figure, group, model, health, targetX: unit.x, targetZ: unit.z, unit, hit: 0 }
        units.set(unit.id, mesh)
      }
      if (unit.nextAttack > mesh.unit.nextAttack) {
        mesh.hit = performance.now()
        if (unit.strike && (unit.kind === 'archer' || unit.kind === 'mage' || unit.kind === 'healer')) {
          const color = unit.kind === 'mage' ? 0xe2a0f3 : unit.kind === 'healer' ? 0xffdd89 : 0xe9ce9d
          shoot(unit.x, 2.05, unit.z, unit.strike, color, unit.kind === 'archer' ? 1.8 : 1.1)
        }
      }
      mesh.targetX = unit.x
      mesh.targetZ = unit.z
      mesh.unit = unit
      mesh.health.scale.x = Math.max(.03, unit.hp / unit.maxHp)
    }
    for (const [id, mesh] of units) if (!active.has(id)) {
      mesh.figure?.release()
      mesh.group.removeFromParent()
      units.delete(id)
    }
    for (const event of view.events) if (event.id > lastEvent) {
      if (view.tick - event.tick < 30) pulse(event)
      lastEvent = event.id
    }
  }
  function draw(time: number) {
    if (disposed) return
    frame = requestAnimationFrame(draw)
    if ((!dirty && !pulses.length && !projectiles.length && !bombardMarkers.size && time > animatedUntil) || time - lastTime < 31) return
    dirty = false
    const delta = clamp(time - lastTime, 0, 90)
    lastTime = time
    const easing = 1 - Math.exp(-delta / 55)
    for (const { figure, group, model, health, targetX, targetZ, unit, hit } of units.values()) {
      const travel = targetX - group.position.x
      const moving = Math.abs(travel) > .08
      if (moving) model.rotation.y = travel > 0 ? 0 : Math.PI
      group.position.x += (targetX - group.position.x) * easing
      group.position.z += (targetZ - group.position.z) * easing
      figure?.animate(moving, time - hit < 110, delta / 1000)
      model.position.y = moving && !figure ? Math.abs(Math.sin(time / 76 + unit.id)) * .21 : 0
      model.rotation.z = hit > 0 && time - hit < 160 ? Math.sin((time - hit) / 160 * Math.PI) * (unit.side === 0 ? -.17 : .17) : 0
      health.quaternion.copy(camera.quaternion)
    }
    for (let index = pulses.length - 1; index >= 0; index--) {
      const current = pulses[index]
      const progress = (time - current.start) / current.duration
      if (progress >= 1) {
        current.mesh.removeFromParent()
        ;(current.mesh.material as T.Material).dispose()
        pulses.splice(index, 1)
      } else {
        current.mesh.position.set(current.x, .30, 0)
        current.mesh.scale.setScalar(.33 + progress * current.scale)
        ;(current.mesh.material as T.MeshBasicMaterial).opacity = (1 - progress) * .84
      }
    }
    for (let index = projectiles.length - 1; index >= 0; index--) {
      const shot = projectiles[index]
      const progress = (time - shot.start) / shot.duration
      if (progress >= 1) {
        shot.mesh.removeFromParent()
        ;(shot.mesh.material as T.Material).dispose()
        projectiles.splice(index, 1)
      } else {
        shot.mesh.position.lerpVectors(shot.from, shot.to, progress)
        shot.mesh.position.y += Math.sin(progress * Math.PI) * shot.arc
      }
    }
    warningMaterial.opacity = .48 + Math.sin(time / 110) * .23
    if (markerDirty) for (const item of allMarkers) {
      projected.set(item.x, item.y, item.z).project(camera)
      item.element.style.transform = `translate3d(${(projected.x / 2 + .5) * width}px,${(.5 - projected.y / 2) * height}px,0) translate(-50%,-100%)`
    }
    markerDirty = false
    renderer.render(scene, camera)
  }
  frame = requestAnimationFrame(draw)
  return {
    update,
    aim(active: boolean) {
      aiming = active
      root.classList.toggle('aiming', active)
      if (!active) reticle.visible = false
      dirty = true
    },
    zoom(active: boolean) {
      zoom = active ? (width < 720 ? 2 : 1.68) : 1
      const furthest = latest?.units.filter(unit => unit.side === latest?.side).sort((a, b) => (a.x - b.x) * (a.side === 0 ? -1 : 1))[0]?.x
      centerX = active ? clamp(furthest ?? 0, -38, 38) : 0
      fit()
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      resize.disconnect()
      for (const mesh of units.values()) mesh.figure?.release()
      renderer.dispose()
      labels.remove()
      renderer.domElement.remove()
    },
  }
}
function createFallback(root: HTMLElement, select: (target: Target) => void) {
  const canvas = document.createElement('canvas')
  canvas.className = 'arena-canvas'
  canvas.setAttribute('aria-label', 'Live battlefield')
  root.prepend(canvas)
  let view: MatchView | null = null
  let aiming = false
  let disposed = false
  const ctx = canvas.getContext('2d')
  const palette = ['#78d1b2', '#fd926f']
  function draw() {
    if (disposed || !ctx) return
    const width = canvas.width
    const height = canvas.height
    const px = (x: number) => width * (.5 + x / 150)
    const middle = height * .55
    ctx.fillStyle = '#383a32'
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = '#716349'
    ctx.fillRect(0, middle - 25, width, 51)
    ctx.strokeStyle = '#a59266'
    ctx.setLineDash([3, 5])
    ctx.beginPath()
    ctx.moveTo(width / 2, middle - 76)
    ctx.lineTo(width / 2, middle + 76)
    ctx.stroke()
    ctx.setLineDash([])
    if (!view) return
    for (const side of [0, 1] as const) {
      ctx.fillStyle = palette[side]
      for (const item of [view.keeps[side], ...view.turrets[side]]) {
        if (item.hp <= 0) continue
        const big = Math.abs(item.x) === KEEP_X
        const size = big ? 30 : 15
        ctx.globalAlpha = .62
        ctx.fillRect(px(item.x) - size / 2, middle - size * 1.9, size, size * 1.9)
        ctx.globalAlpha = 1
        ctx.fillRect(px(item.x) - size / 2, middle - size * 2.1, size * item.hp / item.maxHp, 3)
      }
    }
    for (const unit of view.units) {
      ctx.fillStyle = palette[unit.side]
      const x = px(unit.x)
      const z = middle + unit.z * 5 + 10
      const size = UNIT[unit.kind].slots + 2
      ctx.fillRect(x - size / 2, z, size, size)
    }
  }
  const resize = new ResizeObserver(() => {
    canvas.width = root.clientWidth
    canvas.height = root.clientHeight
    draw()
  })
  resize.observe(root)
  canvas.addEventListener('pointerup', event => {
    if (!aiming || !view) return
    const rect = canvas.getBoundingClientRect()
    const x = clamp(((event.clientX - rect.left) / rect.width - .5) * 150, -KEEP_X, KEEP_X)
    const turret = view.turrets[view.side].find(item => Math.abs(item.x - x) < 5)
    select({ x, slot: turret?.slot })
  })
  return {
    update(next: MatchView) { view = next; draw() },
    aim(active: boolean) { aiming = active; root.classList.toggle('aiming', active) },
    zoom(_active: boolean) {},
    dispose() { disposed = true; resize.disconnect(); canvas.remove() },
  }
}
