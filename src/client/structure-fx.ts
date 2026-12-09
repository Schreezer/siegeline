import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { MatchView } from '../game/protocol.js'
import type { Side, TurretKind } from '../game/types.js'
import { faction, turretDeck } from './geometry.js'

// Animated details that belong to keeps and turrets but live outside their
// merged models: waving cloth banners, brazier flames, damage smoke and a slow
// frost glint. Everything is batched into one instanced mesh and two point
// clouds, so the whole module costs three draw calls.
//
// update() is driven from arena's draw loop; sync() from its state update. The
// module never requests frames of its own.

const compact = typeof matchMedia === 'function' && matchMedia('(max-width: 600px)').matches
const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const bannerCapacity = 12

interface Particle {
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  life: number; max: number
  size: number; grow: number
  r: number; g: number; b: number
  flicker: number
}

function seedRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

function pointTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const gradient = ctx.createRadialGradient(32, 32, 1, 32, 32, 31)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(.4, 'rgba(255,255,255,.72)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 64, 64)
  }
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

function pointScale() {
  const height = (typeof window === 'undefined' ? 900 : window.innerHeight) * Math.min(typeof devicePixelRatio === 'undefined' ? 1 : devicePixelRatio, 1.55)
  return height / (2 * Math.tan(43 * Math.PI / 360))
}

