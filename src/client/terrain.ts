import * as T from 'three'
import type { Side } from '../game/types.js'
import type { DecorationName } from './asset-manifest.js'
import { loadFieldAssets } from './field-assets.js'
import { faction, material, piece } from './geometry.js'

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
export function terrain(scene: T.Scene, invalidate: () => void) {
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

  return { update(_time: number) { void _time } }
}
