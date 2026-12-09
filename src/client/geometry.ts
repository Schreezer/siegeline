import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Side, TurretKind, UnitKind } from '../game/types.js'

export const faction = [0x75cfb3, 0xf88362] as const
const geometry = {
  box: new T.BoxGeometry(1, 1, 1),
  sphere: new T.IcosahedronGeometry(1, 0),
  octa: new T.OctahedronGeometry(1),
  cylinder: new T.CylinderGeometry(.5, .5, 1, 8),
  cone: new T.ConeGeometry(.5, 1, 7),
}
const materials = new Map<string, T.MeshStandardMaterial>()
export function material(color: number, metalness = 0) {
  const key = `${color}/${metalness}`
  let value = materials.get(key)
  if (!value) {
    value = new T.MeshStandardMaterial({ color, flatShading: true, roughness: .83, metalness })
    materials.set(key, value)
  }
  return value
}
export function piece(
  host: T.Object3D, shape: keyof typeof geometry, color: number,
  x: number, y: number, z: number, w: number, h: number, d: number, rotation = 0,
) {
  const mesh = new T.Mesh(geometry[shape], material(color))
  mesh.position.set(x, y, z)
  mesh.scale.set(w, h, d)
  mesh.rotation.y = rotation
  mesh.castShadow = true
  mesh.receiveShadow = true
  host.add(mesh)
  return mesh
}
function mergeModel(group: T.Group, castsShadow = true) {
  group.updateMatrixWorld(true)
  const inverse = group.matrixWorld.clone().invert()
  const parts = new Map<T.Material, T.BufferGeometry[]>()
  group.traverse(child => {
    if (!(child instanceof T.Mesh) || Array.isArray(child.material)) return
    const geometry = (child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone())
      .applyMatrix4(inverse.clone().multiply(child.matrixWorld))
    const material = child.material as T.Material
    const list = parts.get(material)
    if (list) list.push(geometry)
    else parts.set(material, [geometry])
  })
  group.clear()
  for (const [surface, geometries] of parts) {
    const merged = mergeGeometries(geometries)
    for (const geometry of geometries) geometry.dispose()
    const mesh = new T.Mesh(merged, surface)
    mesh.castShadow = castsShadow
    mesh.receiveShadow = true
    group.add(mesh)
  }
  return group
}
const slate = 0x656b61
const edge = 0x999683
const dark = 0x383a33
const wood = 0x5f402d
const copper = 0xa78354

// Structures (keeps and turrets) are painted with a single vertex-coloured
// material so an entire castle merges into one draw call. Warm windows and icy
// crystals need their own emissive materials, but they are shared by every
// structure in the scene.
const painted = new T.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: .88, metalness: .05 })
const emberMaterial = new T.MeshStandardMaterial({ color: 0x3f2c1e, emissive: 0xff9a45, emissiveIntensity: 1.05, roughness: 1, flatShading: true })
const iceMaterial = new T.MeshStandardMaterial({ color: 0x86d8ea, emissive: 0x3fbfe2, emissiveIntensity: .55, roughness: .3, flatShading: true })
const stoneDark = 0x4d4b42
const stoneMid = 0x6f6b5d
const stoneLight = 0x968d78
const stonePale = 0xa99b81
const timber = 0x6a4a31
const timberDark = 0x4a3323
const iron = 0x33352f

