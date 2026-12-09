import * as T from 'three'
import { KEEP_X, TICK_RATE, TURRET_NAMES, UNIT, direction as sideDirection } from '../game/catalog.js'
import { HERO, HERO_DEPTH, lineDirection } from '../game/heroes.js'
import type { HeroView, MatchView } from '../game/protocol.js'
import type { GameEvent, HeroPoint, Side, Strike, TurretSlot, Unit } from '../game/types.js'
import { wellInsideVision } from '../game/vision.js'
import type { DecorationName } from './asset-manifest.js'
import { loadFieldAssets } from './field-assets.js'
import { createFigure, loadFigures } from './figures.js'
import { faction, keepModel, material, piece, turretModel, unitModel } from './geometry.js'
import { createStructureFx } from './structure-fx.js'
import { createBattleFog } from './battle-fog.js'
import { battleCamera, bindBattleInput, type ArenaInput } from './camera.js'
import { createDamageNumbers } from './damage-numbers.js'
import { createHeroArt } from './hero-art.js'
import { HERO_COLORS, createHeroEffects, heroAimPreview, type HeroAimPreview, type HeroMarkerState } from './hero-effects.js'
import { createHeroMotion } from './hero-motion.js'
import { detectDashTrail, diffDamageNumbers, windupProgress, type DashSegment } from './hero-readability.js'
import { createTrack, trackMoving, trackPush, trackSample, turnToward, unitHeading, type Track } from './motion.js'

type Target = { x: number; slot?: TurretSlot }
type Marker = { element: HTMLElement; em: HTMLElement | null; x: number; y: number; z: number }
type UnitMesh = {
  figure: ReturnType<typeof createFigure>
  group: T.Group
  model: T.Group
  health: T.Mesh
  shadow: T.Mesh
  unit: Unit
  hit: number
  hurt: number
  tick: number
  track: Track
  facing: number
  walk: number
  walkTarget: number
  bar: number
  barTarget: number
  enemyAngle: number | null
  removing: { mode: 'death' | 'fade'; at: number } | null
}
type HeroMesh = {
  art: ReturnType<ReturnType<typeof createHeroArt>['create']>
  group: T.Group
  motion: ReturnType<typeof createHeroMotion>
  hero: HeroView
  healthGroup: T.Group
  health: T.Mesh
  levelBadge: T.Mesh
  shadow: T.Mesh
  level: number
  hit: number
  defeated: number
}
type Projectile = { mesh: T.Mesh; start: number; duration: number; from: T.Vector3; to: T.Vector3; arc: number }
type Pulse = { mesh: T.Mesh; material: T.MeshBasicMaterial; start: number; duration: number; x: number; scale: number }
const stone = [0x666453, 0x756d56, 0x84765b, 0x72634e, 0x685c49, 0x8d795c, 0x615743]
const forest = [0x293a30, 0x354737, 0x3e4c36, 0x434832, 0x4a5039, 0x536046]
const dirt = [0x5c5745, 0x625946, 0x655c45, 0x554d40, 0x5d5344, 0x665746, 0x5f553f]
const meadow = [0x3a4d38, 0x48553a, 0x40543d, 0x566244, 0x4b5e41]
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
    const color = new T.Color(sample(Math.abs(z) < 9.7 ? dirt : z < -12 ? forest : meadow))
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
  const grass = new T.InstancedMesh(
    new T.ConeGeometry(.23, .9, 3), new T.MeshStandardMaterial({ roughness: 1, flatShading: true }), 256,
  )
  for (let i = 0; i < grass.count; i++) {
    const distance = 8.15 + (i % 7) * .38 + rng() * 6.5
    const x = (Math.floor(i / 7) * 4.15 - 75) + rng() * 2.2
    const height = .25 + rng() * .6
    dummy.position.set(x, -.16 + height * .25, distance * (i % 2 ? 1 : -1))
    dummy.rotation.set(rng() * .3, rng() * Math.PI * 2, (rng() - .5) * .48)
    dummy.scale.set(1 + rng() * .7, height, .7 + rng() * .85)
    dummy.updateMatrix()
    grass.setMatrixAt(i, dummy.matrix)
    grass.setColorAt(i, new T.Color(sample(meadow)))
  }
  grass.receiveShadow = true
  scene.add(grass)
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

