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

function banner(group: T.Object3D, side: Side, x: number, y: number, z: number, height: number) {
  piece(group, 'box', copper, x, y, z, .11, height + .38, .11)
  piece(group, 'box', faction[side], x + .38, y + height * .16, z, .72, height * .61, .06)
  piece(group, 'box', copper, x + .37, y + height * .18, z + .046, .075, height * .35, .025)
}
function crenellations(group: T.Object3D, x: number, y: number, z: number, width: number, depth: number, color: number) {
  const columns = Math.max(3, Math.floor(width / .82))
  for (let i = 0; i < columns; i++) {
    const px = x - width / 2 + (i + .5) * width / columns
    piece(group, 'box', color, px, y, z - depth / 2 + .13, .44, .43, .37)
    piece(group, 'box', color, px, y, z + depth / 2 - .13, .44, .43, .37)
  }
  for (const side of [-1, 1]) {
    piece(group, 'box', color, x + side * (width / 2 - .2), y, z, .39, .43, .49)
  }
}
export function keepModel(host: T.Object3D, side: Side) {
  const g = new T.Group()
  host.add(g)
  piece(g, 'cylinder', dark, 0, .18, 0, 13.6, .36, 12.6, Math.PI / 8)
  piece(g, 'box', slate, 0, 2.15, -.1, 7.9, 4.3, 6.4)
  piece(g, 'box', edge, 0, 4.39, -.1, 8.25, .35, 6.75)
  piece(g, 'box', dark, 0, 4.62, -.1, 6.45, .22, 4.95)
  crenellations(g, 0, 4.82, -.1, 8.15, 6.65, edge)
  piece(g, 'box', slate, 0, 5.24, -1.14, 3.25, 3.1, 3.35)
  piece(g, 'cone', side === 0 ? 0x38685a : 0x863f32, 0, 7.64, -1.14, 5.34, 2.0, 5.34, Math.PI / 7)
  piece(g, 'sphere', copper, 0, 8.82, -1.14, .19, .24, .19)
  for (const x of [-3.85, 3.85]) for (const z of [-3.18, 3.18]) {
    piece(g, 'cylinder', slate, x, 2.85, z, 2.24, 5.35, 2.24, Math.PI / 8)
    piece(g, 'cylinder', edge, x, 5.46, z, 2.55, .34, 2.55, Math.PI / 8)
    piece(g, 'cone', side === 0 ? 0x467365 : 0x985240, x, 6.41, z, 2.74, 1.9, 2.74, Math.PI / 7)
    piece(g, 'box', dark, x, 3.91, z + 1.02, .21, .58, .065)
  }
  piece(g, 'box', dark, 0, 1.24, 3.12, 2.1, 2.34, .3)
  piece(g, 'cylinder', dark, 0, 2.36, 3.27, 2.1, .31, 2.1).rotation.x = Math.PI / 2
  for (const x of [-1.16, 1.16]) {
    piece(g, 'box', edge, x, 1.42, 3.36, .27, 2.84, .38)
    banner(g, side, x * 1.65, 3.55, 3.35, 2.05)
  }
  for (const x of [-2.7, 2.7]) {
    piece(g, 'box', dark, x, 2.74, 3.14, .32, .58, .08)
    piece(g, 'box', copper, x, 1.65, 3.64, .19, .11, .44)
    piece(g, 'octa', 0xffbd6d, x, 1.89, 3.83, .18, .34, .17)
  }
  piece(g, 'box', edge, 0, .22, 3.72, 2.8, .3, 1.2)
  return mergeModel(g)
}
export function turretModel(side: Side, kind: TurretKind, tier: number, destroyed: boolean) {
  const g = new T.Group()
  const tint = faction[side]
  piece(g, 'cylinder', dark, 0, .13, 0, 6.8, .25, 6.8, Math.PI / 8)
  piece(g, 'cylinder', slate, 0, .48, 0, 4.1, .67, 4.1, Math.PI / 8)
  if (destroyed) {
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4
      piece(g, 'sphere', i % 2 ? slate : edge, Math.cos(a) * (1 + i * .12), .32, Math.sin(a) * (1 + i * .12), .64, .43, .56, a)
    }
    return mergeModel(g)
  }
  const y = 2.1 + (tier - 1) * .44
  piece(g, 'cylinder', slate, 0, y / 2 + .41, 0, 2.8, y, 2.8, Math.PI / 8)
  piece(g, 'cylinder', tint, 0, 1.06, 0, 2.92, .21, 2.92, Math.PI / 8)
  piece(g, 'cylinder', edge, 0, y + .45, 0, 3.52, .52, 3.52, Math.PI / 8)
  piece(g, 'cylinder', dark, 0, y + .77, 0, 2.96, .16, 2.96, Math.PI / 8)
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4
    piece(g, 'box', edge, Math.sin(a) * 1.46, y + .82, Math.cos(a) * 1.46, .42, .53, .44, a)
  }
  banner(g, side, -.36, 1.88, 1.35, 1.45)
  if (kind === 'frost') {
    piece(g, 'octa', 0x9ee7fa, 0, y + 1.53, 0, .60, 1.00, .60, .45)
    piece(g, 'octa', 0x528cb7, -.67, y + 1.14, .36, .27, .55, .28)
    piece(g, 'octa', 0x79c2e2, .65, y + 1.14, -.37, .27, .55, .28)
  } else if (kind === 'mortar') {
    const barrel = piece(g, 'cylinder', 0x3d4547, 0, y + 1.34, .02, .95, 1.25, .95)
    barrel.rotation.z = side === 0 ? -.56 : .56
    const muzzle = piece(g, 'cylinder', copper, side === 0 ? .32 : -.32, y + 1.86, .02, 1.13, .26, 1.13)
    muzzle.rotation.z = barrel.rotation.z
  } else {
    piece(g, 'box', wood, 0, y + 1.15, 0, .61, .64, .61)
    piece(g, 'box', copper, 0, y + 1.5, 0, 1.97, .24, .31)
    piece(g, 'box', wood, 0, y + 1.53, 0, .26, .2, 1.51)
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
