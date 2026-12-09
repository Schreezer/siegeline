import * as T from 'three'
import type { GameEvent, Side, UnitKind } from '../game/types.js'

// Combat feedback: projectiles, impacts, explosions and the small stuff in
// between (melee sparks, death poofs, marching dust, scorch marks).
//
// Particles live in two InstancedMesh-free THREE.Points systems (one additive,
// one alpha-blended). Every particle is simulated in the vertex shader from its
// spawn time, so a live particle costs no CPU per frame; only spawns write to
// the buffers. Capacities are fixed and reused as ring buffers.

export type ShotStyle = 'arrow' | 'arcane' | 'bolt' | 'heal' | 'frost' | 'cannon'

const compact = typeof matchMedia === 'function' && matchMedia('(max-width: 600px)').matches
const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const countScale = compact ? .55 : 1
const sizeScale = compact ? .82 : 1
const count = (n: number) => Math.max(1, Math.round(n * countScale))

const MINT = 0x75cfb3
const CORAL = 0xf88362
const SPARK = 0xffe3ae
const STONE = 0x8d8371
const DIRT = 0x5e4e3b
const SMOKE = 0x6d6559
const DUST = 0xa89a83
const FROST = 0x9ee7fa
const MIST = 0xcdeef8
const ARCANE = 0xd8a8ff
const GOLD = 0xffdd89
const FIRE = 0xffab5c

const POINT_CAPACITY = compact ? 200 : 560
const SHARD_CAPACITY = 36
const BALL_CAPACITY = 8
const SCORCH_CAPACITY = compact ? 0 : 12
const RING_CAPACITY = 6

const SOFT_VERTEX = `
  attribute vec3 aVel;
  attribute float aBirth;
  attribute float aLife;
  attribute float aAlpha;
  attribute float aGravity;
  attribute float aDrag;
  attribute vec2 aSize;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uScale;
  uniform float uMaxSize;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float age = uTime - aBirth;
    if (age < 0.0 || age >= aLife || aAlpha <= 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vColor = vec3(0.0);
      vFade = 0.0;
      return;
    }
    float damp = aDrag > 0.0001 ? (1.0 - exp(-aDrag * age)) / aDrag : age;
    vec3 world = position + aVel * damp;
    world.y -= 0.5 * aGravity * age * age;
    vec4 view = modelViewMatrix * vec4(world, 1.0);
    gl_Position = projectionMatrix * view;
    float t = age / aLife;
    gl_PointSize = clamp(mix(aSize.x, aSize.y, t) * uScale / max(0.1, -view.z), 1.0, uMaxSize);
    vFade = aAlpha * smoothstep(0.0, 0.07, t) * (1.0 - smoothstep(0.55, 1.0, t));
    vColor = aColor;
  }
`
const SOFT_FRAGMENT = `
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float alpha = texture2D(uMap, gl_PointCoord).a * vFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(vColor, alpha);
    #include <colorspace_fragment>
  }
`

const FLAT_VERTEX = `
  attribute float aBirth;
  attribute float aLife;
  attribute float aAlpha;
  attribute vec2 aSize;
  attribute vec3 aColor;
  uniform float uTime;
  varying vec3 vColor;
  varying float vFade;
  varying vec2 vUv;
  void main() {
    float age = uTime - aBirth;
    float t = aLife > 0.0 ? age / aLife : 1.0;
    vUv = uv;
    vFade = (age < 0.0 || t >= 1.0) ? 0.0 : aAlpha * smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.7, 1.0, t));
    vColor = aColor;
    float grow = mix(aSize.x, aSize.y, clamp(t, 0.0, 1.0));
    vec4 world = instanceMatrix * vec4(position * grow, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * world;
  }
`
const RING_FRAGMENT = `
  varying vec3 vColor;
  varying float vFade;
  void main() {
    if (vFade <= 0.004) discard;
    gl_FragColor = vec4(vColor, vFade);
    #include <colorspace_fragment>
  }
`
const SCORCH_VERTEX = `
  attribute float aBirth;
  attribute float aLife;
  attribute float aAlpha;
  uniform float uTime;
  varying vec2 vUv;
  varying float vFade;
  void main() {
    float t = clamp((uTime - aBirth) / aLife, 0.0, 1.0);
    vUv = uv;
    vFade = aAlpha * smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.45, 1.0, t));
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`
const SCORCH_FRAGMENT = `
  uniform sampler2D uMap;
  varying vec2 vUv;
  varying float vFade;
  void main() {
    vec4 texel = texture2D(uMap, vUv);
    float alpha = texel.a * vFade;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(texel.rgb, alpha);
    #include <colorspace_fragment>
  }
`