export function createArena(root: HTMLElement, select: (target: Target) => void, controls: ArenaInput = {}) {
  let renderer: T.WebGLRenderer
  try {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' })
  } catch {
    return createFallback(root, select, controls)
  }
  renderer.domElement.className = 'arena-canvas'
  renderer.domElement.setAttribute('aria-label', 'Live battlefield')
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.55))
  renderer.shadowMap.enabled = !matchMedia('(max-width: 600px)').matches
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.16
  renderer.outputColorSpace = T.SRGBColorSpace
  root.prepend(renderer.domElement)
  const scene = new T.Scene()
  scene.background = new T.Color(0x44483b)
  scene.fog = new T.FogExp2(0x555c51, .009)
  scene.add(new T.HemisphereLight(0xffe5bd, 0x655f50, 2.25))
  const sunlight = new T.DirectionalLight(0xffdb9b, 3.5)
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
  const fieldFog = createBattleFog(scene)
  const heroArt = createHeroArt()
  const heroEffects = createHeroEffects(scene)
  const damageNumbers = createDamageNumbers(root)
  const structureFx = createStructureFx(scene)

  const labels = document.createElement('div')
  labels.className = 'arena-labels'
  root.append(labels)
  const marker = (html: string, x: number, y: number, z: number, kind: string): Marker => {
    const element = document.createElement('div')
    element.className = `field-marker ${kind}`
    element.innerHTML = html
    labels.append(element)
    return { element, em: element.querySelector('em'), x, y, z }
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
  const fieldCamera = battleCamera()
  const camera = fieldCamera.camera
  const projected = new T.Vector3()
  const sample = { x: 0, z: 0, t: 0 }
  const units = new Map<number, UnitMesh>()
  const heroes = new Map<Side, HeroMesh>()
  const healthGeometry = new T.PlaneGeometry(1.16, .135)
  const heroHealthGeometry = new T.PlaneGeometry(2, .2)
  const heroHealthTrackGeometry = new T.PlaneGeometry(2.06, .26)
  const heroHealthTrackMaterial = new T.MeshBasicMaterial({ color: 0x161514, transparent: true, opacity: .82, side: T.DoubleSide })
  const heroLevelGeometry = new T.PlaneGeometry(.58, .58)
  const levelMaterials = new Map<string, T.MeshBasicMaterial>()
  function levelBadgeMaterial(level: number, side: Side) {
    const key = `${side}:${level}`
    let mat = levelMaterials.get(key)
    if (mat) return mat
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.fillStyle = '#1b1814'
      ctx.fillRect(4, 4, 56, 56)
      ctx.strokeStyle = side === 0 ? '#84d4b5' : '#fc9878'
      ctx.lineWidth = 5
      ctx.strokeRect(6, 6, 52, 52)
      ctx.fillStyle = '#f3e3ca'
      ctx.font = '700 34px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(level), 32, 34)
    }
    const texture = new T.CanvasTexture(canvas)
    texture.colorSpace = T.SRGBColorSpace
    mat = new T.MeshBasicMaterial({ map: texture, transparent: true, side: T.DoubleSide, depthWrite: false })
    levelMaterials.set(key, mat)
    return mat
  }
  const healthMaterial = [new T.MeshBasicMaterial({ color: faction[0], side: T.DoubleSide }), new T.MeshBasicMaterial({ color: faction[1], side: T.DoubleSide })]
  const blobTexture = (() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const ctx = canvas.getContext('2d')
    if (ctx) {
      const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62)
      gradient.addColorStop(0, 'rgba(0,0,0,.66)')
      gradient.addColorStop(.55, 'rgba(0,0,0,.34)')
      gradient.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, 128, 128)
    }
    return new T.CanvasTexture(canvas)
  })()
  const blobGeometry = new T.PlaneGeometry(1, 1)
  const blobMaterial = new T.MeshBasicMaterial({ map: blobTexture, transparent: true, depthWrite: false })
  function blobShadow(size: number) {
    const shadow = new T.Mesh(blobGeometry, blobMaterial)
    shadow.rotation.x = -Math.PI / 2
    shadow.scale.setScalar(size)
    return shadow
  }
  const projectileMaterials = new Map<number, T.MeshBasicMaterial>()
  function projectileMaterial(color: number) {
    let mat = projectileMaterials.get(color)
    if (!mat) {
      mat = new T.MeshBasicMaterial({ color })
      projectileMaterials.set(color, mat)
    }
    return mat
  }
  const pulses: Pulse[] = []
  const pulsePool: { mesh: T.Mesh; material: T.MeshBasicMaterial }[] = []
  const projectiles: Projectile[] = []
  const projectilePool: Projectile[] = []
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
  let heroAim: HeroAimPreview | null = null
  let hovered: HeroPoint | undefined
  let wasInMatch = false
  let width = 1
  let height = 1
  let lastEvent = 0
  let frame = 0
  let lastTime = 0
  let inputTime = 0
  let animatedUntil = 0
  let disposed = false

  function fit() {
    width = Math.max(1, root.clientWidth)
    height = Math.max(1, root.clientHeight)
    fieldCamera.resize(width, height)
    renderer.setSize(width, height, false)
    dirty = markerDirty = true
  }
  const resize = new ResizeObserver(fit)
  resize.observe(root)
  fit()
  const pointInput = bindBattleInput(renderer.domElement, fieldCamera, () => wasInMatch, (point, button, touch) => {
    if (!latest) return
    const primary = button === 0 || touch
    if (aiming && primary) {
      const slot = turrets.find(item => item.side === latest?.side && Math.hypot(item.x - point.x, point.z) < 4.3)?.slot
      select({ x: point.x, slot })
    } else if (primary && controls.cast?.(point)) {
      return
    } else if ((button === 2 || touch) && latest.heroes?.[latest.side]?.hp) controls.move?.(point, true)
  }, point => {
    hovered = point
    reticle.visible = Boolean(aiming && hovered)
    if (aiming && hovered) {
      reticle.position.x = clamp(hovered.x, -KEEP_X, KEEP_X)
      reticle.scale.setScalar(3.6)
    }
    if (heroAim || aiming) dirty = true
  }, point => controls.move?.(point), () => !aiming && !heroAim && Boolean(latest && latest.winner === null && latest.heroes?.[latest.side]?.hp))
  for (const item of turrets) {
    item.marker.element.addEventListener('pointerup', () => {
      if (aiming) select({ x: item.x, slot: item.side === latest?.side ? item.slot : undefined })
    })
  }
  function pulse(event: GameEvent) {
    if (event.x === undefined || (event.kind !== 'impact' && event.kind !== 'turretDown' && event.kind !== 'release' && event.kind !== 'rebuild')) return
    const slot = pulsePool.pop() ?? (() => {
      const material = new T.MeshBasicMaterial({ transparent: true, side: T.DoubleSide, depthWrite: false })
      return { mesh: new T.Mesh(pulseGeometry, material), material }
    })()
    const mesh = slot.mesh
    mesh.material = slot.material
    slot.material.color.setHex(event.kind === 'turretDown' ? 0xff985e : event.side === undefined ? 0xe1b381 : faction[event.side])
    slot.material.opacity = .86
    mesh.rotation.x = -Math.PI / 2
    scene.add(mesh)
    pulses.push({ mesh, material: slot.material, x: event.x, start: performance.now(), duration: event.kind === 'turretDown' ? 1100 : 580, scale: event.kind === 'impact' ? 5.5 : 4.5 })
  }
  function shoot(x: number, y: number, z: number, hit: Strike, color: number, arc: number) {
    const shot = projectilePool.pop() ?? {
      mesh: new T.Mesh(projectileGeometry), start: 0, duration: 0, from: new T.Vector3(), to: new T.Vector3(), arc: 0,
    }
    shot.mesh.material = projectileMaterial(color)
    shot.mesh.position.set(x, y, z)
    shot.from.copy(shot.mesh.position)
    shot.to.set(hit.x, .9, hit.z)
    shot.start = performance.now()
    shot.duration = arc > 3 ? 440 : 270
    shot.arc = arc
    scene.add(shot.mesh)
    projectiles.push(shot)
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
  function syncHeroes(view: MatchView, reset: boolean) {
    for (const side of [0, 1] as const) {
      const hero = view.heroes?.[side]
      let mesh = heroes.get(side)
      if (!hero || reset || mesh && mesh.hero.kind !== hero.kind) {
        mesh?.art.dispose()
        mesh?.group.removeFromParent()
        heroes.delete(side)
        mesh = undefined
      }
      if (!hero) continue
      if (!mesh) {
        const art = heroArt.create(hero.kind, side)
        art.root.rotation.y = sideDirection(side) * Math.PI / 2
        const group = new T.Group()
        group.add(art.root)
        const healthGroup = new T.Group()
        healthGroup.position.y = 4.12
        const track = new T.Mesh(heroHealthTrackGeometry, heroHealthTrackMaterial)
        track.position.z = -.005
        const health = new T.Mesh(heroHealthGeometry, healthMaterial[side])
        const levelBadge = new T.Mesh(heroLevelGeometry, levelBadgeMaterial(hero.level, side))
        levelBadge.position.set(-1.38, 0, .005)
        healthGroup.add(track, health, levelBadge)
        group.add(healthGroup)
        const shadow = blobShadow(2.5)
        shadow.position.y = -.05
        group.add(shadow)
        group.position.set(hero.x, .15, hero.z)
        scene.add(group)
        mesh = { art, group, motion: createHeroMotion(hero), hero, healthGroup, health, levelBadge, shadow, level: hero.level, hit: 0, defeated: hero.hp > 0 ? 0 : performance.now() }
        heroes.set(side, mesh)
      }
      if (hero.hp <= 0 && mesh.hero.hp > 0) mesh.defeated = performance.now()
      if (hero.strike && hero.strike.tick !== mesh.hero.strike?.tick && view.tick - hero.strike.tick <= 2) {
        mesh.hit = performance.now()
        const attack = !view.events.some(event => event.kind === 'heroSkill' && event.side === side && event.tick === hero.strike?.tick)
        if (attack && hero.kind !== 'vanguard') shoot(hero.x, 2.25, hero.z, hero.strike, faction[side], hero.kind === 'ranger' ? .48 : 1.35)
      }
      if (hero.level !== mesh.level) {
        mesh.level = hero.level
        mesh.levelBadge.material = levelBadgeMaterial(hero.level, side)
      }
      mesh.health.scale.x = Math.max(.02, hero.hp / hero.maxHp)
      mesh.healthGroup.visible = hero.hp > 0
      mesh.hero = hero
      mesh.motion.sync(hero, view.tick)
    }
  }
  function disposeUnitMesh(id: number, mesh: UnitMesh) {
    mesh.figure?.release()
    ;(mesh.health.material as T.Material).dispose()
    mesh.group.removeFromParent()
    units.delete(id)
  }
  // Turret models are freshly merged per rebuild, so their geometry is ours to dispose.
  function disposeModel(model: T.Object3D) {
    model.traverse(child => { if (child instanceof T.Mesh) child.geometry.dispose() })
    model.removeFromParent()
  }
  function update(view: MatchView) {
    const now = performance.now()
    const inMatch = Boolean(root.closest('.in-match'))
    const reset = !latest || inMatch !== wasInMatch || view.side !== latest.side || view.tick < latest.tick
    if (reset) {
      lastEvent = 0
      heroEffects.reset()
      damageNumbers.clear()
      for (const turret of turrets) turret.lastStrike = -1
      for (const [id, mesh] of [...units]) disposeUnitMesh(id, mesh)
      const hero = view.heroes?.[view.side]
      fieldCamera.enter(inMatch, hero ?? { x: inMatch ? -sideDirection(view.side) * 39 : 0, z: 0 }, Boolean(hero))
      markerDirty = true
    } else if (latest) {
      for (const side of [0, 1] as const) {
        const dash = detectDashTrail(latest.heroes?.[side], view.heroes?.[side])
        if (dash) heroEffects.dash(dash, now)
      }
      const deltas = diffDamageNumbers(latest, view)
      if (deltas.length) damageNumbers.push(deltas, now)
    }
    wasInMatch = inMatch
    syncBombards(view)
    fieldFog.update(view.visibility, inMatch && view.winner === null)
    syncHeroes(view, reset)
    heroEffects.overlays(view, now)
    dirty = true
    if (inMatch && (view.units.length || view.heroes)) animatedUntil = now + 420
    latest = view
    for (const center of centers) {
      const side = center.anchor.position.x < 0 ? 0 : 1
      const keep = view.keeps[side]
      const visible = !inMatch || keep.visible
      if (center.anchor.visible !== visible) renderer.shadowMap.needsUpdate = true
      center.anchor.visible = visible
      center.marker.element.hidden = !center.anchor.visible
      center.anchor.scale.y = keep.hp > 0 || !inMatch ? 1 + ((view.players[side].keep ?? 1) - 1) * .11 : .24
      const y = 8.8 * center.anchor.scale.y
      if (center.marker.y !== y) {
        center.marker.y = y
        markerDirty = true
        renderer.shadowMap.needsUpdate = true
      }
      if (center.marker.em) center.marker.em.style.width = `${Math.max(0, keep.hp / keep.maxHp * 100)}%`
    }
    for (const el of turrets) {
      const turret = view.turrets[el.side][el.slot]
      const visible = !inMatch || turret.visible
      el.marker.element.hidden = !visible
      if (!visible) {
        if (el.model?.visible) {
          el.model.visible = false
          renderer.shadowMap.needsUpdate = true
        }
        continue
      }
      if (el.model && !el.model.visible) {
        el.model.visible = true
        renderer.shadowMap.needsUpdate = true
      }
      const signature = `${turret.kind}-${turret.tier}-${turret.hp <= 0 && inMatch}`
      if (signature !== el.signature) {
        if (el.model) disposeModel(el.model)
        el.model = turretModel(el.side, turret.kind, turret.tier, turret.hp <= 0 && inMatch)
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
      if (el.marker.em) el.marker.em.style.width = `${Math.max(0, turret.hp / turret.maxHp * 100)}%`
    }
    structureFx.sync(view, [centers[0].anchor.scale.y, centers[1].anchor.scale.y])
    const active = new Set<number>()
    const foes: [Unit[], Unit[]] = [[], []]
    for (const unit of view.units) if (unit.hp > 0) foes[unit.side === 0 ? 1 : 0].push(unit)
    for (const unit of view.units) {
      active.add(unit.id)
      let mesh = units.get(unit.id)
      if (!mesh) {
        const group = new T.Group()
        const figure = createFigure(unit.kind, unit.side)
        const model = figure?.model ?? unitModel(unit.kind, unit.side)
        model.scale.setScalar(unit.kind === 'ram' ? 1.2 : 1.48)
        const facing = unit.side === 0 ? 0 : Math.PI
        model.rotation.y = facing
        group.position.set(unit.x, .15, unit.z)
        group.add(model)
        const healthMaterialClone = healthMaterial[unit.side].clone()
        healthMaterialClone.transparent = true
        healthMaterialClone.depthWrite = false
        healthMaterialClone.opacity = 0
        const health = new T.Mesh(healthGeometry, healthMaterialClone)
        health.position.y = unit.kind === 'cavalry' ? 4.70 : 3.30
        health.visible = false
        group.add(health)
        const shadow = blobShadow(unit.kind === 'ram' ? 2.6 : 1.35)
        shadow.position.y = -.05
        group.add(shadow)
        scene.add(group)
        mesh = {
          figure, group, model, health, shadow, unit, hit: 0, hurt: 0, tick: -1,
          track: createTrack(unit.x, unit.z, now), facing, walk: 0, walkTarget: 0,
          bar: 0, barTarget: 0, enemyAngle: null, removing: null,
        }
        units.set(unit.id, mesh)
      } else if (mesh.removing) {
        mesh.removing = null
        mesh.group.visible = true
        mesh.group.scale.setScalar(1)
        mesh.group.position.y = .15
        mesh.model.rotation.z = 0
        mesh.shadow.visible = true
        ;(mesh.health.material as T.MeshBasicMaterial).opacity = mesh.bar
        mesh.health.visible = mesh.bar > .015
        mesh.track = createTrack(unit.x, unit.z, now)
      }
      if (unit.strike && unit.strike.tick !== mesh.unit.strike?.tick) {
        mesh.hit = now
        if (unit.kind === 'archer' || unit.kind === 'mage' || unit.kind === 'healer') {
          const color = unit.kind === 'mage' ? 0xe2a0f3 : unit.kind === 'healer' ? 0xffdd89 : 0xe9ce9d
          shoot(unit.x, 2.05, unit.z, unit.strike, color, unit.kind === 'archer' ? 1.8 : 1.1)
        }
      }
      if (unit.hp < mesh.unit.hp) {
        mesh.hit = now
        mesh.hurt = now
      }
      if (view.tick !== mesh.tick) {
        mesh.tick = view.tick
        trackPush(mesh.track, unit.x, unit.z, now)
        mesh.walkTarget = trackMoving(mesh.track, now) ? 1 : 0
      }
      let enemyAngle: number | null = null
      let nearest = 4.4
      for (const foe of foes[unit.side]) {
        const gap = Math.hypot(foe.x - unit.x, foe.z - unit.z)
        if (gap < nearest) {
          nearest = gap
          enemyAngle = unitHeading(foe.x - unit.x, foe.z - unit.z)
        }
      }
      mesh.enemyAngle = enemyAngle
      mesh.barTarget = unit.hp < unit.maxHp || now - mesh.hurt < 2400 ? 1 : 0
      mesh.unit = unit
      mesh.health.scale.x = Math.max(.03, unit.hp / unit.maxHp)
    }
    for (const mesh of units.values()) if (!active.has(mesh.unit.id) && !mesh.removing) {
      mesh.walkTarget = 0
      mesh.barTarget = 0
      mesh.shadow.visible = false
      // A vanished own unit is always a death. An enemy that slips out of fog
      // is not, unless its last position was comfortably inside our vision.
      const dead = mesh.unit.side === view.side || mesh.unit.hp <= 0
        || wellInsideVision(view.visibility, mesh.unit.x, mesh.unit.z)
      mesh.removing = { mode: dead ? 'death' : 'fade', at: now }
    }
    for (const event of view.events) if (event.id > lastEvent) {
      if (view.tick - event.tick < 15) {
        pulse(event)
        heroEffects.event(event, now, view)
      }
      lastEvent = event.id
    }
  }
  function draw(time: number) {
    if (disposed) return
    frame = requestAnimationFrame(draw)
    const inputDelta = Math.min(.06, (time - (inputTime || time)) / 1000)
    pointInput.step(time, inputDelta)
    controls.frame?.(time, inputDelta)
    inputTime = time
    if (time - lastTime < (width < 700 ? 19 : 12)) return
    const delta = clamp(time - lastTime, 0, 90)
    lastTime = time
    const local = latest ? heroes.get(latest.side) : undefined
    for (const mesh of heroes.values()) {
      const { art, group, hero, motion, healthGroup } = mesh
      const travel = motion.update(delta / 1000, time, mesh === local, latest?.winner === null)
      group.position.set(motion.pose.x, .15, motion.pose.z)
      group.visible = hero.hp > 0 || time - mesh.defeated < 1500
      const moving = Math.hypot(travel.x, travel.z) > .003
      const attacking = Boolean(hero.strike && time - mesh.hit < 405)
      if (attacking && hero.strike) {
        art.root.rotation.y = Math.atan2(hero.strike.x - group.position.x, hero.strike.z - group.position.z)
      } else if (moving) art.root.rotation.y = Math.atan2(travel.x, travel.z)
      art.update(delta / 1000, hero.hp <= 0 ? 'dead' : attacking ? 'attack' : moving ? 'move' : 'idle')
      healthGroup.quaternion.copy(camera.quaternion)
      mesh.shadow.visible = hero.hp > 0
    }
    if (fieldCamera.update(delta / 1000, local?.motion.pose)) dirty = markerDirty = true
    const castingFx = heroEffects.animate(time)
    const ownIntent = !heroAim && local && local.hero.hp > 0 ? local.hero.castIntent : undefined
    const focusPoint = local?.hero.hp ? local.hero.focusPoint : undefined
    const markerState = (side: Side): HeroMarkerState | null => {
      const mesh = heroes.get(side)
      if (!mesh || mesh.hero.hp <= 0) return null
      return {
        pose: mesh.motion.pose,
        recalling: Boolean(mesh.hero.recalling),
        shielded: Boolean(mesh.hero.shielded),
        stunned: Boolean(mesh.hero.stunned),
        slowed: Boolean(mesh.hero.slowed),
        taunting: Boolean(mesh.hero.taunting),
      }
    }
    const heroMarkers: [HeroMarkerState | null, HeroMarkerState | null] = [markerState(0), markerState(1)]
    const hasHeroStatuses = heroMarkers.some(m => m && (m.recalling || m.shielded || m.stunned || m.slowed || m.taunting))
    const hasDamageNumbers = damageNumbers.update(time, (x, y, z) => {
      projected.set(x, y, z).project(camera)
      return {
        x: (projected.x / 2 + .5) * width,
        y: (.5 - projected.y / 2) * height,
        visible: projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1.06 && Math.abs(projected.y) <= 1.08,
      }
    })
    const hasMarkers = Boolean(focusPoint || hasHeroStatuses || ownIntent)
    let unitsAnimating = false
    for (const mesh of units.values()) {
      if (mesh.removing || Math.abs(mesh.walk - mesh.walkTarget) > .01 || Math.abs(mesh.bar - mesh.barTarget) > .01) {
        unitsAnimating = true
        break
      }
    }
    if (!dirty && !castingFx && !hasMarkers && !hasDamageNumbers && !unitsAnimating && !pulses.length && !projectiles.length && !bombardMarkers.size && time > animatedUntil) return
    dirty = false
    const preview = heroAim ?? (ownIntent && local ? heroAimPreview(local.hero.kind, HERO[local.hero.kind].skills[ownIntent.skill]) : null)
    const aimTarget = heroAim
      ? (hovered && { x: clamp(hovered.x, -KEEP_X, KEEP_X), z: clamp(hovered.z, -HERO_DEPTH, HERO_DEPTH) })
      : ownIntent
    heroEffects.aim(preview, local?.motion.pose, aimTarget, Boolean(ownIntent), latest?.side ?? 0)
    heroEffects.markers(focusPoint, heroMarkers, time)
    const seconds = delta / 1000
    for (const [id, mesh] of units) {
      const { figure, group, model, health, unit, track } = mesh
      if (mesh.removing) {
        const duration = mesh.removing.mode === 'death' ? 340 : 190
        const progress = clamp((time - mesh.removing.at) / duration, 0, 1)
        const eased = 1 - (1 - progress) * (1 - progress)
        model.position.y = 0
        if (mesh.removing.mode === 'death') {
          model.rotation.z = (unit.side === 0 ? -1 : 1) * eased * 1.45
          group.position.y = .15 - eased * .55
          group.scale.setScalar(1 - eased * .28)
        } else {
          group.position.y = .15 - eased * .5
          group.scale.setScalar(1 - eased * .6)
        }
        health.visible = false
        if (progress >= 1) disposeUnitMesh(id, mesh)
        continue
      }
      trackSample(track, time, sample)
      group.position.set(sample.x, .15, sample.z)
      mesh.walk += (mesh.walkTarget - mesh.walk) * (1 - Math.exp(-seconds / .075))
      const moving = mesh.walk > .5
      let heading = mesh.facing
      if (time - mesh.hit < 480 && unit.strike) {
        heading = unitHeading(unit.strike.x - sample.x, unit.strike.z - sample.z)
      } else if (mesh.walkTarget > .5) {
        const dx = track.toX - track.fromX
        const dz = track.toZ - track.fromZ
        if (dx * dx + dz * dz > 1e-6) heading = unitHeading(dx, dz)
      } else if (mesh.enemyAngle !== null) {
        heading = mesh.enemyAngle
      }
      mesh.facing = turnToward(mesh.facing, heading, seconds)
      model.rotation.y = mesh.facing
      figure?.animate(moving, time - mesh.hit < 110, seconds)
      model.position.y = !figure ? Math.abs(Math.sin(time / 76 + unit.id)) * .21 * mesh.walk : 0
      model.rotation.z = time - mesh.hit < 160 ? Math.sin((time - mesh.hit) / 160 * Math.PI) * (unit.side === 0 ? -.17 : .17) : 0
      health.quaternion.copy(camera.quaternion)
      mesh.bar += (mesh.barTarget - mesh.bar) * (1 - Math.exp(-seconds / .18))
      ;(health.material as T.MeshBasicMaterial).opacity = mesh.bar
      health.visible = mesh.bar > .015
    }
    for (let index = pulses.length - 1; index >= 0; index--) {
      const current = pulses[index]
      const progress = (time - current.start) / current.duration
      if (progress >= 1) {
        current.mesh.removeFromParent()
        pulsePool.push({ mesh: current.mesh, material: current.material })
        pulses.splice(index, 1)
      } else {
        current.mesh.position.set(current.x, .30, 0)
        current.mesh.scale.setScalar(.33 + progress * current.scale)
        current.material.opacity = (1 - progress) * .84
      }
    }
    for (let index = projectiles.length - 1; index >= 0; index--) {
      const shot = projectiles[index]
      const progress = (time - shot.start) / shot.duration
      if (progress >= 1) {
        shot.mesh.removeFromParent()
        projectilePool.push(shot)
        projectiles.splice(index, 1)
      } else {
        shot.mesh.position.lerpVectors(shot.from, shot.to, progress)
        shot.mesh.position.y += Math.sin(progress * Math.PI) * shot.arc
      }
    }
    warningMaterial.opacity = .48 + Math.sin(time / 110) * .23
    if (markerDirty) for (const item of allMarkers) {
      projected.set(item.x, item.y, item.z).project(camera)
      item.element.style.visibility = projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1.06
        || Math.abs(projected.y) > 1.08 ? 'hidden' : ''
      item.element.style.transform = `translate3d(${(projected.x / 2 + .5) * width}px,${(.5 - projected.y / 2) * height}px,0) translate(-50%,-100%)`
    }
    markerDirty = false
    structureFx.update(time)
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
    aimHero(preview: HeroAimPreview | null) { heroAim = preview; dirty = true },
    zoom: fieldCamera.zoom,
    focus: fieldCamera.focus,
    viewport: fieldCamera.viewport,
    screenDirection: fieldCamera.screenDirection,
    pan: fieldCamera.drag,
    heroPosition() { return latest ? heroes.get(latest.side)?.motion.pose : undefined },
    hoveredPoint() { return hovered && { x: clamp(hovered.x, -KEEP_X, KEEP_X), z: clamp(hovered.z, -HERO_DEPTH, HERO_DEPTH) } },
    setFollow: fieldCamera.setFollow,
    isFollowing: fieldCamera.isFollowing,
    queueHeroMove(point: HeroPoint, sequence: number) { if (latest) heroes.get(latest.side)?.motion.queue(point, sequence) },
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      resize.disconnect()
      fieldFog.dispose()
      heroEffects.dispose()
      damageNumbers.dispose()
      structureFx.dispose()
      pointInput.dispose()
      for (const [id, mesh] of [...units]) disposeUnitMesh(id, mesh)
      for (const mesh of heroes.values()) mesh.art.dispose()
      for (const turret of turrets) if (turret.model) disposeModel(turret.model)
      heroHealthTrackGeometry.dispose()
      heroHealthTrackMaterial.dispose()
      heroHealthGeometry.dispose()
      heroLevelGeometry.dispose()
      healthGeometry.dispose()
      healthMaterial[0].dispose()
      healthMaterial[1].dispose()
      blobTexture.dispose()
      blobGeometry.dispose()
      blobMaterial.dispose()
      projectileGeometry.dispose()
      for (const mat of projectileMaterials.values()) mat.dispose()
      for (const slot of pulsePool) slot.material.dispose()
      for (const ring of bombardMarkers.values()) ring.removeFromParent()
      bombardMarkers.clear()
      warningMaterial.dispose()
      ;(reticle.material as T.Material).dispose()
      pulseGeometry.dispose()
      for (const mat of levelMaterials.values()) {
        mat.map?.dispose()
        mat.dispose()
      }
      levelMaterials.clear()
      renderer.dispose()
      labels.remove()
      renderer.domElement.remove()
    },
  }
}
function hexRgba(hex: number, alpha: number) {
  return `rgba(${(hex >> 16) & 255}, ${(hex >> 8) & 255}, ${hex & 255}, ${alpha})`
}
function createFallback(root: HTMLElement, select: (target: Target) => void, controls: ArenaInput) {
  const canvas = document.createElement('canvas')
  canvas.className = 'arena-canvas'
  canvas.setAttribute('aria-label', 'Live battlefield')
  root.prepend(canvas)
  const damageNumbers = createDamageNumbers(root)
  let view: MatchView | null = null
  let viewTime = 0
  let inMatch = false
  let aiming = false
  let heroAim: HeroAimPreview | null = null
  let hovered: HeroPoint | undefined
  let dirty = true
  let frame = 0
  let last = 0
  const ctx = canvas.getContext('2d')
  const palette = ['#78d1b2', '#fd926f']
  const fieldCamera = battleCamera()
  const projected = new T.Vector3()
  const actors = new Map<Side, ReturnType<typeof createHeroMotion>>()
  const trails: Array<{ segment: DashSegment; start: number }> = []
  const input = bindBattleInput(canvas, fieldCamera, () => inMatch, (point, button, touch) => {
    if (!view) return
    const primary = button === 0 || touch
    if (aiming && primary) {
      const turret = view.turrets[view.side].find(item => Math.hypot(item.x - point.x, point.z) < 4.3)
      select({ x: point.x, slot: turret?.slot })
    } else if (primary && controls.cast?.(point)) {
      return
    } else if ((button === 2 || touch) && view.heroes?.[view.side]?.hp) controls.move?.(point, true)
  }, point => { hovered = point; dirty = true }, point => controls.move?.(point),
  () => !aiming && !heroAim && Boolean(view && view.winner === null && view.heroes?.[view.side]?.hp))
  function draw(time: number) {
    frame = requestAnimationFrame(draw)
    const delta = Math.min(.06, (time - (last || time)) / 1000)
    last = time
    input.step(time, delta)
    controls.frame?.(time, delta)
    const local = view && actors.get(view.side)
    for (const [side, actor] of actors) actor.update(delta, time, side === view?.side, view?.winner === null)
    const moved = fieldCamera.update(delta, local ? local.pose : undefined)
    const width = canvas.width
    const height = canvas.height
    const hasDamage = damageNumbers.update(time, (x, y, z) => {
      projected.set(x, y, z).project(fieldCamera.camera)
      return {
        x: width * (.5 + projected.x / 2),
        y: height * (.5 - projected.y / 2),
        visible: projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1.06 && Math.abs(projected.y) <= 1.08,
      }
    })
    const hasFx = Boolean(view && (view.heroZones.length || trails.length || view.heroes?.some(h => h && (h.windup || h.shielded || h.stunned || h.slowed || h.taunting || h.recalling))))
    if (!ctx || !view || (!dirty && !moved && !actors.size && !hasFx && !hasDamage)) return
    dirty = false
    const screen = (x: number, z: number, y = 0) => {
      projected.set(x, y, z).project(fieldCamera.camera)
      return { x: width * (.5 + projected.x / 2), y: height * (.5 - projected.y / 2) }
    }
    const lane = () => {
      ctx.beginPath()
      for (const [index, [x, z]] of [[-85, -7], [85, -7], [85, 7], [-85, 7]].entries()) {
        const position = screen(x, z)
        if (index) ctx.lineTo(position.x, position.y)
        else ctx.moveTo(position.x, position.y)
      }
      ctx.closePath()
      ctx.fill()
    }
    function circle(x: number, z: number, radius: number) {
      for (let i = 0; i <= 24; i++) {
        const angle = i / 24 * Math.PI * 2
        const p = screen(x + Math.cos(angle) * radius, z + Math.sin(angle) * radius)
        if (i) ctx!.lineTo(p.x, p.y)
        else ctx!.moveTo(p.x, p.y)
      }
      ctx!.closePath()
    }
    ctx.fillStyle = '#252d27'
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = '#3d3c32'
    lane()
    ctx.save()
    if (inMatch && view.winner === null) {
      ctx.beginPath()
      for (const { x, z, radius } of view.visibility.sources) circle(x, z, radius)
      ctx.clip()
    }
    ctx.fillStyle = '#52604c'
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = '#948064'
    lane()
    ctx.restore()
    function lineRect(origin: HeroPoint, to: HeroPoint, side: Side, length: number, lineWidth: number) {
      const { ux, uz } = lineDirection(origin, to, side)
      const px = -uz * (lineWidth / 2)
      const pz = ux * (lineWidth / 2)
      const corners = [
        screen(origin.x + px, origin.z + pz),
        screen(origin.x + ux * length + px, origin.z + uz * length + pz),
        screen(origin.x + ux * length - px, origin.z + uz * length - pz),
        screen(origin.x - px, origin.z - pz),
      ]
      ctx!.beginPath()
      ctx!.moveTo(corners[0].x, corners[0].y)
      for (let i = 1; i < 4; i++) ctx!.lineTo(corners[i].x, corners[i].y)
      ctx!.closePath()
    }
    const pulse = .5 + .5 * Math.sin(time / 180)
    for (const zone of view.heroZones) {
      const hex = zone.side === view.side ? HERO_COLORS[zone.kind] : 0xff6b57
      ctx.beginPath()
      circle(zone.x, zone.z, zone.radius)
      ctx.fillStyle = hexRgba(hex, zone.sentry ? .12 : .18)
      ctx.fill()
      ctx.strokeStyle = hexRgba(hex, .48 + pulse * .38)
      ctx.lineWidth = 1.4 + pulse * .9
      ctx.stroke()
      ctx.lineWidth = 1
      if (zone.sentry) {
        const center = screen(zone.x, zone.z, .6)
        ctx.fillStyle = '#2d3230'
        ctx.fillRect(center.x - 5, center.y - 5, 10, 10)
        ctx.fillStyle = hexRgba(hex, .95)
        ctx.fillRect(center.x - 3, center.y - 3, 6, 6)
      }
    }
    const subTick = viewTime > 0 ? Math.max(0, Math.min(1, (time - viewTime) / (1000 / TICK_RATE))) : 0
    for (const side of [0, 1] as const) {
      const hero = view.heroes?.[side]
      const windup = hero?.windup
      if (!hero || !windup) continue
      const hex = side === view.side ? HERO_COLORS[hero.kind] : 0xff6b57
      const progress = windupProgress(view.tick, windup.resolveAt, HERO[hero.kind].skills[windup.skill].windup ?? .5, subTick)
      if (windup.shape === 'line' && windup.originX !== undefined && windup.originZ !== undefined) {
        const origin = { x: windup.originX, z: windup.originZ }
        const length = windup.length ?? 10
        const w = windup.width ?? 1.4
        lineRect(origin, windup, side, length, w)
        ctx.fillStyle = hexRgba(hex, .15)
        ctx.fill()
        ctx.strokeStyle = hexRgba(hex, .85)
        ctx.stroke()
        lineRect(origin, windup, side, length * Math.max(.05, progress), w * .9)
        ctx.fillStyle = hexRgba(hex, .28 + progress * .32)
        ctx.fill()
      } else {
        const radius = windup.radius ?? 1
        ctx.beginPath()
        circle(windup.x, windup.z, radius)
        ctx.fillStyle = hexRgba(hex, .14)
        ctx.fill()
        ctx.strokeStyle = hexRgba(hex, .85)
        ctx.stroke()
        ctx.beginPath()
        circle(windup.x, windup.z, radius * Math.max(.08, progress))
        ctx.fillStyle = hexRgba(hex, .26 + progress * .3)
        ctx.fill()
      }
    }
    for (let index = trails.length - 1; index >= 0; index--) {
      const elapsed = (time - trails[index].start) / 420
      if (elapsed >= 1) {
        trails.splice(index, 1)
        continue
      }
      const { segment } = trails[index]
      const a = screen(segment.from.x, segment.from.z, .5)
      const b = screen(segment.to.x, segment.to.z, .5)
      ctx.save()
      ctx.strokeStyle = hexRgba(HERO_COLORS[segment.kind], (1 - elapsed) * .72)
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
      ctx.restore()
    }
    for (const side of [0, 1] as const) {
      ctx.fillStyle = palette[side]
      for (const item of [view.keeps[side], ...view.turrets[side]]) {
        if (inMatch && (!item.visible || item.hp <= 0)) continue
        const big = Math.abs(item.x) === KEEP_X
        const foot = screen(item.x, 0)
        const head = screen(item.x, 0, big ? 8 : 4.5)
        const size = Math.abs(foot.y - head.y) * .65
        ctx.globalAlpha = .75
        ctx.fillRect(head.x - size / 2, head.y, size, foot.y - head.y)
        ctx.globalAlpha = 1
        ctx.fillRect(head.x - size / 2, head.y - 6, size * item.hp / item.maxHp, 3)
      }
      const hero = view.heroes?.[side]
      const actor = actors.get(side)
      if (hero && hero.hp > 0 && actor) {
        if (hero.taunting) {
          ctx.beginPath()
          circle(actor.pose.x, actor.pose.z, 1.9 + Math.sin(time / 110) * .15)
          ctx.strokeStyle = '#ff3b3b'
          ctx.lineWidth = 2.2
          ctx.stroke()
          ctx.lineWidth = 1
        }
        if (hero.slowed) {
          ctx.beginPath()
          circle(actor.pose.x, actor.pose.z, 1.25)
          ctx.strokeStyle = '#74caff'
          ctx.lineWidth = 1.8
          ctx.stroke()
          ctx.lineWidth = 1
        }
        if (hero.recalling) {
          ctx.beginPath()
          circle(actor.pose.x, actor.pose.z, 1.45 + Math.sin(time / 120) * .15)
          ctx.strokeStyle = '#88e6ff'
          ctx.stroke()
        }
        const p = screen(actor.pose.x, actor.pose.z, 1.4)
        ctx.fillStyle = palette[side]
        ctx.beginPath()
        ctx.arc(p.x, p.y, 8, 0, 2 * Math.PI)
        ctx.fill()
        ctx.strokeStyle = '#fbdfaa'
        ctx.stroke()
        if (hero.shielded) {
          ctx.beginPath()
          ctx.arc(p.x, p.y, 12, 0, 2 * Math.PI)
          ctx.strokeStyle = '#7be8d0'
          ctx.lineWidth = 2
          ctx.stroke()
          ctx.lineWidth = 1
        }
        if (hero.stunned) {
          ctx.strokeStyle = '#ffd966'
          ctx.beginPath()
          ctx.ellipse(p.x, p.y - 11, 8, 3.5, 0, 0, Math.PI * 2)
          ctx.stroke()
          ctx.fillStyle = '#fff0a3'
          for (let i = 0; i < 3; i++) {
            const angle = time / 220 + (i / 3) * Math.PI * 2
            ctx.beginPath()
            ctx.arc(p.x + Math.cos(angle) * 8, p.y - 11 + Math.sin(angle) * 3.5, 2, 0, Math.PI * 2)
            ctx.fill()
          }
        }
        ctx.fillStyle = '#1b1814'
        ctx.fillRect(p.x - 14, p.y - 18, 28, 4)
        ctx.fillStyle = palette[side]
        ctx.fillRect(p.x - 14, p.y - 18, 28 * Math.max(0, hero.hp / hero.maxHp), 4)
        ctx.fillStyle = '#f3e3ca'
        ctx.font = '700 10px ui-monospace, monospace'
        ctx.textAlign = 'right'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(hero.level), p.x - 17, p.y - 16)
        ctx.fillStyle = palette[side]
      }
    }
    for (const unit of view.units) {
      ctx.fillStyle = palette[unit.side]
      const position = screen(unit.x, unit.z, 1.1)
      const size = UNIT[unit.kind].slots + 3
      ctx.fillRect(position.x - size / 2, position.y, size, size)
    }
    const ownHero = view.heroes?.[view.side]
    if (ownHero?.focusPoint) {
      ctx.beginPath()
      circle(ownHero.focusPoint.x, ownHero.focusPoint.z, 1.15)
      ctx.strokeStyle = '#ff7a63'
      ctx.stroke()
    }
    const intent = !heroAim && ownHero && ownHero.hp > 0 ? ownHero.castIntent : undefined
    const preview = heroAim ?? (intent && ownHero ? heroAimPreview(ownHero.kind, HERO[ownHero.kind].skills[intent.skill]) : null)
    if (preview && local) {
      if (preview.range > 0) {
        ctx.beginPath()
        circle(local.pose.x, local.pose.z, preview.range)
        ctx.strokeStyle = '#f0d196'
        ctx.stroke()
      }
      const aimPoint = heroAim ? hovered : intent
      if (preview.shape === 'line' && aimPoint) {
        lineRect(local.pose, aimPoint, view.side, preview.length ?? preview.range, preview.width ?? 1.4)
        ctx.fillStyle = 'rgba(240, 209, 150, 0.22)'
        ctx.fill()
        ctx.strokeStyle = '#f0d196'
        ctx.stroke()
      } else if (intent) {
        ctx.beginPath()
        circle(intent.x, intent.z, preview.radius)
        ctx.strokeStyle = '#f0d196'
        ctx.stroke()
      }
    }
  }
  const resize = new ResizeObserver(() => {
    canvas.width = Math.max(1, root.clientWidth)
    canvas.height = Math.max(1, root.clientHeight)
    fieldCamera.resize(canvas.width, canvas.height)
    dirty = true
  })
  resize.observe(root)
  frame = requestAnimationFrame(draw)
  return {
    update(next: MatchView) {
      const now = performance.now()
      const match = Boolean(root.closest('.in-match'))
      const reset = !view || inMatch !== match || next.side !== view.side || next.tick < view.tick
      if (reset) {
        const hero = next.heroes?.[next.side]
        fieldCamera.enter(match, hero ?? { x: match ? -sideDirection(next.side) * 39 : 0, z: 0 }, Boolean(hero))
        actors.clear()
        trails.length = 0
        damageNumbers.clear()
      } else if (view) {
        for (const side of [0, 1] as const) {
          const segment = detectDashTrail(view.heroes?.[side], next.heroes?.[side])
          if (segment) trails.push({ segment, start: now })
        }
        const deltas = diffDamageNumbers(view, next)
        if (deltas.length) damageNumbers.push(deltas, now)
      }
      inMatch = match
      for (const side of [0, 1] as const) {
        const hero = next.heroes?.[side]
        const actor = actors.get(side)
        if (!hero) actors.delete(side)
        else if (!actor) actors.set(side, createHeroMotion(hero))
        else actor.sync(hero, next.tick)
      }
      view = next
      viewTime = now
      dirty = true
    },
    aim(active: boolean) { aiming = active; root.classList.toggle('aiming', active) },
    aimHero(preview: HeroAimPreview | null) { heroAim = preview; dirty = true },
    zoom: fieldCamera.zoom,
    focus: fieldCamera.focus,
    viewport: fieldCamera.viewport,
    screenDirection: fieldCamera.screenDirection,
    pan: fieldCamera.drag,
    heroPosition() { return view ? actors.get(view.side)?.pose : undefined },
    hoveredPoint() { return hovered && { x: clamp(hovered.x, -KEEP_X, KEEP_X), z: clamp(hovered.z, -HERO_DEPTH, HERO_DEPTH) } },
    setFollow: fieldCamera.setFollow,
    isFollowing: fieldCamera.isFollowing,
    queueHeroMove(point: HeroPoint, sequence: number) { if (view) actors.get(view.side)?.queue(point, sequence) },
    dispose() { cancelAnimationFrame(frame); input.dispose(); resize.disconnect(); damageNumbers.dispose(); canvas.remove() },
  }
}