function particleSystem(scene: T.Scene, capacity: number, map: T.Texture, additive: boolean) {
  const positions = new Float32Array(capacity * 3)
  const colors = new Float32Array(capacity * 3)
  const sizes = new Float32Array(capacity)
  const alphas = new Float32Array(capacity)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setAttribute('aColor', new T.BufferAttribute(colors, 3))
  geometry.setAttribute('aSize', new T.BufferAttribute(sizes, 1))
  geometry.setAttribute('aAlpha', new T.BufferAttribute(alphas, 1))
  const material = new T.ShaderMaterial({
    uniforms: { uMap: { value: map }, uScale: { value: pointScale() } },
    vertexShader: `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAlpha;
      uniform float uScale;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vColor = aColor;
        vAlpha = aAlpha;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uScale / max(.2, -view.z);
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float alpha = texture2D(uMap, gl_PointCoord).a * vAlpha;
        if (alpha < .004) discard;
        gl_FragColor = vec4(vColor, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: additive ? T.AdditiveBlending : T.NormalBlending,
  })
  const points = new T.Points(geometry, material)
  points.frustumCulled = false
  points.visible = false
  points.renderOrder = additive ? 3 : 2
  scene.add(points)
  const live: Particle[] = []
  const pool: Particle[] = Array.from({ length: capacity }, () => ({
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: .3, grow: 0, r: 1, g: 1, b: 1, flicker: 0,
  }))
  let cursor = 0
  function spawn(source: Particle) {
    for (let tries = 0; tries < capacity; tries++) {
      const slot = pool[cursor]
      cursor = (cursor + 1) % capacity
      if (slot.life > 0) continue
      slot.x = source.x
      slot.y = source.y
      slot.z = source.z
      slot.vx = source.vx
      slot.vy = source.vy
      slot.vz = source.vz
      slot.life = slot.max = source.max
      slot.size = source.size
      slot.grow = source.grow
      slot.r = source.r
      slot.g = source.g
      slot.b = source.b
      slot.flicker = source.flicker
      live.push(slot)
      return
    }
  }
  function step(delta: number, time: number) {
    for (let i = live.length - 1; i >= 0; i--) {
      const p = live[i]
      p.life -= delta
      if (p.life <= 0) {
        const last = live.pop()!
        if (i < live.length) live[i] = last
        continue
      }
      p.x += p.vx * delta
      p.y += p.vy * delta
      p.z += p.vz * delta
      p.size += p.grow * delta
    }
    alphas.fill(0)
    for (let i = 0; i < live.length; i++) {
      const p = live[i]
      const remaining = p.life / p.max
      const pulse = still ? 1 : .78 + .22 * Math.sin(time * .024 + p.flicker)
      const fade = additive ? Math.min(1, remaining * 2.4) * .65 : Math.sin((1 - remaining) * Math.PI) * .55
      positions[i * 3] = p.x
      positions[i * 3 + 1] = p.y
      positions[i * 3 + 2] = p.z
      colors[i * 3] = p.r
      colors[i * 3 + 1] = p.g
      colors[i * 3 + 2] = p.b
      sizes[i] = p.size * (additive ? pulse : 1)
      alphas[i] = Math.max(0, fade * (additive ? pulse : 1))
    }
    const active = live.length > 0
    points.visible = active
    if (active) {
      geometry.attributes.position.needsUpdate = true
      geometry.attributes.aColor.needsUpdate = true
      geometry.attributes.aSize.needsUpdate = true
      geometry.attributes.aAlpha.needsUpdate = true
      geometry.setDrawRange(0, live.length)
    }
  }
  function dispose() {
    points.removeFromParent()
    geometry.dispose()
    material.dispose()
  }
  return { spawn, step, dispose, material }
}

function bannerGeometry() {
  const pole = new T.BoxGeometry(.06, 1.62, .06)
  pole.translate(0, .81, 0)
  const cloth = new T.PlaneGeometry(1, .62, 8, 2)
  const vertices = cloth.attributes.position
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i) + .5
    const y = vertices.getY(i) + 1.26
    vertices.setX(i, x)
    vertices.setY(i, 1.26 + (y - 1.26) * (1 - .34 * x))
  }
  cloth.translate(0, 0, .01)
  const mask: number[] = []
  const shade: number[] = []
  for (let i = 0; i < pole.attributes.position.count; i++) {
    mask.push(0)
    shade.push(.9)
  }
  for (let i = 0; i < cloth.attributes.position.count; i++) {
    const x = cloth.attributes.position.getX(i)
    const y = cloth.attributes.position.getY(i)
    mask.push(1)
    shade.push((x < .2 ? 1.13 : 1) * (y < 1.04 ? .86 : 1))
  }
  pole.setAttribute('aMask', new T.Float32BufferAttribute(mask.slice(0, pole.attributes.position.count), 1))
  pole.setAttribute('aShade', new T.Float32BufferAttribute(shade.slice(0, pole.attributes.position.count), 1))
  cloth.setAttribute('aMask', new T.Float32BufferAttribute(mask.slice(pole.attributes.position.count), 1))
  cloth.setAttribute('aShade', new T.Float32BufferAttribute(shade.slice(pole.attributes.position.count), 1))
  pole.deleteAttribute('uv')
  cloth.deleteAttribute('uv')
  const merged = mergeGeometries([pole, cloth])
  pole.dispose()
  cloth.dispose()
  return merged
}

export function createStructureFx(scene: T.Scene) {
  const map = pointTexture()
  const sparks = particleSystem(scene, compact ? 44 : 84, map, true)
  const smoke = particleSystem(scene, compact ? 22 : 40, map, false)
  const rand = seedRandom(0x51ce1a3)
  const fog = scene.fog instanceof T.FogExp2 ? scene.fog : null

  // --- waving banners -----------------------------------------------------
  const clothGeometry = bannerGeometry()
  clothGeometry.setAttribute('aPhase', new T.InstancedBufferAttribute(new Float32Array(bannerCapacity).map((_, i) => i * 1.73), 1))
  const bannerMaterial = new T.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWave: { value: still ? .3 : 1 },
      uWood: { value: new T.Color(0x6a4a31) },
      uFog: { value: fog ? fog.color : new T.Color(0x555c51) },
      uFogDensity: { value: fog ? fog.density : 0 },
    },
    vertexShader: `
      attribute float aMask;
      attribute float aShade;
      attribute float aPhase;
      uniform float uTime;
      uniform float uWave;
      varying vec3 vColor;
      varying float vShade;
      varying float vMask;
      varying float vDepth;
      void main() {
        vec3 p = position;
        float ripple = sin(uTime * 3.1 + p.x * 4.6 + aPhase) * .5 + sin(uTime * 6.4 + p.x * 8.2 + aPhase * 1.7) * .5;
        float reach = aMask * (0.1 + p.x);
        p.z += ripple * reach * .18 * uWave;
        p.y += cos(uTime * 2.2 + p.x * 2.9 + aPhase) * reach * .03 * uWave;
        vec4 mv = modelViewMatrix * (instanceMatrix * vec4(p, 1.0));
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
        vColor = instanceColor;
        vShade = aShade * (.9 + .1 * ripple);
        vMask = aMask;
      }
    `,
    fragmentShader: `
      uniform vec3 uWood;
      uniform vec3 uFog;
      uniform float uFogDensity;
      varying vec3 vColor;
      varying float vShade;
      varying float vMask;
      varying float vDepth;
      void main() {
        vec3 base = mix(uWood, vColor * .55, vMask) * vShade;
        float fogged = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
        gl_FragColor = vec4(mix(base, uFog, fogged), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: T.DoubleSide,
  })
  const banner = new T.InstancedMesh(clothGeometry, bannerMaterial, bannerCapacity)
  banner.count = 0
  banner.frustumCulled = false
  banner.instanceColor = new T.InstancedBufferAttribute(new Float32Array(bannerCapacity * 3), 3)
  scene.add(banner)
  const dummy = new T.Object3D()
  const plain = new T.Matrix4().makeScale(0, 0, 0)
  const team = new T.Color()

  // --- per-structure state -------------------------------------------------
  const keeps = [0, 1].map(side => ({
    side: side as Side, x: 0, scale: 1, ratio: 1, visible: false,
    emberNext: 0, emberSide: 1, smokeNext: 0, flameNext: 0,
  }))
  const turrets = Array.from({ length: 6 }, (_, index) => ({
    side: (index < 3 ? 0 : 1) as Side,
    slot: (index % 3),
    kind: 'arrow' as TurretKind,
    x: 0, deck: turretDeck(1), ratio: 1, visible: false,
    glintNext: 0,
  }))
  const scratch: Particle = {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: .3, grow: 0, r: 1, g: 1, b: 1, flicker: 0,
  }
  // Linear-space colours, precomputed once.
  const fireCore = new T.Color(0xffab3d)
  const fireEdge = new T.Color(0xff5d21)
  const smokeColor = new T.Color(0x6f6a5d)
  const iceGlint = new T.Color(0x53c6e4)
  let last = 0
  let bannersPlaced = 0

  function placeBanner(x: number, y: number, z: number, scale: number, side: Side) {
    if (bannersPlaced >= bannerCapacity) return
    dummy.position.set(x, y, z)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(scale, scale, scale)
    dummy.updateMatrix()
    banner.setMatrixAt(bannersPlaced, dummy.matrix)
    team.setHex(faction[side])
    banner.setColorAt(bannersPlaced, team)
    bannersPlaced += 1
  }

  function flame(x: number, y: number, z: number, size: number, spread: number) {
    const core = rand() < .55
    scratch.x = x + (rand() - .5) * spread
    scratch.y = y + (rand() - .5) * spread * .4
    scratch.z = z + (rand() - .5) * spread
    scratch.vx = (rand() - .5) * .18
    scratch.vy = .55 + rand() * .55
    scratch.vz = (rand() - .5) * .18
    scratch.max = .4 + rand() * .2
    scratch.life = scratch.max
    scratch.size = size * (.55 + rand() * .5)
    scratch.grow = size * .7
    const color = core ? fireCore : fireEdge
    scratch.r = color.r
    scratch.g = color.g
    scratch.b = color.b
    scratch.flicker = rand() * 9
    sparks.spawn(scratch)
  }

  function wisp(x: number, y: number, z: number, size: number, spread: number) {
    scratch.x = x + (rand() - .5) * spread
    scratch.y = y + (rand() - .5) * spread * .3
    scratch.z = z + (rand() - .5) * spread
    scratch.vx = .16 + rand() * .2
    scratch.vy = .5 + rand() * .45
    scratch.vz = (rand() - .5) * .16
    scratch.max = 1.9 + rand() * .9
    scratch.life = scratch.max
    scratch.size = size * (.85 + rand() * .55)
    scratch.grow = size * 1.0
    scratch.r = smokeColor.r
    scratch.g = smokeColor.g
    scratch.b = smokeColor.b
    scratch.flicker = rand() * 9
    smoke.spawn(scratch)
  }

  function sync(view: MatchView, keepScale: readonly [number, number]) {
    bannersPlaced = 0
    for (const k of keeps) {
      const keep = view.keeps[k.side]
      k.x = keep.x
      k.scale = keepScale[k.side]
      k.ratio = keep.maxHp > 0 ? Math.max(0, keep.hp / keep.maxHp) : 1
      k.visible = keep.visible
      if (k.visible) {
        placeBanner(keep.x - 2.1, 4.52 * k.scale, 3.95, 1.35, k.side)
        placeBanner(keep.x + 2.1, 4.52 * k.scale, 3.95, 1.35, k.side)
      }
    }
    for (let side = 0; side < 2; side++) for (let slot = 0; slot < 3; slot++) {
      const turret = view.turrets[side as Side][slot as 0 | 1 | 2]
      const fx = turrets[side * 3 + slot]
      fx.kind = turret.kind
      fx.x = turret.x
      fx.deck = turretDeck(turret.tier)
      fx.ratio = turret.maxHp > 0 ? Math.max(0, turret.hp / turret.maxHp) : 0
      fx.visible = turret.visible
      if (fx.visible && turret.hp > 0) {
        const dir = side === 0 ? 1 : -1
        placeBanner(turret.x - dir * .9, fx.deck, -.9, .95, side as Side)
      }
    }
    for (let i = bannersPlaced; i < bannerCapacity; i++) banner.setMatrixAt(i, plain)
    banner.count = bannerCapacity
    banner.instanceMatrix.needsUpdate = true
    if (banner.instanceColor) banner.instanceColor.needsUpdate = true
  }

  function update(time: number) {
    const delta = last ? Math.min(.1, Math.max(0, (time - last) / 1000)) : .016
    last = time
    bannerMaterial.uniforms.uTime.value = time / 1000
    if (delta > 0) {
      const smokeGap = (compact ? .44 : .32) * (still ? 1.8 : 1)
      const flameGap = (compact ? .2 : .14) * (still ? 1.6 : 1)
      const emberGap = (compact ? .3 : .22) * (still ? 1.6 : 1)
      for (const k of keeps) {
        if (!k.visible) continue
        if (time >= k.emberNext) {
          k.emberNext = time + emberGap * (.75 + rand() * .5)
          k.emberSide = -k.emberSide
          flame(k.x + k.emberSide * 2.95, 4.9 * k.scale, 4.15, .6, .18)
        }
        if (k.ratio < .5 && time >= k.smokeNext) {
          k.smokeNext = time + smokeGap * (.7 + rand() * .6)
          wisp(k.x, 8.35 * k.scale, -.5, 1.05, 1.0)
        }
        if (k.ratio < .25 && time >= k.flameNext) {
          k.flameNext = time + flameGap * (.7 + rand() * .6)
          const a = rand() * Math.PI * 2
          flame(k.x + Math.cos(a) * .95, (7.9 + rand() * .5) * k.scale, -.5 + Math.sin(a) * .95, 1.15, .4)
        }
      }
      for (const t of turrets) {
        if (!t.visible || t.kind !== 'frost' || t.ratio <= 0) continue
        if (time < t.glintNext) continue
        t.glintNext = time + .55 + rand() * .7
        scratch.x = t.x + (rand() - .5) * .55
        scratch.y = t.deck + .7 + rand() * .65
        scratch.z = (rand() - .5) * .55
        scratch.vx = 0
        scratch.vy = .08
        scratch.vz = 0
        scratch.max = 1.0 + rand() * .7
        scratch.life = scratch.max
        scratch.size = .3 + rand() * .14
        scratch.grow = .12
        scratch.r = iceGlint.r
        scratch.g = iceGlint.g
        scratch.b = iceGlint.b
        scratch.flicker = rand() * 9
        sparks.spawn(scratch)
      }
    }
    sparks.step(delta, time)
    smoke.step(delta, time)
  }

  const resize = () => {
    const scale = pointScale()
    sparks.material.uniforms.uScale.value = scale
    smoke.material.uniforms.uScale.value = scale
  }
  if (typeof window !== 'undefined') window.addEventListener('resize', resize)

  return {
    sync,
    update,
    dispose() {
      if (typeof window !== 'undefined') window.removeEventListener('resize', resize)
      sparks.dispose()
      smoke.dispose()
      map.dispose()
      banner.removeFromParent()
      clothGeometry.dispose()
      bannerMaterial.dispose()
    },
  }
}