let seed = 9137
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const rand = (min: number, max: number) => min + random() * (max - min)

function softTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 1, 32, 32, 31)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(.42, 'rgba(255,255,255,.76)')
    gradient.addColorStop(.78, 'rgba(255,255,255,.22)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 64, 64)
  }
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

function scorchTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const gradient = ctx.createRadialGradient(64, 64, 5, 64, 64, 62)
    gradient.addColorStop(0, 'rgba(22,16,11,.98)')
    gradient.addColorStop(.35, 'rgba(32,24,16,.88)')
    gradient.addColorStop(.7, 'rgba(52,40,27,.36)')
    gradient.addColorStop(1, 'rgba(70,56,38,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 128, 128)
    for (let index = 0; index < 22; index++) {
      const angle = random() * Math.PI * 2
      const distance = rand(26, 58)
      const radius = rand(2.4, 8.5)
      const blob = ctx.createRadialGradient(0, 0, 0, 0, 0, radius)
      blob.addColorStop(0, `rgba(34,25,17,${rand(.22, .5).toFixed(2)})`)
      blob.addColorStop(1, 'rgba(40,30,20,0)')
      ctx.save()
      ctx.translate(64 + Math.cos(angle) * distance, 64 + Math.sin(angle) * distance)
      ctx.fillStyle = blob
      ctx.beginPath()
      ctx.arc(0, 0, radius, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

interface PointSystem {
  points: T.Points
  uniforms: { uTime: { value: number }, uScale: { value: number }, uMaxSize: { value: number }, uMap: { value: T.Texture } }
  cap: number
  cursor: number
  position: Float32Array
  velocity: Float32Array
  birth: Float32Array
  life: Float32Array
  size: Float32Array
  color: Float32Array
  alpha: Float32Array
  gravity: Float32Array
  drag: Float32Array
  buffers: T.BufferAttribute[]
  dirty: boolean
  end: number
}

interface Shot {
  style: ShotStyle
  fx: number
  fy: number
  fz: number
  tx: number
  ty: number
  tz: number
  start: number
  duration: number
  arc: number
  trailAt: number
  slot: number
  ball: boolean
}

export function createBattleVfx(scene: T.Scene, camera: T.PerspectiveCamera) {
  const texture = softTexture()
  const points: [PointSystem, PointSystem] = [createPoints(texture, true), createPoints(texture, false)]

  function createPoints(map: T.Texture, additive: boolean): PointSystem {
    const cap = POINT_CAPACITY
    const position = new Float32Array(cap * 3)
    const velocity = new Float32Array(cap * 3)
    const color = new Float32Array(cap * 3)
    const birth = new Float32Array(cap).fill(-1000)
    const life = new Float32Array(cap)
    const size = new Float32Array(cap * 2)
    const alpha = new Float32Array(cap)
    const gravity = new Float32Array(cap)
    const drag = new Float32Array(cap)
    const geometry = new T.BufferGeometry()
    const buffers: T.BufferAttribute[] = []
    const attach = (name: string, array: Float32Array, itemSize: number) => {
      const attribute = new T.BufferAttribute(array, itemSize).setUsage(T.DynamicDrawUsage)
      geometry.setAttribute(name, attribute)
      buffers.push(attribute)
    }
    attach('position', position, 3)
    attach('aVel', velocity, 3)
    attach('aColor', color, 3)
    attach('aBirth', birth, 1)
    attach('aLife', life, 1)
    attach('aSize', size, 2)
    attach('aAlpha', alpha, 1)
    attach('aGravity', gravity, 1)
    attach('aDrag', drag, 1)
    const uniforms = {
      uTime: { value: 0 },
      uScale: { value: 800 },
      uMaxSize: { value: compact ? 130 : 230 },
      uMap: { value: map },
    }
    const material = new T.ShaderMaterial({
      uniforms, vertexShader: SOFT_VERTEX, fragmentShader: SOFT_FRAGMENT,
      transparent: true, depthWrite: false, blending: additive ? T.AdditiveBlending : T.NormalBlending,
    })
    const cloud = new T.Points(geometry, material)
    cloud.frustumCulled = false
    cloud.renderOrder = additive ? 7 : 6
    scene.add(cloud)
    return {
      points: cloud, uniforms, cap, cursor: 0, position, velocity, birth, life, size, color, alpha, gravity, drag, buffers, dirty: false, end: 0,
    }
  }
  const glow = points[0]
  const puff = points[1]

  const scratchColor = new T.Color()
  let liveEnd = 0
  let ringEnd = 0
  let scorchEnd = 0
  let live = false
  let clock = performance.now() / 1000
  let lastClock = 0
  let trauma = 0

  function emit(
    system: PointSystem, x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    lifespan: number, from: number, to: number,
    color: T.Color, opacity: number, grav: number, damp: number,
  ) {
    const index = system.cursor
    system.cursor = (index + 1) % system.cap
    const offset = index * 3
    system.position[offset] = x
    system.position[offset + 1] = y
    system.position[offset + 2] = z
    system.velocity[offset] = vx
    system.velocity[offset + 1] = vy
    system.velocity[offset + 2] = vz
    system.color[offset] = color.r
    system.color[offset + 1] = color.g
    system.color[offset + 2] = color.b
    system.birth[index] = clock
    system.life[index] = lifespan
    system.size[index * 2] = from * sizeScale
    system.size[index * 2 + 1] = to * sizeScale
    system.alpha[index] = opacity
    system.gravity[index] = grav
    system.drag[index] = damp
    system.dirty = true
    system.end = Math.max(system.end, system.birth[index] + lifespan)
    liveEnd = Math.max(liveEnd, system.end)
  }

  function tint(hex: number, jitter = 0) {
    scratchColor.setHex(hex)
    if (jitter) scratchColor.multiplyScalar(rand(1 - jitter, 1 + jitter))
    return scratchColor
  }

  function sparkBurst(x: number, y: number, z: number, amount: number, hex: number, speed: number, lifespan: number, size: number) {
    for (let index = 0; index < amount; index++) {
      const angle = random() * Math.PI * 2
      const push = speed * rand(.35, 1)
      emit(
        glow, x, y, z,
        Math.cos(angle) * push, rand(.4, 1.5) * speed * .55, Math.sin(angle) * push,
        lifespan * rand(.6, 1.2), size, size * .18,
        tint(hex, .18), .95, 16, .5,
      )
    }
  }

  function dustPuff(x: number, y: number, z: number, amount: number, spread: number, tone = DUST) {
    for (let index = 0; index < amount; index++) {
      const angle = random() * Math.PI * 2
      const radius = random() * spread
      emit(
        puff, x + Math.cos(angle) * radius, y + rand(0, .25), z + Math.sin(angle) * radius,
        Math.cos(angle) * rand(.15, .9), rand(.12, .55), Math.sin(angle) * rand(.15, .9),
        rand(.55, 1.05), rand(.45, .8), rand(1.2, 2.1),
        tint(tone, .1), rand(.16, .3), -1.2, 1.4,
      )
    }
  }

  function smokePuff(x: number, y: number, z: number, amount: number, spread: number, lifespan = 1.4) {
    for (let index = 0; index < amount; index++) {
      emit(
        puff, x + rand(-spread, spread), y + rand(0, .5), z + rand(-spread, spread),
        rand(-.35, .35), rand(.25, .85), rand(-.35, .35),
        rand(lifespan * .6, lifespan * 1.2), rand(.6, 1.0), rand(1.9, 3.2),
        tint(SMOKE, .12), rand(.2, .34), -1.6, .9,
      )
    }
  }

  function debris(x: number, y: number, z: number, amount: number, hex: number, power: number, size: number) {
    for (let index = 0; index < amount; index++) {
      const angle = random() * Math.PI * 2
      const push = rand(.4, 1) * power
      emit(
        puff, x, y, z,
        Math.cos(angle) * push, rand(2.2, 4.6), Math.sin(angle) * push,
        rand(.55, 1.0), size, size * .55,
        tint(hex, .15), .95, 19, .25,
      )
    }
  }

  // ── ground rings ───────────────────────────────────────────────────────────
  const ringGeometry = new T.RingGeometry(.925, 1, 48).rotateX(-Math.PI / 2)
  const ringMaterial = new T.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: FLAT_VERTEX,
    fragmentShader: RING_FRAGMENT,
    transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
  })
  const rings = new T.InstancedMesh(ringGeometry, ringMaterial, RING_CAPACITY)
  rings.frustumCulled = false
  rings.renderOrder = 4
  const ringBirth = new Float32Array(RING_CAPACITY).fill(-1000)
  const ringLife = new Float32Array(RING_CAPACITY)
  const ringSize = new Float32Array(RING_CAPACITY * 2)
  const ringAlpha = new Float32Array(RING_CAPACITY)
  const ringColor = new Float32Array(RING_CAPACITY * 3)
  for (const [name, array, size] of [['aBirth', ringBirth, 1], ['aLife', ringLife, 1], ['aSize', ringSize, 2], ['aAlpha', ringAlpha, 1], ['aColor', ringColor, 3]] as const) {
    ringGeometry.setAttribute(name, new T.InstancedBufferAttribute(array, size).setUsage(T.DynamicDrawUsage))
  }
  let ringCursor = 0
  const ringDummy = new T.Object3D()
  for (let index = 0; index < RING_CAPACITY; index++) {
    ringDummy.position.set(0, -10, 0)
    ringDummy.scale.setScalar(.001)
    ringDummy.updateMatrix()
    rings.setMatrixAt(index, ringDummy.matrix)
  }
  rings.instanceMatrix.needsUpdate = true
  scene.add(rings)

  function shockwave(x: number, z: number, hex: number, start: number, end: number, power = .85) {
    const index = ringCursor
    ringCursor = (ringCursor + 1) % RING_CAPACITY
    ringDummy.position.set(x, .26, z)
    ringDummy.rotation.set(0, random() * Math.PI, 0)
    ringDummy.scale.setScalar(1)
    ringDummy.updateMatrix()
    rings.setMatrixAt(index, ringDummy.matrix)
    rings.instanceMatrix.needsUpdate = true
    ringBirth[index] = clock
    ringLife[index] = .52
    ringSize[index * 2] = start
    ringSize[index * 2 + 1] = end
    ringAlpha[index] = power * .42
    const color = tint(hex)
    ringColor[index * 3] = color.r
    ringColor[index * 3 + 1] = color.g
    ringColor[index * 3 + 2] = color.b
    for (const name of ['aBirth', 'aLife', 'aSize', 'aAlpha', 'aColor']) {
      const attribute = ringGeometry.getAttribute(name) as T.InstancedBufferAttribute
      attribute.needsUpdate = true
    }
    liveEnd = Math.max(liveEnd, clock + .55)
    ringEnd = Math.max(ringEnd, clock + .55)
  }

  // ── scorch decals ──────────────────────────────────────────────────────────
  const scorchGeometry = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
  const scorchMaterial = new T.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uMap: { value: scorchTexture() } },
    vertexShader: SCORCH_VERTEX,
    fragmentShader: SCORCH_FRAGMENT,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  })
  const scorches = SCORCH_CAPACITY > 0 ? new T.InstancedMesh(scorchGeometry, scorchMaterial, SCORCH_CAPACITY) : null
  const scorchBirth = new Float32Array(Math.max(1, SCORCH_CAPACITY)).fill(-1000)
  const scorchLife = new Float32Array(Math.max(1, SCORCH_CAPACITY)).fill(1)
  const scorchAlpha = new Float32Array(Math.max(1, SCORCH_CAPACITY))
  if (scorches) {
    scorchGeometry.setAttribute('aBirth', new T.InstancedBufferAttribute(scorchBirth, 1))
    scorchGeometry.setAttribute('aLife', new T.InstancedBufferAttribute(scorchLife, 1))
    scorchGeometry.setAttribute('aAlpha', new T.InstancedBufferAttribute(scorchAlpha, 1))
    scorches.frustumCulled = false
    scorches.renderOrder = 3
    for (let index = 0; index < SCORCH_CAPACITY; index++) {
      ringDummy.position.set(0, -10, 0)
      ringDummy.rotation.set(0, 0, 0)
      ringDummy.scale.setScalar(.001)
      ringDummy.updateMatrix()
      scorches.setMatrixAt(index, ringDummy.matrix)
    }
    scorches.instanceMatrix.needsUpdate = true
    scene.add(scorches)
  }
  let scorchCursor = 0

  function scorch(x: number, z: number) {
    if (!scorches) return
    const index = scorchCursor
    scorchCursor = (scorchCursor + 1) % SCORCH_CAPACITY
    ringDummy.position.set(x, .215, z)
    ringDummy.rotation.set(0, random() * Math.PI * 2, 0)
    ringDummy.scale.setScalar(rand(2.4, 3.3))
    ringDummy.updateMatrix()
    scorches.setMatrixAt(index, ringDummy.matrix)
    scorches.instanceMatrix.needsUpdate = true
    scorchBirth[index] = clock
    scorchLife[index] = 6
    scorchAlpha[index] = rand(.5, .68)
    ;(scorchGeometry.getAttribute('aBirth') as T.InstancedBufferAttribute).needsUpdate = true
    ;(scorchGeometry.getAttribute('aLife') as T.InstancedBufferAttribute).needsUpdate = true
    ;(scorchGeometry.getAttribute('aAlpha') as T.InstancedBufferAttribute).needsUpdate = true
    liveEnd = Math.max(liveEnd, clock + 6)
    scorchEnd = Math.max(scorchEnd, clock + 6)
  }

  // ── projectiles ────────────────────────────────────────────────────────────
  const shardGeometry = new T.OctahedronGeometry(.5, 0)
  const shardMaterial = new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
  const shards = new T.InstancedMesh(shardGeometry, shardMaterial, SHARD_CAPACITY)
  shards.frustumCulled = false
  shards.renderOrder = 5
  scene.add(shards)
  const ballGeometry = compact ? null : new T.IcosahedronGeometry(.19, 0)
  const balls = ballGeometry ? new T.InstancedMesh(ballGeometry, new T.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), BALL_CAPACITY) : null
  if (balls) {
    balls.frustumCulled = false
    balls.renderOrder = 5
    scene.add(balls)
  }
  const dummy = new T.Object3D()
  for (let index = 0; index < SHARD_CAPACITY; index++) {
    dummy.position.set(0, -10, 0)
    dummy.scale.setScalar(.0001)
    dummy.updateMatrix()
    shards.setMatrixAt(index, dummy.matrix)
    shards.setColorAt(index, scratchColor.setHex(0xffffff))
  }
  shards.instanceMatrix.needsUpdate = true
  if (shards.instanceColor) shards.instanceColor.needsUpdate = true
  if (balls) {
    for (let index = 0; index < BALL_CAPACITY; index++) {
      dummy.position.set(0, -10, 0)
      dummy.scale.setScalar(.0001)
      dummy.updateMatrix()
      balls.setMatrixAt(index, dummy.matrix)
      balls.setColorAt(index, scratchColor.setHex(0xffffff))
    }
    balls.instanceMatrix.needsUpdate = true
    if (balls.instanceColor) balls.instanceColor.needsUpdate = true
  }
  let shardCursor = 0
  let ballCursor = 0

  const shots: Shot[] = []
  const shotPool: Shot[] = []
  const shotFrom = new T.Vector3()
  const shotTo = new T.Vector3()
  const shotPoint = new T.Vector3()
  const shotDirection = new T.Vector3()
  const shotQuaternion = new T.Quaternion()
  const upAxis = new T.Vector3(0, 1, 0)

  const STYLE_COLOR: Record<ShotStyle, number> = {
    arrow: 0xffe6b8,
    arcane: 0xc894ff,
    bolt: 0xffbf7a,
    heal: GOLD,
    frost: FROST,
    cannon: 0x6d6357,
  }
  const ballStyle = (style: ShotStyle) => style === 'cannon' || style === 'arcane' || style === 'bolt' || style === 'heal'

  function spawnShot(x: number, y: number, z: number, tx: number, tz: number, style: ShotStyle, arc: number) {
    const shot = shotPool.pop() ?? {
      style, fx: 0, fy: 0, fz: 0, tx: 0, ty: 0, tz: 0, start: 0, duration: 0, arc: 0, trailAt: 0, slot: 0, ball: false,
    }
    shot.style = style
    shot.fx = x
    shot.fy = y
    shot.fz = z
    shot.tx = tx
    shot.ty = .9
    shot.tz = tz
    shot.start = clock
    shot.duration = (arc > 3 ? 440 : 270) / 1000
    shot.arc = arc
    shot.trailAt = clock
    shot.ball = ballStyle(style) && balls !== null
    shot.slot = shot.ball ? ballCursor++ % BALL_CAPACITY : shardCursor++ % SHARD_CAPACITY
    if (ballStyle(style) && balls) {
      balls.setColorAt(shot.slot, scratchColor.setHex(style === 'cannon' ? 0x3b3128 : STYLE_COLOR[style]))
      if (balls.instanceColor) balls.instanceColor.needsUpdate = true
    }
    shots.push(shot)
  }

  function shotPosition(shot: Shot, time: number, out: T.Vector3) {
    const progress = Math.max(0, Math.min(1, (time - shot.start) / shot.duration))
    out.set(
      shot.fx + (shot.tx - shot.fx) * progress,
      shot.fy + (shot.ty - shot.fy) * progress + Math.sin(progress * Math.PI) * shot.arc,
      shot.fz + (shot.tz - shot.fz) * progress,
    )
    return progress
  }

  function updateShots(time: number) {
    if (!shots.length) return
    shards.instanceMatrix.needsUpdate = true
    if (balls) balls.instanceMatrix.needsUpdate = true
    for (let index = shots.length - 1; index >= 0; index--) {
      const shot = shots[index]
      if (time - shot.start >= shot.duration) {
        shotPosition(shot, shot.start + shot.duration, shotPoint)
        land(shot, shotPoint)
        dummy.position.set(0, -10, 0)
        dummy.scale.setScalar(.0001)
        dummy.rotation.set(0, 0, 0)
        dummy.updateMatrix()
        if (shot.ball) balls?.setMatrixAt(shot.slot, dummy.matrix)
        else shards.setMatrixAt(shot.slot, dummy.matrix)
        shots[index] = shots[shots.length - 1]
        shots.pop()
        shotPool.push(shot)
        continue
      }
      const progress = shotPosition(shot, time, shotPoint)
      if (shot.style === 'arcane' || shot.style === 'bolt' || shot.style === 'heal') {
        // Round halo so the orb reads at gameplay distance even when the core mesh is tiny.
        emit(glow, shotPoint.x, shotPoint.y, shotPoint.z, 0, 0, 0, .055, .78, .58, tint(STYLE_COLOR[shot.style]), .4, 0, 0)
        emit(glow, shotPoint.x, shotPoint.y, shotPoint.z, 0, 0, 0, .06, .34, .22, tint(0xfff4d6), .5, 0, 0)
      }
      if (shot.ball && balls) {
        dummy.position.copy(shotPoint)
        if (shot.style === 'cannon') {
          dummy.rotation.set(time * 6, time * 4, 0)
          dummy.scale.setScalar(1.05)
        } else {
          dummy.rotation.set(0, 0, 0)
          dummy.scale.setScalar(shot.style === 'heal' ? 1.35 : 1.2)
        }
        dummy.updateMatrix()
        balls.setMatrixAt(shot.slot, dummy.matrix)
      } else {
        shotPosition(shot, Math.min(shot.start + shot.duration, time + .012), shotTo)
        shotDirection.subVectors(shotTo, shotPoint)
        if (shotDirection.lengthSq() < 1e-6) shotDirection.set(0, 1, 0)
        shotQuaternion.setFromUnitVectors(upAxis, shotDirection.normalize())
        const arrow = shot.style === 'arrow'
        const speed = Math.min(1, progress * 1.35 + .18)
        dummy.position.copy(shotPoint)
        dummy.quaternion.copy(shotQuaternion)
        dummy.scale.set(arrow ? .09 : .19 * speed, arrow ? 1.1 : .66 * speed, arrow ? .09 : .19 * speed)
        dummy.updateMatrix()
        shards.setMatrixAt(shot.slot, dummy.matrix)
        scratchColor.setHex(STYLE_COLOR[shot.style])
        shards.setColorAt(shot.slot, scratchColor)
      }
      while (time >= shot.trailAt) {
        trail(shot, shotPoint)
        shot.trailAt += shot.style === 'cannon' ? .052 : shot.style === 'arrow' ? .017 : .015
      }
    }
    if (shards.instanceColor) shards.instanceColor.needsUpdate = true
  }

  function trail(shot: Shot, at: T.Vector3) {
    if (shot.style === 'cannon') {
      emit(
        puff, at.x + rand(-.12, .12), at.y + rand(-.1, .1), at.z + rand(-.12, .12),
        rand(-.2, .2), rand(.1, .4), rand(-.2, .2),
        rand(.5, .85), .28, rand(.9, 1.5),
        tint(SMOKE, .1), .28, -.6, 1.2,
      )
      return
    }
    if (shot.style === 'arrow') {
      emit(
        glow, at.x, at.y, at.z, rand(-.1, .1), rand(-.1, .1), rand(-.1, .1),
        .24, .22, .02, tint(SPARK, .1), .62, 0, .8,
      )
      return
    }
    if (shot.style === 'frost') {
      emit(
        glow, at.x, at.y, at.z, rand(-.25, .25), rand(-.1, .3), rand(-.25, .25),
        .3, .26, .05, tint(MIST, .08), .55, 0, 1.1,
      )
      return
    }
    if (shot.style === 'heal') {
      emit(
        glow, at.x + rand(-.2, .2), at.y + rand(-.15, .15), at.z + rand(-.2, .2),
        rand(-.15, .15), rand(.2, .7), rand(-.15, .15),
        .4, .2, .04, tint(GOLD, .1), .5, -1.4, .6,
      )
      return
    }
    emit(
      glow, at.x, at.y, at.z, rand(-.2, .2), rand(-.2, .2), rand(-.2, .2),
      .34, .22, .05, tint(STYLE_COLOR[shot.style], .1), .48, 0, 1.2,
    )
  }

  function land(shot: Shot, at: T.Vector3) {
    const y = .28
    if (shot.style === 'cannon') {
      blast(at.x, shot.tz, .8, FIRE)
      return
    }
    if (shot.style === 'frost') {
      sparkBurst(at.x, y + .25, at.z, count(5), FROST, 3.6, .42, .2)
      for (let index = 0; index < count(3); index++) {
        emit(
          puff, at.x + rand(-.3, .3), y + .15, at.z + rand(-.3, .3),
          rand(-.4, .4), rand(.15, .5), rand(-.4, .4),
          rand(.4, .7), .4, rand(1.0, 1.7), tint(MIST, .08), .3, -.6, 1.2,
        )
      }
      return
    }
    if (shot.style === 'heal') {
      for (let index = 0; index < count(6); index++) {
        emit(
          glow, at.x + rand(-.45, .45), y + rand(.2, .7), at.z + rand(-.45, .45),
          rand(-.15, .15), rand(.9, 2.1), rand(-.15, .15),
          rand(.45, .8), .2, .04, tint(GOLD, .1), .8, -1.1, .5,
        )
      }
      emit(glow, at.x, y + .5, at.z, 0, .1, 0, .3, .5, 1.1, tint(GOLD), .4, 0, 0)
      return
    }
    if (shot.style === 'arrow') {
      sparkBurst(at.x, y + .4, at.z, count(5), SPARK, 2.8, .3, .13)
      emit(glow, at.x, y + .45, at.z, 0, .2, 0, .14, .5, .85, tint(0xfff3d5), .5, 0, 0)
      dustPuff(at.x, .1, at.z, count(2), .3)
      return
    }
    sparkBurst(at.x, y + .4, at.z, count(6), shot.style === 'arcane' ? ARCANE : FIRE, 3.4, .38, .16)
    emit(glow, at.x, y + .4, at.z, 0, 0, 0, .24, .55, 1.15, tint(shot.style === 'arcane' ? ARCANE : FIRE), .55, 0, 0)
    dustPuff(at.x, .1, at.z, count(1), .2)
  }

  // ── impacts ────────────────────────────────────────────────────────────────
  function blast(x: number, z: number, power = 1, hex = FIRE) {
    const y = .3
    emit(glow, x, y + .5, z, 0, 0, 0, .24, 2.0 * power, 3.1 * power, tint(0xfff0c6), .85, 0, 0)
    emit(glow, x, y + .3, z, 0, 0, 0, .3, 1.2 * power, 2.6 * power, tint(hex), .7, 0, 0)
    sparkBurst(x, y + .3, z, count(11), hex, 6.4 * power, .55, .2)
    debris(x, y, z, count(8), DIRT, 4.4 * power, .24)
    smokePuff(x, y + .35, z, count(5), .55 * power, 1.6)
    dustPuff(x, y, z, count(4), 1.1 * power)
    shockwave(x, z, 0xffc37a, .7, 5.4 * power)
    scorch(x, z)
    trauma = Math.min(1, trauma + .5 * power)
  }

  function collapse(x: number, z: number) {
    emit(glow, x, 2.4, z, 0, 0, 0, .3, 2.2, 4.4, tint(0xffc98a), .8, 0, 0)
    dustPuff(x, .2, z, count(13), 2.2)
    dustPuff(x, 1.0, z, count(6), 2.6, STONE)
    smokePuff(x, .8, z, count(5), 1.4, 2.1)
    debris(x, 1.1, z, count(12), STONE, 5.2, .3)
    debris(x, .8, z, count(6), DIRT, 4.0, .22)
    shockwave(x, z, 0xffc37a, .9, 6.6, .9)
    trauma = Math.min(1, trauma + 1)
  }

  function unitDeath(x: number, z: number, side: Side, kind: UnitKind) {
    const big = kind === 'ram' ? 1.8 : kind === 'cavalry' ? 1.3 : 1
    dustPuff(x, .2, z, count(3 + Math.round(big)), .45 * big)
    const cloth = side === 0 ? MINT : CORAL
    const scraps = count(2 + Math.round(big))
    for (let index = 0; index < scraps; index++) {
      const angle = random() * Math.PI * 2
      emit(
        puff, x, rand(.8, 1.5), z,
        Math.cos(angle) * rand(.7, 1.8), rand(1.8, 3.2), Math.sin(angle) * rand(.7, 1.8),
        rand(.5, .8), .17, .1, tint(cloth, .12), .85, 11, .35,
      )
    }
  }

  function meleeHit(id: number, x: number, z: number, side: Side) {
    const last = meleeAt.get(id) ?? -9
    if (clock - last < .18) return
    meleeAt.set(id, clock)
    sparkBurst(x, 1.05, z, count(3), side === 0 ? 0xfff2cc : 0xffd9b0, 2.2, .24, .11)
    emit(glow, x, 1.15, z, 0, .3, 0, .13, .45, .7, tint(0xfff0cc), .45, 0, .6)
  }

  function keepHit(x: number, hp: number) {
    const previous = keepHealth.get(x)
    keepHealth.set(x, hp)
    if (previous === undefined || hp >= previous) return
    if (clock - (keepLastAt.get(x) ?? -9) < .14) return
    keepLastAt.set(x, clock)
    const z = rand(-3.4, 3.4)
    debris(x + rand(-1.4, 1.4), rand(1.6, 3.2), z, count(4), STONE, 2.6, .19)
    dustPuff(x + rand(-1, 1), .3, z, count(1), .4, STONE)
  }

  const keepHealth = new Map<number, number>()
  const keepLastAt = new Map<number, number>()
  const marchAt = new Map<number, number>()
  const meleeAt = new Map<number, number>()

  function march(id: number, x: number, z: number) {
    const last = marchAt.get(id) ?? -9
    const gap = calm ? .7 : .34
    if (clock - last < gap) return
    marchAt.set(id, clock)
    emit(
      puff, x + rand(-.4, .4), .12, z + rand(-.35, .35),
      rand(-.2, .2), rand(.1, .3), rand(-.2, .2),
      rand(.6, .95), .38, rand(1.1, 1.8),
      tint(DUST, .08), calm ? .12 : .2, -.4, 1.1,
    )
  }

  function event(item: GameEvent) {
    if (item.x === undefined) return
    if (item.kind === 'impact') blast(item.x, 0, .92)
    else if (item.kind === 'turretDown') collapse(item.x, 0)
  }

  function update(timeMs: number, bufferHeight: number) {
    const time = timeMs / 1000
    clock = time
    const delta = lastClock ? Math.min(.12, Math.max(0, time - lastClock)) : 0
    lastClock = time
    trauma = Math.max(0, trauma - delta * (calm ? 5 : 1.7))
    updateShots(time)
    const scale = bufferHeight * camera.projectionMatrix.elements[5] * .5
    for (const system of points) {
      system.uniforms.uTime.value = time
      system.uniforms.uScale.value = scale
      if (system.dirty) {
        for (const buffer of system.buffers) buffer.needsUpdate = true
        system.dirty = false
      }
    }
    ringMaterial.uniforms.uTime.value = time
    scorchMaterial.uniforms.uTime.value = time
    glow.points.visible = time < glow.end
    puff.points.visible = time < puff.end
    shards.visible = shots.length > 0
    if (balls) balls.visible = shards.visible
    rings.visible = time < ringEnd
    if (scorches) scorches.visible = time < scorchEnd
    live = shots.length > 0 || time < liveEnd
    return live
  }

  function clear() {
    for (const system of points) {
      system.birth.fill(-1000)
      system.cursor = 0
      for (const buffer of system.buffers) buffer.needsUpdate = true
      system.dirty = false
    }
    ringBirth.fill(-1000)
    for (const name of ['aBirth']) (ringGeometry.getAttribute(name) as T.InstancedBufferAttribute).needsUpdate = true
    if (scorches) {
      scorchBirth.fill(-1000)
      ;(scorchGeometry.getAttribute('aBirth') as T.InstancedBufferAttribute).needsUpdate = true
    }
    for (const shot of shots) shotPool.push(shot)
    shots.length = 0
    dummy.position.set(0, -10, 0)
    dummy.scale.setScalar(.0001)
    dummy.rotation.set(0, 0, 0)
    dummy.updateMatrix()
    for (let index = 0; index < SHARD_CAPACITY; index++) shards.setMatrixAt(index, dummy.matrix)
    shards.instanceMatrix.needsUpdate = true
    if (balls) {
      for (let index = 0; index < BALL_CAPACITY; index++) balls.setMatrixAt(index, dummy.matrix)
      balls.instanceMatrix.needsUpdate = true
    }
    keepHealth.clear()
    keepLastAt.clear()
    marchAt.clear()
    meleeAt.clear()
    liveEnd = 0
    ringEnd = 0
    scorchEnd = 0
    trauma = 0
    live = false
    glow.end = 0
    puff.end = 0
  }

  function dispose() {
    for (const system of points) {
      system.points.geometry.dispose()
      ;(system.points.material as T.Material).dispose()
      system.points.removeFromParent()
    }
    texture.dispose()
    ringGeometry.dispose()
    ringMaterial.dispose()
    rings.removeFromParent()
    scorchGeometry.dispose()
    scorchMaterial.dispose()
    scorchMaterial.uniforms.uMap.value.dispose()
    scorches?.removeFromParent()
    shardGeometry.dispose()
    shardMaterial.dispose()
    shards.removeFromParent()
    ballGeometry?.dispose()
    if (balls) {
      ;(balls.material as T.Material).dispose()
      balls.removeFromParent()
    }
  }

  return {
    shoot: spawnShot,
    event,
    blast,
    meleeHit,
    unitDeath,
    keepHit,
    march,
    update,
    clear,
    dispose,
    alive: () => live,
    shake: () => (calm || compact ? 0 : trauma * trauma * .5),
  }
}