function shade(hex: number, factor: number) {
  const color = new T.Color(hex)
  color.multiplyScalar(factor)
  return color.getHex()
}
// Deterministic per-block speckle so stone reads as individual blocks without
// costing an extra material or draw call.
function speck(x: number, y: number, z: number) {
  const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
  return n - Math.floor(n)
}
function block(
  host: T.Object3D, shape: keyof typeof geometry, color: number,
  x: number, y: number, z: number, w: number, h: number, d: number, rotation = 0, jitter = .10,
) {
  const mesh = new T.Mesh(geometry[shape].clone(), painted)
  mesh.position.set(x, y, z)
  mesh.scale.set(w, h, d)
  mesh.rotation.y = rotation
  mesh.castShadow = true
  mesh.receiveShadow = true
  const tint = new T.Color(color)
  tint.multiplyScalar(1 + (speck(x, y, z) - .5) * jitter)
  const count = mesh.geometry.attributes.position.count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = tint.r
    colors[i * 3 + 1] = tint.g
    colors[i * 3 + 2] = tint.b
  }
  mesh.geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  host.add(mesh)
  return mesh
}
function glow(host: T.Object3D, shape: keyof typeof geometry, x: number, y: number, z: number, w: number, h: number, d: number, rotation = 0) {
  const mesh = new T.Mesh(geometry[shape], emberMaterial)
  mesh.position.set(x, y, z)
  mesh.scale.set(w, h, d)
  mesh.rotation.y = rotation
  host.add(mesh)
  return mesh
}
function ice(host: T.Object3D, shape: keyof typeof geometry, x: number, y: number, z: number, w: number, h: number, d: number, rotation = 0) {
  const mesh = new T.Mesh(geometry[shape], iceMaterial)
  mesh.position.set(x, y, z)
  mesh.scale.set(w, h, d)
  mesh.rotation.y = rotation
  mesh.castShadow = true
  host.add(mesh)
  return mesh
}
function seeded(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
export function keepModel(host: T.Object3D, side: Side) {
  const g = new T.Group()
  host.add(g)
  const team = faction[side]
  const roofDark = shade(team, .40)
  const roof = shade(team, .56)
  const roofLight = shade(team, .74)

  // Stepped stone base blending into the ground.
  block(g, 'cylinder', stoneDark, 0, .07, 0, 14.9, .30, 13.8, Math.PI / 8, .05)
  block(g, 'cylinder', stoneMid, 0, .29, 0, 13.6, .34, 12.6, Math.PI / 8)
  block(g, 'cylinder', stoneLight, 0, .55, 0, 12.3, .30, 11.3, Math.PI / 8)
  block(g, 'box', stoneDark, 0, .92, -.15, 8.3, .64, 6.6)

  // Main hall.
  block(g, 'box', stoneMid, 0, 2.85, -.15, 7.8, 4.2, 6.1)
  for (const y of [2.05, 2.95, 3.85]) block(g, 'box', stoneDark, 0, y, 2.90, 7.82, .07, .10, 0, .04)
  for (const y of [2.4, 3.5]) for (const x of [-3.92, 3.92]) block(g, 'box', stoneDark, x, y, -.15, .10, .07, 6.1, 0, .04)
  for (const sx of [-1, 1]) for (let i = 0; i < 4; i++) {
    block(g, 'box', stonePale, sx * 3.72, 1.25 + i * .92, 2.86, .46, .48, .46, 0, .05)
  }

  // Wall walk cornice and merlons.
  block(g, 'box', stoneLight, 0, 5.10, -.15, 8.5, .34, 6.8)
  for (let i = 0; i < 5; i++) {
    const x = -3.5 + i * 1.75
    block(g, 'box', stoneLight, x, 5.55, 3.03, .6, .56, .52, 0, .07)
    block(g, 'box', stoneLight, x, 5.55, -3.33, .6, .56, .52, 0, .07)
  }
  for (let i = 0; i < 4; i++) {
    const z = -2.15 + i * 1.43
    for (const x of [-4.07, 4.07]) block(g, 'box', stoneLight, x, 5.55, z, .52, .56, .6, 0, .07)
  }

  // Timber hoarding over the gate with support brackets.
  for (let i = 0; i < 4; i++) {
    const x = -3.2 + i * 2.13
    block(g, 'box', i % 2 ? timber : shade(timber, 1.14), x, 5.02, 3.22, 2.02, .52, .34, 0, .16)
  }
  for (const x of [-3.1, -1.05, 1.05, 3.1]) {
    const bracket = block(g, 'box', timberDark, x, 4.78, 2.99, .18, .64, .18)
    bracket.rotation.x = .52
  }

  // Central tower.
  block(g, 'box', stoneDark, 0, 5.20, -.5, 3.5, .26, 3.5)
  block(g, 'box', stoneMid, 0, 6.22, -.5, 3.1, 2.04, 3.1)
  block(g, 'box', stoneLight, 0, 7.28, -.5, 3.44, .28, 3.44)
  for (const x of [-1.6, 1.6]) for (let i = 0; i < 3; i++) {
    block(g, 'box', stonePale, x, 5.72 + i * .72, .99, .32, .38, .34, 0, .04)
  }
  // Tiled roof in team colour: overlapping courses share an apex so the
  // silhouette stays a steep pyramid rather than a squat cone.
  block(g, 'cone', roofDark, 0, 7.99, -.5, 4.8, 1.30, 4.8, Math.PI / 8, .05)
  block(g, 'cone', roof, 0, 8.13, -.5, 3.7, 1.01, 3.7, Math.PI / 8, .05)
  block(g, 'cone', roofLight, 0, 8.31, -.5, 2.55, .62, 2.55, Math.PI / 8, .05)
  block(g, 'sphere', copper, 0, 8.68, -.5, .2, .27, .2)

  // Corner towers.
  for (const [x, z] of [[-3.95, 3.28], [3.95, 3.28], [-3.95, -3.28], [3.95, -3.28]] as const) {
    block(g, 'cylinder', stoneMid, x, 3.45, z, 2.3, 5.4, 2.3, Math.PI / 8)
    block(g, 'cylinder', stoneLight, x, 1.12, z, 2.58, .84, 2.58, Math.PI / 8)
    block(g, 'cylinder', stoneDark, x, 6.18, z, 2.72, .34, 2.72, Math.PI / 8)
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3 + Math.PI / 6
      block(g, 'box', stoneDark, x + Math.sin(a) * 1.26, 5.97, z + Math.cos(a) * 1.26, .28, .34, .28, a)
    }
    block(g, 'cone', roofDark, x, 7.06, z, 3.0, 1.42, 3.0, Math.PI / 8, .05)
    block(g, 'cone', roof, x, 7.28, z, 2.12, .95, 2.12, Math.PI / 8, .05)
    glow(g, 'box', x, 3.8, z + 1.18, .17, .68, .05)
  }

  // Gatehouse, flanking towers and portcullis.
  for (const x of [-2.95, 2.95]) {
    block(g, 'cylinder', stoneMid, x, 2.95, 3.05, 1.9, 4.4, 1.9, Math.PI / 8)
    block(g, 'cylinder', stoneLight, x, 5.18, 3.05, 2.2, .28, 2.2, Math.PI / 8)
    block(g, 'cone', roofDark, x, 5.97, 3.05, 2.5, 1.3, 2.5, Math.PI / 8, .05)
    block(g, 'cone', roof, x, 6.16, 3.05, 1.78, .86, 1.78, Math.PI / 8, .05)
    glow(g, 'box', x, 3.1, 3.99, .16, .7, .05)
  }
  block(g, 'box', stoneMid, 0, 2.55, 3.05, 4.6, 3.6, 1.7)
  block(g, 'box', stoneDark, 0, .78, 3.3, 5.0, .3, 2.1)
  block(g, 'box', stoneLight, 0, 4.42, 3.05, 5.25, .3, 2.15)
  for (const x of [-1.4, 0, 1.4]) block(g, 'box', stoneLight, x, 4.78, 4.0, .5, .44, .44, 0, .07)
  block(g, 'box', 0x1d1c18, 0, 1.95, 3.9, 2.35, 2.4, .1)
  block(g, 'cylinder', 0x1d1c18, 0, 3.0, 3.89, 2.35, .12, 2.35).rotation.x = Math.PI / 2
  for (let i = 0; i < 5; i++) block(g, 'box', iron, -.84 + i * .42, 2.05, 3.99, .07, 2.95, .06, 0, .05)
  for (const y of [1.05, 2.1, 3.15]) block(g, 'box', iron, 0, y, 3.99, 2.05, .07, .06, 0, .05)
  block(g, 'box', stoneLight, 0, .82, 4.35, 3.2, .2, 1.4)
  block(g, 'box', stoneDark, 0, .7, 5.0, 2.8, .12, .8)

  // Braziers flanking the gate.
  for (const x of [-2.95, 2.95]) {
    block(g, 'cylinder', timberDark, x, 4.46, 4.15, .2, .34, .2, 0, .05)
    block(g, 'cylinder', iron, x, 4.62, 4.15, .54, .2, .54, 0, .05)
    glow(g, 'octa', x, 4.8, 4.15, .36, .52, .36)
  }

  // Arrow-slit windows with a warm glow.
  for (const [x, y] of [[-2.55, 3.5], [2.55, 3.5], [-2.55, 2.3], [2.55, 2.3]]) glow(g, 'box', x, y, 2.92, .16, .78, .05)
  for (const x of [-.62, .62]) glow(g, 'box', x, 6.45, 1.07, .15, .68, .05)
  for (const sx of [-1, 1]) for (const z of [-1.7, .9]) glow(g, 'box', sx * 3.92, 3.2, z, .06, .72, .16)
  return mergeModel(g)
}
const turretY0 = .66
const shaftHeight = (tier: number) => 1.95 + (tier - 1) * .38
// Top surface of a turret platform; structure FX hangs banners and frost
// sparkles off it.
export function turretDeck(tier: number) {
  return turretY0 + shaftHeight(tier) + .32
}
export function turretModel(side: Side, kind: TurretKind, tier: number, destroyed: boolean) {
  const g = new T.Group()
  const team = faction[side]
  const dir = side === 0 ? 1 : -1
  const step = tier - 1
  block(g, 'cylinder', stoneDark, 0, .08, 0, 7.0, .22, 7.0, Math.PI / 8, .06)
  block(g, 'cylinder', 0x625e52, 0, .27, 0, 6.2, .26, 6.2, Math.PI / 8)
  block(g, 'cylinder', stoneLight, 0, .52, 0, 5.3, .26, 5.3, Math.PI / 8)

  if (destroyed) {
    const rng = seeded(side * 977 + tier * 131 + kind.length * 37)
    // Broken shell: jagged stubs of wall around a charred core.
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4 + .18
      const h = .5 + rng() * 1.0
      const w = .62 + rng() * .42
      const r = 1.32
      const seg = block(g, 'box', i % 3 ? 0x5e594b : 0x6e6757, Math.sin(a) * r, .64 + h / 2, Math.cos(a) * r, w, h, .52, a, .12)
      seg.rotation.z = (rng() - .5) * .16
      seg.rotation.x = (rng() - .5) * .16
    }
    block(g, 'octa', 0x2f2e2a, 0, .84, 0, 1.9, 1.0, 1.9, rng() * 3, .1)
    // A surviving sliver of wall leaning outward, with a scrap of team paint.
    const shard = block(g, 'box', 0x6a6455, dir * 1.5, 1.2, -.5, 1.0, 1.1, .66, .34, .1)
    shard.rotation.z = dir * .14
    block(g, 'box', faction[side], dir * 1.82, 1.1, -.5, .14, .3, .62, .34, .05)
    // Scattered rubble, mostly pale fallen masonry.
    for (let i = 0; i < 14; i++) {
      const a = i * 2.399 + rng() * .8
      const r = 1.25 + rng() * 2.1
      const size = .24 + rng() * .5
      const color = i % 5 === 0 ? 0x2f2e2a : i % 3 ? stoneLight : stonePale
      block(g, i % 3 ? 'sphere' : 'octa', color, Math.cos(a) * r, size * .45, Math.sin(a) * r, size * (1 + rng() * .7), size, size * (1 + rng() * .5), rng() * 6, .12)
    }
    // Charred beams.
    for (const [x, z, rot] of [[-.9, 1.15, .5], [1.25, 1.0, -.4]] as const) {
      const beam = block(g, 'box', timberDark, x * dir, .55, z, 2.2, .24, .28, rot, .1)
      beam.rotation.z = .06 * dir
    }
    return mergeModel(g)
  }

  const height = shaftHeight(tier)
  const shaftWidth = 3.0 + step * .12
  const platformWidth = 4.1 + step * .16
  const deck = turretDeck(tier)

  // Buttresses around the foot.
  for (const a of [Math.PI / 4, Math.PI * .75, Math.PI * 1.25, Math.PI * 1.75]) {
    const buttress = block(g, 'box', stoneMid, Math.sin(a) * 1.8, .86, Math.cos(a) * 1.8, .62, .96, .62, a, .1)
    buttress.rotation.z = Math.sin(a) * .08
  }
  // Shaft, team band and tier string-courses.
  block(g, 'cylinder', stoneMid, 0, turretY0 + height / 2, 0, shaftWidth, height, shaftWidth, Math.PI / 8)
  block(g, 'cylinder', team, 0, turretY0 + .26, 0, shaftWidth + .18, .22, shaftWidth + .18, Math.PI / 8)
  if (tier >= 2) block(g, 'cylinder', stoneLight, 0, turretY0 + height * .5, 0, shaftWidth + .3, .16, shaftWidth + .3, Math.PI / 8)
  if (tier >= 3) block(g, 'cylinder', team, 0, turretY0 + height * .78, 0, shaftWidth + .24, .14, shaftWidth + .24, Math.PI / 8, .04)
  block(g, 'cylinder', stoneLight, 0, turretY0 + height - .12, 0, shaftWidth + .45, .24, shaftWidth + .45, Math.PI / 8)
  glow(g, 'box', 0, turretY0 + height * .58, shaftWidth / 2 + .03, .14, .62, .05)
  glow(g, 'box', 0, turretY0 + height * .58, -(shaftWidth / 2 + .03), .14, .62, .05)

  // Platform, corbels and merlons.
  block(g, 'cylinder', stoneLight, 0, turretY0 + height + .16, 0, platformWidth, .34, platformWidth, Math.PI / 8)
  block(g, 'cylinder', team, 0, turretY0 + height + .03, 0, platformWidth + .1, .1, platformWidth + .1, Math.PI / 8, .04)
  block(g, 'cylinder', stoneDark, 0, deck + .02, 0, platformWidth - .7, .1, platformWidth - .7, Math.PI / 8)
  const corbels = 6 + tier * 2
  for (let i = 0; i < corbels; i++) {
    const a = i * Math.PI * 2 / corbels
    block(g, 'box', stoneDark, Math.sin(a) * (platformWidth / 2 - .18), turretY0 + height - .06, Math.cos(a) * (platformWidth / 2 - .18), .3, .34, .3, a, .08)
  }
  const merlons = 5 + tier * 2
  for (let i = 0; i < merlons; i++) {
    const a = i * Math.PI * 2 / merlons + Math.PI / merlons
    block(g, 'box', stoneLight, Math.sin(a) * (platformWidth / 2 - .22), deck + .3, Math.cos(a) * (platformWidth / 2 - .22), .46, .58, .44, a, .08)
  }

  if (kind === 'frost') {
    block(g, 'cylinder', stoneLight, 0, deck + .14, 0, 2.05, .28, 2.05, Math.PI / 8)
    block(g, 'cylinder', 0xd8f2f6, 0, deck + .3, 0, 1.62, .1, 1.62, Math.PI / 8, .04)
    // One glowing core crystal, faceted icy shards around it.
    ice(g, 'octa', 0, deck + .8, 0, .92, 1.28, .92, .42)
    block(g, 'octa', 0xa9e2ef, .6, deck + .58, .34, .42, .92, .42, .2, .05)
    block(g, 'octa', 0x7fc3d8, -.56, deck + .54, -.38, .38, .84, .38, -.5, .05)
    block(g, 'octa', 0xc8eef7, .08, deck + .44, -.58, .32, .68, .32, .9, .05)
    block(g, 'octa', 0x9ad6e8, -.28, deck + .4, .62, .3, .6, .3, -.2, .05)
  } else if (kind === 'mortar') {
    // Squat bowl with a broad muzzle tipped toward the enemy and angled toward
    // the camera so the bore reads at a glance.
    const top = new T.Group()
    top.rotation.y = -dir * .55
    g.add(top)
    const tilt = -dir * .5
    const ax = dir * Math.sin(.5)
    const ay = Math.cos(.5)
    block(top, 'box', timber, 0, deck + .14, 0, 2.4, .3, 1.95)
    block(top, 'box', timberDark, 0, deck + .31, 0, 1.9, .1, 1.5)
    const bowl = block(top, 'cylinder', 0x3d4547, dir * .04, deck + .5, 0, 2.3, .6, 2.3)
    bowl.rotation.z = tilt * .55
    const barrel = block(top, 'cylinder', 0x474f51, dir * .2, deck + .84, 0, 1.85, .62, 1.85)
    barrel.rotation.z = tilt
    const muzzle = block(top, 'cylinder', copper, dir * .2 + ax * .5, deck + .84 + ay * .5, 0, 1.72, .16, 1.72)
    muzzle.rotation.z = tilt
    const bore = block(top, 'cylinder', 0x11120f, dir * .2 + ax * .58, deck + .84 + ay * .58, 0, .96, .1, .96)
    bore.rotation.z = tilt
    for (const [y, w] of [[deck + .42, 2.34], [deck + .62, 2.2]] as const) {
      const strap = block(top, 'cylinder', copper, dir * .04, y, 0, w, .08, w)
      strap.rotation.z = tilt * .55
    }
    for (const z of [-.74, .74]) {
      const arm = block(top, 'box', copper, dir * .16, deck + .44, z, 1.3, .14, .14)
      arm.rotation.z = tilt
    }
  } else {
    // Ballista aimed down the lane: pedestal, stock, swept bow arms and bolt.
    block(g, 'box', timber, 0, deck + .16, .1, 1.7, .32, 1.7)
    block(g, 'cylinder', stoneDark, 0, deck + .4, .1, 1.0, .3, 1.0, Math.PI / 8)
    const stock = block(g, 'box', wood, 0, deck + .64, .45, .3, .26, 2.9)
    stock.rotation.x = -.03
    for (const sx of [-1, 1]) {
      const arm = block(g, 'box', timber, sx * .62, deck + .66, 1.15, 1.3, .16, .16)
      arm.rotation.y = -sx * .62
    }
    block(g, 'box', copper, 0, deck + .66, .78, 2.1, .07, .07)
    block(g, 'box', copper, 0, deck + .72, .95, .1, .1, 2.4)
    const tip = block(g, 'cone', copper, 0, deck + .72, 2.3, .22, .34, .22)
    tip.rotation.x = Math.PI / 2
    const winch = block(g, 'cylinder', iron, 0, deck + .56, -.85, .62, .12, .62)
    winch.rotation.z = Math.PI / 2
  }
  return mergeModel(g)
}
// Unit miniatures are painted low-poly figures: all colours live in a vertex
// colour buffer per body part, so a whole unit costs three or four draw calls.
// Each part is a rigid merged mesh that the rig below can swing independently.
export type UnitRig = {
  model: T.Group
  animate(moving: boolean, strike: boolean, seconds: number): void
  release(): void
}
const miniShapes = {
  box: new T.BoxGeometry(1, 1, 1),
  sphere: new T.IcosahedronGeometry(1, 0),
  octa: new T.OctahedronGeometry(1),
  cylinder: new T.CylinderGeometry(.5, .5, 1, 8),
  cone: new T.ConeGeometry(.5, 1, 7),
  torus: new T.TorusGeometry(.5, .07, 4, 10),
}
const miniScratch = {
  matrix: new T.Matrix4(),
  euler: new T.Euler(),
  quaternion: new T.Quaternion(),
  position: new T.Vector3(),
  scale: new T.Vector3(),
  color: new T.Color(),
}
// Team-coloured rim light, injected into the shared unit material: no extra
// draw calls, and it works for every vertex-coloured part at once.
const unitSurface = faction.map((color, index) => {
  const surface = new T.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: .78, metalness: .04 })
  const rim = new T.Color(color)
  surface.onBeforeCompile = shader => {
    shader.uniforms.rimColor = { value: rim }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColor;')
      .replace('#include <opaque_fragment>', 'float rimLight = pow( 1.0 - clamp( abs( dot( normalize( vViewPosition ), normal ) ), 0.0, 1.0 ), 2.6 );\noutgoingLight += rimColor * rimLight * .5;\n#include <opaque_fragment>')
  }
  surface.customProgramCacheKey = () => `unit-surface-${index}`
  return surface
})
const unitGlow = new T.MeshBasicMaterial({ vertexColors: true })
function tint(color: number, amount: number) {
  return miniScratch.color.setHex(color).multiplyScalar(amount).getHex()
}
class Miniature {
  private readonly buckets = new Map<string, T.BufferGeometry[]>()
  add(
    part: string, shape: keyof typeof miniShapes, color: number,
    x: number, y: number, z: number, w: number, h: number, d: number,
    rx = 0, ry = 0, rz = 0,
  ) {
    const geometry = miniShapes[shape].clone().toNonIndexed()
    miniScratch.position.set(x, y, z)
    miniScratch.scale.set(w, h, d)
    miniScratch.quaternion.setFromEuler(miniScratch.euler.set(rx, ry, rz))
    geometry.applyMatrix4(miniScratch.matrix.compose(miniScratch.position, miniScratch.quaternion, miniScratch.scale))
    miniScratch.color.setHex(color)
    const count = geometry.attributes.position.count
    const colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      colors[i * 3] = miniScratch.color.r
      colors[i * 3 + 1] = miniScratch.color.g
      colors[i * 3 + 2] = miniScratch.color.b
    }
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
    const list = this.buckets.get(part)
    if (list) list.push(geometry)
    else this.buckets.set(part, [geometry])
  }
  build(side: Side) {
    const model = new T.Group()
    const parts = new Map<string, T.Object3D>()
    for (const [name, pieces] of this.buckets) {
      const merged = mergeGeometries(pieces)
      for (const geometry of pieces) geometry.dispose()
      const glow = name.startsWith('*')
      const mesh = new T.Mesh(merged, glow ? unitGlow : unitSurface[side])
      mesh.name = glow ? name.slice(1) : name
      mesh.castShadow = false
      mesh.receiveShadow = true
      parts.set(mesh.name, mesh)
      model.add(mesh)
    }
    return { model, parts }
  }
}
// The painted palette: warm leather and iron, with the faction cloth reserved
// for the parts that carry team identity (tabard, caparison, roof, robe).
const paint = {
  skin: 0xd9ae8d, skinShade: 0xbb8a6c,
  steel: 0xa4aaa6, steelDark: 0x737b78, iron: 0x565d5b,
  leather: 0x7c5335, oak: 0x9a6a41, oakDark: 0x6d4a2d, copper: 0xb08a5a,
  dark: 0x33352f, trousers: 0x4a4d46, bone: 0xe7d8b6,
  horse: 0x8a5b3d, horseShade: 0x6e4731, mane: 0x3b2b23,
  smoke: 0xb4b7ac, smokePale: 0xc9ccbf, ember: 0xffb158,
  violet: 0x9d5fd6, violetPale: 0xc9a0f5, goldGlow: 0xffc24d, goldPale: 0xffe8a8,
}
function infantryLegs(m: Miniature) {
  for (const part of ['legL', 'legR']) {
    m.add(part, 'cylinder', paint.trousers, 0, -.15, 0, .18, .3, .18)
    m.add(part, 'cylinder', paint.leather, 0, -.4, 0, .15, .24, .15)
    m.add(part, 'box', paint.leather, .04, -.56, 0, .22, .13, .19)
  }
}
function infantryTorso(m: Miniature, cloth: number, clothDeep: number, clothPale: number) {
  m.add('body', 'box', cloth, 0, .87, 0, .4, .46, .3)
  m.add('body', 'box', clothDeep, .07, .72, 0, .3, .28, .32)
  m.add('body', 'box', paint.dark, 0, .62, 0, .42, .09, .34)
  m.add('body', 'box', clothPale, -.02, 1.06, 0, .5, .14, .36)
  m.add('body', 'box', paint.steelDark, 0, 1.11, .2, .34, .1, .12)
  m.add('body', 'box', paint.steelDark, 0, 1.11, -.2, .34, .1, .12)
  m.add('body', 'cylinder', paint.skinShade, .02, 1.15, 0, .13, .1, .13)
  m.add('body', 'sphere', paint.skin, .04, 1.24, 0, .14, .15, .14)
  m.add('body', 'box', paint.steel, .1, 1.24, 0, .06, .1, .2)
}
function helmet(m: Miniature, plume: number | null) {
  m.add('body', 'cylinder', paint.steel, .02, 1.3, 0, .38, .05, .38)
  m.add('body', 'cone', paint.steel, .02, 1.42, 0, .3, .2, .3)
  m.add('body', 'box', paint.steelDark, .17, 1.27, 0, .04, .12, .14)
  if (plume !== null) m.add('body', 'cone', plume, .02, 1.56, 0, .09, .18, .09)
}
function buildUnit(kind: UnitKind, side: Side) {
  const m = new Miniature()
  const cloth = faction[side]
  const clothDeep = tint(cloth, .58)
  const clothPale = tint(cloth, 1.2)
  if (kind === 'ram') {
    // Covered wooden ram: a shed roof over the frame, iron-beaked ram exposed at the front.
    m.add('frame', 'box', paint.oak, -.05, .5, .5, 2.6, .26, .24)
    m.add('frame', 'box', paint.oak, -.05, .5, -.5, 2.6, .26, .24)
    m.add('frame', 'box', paint.oakDark, 1.1, .5, 0, .26, .24, 1.24)
    m.add('frame', 'box', paint.oakDark, -1.2, .5, 0, .26, .24, 1.24)
    m.add('frame', 'box', paint.oak, -.15, .64, 0, 2.5, .16, 1.2)
    for (const x of [-1.18, .5]) for (const z of [-.5, .5]) m.add('frame', 'box', paint.oakDark, x, 1.1, z, .17, 1.04, .17)
    m.add('frame', 'box', paint.steelDark, -.3, 1.5, .5, 2.0, .12, .12)
    m.add('frame', 'box', paint.steelDark, -.3, 1.5, -.5, 2.0, .12, .12)
    m.add('frame', 'box', cloth, -.36, 1.78, .33, 2.0, .1, .72, .46, 0, 0)
    m.add('frame', 'box', cloth, -.36, 1.78, -.33, 2.0, .1, .72, -.46, 0, 0)
    m.add('frame', 'box', paint.oakDark, -.36, 1.95, 0, 2.08, .12, .12)
    m.add('frame', 'box', paint.oakDark, .62, 1.62, 0, .12, .12, 1.3)
    m.add('frame', 'box', paint.oak, .5, .74, .32, .95, .14, .12)
    m.add('frame', 'box', paint.oak, .5, .74, -.32, .95, .14, .12)
    m.add('frame', 'cylinder', paint.oakDark, -1.2, 2.28, 0, .08, .62, .08)
    m.add('frame', 'box', clothDeep, -1.14, 2.48, .02, .06, .32, .42)
    m.add('frame', 'box', clothPale, -1.14, 2.32, .02, .07, .06, .44)
    m.add('frame', 'cylinder', paint.iron, -.4, 1.28, .0, .06, .86, .06, 0, 0, .5)
    m.add('frame', 'cylinder', paint.iron, .3, 1.28, .0, .06, .82, .06, 0, 0, -.45)
    m.add('ram', 'cylinder', paint.oak, -.1, 0, 0, .36, 2.15, .36, 0, 0, Math.PI / 2)
    m.add('ram', 'box', paint.iron, 1.02, .02, 0, .34, .52, .48)
    m.add('ram', 'box', paint.steelDark, 1.24, .3, 0, .22, .2, .34)
    m.add('ram', 'cone', paint.steel, 1.5, .02, 0, .3, .36, .3, 0, 0, -Math.PI / 2)
    m.add('ram', 'cone', paint.steelDark, 1.16, .2, .32, .12, .34, .12, 0, 0, 1.05)
    m.add('ram', 'cone', paint.steelDark, 1.16, .2, -.32, .12, .34, .12, 0, 0, 1.05)
    for (const part of ['wheelsA', 'wheelsB']) {
      for (const z of [-.72, .72]) {
        m.add(part, 'cylinder', paint.oakDark, 0, 0, z, .84, .17, .84, Math.PI / 2)
        m.add(part, 'torus', paint.iron, 0, 0, z, .9, .9, .9)
        m.add(part, 'cylinder', paint.copper, 0, 0, z * 1.03, .18, .24, .18, Math.PI / 2)
        for (const angle of [0, 1.05, 2.1]) m.add(part, 'box', paint.oak, 0, 0, z, .74, .07, .07, 0, 0, angle)
      }
    }
  } else if (kind === 'cavalry') {
    // Barded horse, cloth caparison, rider with a pennanted lance.
    m.add('mount', 'box', paint.horse, .05, 1.0, 0, .98, .5, .44)
    m.add('mount', 'sphere', paint.horse, .5, .98, 0, .36, .3, .28)
    m.add('mount', 'sphere', paint.horseShade, -.44, .98, 0, .34, .3, .3)
    m.add('mount', 'box', cloth, -.02, 1.27, 0, .82, .07, .5)
    m.add('mount', 'box', cloth, -.02, .98, .25, .8, .38, .07)
    m.add('mount', 'box', cloth, -.02, .98, -.25, .8, .38, .07)
    m.add('mount', 'box', clothDeep, -.02, .78, .25, .74, .1, .06)
    m.add('mount', 'box', clothDeep, -.02, .78, -.25, .74, .1, .06)
    m.add('mount', 'box', paint.dark, -.02, 1.32, 0, .4, .1, .36)
    m.add('mount', 'cylinder', paint.horse, .6, 1.38, 0, .26, .62, .24, 0, 0, -.6)
    m.add('mount', 'box', paint.mane, .47, 1.5, 0, .1, .5, .1, 0, 0, -.6)
    m.add('mount', 'box', paint.horse, .86, 1.66, 0, .3, .2, .2)
    m.add('mount', 'box', paint.horseShade, 1.02, 1.58, 0, .18, .14, .16)
    m.add('mount', 'box', paint.dark, 1.06, 1.57, 0, .04, .07, .16)
    for (const z of [-.07, .07]) m.add('mount', 'cone', paint.horse, .79, 1.79, z, .08, .16, .08)
    m.add('mount', 'cone', paint.mane, -.62, 1.12, 0, .16, .5, .16, 0, 0, 2.3)
    for (const part of ['forelegs', 'hindlegs']) {
      for (const z of [-.18, .18]) {
        m.add(part, 'cylinder', paint.horse, 0, -.18, z, .13, .38, .13)
        m.add(part, 'cylinder', paint.horseShade, .03, -.5, z, .1, .32, .1)
        m.add(part, 'box', paint.dark, .04, -.7, z, .14, .1, .15)
      }
    }
    // Rider sits above the saddle; the lance and pennant break the skyline.
    m.add('rider', 'box', cloth, 0, -.02, .3, .26, .3, .16)
    m.add('rider', 'box', cloth, 0, -.02, -.3, .26, .3, .16)
    m.add('rider', 'box', clothDeep, 0, .2, 0, .38, .42, .28)
    m.add('rider', 'box', cloth, .02, .26, 0, .32, .3, .3)
    m.add('rider', 'box', clothPale, -.06, .45, 0, .44, .12, .34)
    m.add('rider', 'sphere', paint.skin, .03, .54, 0, .13, .14, .13)
    m.add('rider', 'cylinder', paint.steel, .03, .63, 0, .3, .05, .3)
    m.add('rider', 'cone', paint.steel, .03, .72, 0, .22, .16, .22)
    m.add('rider', 'cone', clothPale, .01, .84, 0, .08, .16, .08)
    m.add('rider', 'cylinder', paint.steelDark, .08, .28, .25, .3, .06, .3, Math.PI / 2)
    m.add('rider', 'octa', paint.steel, .08, .28, .28, .06, .09, .05)
    m.add('rider', 'cylinder', paint.leather, .16, .26, -.14, .08, .3, .08, 0, 0, -.9)
    m.add('rider', 'cylinder', paint.oak, .52, .52, -.14, .06, 2.2, .06, 0, 0, -1.05)
    m.add('rider', 'cone', paint.steel, 1.02, .8, -.14, .09, .26, .09, 0, 0, -1.05)
    m.add('rider', 'box', clothDeep, .8, .76, -.14, .06, .4, .28, -.25, 0, -1.05)
    m.add('rider', 'box', cloth, .87, .76, -.14, .05, .3, .2, -.25, 0, -1.05)
  } else if (kind === 'mage') {
    // Robed caster: tall pointed hat, staff with a violet orb.
    m.add('body', 'cone', cloth, 0, .5, 0, .64, 1.0, .58)
    m.add('body', 'cylinder', clothDeep, 0, .06, 0, .54, .1, .5)
    m.add('body', 'cylinder', paint.dark, 0, .74, 0, .36, .09, .32)
    m.add('body', 'box', clothPale, 0, .98, 0, .38, .32, .28)
    m.add('body', 'sphere', paint.skin, .05, 1.2, 0, .13, .14, .13)
    m.add('body', 'cone', paint.bone, .08, 1.11, 0, .19, .22, .15, 0, 0, Math.PI)
    m.add('body', 'cylinder', clothDeep, 0, 1.33, 0, .54, .06, .54)
    m.add('body', 'cylinder', paint.dark, 0, 1.39, 0, .42, .07, .42)
    m.add('body', 'cone', clothPale, 0, 1.82, 0, .4, .82, .4, 0, 0, .04)
    m.add('staff', 'cylinder', paint.oak, 0, 0, 0, .08, 1.86, .08)
    m.add('staff', 'sphere', paint.copper, 0, .9, 0, .1, .12, .1)
    m.add('*orb', 'octa', paint.violet, 0, 0, 0, .17, .24, .17)
    m.add('*orb', 'torus', paint.violetPale, 0, 0, 0, .26, .26, .26)
    m.add('*orb', 'torus', paint.violetPale, 0, 0, 0, .22, .22, .22, 0, 1.57, 0)
  } else if (kind === 'healer') {
    // Hooded healer with a lantern staff and a soft gold glow.
    m.add('body', 'cone', cloth, 0, .48, 0, .6, .96, .54)
    m.add('body', 'cylinder', paint.bone, 0, .06, 0, .5, .1, .46)
    m.add('body', 'cylinder', clothDeep, 0, .72, 0, .36, .09, .32)
    m.add('body', 'box', paint.bone, 0, .96, 0, .36, .28, .3)
    m.add('body', 'sphere', paint.skin, .09, 1.15, 0, .11, .12, .11)
    m.add('body', 'cone', paint.bone, -.03, 1.28, 0, .3, .26, .28)
    m.add('body', 'box', paint.goldGlow, .16, .8, 0, .06, .46, .05)
    m.add('body', 'box', paint.iron, .16, .58, 0, .08, .1, .12)
    m.add('staff', 'cylinder', paint.oak, 0, 0, 0, .08, 1.9, .08)
    m.add('staff', 'box', paint.iron, 0, .86, 0, .22, .04, .22)
    for (const [dx, dz] of [[.09, .09], [.09, -.09], [-.09, .09], [-.09, -.09]] as const) {
      m.add('staff', 'box', paint.iron, dx, .95, dz, .03, .2, .03)
    }
    m.add('staff', 'box', paint.iron, 0, 1.05, 0, .22, .04, .22)
    m.add('staff', 'cone', paint.iron, 0, 1.11, 0, .15, .1, .15)
    m.add('*orb', 'octa', paint.goldGlow, 0, 0, 0, .18, .22, .18)
    m.add('*orb', 'torus', paint.goldPale, 0, 0, 0, .38, .38, .38)
  } else if (kind === 'shieldbearer') {
    infantryLegs(m)
    infantryTorso(m, cloth, clothDeep, clothPale)
    helmet(m, null)
    m.add('body', 'sphere', paint.steel, -.06, .92, 0, .16, .18, .3)
    m.add('body', 'octa', paint.steelDark, .28, .88, 0, .13, .8, .54)
    m.add('body', 'octa', clothDeep, .31, .88, 0, .11, .66, .44)
    m.add('body', 'box', paint.bone, .35, .88, 0, .03, .46, .12)
    m.add('body', 'octa', paint.steel, .37, .88, 0, .07, .14, .14)
    m.add('body', 'box', cloth, .2, .58, 0, .26, .12, .44)
    m.add('arm', 'cylinder', cloth, 0, -.13, 0, .13, .28, .13)
    m.add('arm', 'sphere', paint.skin, 0, -.29, 0, .08, .08, .08)
    m.add('arm', 'box', paint.steelDark, .02, -.38, 0, .18, .05, .06)
    m.add('arm', 'box', paint.steel, .02, -.64, 0, .07, .5, .04)
  } else if (kind === 'archer') {
    infantryLegs(m)
    infantryTorso(m, cloth, clothDeep, clothPale)
    m.add('body', 'cone', clothPale, -.04, 1.34, 0, .3, .26, .28)
    m.add('body', 'box', paint.leather, -.16, .94, -.12, .13, .44, .13, 0, 0, -.45)
    for (const dz of [-.05, 0, .05]) m.add('body', 'box', paint.bone, -.22, 1.26, dz - .1, .03, .3, .03, 0, 0, -.4)
    m.add('arm', 'cylinder', cloth, 0, -.13, 0, .13, .28, .13)
    m.add('arm', 'sphere', paint.skin, 0, -.29, 0, .08, .08, .08)
    m.add('arm', 'torus', paint.oakDark, .2, -.02, .02, .38, .52, .38, 0, .3, -.1)
    m.add('arm', 'box', paint.bone, .26, -.02, .02, .02, .46, .02, 0, .3, -.1)
  } else if (kind === 'sapper') {
    infantryLegs(m)
    m.add('body', 'box', paint.leather, .04, .9, 0, .36, .42, .3)
    m.add('body', 'sphere', paint.leather, -.06, 1.1, 0, .22, .18, .26)
    m.add('body', 'box', cloth, .17, .72, 0, .08, .44, .32)
    m.add('body', 'sphere', paint.skin, .2, 1.24, 0, .14, .15, .14)
    m.add('body', 'cylinder', paint.leather, .2, 1.37, 0, .31, .11, .31)
    m.add('body', 'box', paint.dark, .31, 1.25, 0, .05, .07, .22)
    m.add('body', 'box', paint.steelDark, .02, 1.02, .16, .3, .1, .1)
    m.add('body', 'box', paint.steelDark, .02, 1.02, -.16, .3, .1, .1)
    m.add('body', 'cylinder', paint.oak, -.28, .98, 0, .58, .56, .58, 0, 0, Math.PI / 2)
    m.add('body', 'cylinder', paint.iron, -.45, .98, 0, .62, .07, .62, 0, 0, Math.PI / 2)
    m.add('body', 'cylinder', paint.iron, -.11, .98, 0, .62, .07, .62, 0, 0, Math.PI / 2)
    m.add('body', 'cylinder', clothDeep, -.28, .98, 0, .64, .15, .64, 0, 0, Math.PI / 2)
    m.add('body', 'cylinder', paint.copper, -.28, 1.28, 0, .12, .07, .12)
    m.add('body', 'box', paint.dark, -.33, 1.32, 0, .04, .11, .04, 0, 0, .5)
    m.add('body', 'octa', paint.ember, -.37, 1.38, 0, .06, .1, .06)
    m.add('body', 'sphere', paint.smoke, -.42, 1.28, 0, .11, .1, .11)
    m.add('body', 'sphere', paint.smokePale, -.52, 1.36, 0, .14, .12, .14)
    m.add('body', 'box', paint.oak, .18, .82, .18, .42, .06, .06, 0, 0, -.55)
    m.add('body', 'box', paint.steelDark, .34, .73, .18, .1, .15, .24)
  } else {
    infantryLegs(m)
    infantryTorso(m, cloth, clothDeep, clothPale)
    helmet(m, clothPale)
    m.add('body', 'cylinder', paint.steelDark, .1, .94, .27, .4, .06, .4, Math.PI / 2)
    m.add('body', 'cylinder', cloth, .1, .94, .3, .36, .04, .36, Math.PI / 2)
    m.add('body', 'octa', paint.steel, .1, .94, .33, .07, .1, .05)
    m.add('arm', 'cylinder', cloth, 0, -.13, 0, .13, .28, .13)
    m.add('arm', 'sphere', paint.skin, 0, -.29, 0, .08, .08, .08)
    m.add('arm', 'box', paint.steelDark, .02, -.36, 0, .18, .05, .06)
    m.add('arm', 'box', paint.steel, .02, -.62, 0, .07, .5, .04)
    m.add('arm', 'cone', paint.steel, .02, -.9, 0, .07, .12, .05, 0, 0, Math.PI)
  }
  const built = m.build(side)
  const place = (name: string, x: number, y: number, z: number) => {
    const part = built.parts.get(name)
    if (part) part.position.set(x, y, z)
    return part
  }
  if (kind === 'ram') {
    place('ram', -.15, .86, 0)
    place('wheelsA', .92, .42, 0)
    place('wheelsB', -.92, .42, 0)
  } else if (kind === 'cavalry') {
    place('forelegs', .5, .86, 0)
    place('hindlegs', -.46, .88, 0)
    place('rider', -.03, 1.34, 0)
  } else if (kind === 'mage' || kind === 'healer') {
    place('staff', .28, .92, .1)
    place('orb', .28, kind === 'mage' ? 1.94 : 1.87, .1)
  } else {
    place('legL', 0, .62, .14)
    place('legR', 0, .62, -.14)
    place('arm', 0, 1.06, -.23)
  }
  return built
}
const unitPrototypes = new Map<string, ReturnType<typeof buildUnit>>()
export function unitModel(kind: UnitKind, side: Side): UnitRig {
  const key = `${kind}/${side}`
  let prototype = unitPrototypes.get(key)
  if (!prototype) {
    prototype = buildUnit(kind, side)
    unitPrototypes.set(key, prototype)
  }
  const model = prototype.model.clone(true)
  const parts = new Map<string, T.Object3D>()
  for (const name of prototype.parts.keys()) {
    const part = model.getObjectByName(name)
    if (part) parts.set(name, part)
  }
  if (kind === 'ram') return ramRig(model, parts)
  if (kind === 'cavalry') return cavalryRig(model, parts)
  return bipedRig(kind, model, parts)
}
function bipedRig(kind: UnitKind, model: T.Group, parts: Map<string, T.Object3D>): UnitRig {
  const legL = parts.get('legL'), legR = parts.get('legR')
  const body = parts.get('body'), arm = parts.get('arm')
  const staff = parts.get('staff'), orb = parts.get('orb')
  const armRest = arm ? arm.rotation.z : 0
  const staffRest = staff ? staff.rotation.z : 0
  const sag = kind === 'sapper' ? -.14 : 0
  let phase = 0, stride = 0, clock = 0, attack = 0, struck = false
  return {
    model,
    animate(moving, strike, seconds) {
      clock += seconds
      if (strike && !struck) attack = 1
      struck = strike
      attack = Math.max(0, attack - seconds / .34)
      const swing = Math.sin(attack * Math.PI)
      stride += ((moving ? 1 : 0) - stride) * (1 - Math.exp(-seconds / .08))
      phase = (phase + seconds * 10.8) % (Math.PI * 2)
      const step = Math.sin(phase) * .62 * stride
      if (legL) legL.rotation.z = step
      if (legR) legR.rotation.z = -step
      if (body) {
        body.position.y = Math.abs(Math.sin(phase)) * .05 * stride + Math.sin(clock * 2.1) * .007
        body.rotation.z = sag - swing * (kind === 'sapper' ? .2 : .06)
      }
      if (arm) arm.rotation.z = armRest + swing * 1.65
      if (staff) staff.rotation.z = staffRest + swing * .5
      if (orb) orb.scale.setScalar(1 + swing * .3 + Math.sin(clock * 3.4) * .05)
    },
    release() {},
  }
}
function cavalryRig(model: T.Group, parts: Map<string, T.Object3D>): UnitRig {
  const mount = parts.get('mount'), forelegs = parts.get('forelegs')
  const hindlegs = parts.get('hindlegs'), rider = parts.get('rider')
  const riderRest = rider ? rider.position.y : 0
  let phase = 0, stride = 0, clock = 0, attack = 0, struck = false
  return {
    model,
    animate(moving, strike, seconds) {
      clock += seconds
      if (strike && !struck) attack = 1
      struck = strike
      attack = Math.max(0, attack - seconds / .3)
      const swing = Math.sin(attack * Math.PI)
      stride += ((moving ? 1 : 0) - stride) * (1 - Math.exp(-seconds / .1))
      phase = (phase + seconds * (6 + 9.5 * stride)) % (Math.PI * 2)
      const gallop = Math.sin(phase)
      if (mount) mount.position.y = Math.abs(gallop) * .07 * stride
      if (forelegs) forelegs.rotation.z = gallop * .55 * stride
      if (hindlegs) hindlegs.rotation.z = Math.sin(phase - .85) * .5 * stride
      if (rider) {
        rider.position.y = riderRest + Math.abs(gallop) * .04 * stride
        rider.rotation.z = swing * .22 - Math.sin(phase * 2) * .02 * stride
      }
    },
    release() {},
  }
}
function ramRig(model: T.Group, parts: Map<string, T.Object3D>): UnitRig {
  const frame = parts.get('frame'), ram = parts.get('ram')
  const wheelsA = parts.get('wheelsA'), wheelsB = parts.get('wheelsB')
  const ramRest = ram ? ram.position.x : 0
  let stride = 0, clock = 0, attack = 0, struck = false, roll = 0
  return {
    model,
    animate(moving, strike, seconds) {
      clock += seconds
      if (strike && !struck) attack = 1
      struck = strike
      attack = Math.max(0, attack - seconds / .42)
      const swing = Math.sin(attack * Math.PI)
      stride += ((moving ? 1 : 0) - stride) * (1 - Math.exp(-seconds / .12))
      roll = (roll - seconds * 2.4 * stride) % (Math.PI * 2)
      if (wheelsA) wheelsA.rotation.z = roll
      if (wheelsB) wheelsB.rotation.z = roll
      if (ram) ram.position.x = ramRest + swing * .3 + Math.sin(clock * 2.6) * .012 * stride
      if (frame) frame.rotation.z = Math.sin(clock * 3.1) * .006 * stride
    },
    release() {},
  }
}
