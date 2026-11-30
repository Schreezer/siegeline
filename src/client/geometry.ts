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
const unitModels = new Map<string, T.Group>()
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
export function unitModel(kind: UnitKind, side: Side) {
  const key = `${kind}/${side}`
  const existing = unitModels.get(key)
  if (existing) return existing.clone()
  const model = buildUnit(kind, side)
  unitModels.set(key, model)
  return model.clone()
}
function buildUnit(kind: UnitKind, side: Side) {
  const g = new T.Group()
  const cloth = faction[side]
  const steel = 0x808b88
  const skin = 0xd8b197
  if (kind === 'ram') {
    piece(g, 'box', wood, 0, 1.1, 0, 3.0, 1.3, 1.52)
    const roof = piece(g, 'box', cloth, 0, 1.94, 0, 3.05, .24, 1.69)
    roof.rotation.x = .10
    piece(g, 'box', 0x42332b, .55, .80, 0, 3.16, .46, .47)
    piece(g, 'box', steel, 2.11, .80, 0, .44, .56, .56)
    for (const x of [-1.03, 1.03]) for (const z of [-.91, .91]) {
      piece(g, 'cylinder', dark, x, .45, z, .91, .25, .91).rotation.x = Math.PI / 2
      piece(g, 'cylinder', copper, x, .45, z * 1.09, .40, .24, .40).rotation.x = Math.PI / 2
    }
    return mergeModel(g, false)
  }
  const mounted = kind === 'cavalry'
  const y = mounted ? 1.19 : 0
  if (mounted) {
    piece(g, 'box', 0x664131, -.20, .85, 0, 1.58, .7, .62)
    piece(g, 'box', cloth, -.32, .86, 0, .62, .60, .7)
    piece(g, 'box', 0x754f38, .65, 1.28, 0, .63, .49, .44)
    for (const x of [-.69, .45]) for (const z of [-.19, .19]) piece(g, 'box', dark, x, .32, z, .19, .63, .18)
  } else {
    for (const z of [-.21, .21]) piece(g, 'box', dark, 0, .34, z, .29, .68, .23)
  }
  piece(g, 'box', cloth, 0, y + .86, 0, .51, .66, .72)
  piece(g, 'box', dark, 0, y + .58, 0, .54, .11, .72)
  piece(g, 'sphere', skin, .03, y + 1.38, 0, .26, .30, .26)
  if (kind === 'mage' || kind === 'healer') {
    piece(g, 'cone', kind === 'mage' ? 0x886b9d : 0xe7d9ac, 0, y + 1.71, 0, .57, .66, .54)
    piece(g, 'box', wood, .32, 1.10, .48, .09, 2.2, .09)
    piece(g, 'octa', kind === 'mage' ? 0xdba5ed : 0xf7d771, .32, 2.19, .48, .19, .25, .19)
  } else {
    piece(g, 'sphere', steel, -.02, y + 1.55, 0, .30, .23, .30)
    if (kind === 'shieldbearer') {
      piece(g, 'box', 0xa89a72, .47, .90, .02, .19, 1.10, .99)
      piece(g, 'box', cloth, .59, .90, .02, .08, .84, .75)
      piece(g, 'octa', 0xe5d2a1, .66, .90, .02, .10, .31, .26)
    } else if (kind === 'archer') {
      const bow = piece(g, 'cylinder', copper, .31, 1.13, .31, .12, 1.01, .12)
      bow.rotation.x = .26
    } else if (kind === 'sapper') {
      piece(g, 'cylinder', 0x914936, -.33, .87, 0, .53, .64, .54)
      piece(g, 'octa', 0xffba73, -.36, 1.29, 0, .13, .22, .13)
    } else {
      const blade = piece(g, 'box', 0xc6c3aa, .42, y + .99, .45, mounted ? 1.41 : 1.02, .12, .11)
      blade.rotation.z = mounted ? .10 : .47
    }
  }
  return mergeModel(g, false)
}
