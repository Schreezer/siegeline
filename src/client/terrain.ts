import * as T from 'three'
import { lightQuality } from './quality.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Side } from '../game/types.js'
import type { DecorationName } from './asset-manifest.js'
import { loadFieldAssets } from './field-assets.js'
import { faction, material, piece } from './geometry.js'

// Warm, (mostly) sun-bleached palette for the diorama.
const stone = [0xb9a37c, 0xa8906b, 0xc4ae88, 0x9d8868, 0xb29a73, 0xcbb68f, 0xa89a7d]
const kerbStone = [0x736650, 0x7d7059, 0x685e4b, 0x5f6b4f, 0x6d6250]
const forest = [0x3d5136, 0x475b3c, 0x374a32, 0x506140, 0x44583a]
const dirt = [0x8a7351, 0x7f6a4b, 0x957c56, 0x836d4d, 0x8e7753]
const meadow = [0x648a3d, 0x71963f, 0x59833a, 0x7a9c46, 0x688e3e]
const strata = [0x8b806b, 0x776e5b, 0x9b8e77, 0x6b6252, 0x857a66, 0x948870]
const moss = 0x5c7446
const grassColors = [0x6c9440, 0x7ca549, 0x5d8536, 0x8aab4e, 0x6f9739, 0x547c31, 0x84a046]
const forestGrass = [0x5a7c38, 0x66863c, 0x4e6f32, 0x708f42, 0x577a35]
const flowerColors = [0xf2e2b0, 0xe8b84f, 0xb59ad0, 0xe07a63, 0xf5f0e2]
const bushColors = [0x40602f, 0x4b6b35, 0x38562c, 0x55733c, 0x455f31]
const backdropNear = 0x66766a
const backdropFar = 0x7a877b

const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}
function seedRandom(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
const hash1 = (n: number) => {
  const value = Math.sin(n * 127.1) * 43758.5453
  return value - Math.floor(value)
}
function noise2(x: number, z: number) {
  const xi = Math.floor(x)
  const zi = Math.floor(z)
  const xf = x - xi
  const zf = z - zi
  const u = xf * xf * (3 - 2 * xf)
  const v = zf * zf * (3 - 2 * zf)
  const a = hash1(xi + zi * 57.3)
  const b = hash1(xi + 1 + zi * 57.3)
  const c = hash1(xi + (zi + 1) * 57.3)
  const d = hash1(xi + 1 + (zi + 1) * 57.3)
  const top = a + (b - a) * u
  return top + (c + (d - c) * u - top) * v
}
// Gentle rolling ground, held below the fog sheet so fog of war still reads.
function heightAt(x: number, z: number) {
  const away = smoothstep(7.2, 26, Math.abs(z))
  const roll = Math.sin(x * .075 + z * .19) * .6 + Math.cos(z * .17 - x * .06) * .5 + Math.sin((x - z) * .045) * .35
  const rise = smoothstep(72, 108, -z) * 2.6
  return -.18 + away * (roll * .4 - .3) + rise
}
function blendInto(target: T.Color, palette: number[], t: number) {
  const scaled = clamp(t, 0, 1) * (palette.length - 1)
  const index = Math.min(palette.length - 2, Math.floor(scaled))
  target.setHex(palette[index]).lerp(scratchColor.setHex(palette[index + 1]), scaled - index)
  return target
}
const scratchColor = new T.Color()
const scratchColorB = new T.Color()

function whiteColors(geometry: T.BufferGeometry) {
  const count = geometry.attributes.position.count
  geometry.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3))
  return geometry
}
function paint(geometry: T.BufferGeometry, color: T.Color) {
  const count = geometry.attributes.position.count
  const values = new Float32Array(count * 3)
  for (let index = 0; index < count; index++) {
    values[index * 3] = color.r
    values[index * 3 + 1] = color.g
    values[index * 3 + 2] = color.b
  }
  geometry.setAttribute('color', new T.Float32BufferAttribute(values, 3))
  return geometry
}
function windSway(material: T.Material, uniform: { value: number }, amplitude: number) {
  material.onBeforeCompile = shader => {
    shader.uniforms.uTime = uniform
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float windPhase = instanceMatrix[3].x * .81 + instanceMatrix[3].z * .63;
        #else
          float windPhase = position.x * .81 + position.z * .63;
        #endif
        float windBend = clamp(position.y, 0.0, 1.4);
        windBend *= windBend;
        float windWave = sin(uTime * 1.7 + windPhase) * .62 + sin(uTime * 3.1 + windPhase * 1.9) * .38;
        transformed.x += windWave * ${amplitude.toFixed(3)} * windBend;
        transformed.z += windWave * ${(amplitude * .42).toFixed(3)} * windBend;`)
  }
  material.customProgramCacheKey = () => `sway-${amplitude}`
  return material
}
function tuftGeometry() {
  const positions: number[] = []
  const colors: number[] = []
  const blades = 6
  const push = (x: number, y: number, z: number, shade: number) => {
    positions.push(x, y, z)
    colors.push(shade * .9, shade, shade * .74)
  }
  for (let blade = 0; blade < blades; blade++) {
    const angle = blade / blades * Math.PI * 2 + hash1(blade + 3) * .5
    const dirX = Math.cos(angle)
    const dirZ = Math.sin(angle)
    const perpX = -dirZ
    const perpZ = dirX
    const height = .44 + hash1(blade * 7.7) * .5
    const lean = .22 + hash1(blade * 3.1) * .3
    const width = .022 + hash1(blade * 5.9) * .012
    const root = .02 + hash1(blade * 2.3) * .06
    const bx = dirX * root
    const bz = dirZ * root
    // Two-segment blade so it curves away from the base instead of being a spike.
    const midX = bx + dirX * lean * height * .34
    const midZ = bz + dirZ * lean * height * .34
    const tipX = bx + dirX * lean * height * .88
    const tipZ = bz + dirZ * lean * height * .88
    const midW = width * .62
    const tipW = width * .12
    push(bx - perpX * width, 0, bz - perpZ * width, .34)
    push(bx + perpX * width, 0, bz + perpZ * width, .38)
    push(midX - perpX * midW, height * .56, midZ - perpZ * midW, .66)
    push(bx - perpX * width, 0, bz - perpZ * width, .34)
    push(midX - perpX * midW, height * .56, midZ - perpZ * midW, .66)
    push(bx + perpX * width, 0, bz + perpZ * width, .38)
    push(bx + perpX * width, 0, bz + perpZ * width, .38)
    push(midX + perpX * midW, height * .56, midZ + perpZ * midW, .66)
    push(midX - perpX * midW, height * .56, midZ - perpZ * midW, .66)
    push(midX - perpX * midW, height * .56, midZ - perpZ * midW, .66)
    push(midX + perpX * midW, height * .56, midZ + perpZ * midW, .66)
    push(tipX - perpX * tipW, height, tipZ - perpZ * tipW, .95)
    push(midX + perpX * midW, height * .56, midZ + perpZ * midW, .66)
    push(tipX + perpX * tipW, height, tipZ + perpZ * tipW, .95)
    push(tipX - perpX * tipW, height, tipZ - perpZ * tipW, .95)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}
function flowerGeometry() {
  const positions: number[] = []
  const colors: number[] = []
  const quad = (w: number, h: number, y: number, tilt: number, shade: number, green: boolean) => {
    const c = Math.cos(tilt)
    const s = Math.sin(tilt)
    const corners = [[-w, 0, 0], [w, 0, 0], [-w * .4, h, 0], [w * .4, h, 0]]
    for (const index of [0, 1, 2, 1, 3, 2]) {
      const [x, cy, cz] = corners[index]
      positions.push(x * c - cz * s, y + cy, x * s + cz * c)
      colors.push(green ? shade * .38 : shade, green ? shade * .55 : shade, green ? shade * .32 : shade)
    }
  }
  quad(.018, .34, 0, 0, 1, true)
  quad(.1, .17, .34, .3, 1, false)
  quad(.1, .17, .34, .3 + Math.PI / 2, 1, false)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.computeVertexNormals()
  return geometry
}
function bushGeometry(seed: number) {
  const rng = seedRandom(seed)
  const parts: T.BufferGeometry[] = []
  for (let index = 0; index < 4; index++) {
    const lobes = new T.IcosahedronGeometry(1, 0)
    const position = lobes.attributes.position
    for (let vertex = 0; vertex < position.count; vertex++) {
      const scale = .8 + rng() * .4
      position.setXYZ(vertex, position.getX(vertex) * scale, position.getY(vertex) * scale, position.getZ(vertex) * scale)
    }
    lobes.scale(.3 + rng() * .15, .22 + rng() * .12, .3 + rng() * .15)
    lobes.rotateY(rng() * 6)
    lobes.translate((rng() - .5) * .62, .16 + rng() * .2, (rng() - .5) * .62)
    parts.push(lobes)
  }
  const merged = mergeGeometries(parts) ?? parts[0]
  for (const part of parts) if (part !== merged) part.dispose()
  merged.computeVertexNormals()
  const normals = merged.attributes.normal
  const count = merged.attributes.position.count
  const colors = new Float32Array(count * 3)
  for (let vertex = 0; vertex < count; vertex++) {
    // Lighter where the foliage faces the sun, darker down in the clump.
    const shade = .58 + clamp(normals.getY(vertex), 0, 1) * .5
    colors[vertex * 3] = shade * .94
    colors[vertex * 3 + 1] = shade
    colors[vertex * 3 + 2] = shade * .86
  }
  merged.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  return merged
}

export function terrain(scene: T.Scene, invalidate: () => void) {
  const rng = seedRandom(61256)
  const sample = <TItem,>(values: TItem[]) => values[Math.floor(rng() * values.length)]
  const phone = lightQuality()
  const dummy = new T.Object3D()

  // ---- ground -------------------------------------------------------------
  const groundGeometry = new T.PlaneGeometry(268, 236, 100, 80)
  groundGeometry.rotateX(-Math.PI / 2)
  const ground = groundGeometry.toNonIndexed()
  groundGeometry.dispose()
  const groundVertices = ground.attributes.position
  for (let index = 0; index < groundVertices.count; index++) {
    groundVertices.setY(index, heightAt(groundVertices.getX(index), groundVertices.getZ(index)))
  }
  const groundColors = new Float32Array(groundVertices.count * 3)
  const color = new T.Color()
  const tint = new T.Color()
  for (let index = 0; index < groundVertices.count; index++) {
    const x = groundVertices.getX(index)
    const z = groundVertices.getZ(index)
    const broad = noise2(x * .055, z * .055)
    const fine = noise2(x * .21 + 3.1, z * .21 - 8.2)
    const band = Math.abs(z) + (noise2(x * .024 + 11.3, z * .024 - 4.7) - .5) * 2.8
    blendInto(color, dirt, broad)
    color.lerp(tint.setHex(0xa58c62), fine * .18)
    if (band > 6.4) {
      const vergeEnd = z > 0 ? 10.2 : 11.5
      const zoneEnd = z > 0 ? 12.8 : 17.5
      // Olive verge first, then the zone colour, so the shoulder never steps.
      color.lerp(tint.setHex(z > 0 ? 0x6d7a45 : 0x5f6640), smoothstep(6.4, vergeEnd, band) * .9)
      if (z > 0) {
        blendInto(scratchColorB, meadow, broad)
        scratchColorB.lerp(tint.setHex(0x9aa85a), Math.max(0, broad - .58) * 1.1)
        scratchColorB.lerp(tint.setHex(0x536b3c), Math.max(0, .34 - broad) * .9)
      } else {
        blendInto(scratchColorB, forest, broad)
        scratchColorB.lerp(tint.setHex(0x5b7045), Math.max(0, broad - .52) * .85)
        scratchColorB.lerp(tint.setHex(0x33472f), Math.max(0, .3 - broad) * .8)
      }
      color.lerp(scratchColorB, smoothstep(z > 0 ? 8.5 : 11, zoneEnd, band))
    }
    color.multiplyScalar(.94 + fine * .12)
    groundColors[index * 3] = color.r
    groundColors[index * 3 + 1] = color.g
    groundColors[index * 3 + 2] = color.b
  }
  ground.setAttribute('color', new T.Float32BufferAttribute(groundColors, 3))
  ground.computeVertexNormals()
  const detail = document.createElement('canvas')
  detail.width = detail.height = 256
  const detailContext = detail.getContext('2d')
  const detailRng = seedRandom(9182)
  if (detailContext) {
    detailContext.fillStyle = '#ffffff'
    detailContext.fillRect(0, 0, 256, 256)
    for (let blob = 0; blob < 2200; blob++) {
      const x = detailRng() * 256
      const y = detailRng() * 256
      const radius = 1.4 + detailRng() * 5.2
      const shade = detailRng() < .52 ? 0 : 255
      detailContext.fillStyle = `rgba(${shade},${shade},${shade},${.025 + detailRng() * .05})`
      for (const offsetX of [-256, 0, 256]) for (const offsetY of [-256, 0, 256]) {
        detailContext.beginPath()
        detailContext.arc(x + offsetX, y + offsetY, radius, 0, Math.PI * 2)
        detailContext.fill()
      }
    }
    for (let stroke = 0; stroke < 120; stroke++) {
      detailContext.strokeStyle = `rgba(0,0,0,${.02 + detailRng() * .03})`
      detailContext.lineWidth = .6 + detailRng() * 1.4
      detailContext.beginPath()
      const x = detailRng() * 256
      const y = detailRng() * 256
      detailContext.moveTo(x, y)
      detailContext.lineTo(x + (detailRng() - .5) * 26, y + (detailRng() - .5) * 9)
      detailContext.stroke()
    }
  }
  const detailTexture = new T.CanvasTexture(detail)
  detailTexture.colorSpace = T.SRGBColorSpace
  detailTexture.wrapS = detailTexture.wrapT = T.RepeatWrapping
  detailTexture.repeat.set(34, 30)
  detailTexture.anisotropy = 4
  const earth = new T.Mesh(ground, new T.MeshStandardMaterial({
    vertexColors: true, map: detailTexture, roughness: 1, flatShading: true,
  }))
  earth.receiveShadow = true
  scene.add(earth)

  // ---- paved lane ---------------------------------------------------------
  const tileGeometry = whiteColors(new T.BoxGeometry(1, 1, 1))
  type Tile = { x: number; z: number; w: number; d: number; rot: number; tint: number; y: number; half?: boolean; tilt?: number }
  const tiles: Tile[] = []
  const rubble: { x: number; z: number; scale: number }[] = []
  const columns = 70
  for (let column = 0; column < columns; column++) {
    for (let row = 0; row < 6; row++) {
      const x = (column - 34.5) * 2.25 + (row % 2) * .8
      const z = (row - 2.5) * 1.95 + (rng() - .5) * .1
      const roll = rng()
      if (roll < .011) {
        // Missing tile: leave worn dirt and a little rubble behind.
        rubble.push({ x, z, scale: .12 + rng() * .1 })
        continue
      }
      const tint = sample(stone)
      if (roll < .05) {
        // Cracked tile: two halves with a hairline gap and a slight tip.
        const w = 2.1 - rng() * .08
        const d = 1.78 - rng() * .14
        tiles.push({ x: x - w * .26, z, w: w * .47, d, rot: (rng() - .5) * .07, tint, y: -.11 - rng() * .03, half: true })
        tiles.push({ x: x + w * .27, z, w: w * .47, d, rot: (rng() - .5) * .07, tint, y: -.12 - rng() * .04, half: true, tilt: (rng() - .5) * .03 })
        continue
      }
      const w = 2.13 - rng() * .12
      const d = 1.82 - rng() * .18
      tiles.push({ x, z, w, d, rot: (rng() - .5) * .05, tint, y: -.1 - rng() * .04 })
    }
  }
  const tileMesh = new T.InstancedMesh(tileGeometry, new T.MeshStandardMaterial({
    roughness: 1, flatShading: true, vertexColors: true,
  }), tiles.length)
  for (const [index, tile] of tiles.entries()) {
    dummy.position.set(tile.x, tile.y, tile.z)
    dummy.rotation.set(0, tile.rot, tile.tilt ?? 0)
    dummy.scale.set(tile.w, .2, tile.d)
    dummy.updateMatrix()
    tileMesh.setMatrixAt(index, dummy.matrix)
    tileMesh.setColorAt(index, scratchColor.setHex(tile.tint))
  }
  tileMesh.receiveShadow = true
  scene.add(tileMesh)

  // Kerb stones along both shoulders, worn and mossy in patches.
  const kerb: { x: number; z: number; w: number; d: number; rot: number; tint: number; y: number }[] = []
  for (const side of [-1, 1]) {
    let x = -76
    while (x < 76) {
      const w = 1.2 + rng() * 1.15
      kerb.push({
        x: x + w / 2, z: side * (6.02 + (rng() - .5) * .12), w, d: .4 + rng() * .12,
        rot: (rng() - .5) * .05, tint: sample(kerbStone), y: -.05 + (rng() - .5) * .03,
      })
      x += w + .05 + rng() * .08
    }
  }
  const kerbMesh = new T.InstancedMesh(tileGeometry, new T.MeshStandardMaterial({
    roughness: 1, flatShading: true, vertexColors: true,
  }), kerb.length)
  for (const [index, block] of kerb.entries()) {
    dummy.position.set(block.x, block.y, block.z)
    dummy.rotation.set(0, block.rot, 0)
    dummy.scale.set(block.w, .26, block.d)
    dummy.updateMatrix()
    kerbMesh.setMatrixAt(index, dummy.matrix)
    kerbMesh.setColorAt(index, scratchColor.setHex(block.tint))
  }
  kerbMesh.receiveShadow = true
  scene.add(kerbMesh)

  // ---- scattered pebbles and rubble --------------------------------------
  const pebbleSpots: { x: number; z: number; scale: number }[] = []
  const pebbleCount = phone ? 90 : 170
  for (let index = 0; index < pebbleCount; index++) {
    const side = rng() < .5 ? -1 : 1
    pebbleSpots.push({ x: rng() * 168 - 84, z: side * (6.8 + rng() * 20), scale: .12 + rng() * .62 })
  }
  for (const spot of rubble) pebbleSpots.push({ x: spot.x + (rng() - .5) * .5, z: spot.z + (rng() - .5) * .4, scale: spot.scale })
  const pebbleGeometry = whiteColors(new T.DodecahedronGeometry(1, 0))
  const pebbles = new T.InstancedMesh(pebbleGeometry, new T.MeshStandardMaterial({
    roughness: 1, flatShading: true, vertexColors: true,
  }), pebbleSpots.length)
  for (const [index, spot] of pebbleSpots.entries()) {
    dummy.position.set(spot.x, heightAt(spot.x, spot.z) + spot.scale * .12, spot.z)
    dummy.rotation.set(rng() * .4, rng() * 6, rng() * .4)
    dummy.scale.set(spot.scale * 1.5, spot.scale * .62, spot.scale)
    dummy.updateMatrix()
    pebbles.setMatrixAt(index, dummy.matrix)
    pebbles.setColorAt(index, scratchColor.setHex(sample(stone)))
  }
  pebbles.receiveShadow = true
  scene.add(pebbles)

  // ---- grass, flowers, bushes --------------------------------------------
  const wind = { value: 0 }
  const tuft = tuftGeometry()
  const grassSpots: { x: number; z: number; scale: number; height: number; tint: number }[] = []
  const addGrass = (x: number, z: number, scale: number, height: number, tint: number) => {
    grassSpots.push({ x, z, scale, height, tint })
  }
  const meadowCount = phone ? 560 : 1620
  for (let index = 0; index < meadowCount; index++) {
    const near = index % 5 > 1
    const x = rng() * 172 - 86
    const z = near ? 7.6 + Math.pow(rng(), 1.7) * 34 : -(8 + Math.pow(rng(), 1.35) * 24)
    addGrass(x, z, .72 + rng() * .62, .62 + rng() * .52, sample(near ? grassColors : forestGrass))
  }
  // Grass creeping over the shoulders and into the paving gaps.
  const edgeCount = phone ? 90 : 280
  for (let index = 0; index < edgeCount; index++) {
    const side = index % 2 ? 1 : -1
    const x = rng() * 158 - 79
    const spread = rng()
    const z = side * (5.1 + spread * spread * 5.2)
    addGrass(x, z, .42 + rng() * .5, .4 + rng() * .34, sample([0x5c8a3a, 0x6d9440, 0x7ba045, 0x7f9c47]))
  }
  const grass = new T.InstancedMesh(tuft, windSway(new T.MeshLambertMaterial({
    vertexColors: true, side: T.DoubleSide,
  }), wind, .16), grassSpots.length)
  for (const [index, spot] of grassSpots.entries()) {
    dummy.position.set(spot.x, heightAt(spot.x, spot.z) - .04, spot.z)
    dummy.rotation.set(0, rng() * Math.PI * 2, 0)
    dummy.scale.set(spot.scale, spot.height, spot.scale)
    dummy.updateMatrix()
    grass.setMatrixAt(index, dummy.matrix)
    grass.setColorAt(index, scratchColor.setHex(spot.tint))
  }
  scene.add(grass)

  const flowerCount = phone ? 80 : 250
  const flowers = new T.InstancedMesh(flowerGeometry(), windSway(new T.MeshLambertMaterial({
    vertexColors: true, side: T.DoubleSide,
  }), wind, .07), flowerCount)
  let flowerX = 0
  let flowerZ = 12
  for (let index = 0; index < flowerCount; index++) {
    if (index % 9 === 0) {
      flowerX = rng() * 168 - 84
      flowerZ = 7.8 + rng() * 28
    }
    const x = flowerX + (rng() - .5) * 5.5
    const z = flowerZ + (rng() - .5) * 4.5
    const size = .95 + rng() * .75
    dummy.position.set(x, heightAt(x, z) + .12, z)
    dummy.rotation.set(0, rng() * Math.PI * 2, (rng() - .5) * .12)
    dummy.scale.setScalar(size)
    dummy.updateMatrix()
    flowers.setMatrixAt(index, dummy.matrix)
    flowers.setColorAt(index, scratchColor.setHex(sample(flowerColors)))
  }
  scene.add(flowers)

  const bushCount = phone ? 30 : 96
  const bushes = new T.InstancedMesh(bushGeometry(771), new T.MeshLambertMaterial({
    vertexColors: true, flatShading: true,
  }), bushCount)
  for (let index = 0; index < bushCount; index++) {
    const near = index % 4 !== 3
    const x = rng() * 176 - 88
    const z = near ? 9 + rng() * 30 : -(10 + rng() * 22)
    const scale = .85 + rng() * .85
    dummy.position.set(x, heightAt(x, z) - .06, z)
    dummy.rotation.set(0, rng() * Math.PI * 2, 0)
    dummy.scale.set(scale, scale * (.8 + rng() * .35), scale)
    dummy.updateMatrix()
    bushes.setMatrixAt(index, dummy.matrix)
    bushes.setColorAt(index, scratchColor.setHex(sample(bushColors)))
  }
  bushes.receiveShadow = true
  scene.add(bushes)

  // ---- layered rock ridges ------------------------------------------------
  const cliffParts: T.BufferGeometry[] = []
  const strataColor = new T.Color()
  const mossColor = new T.Color(moss)
  function addRockGeometry(chunk: T.BufferGeometry, hex: number, mossy: number, seed: number) {
    chunk.computeVertexNormals()
    const normals = chunk.attributes.normal
    const count = chunk.attributes.position.count
    const colors = new Float32Array(count * 3)
    for (let vertex = 0; vertex < count; vertex++) {
      strataColor.setHex(hex).multiplyScalar(.9 + hash1(seed + vertex * .37) * .2)
      const up = normals.getY(vertex)
      if (up > .3) strataColor.lerp(mossColor, smoothstep(.3, .92, up) * mossy)
      colors[vertex * 3] = strataColor.r
      colors[vertex * 3 + 1] = strataColor.g
      colors[vertex * 3 + 2] = strataColor.b
    }
    chunk.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    cliffParts.push(chunk)
  }
  // A single weathered boulder: an icosahedron with its hull pushed around.
  function addBoulder(x: number, z: number, w: number, h: number, d: number, rotation: number, mossy: number) {
    const chunk = new T.IcosahedronGeometry(1, 0)
    const position = chunk.attributes.position
    for (let vertex = 0; vertex < position.count; vertex++) {
      const px = position.getX(vertex)
      const py = position.getY(vertex)
      const pz = position.getZ(vertex)
      const rough = .8 + hash1(px * 97 + py * 41 + pz * 23) * .4
      position.setXYZ(vertex, px * rough, py * (rough * .92), pz * rough)
    }
    chunk.scale(w, h, d)
    chunk.rotateY(rotation)
    const base = heightAt(x, z) - h * .32
    chunk.translate(x, base + h, z)
    addRockGeometry(chunk, strata[Math.floor(hash1(x * 1.7 + z) * strata.length)], mossy, x * 3.7 + z)
  }
  // A cliff column built from stacked, slightly offset plates so strata read clearly.
  function addCliff(x: number, z: number, w: number, d: number, h: number, seed: number, mossy: number) {
    const local = seedRandom(Math.floor(seed * 100000))
    const levels = 3 + Math.floor(local() * 3)
    const base = heightAt(x, z) - h * .12
    let radius = w
    for (let level = 0; level < levels; level++) {
      const plateHeight = h / levels * (1 + local() * .16)
      const plate = new T.CylinderGeometry(radius * (.82 + local() * .12), radius, plateHeight, 6, 1)
      const position = plate.attributes.position
      for (let vertex = 0; vertex < position.count; vertex++) {
        const px = position.getX(vertex)
        const py = position.getY(vertex)
        const pz = position.getZ(vertex)
        const rough = .88 + hash1(px * 53.3 + py * 21.7 + pz * 91.1) * .22
        position.setXYZ(vertex, px * rough, py, pz * rough)
      }
      plate.rotateY(local() * Math.PI)
      plate.translate(
        x + (local() - .5) * w * .34,
        base + h * (level + .5) / levels,
        z + (local() - .5) * d * .3,
      )
      const band = (level + Math.floor(local() * 2)) % strata.length
      addRockGeometry(plate.toNonIndexed(), strata[band], level === levels - 1 ? mossy : mossy * .3, seed + level * 5.1)
      plate.dispose()
      radius *= .78 + local() * .08
    }
  }
  // Mid ridge just behind the lane: low and broken, keeps the lane the hero.
  for (let x = -116; x <= 116; x += 12 + rng() * 10) {
    if (Math.abs(x) < 10) continue
    const z = -12.5 - rng() * 9
    if (rng() < .58) addCliff(x, z, 2.6 + rng() * 3.4, 2.6 + rng() * 2.8, 1.5 + rng() * 4, rng(), .75)
    else addBoulder(x, z, 1.6 + rng() * 2.8, 1 + rng() * 1.7, 1.4 + rng() * 2.4, rng() * 6, .8)
    if (rng() < .5) addBoulder(x + 3 + rng() * 5, z - 3 - rng() * 5, 1.1 + rng() * 1.7, .8 + rng() * 1.2, 1 + rng() * 1.5, rng() * 6, .85)
  }
  // Far wall: a few broad cliff masses, deep enough to read as a ridge line.
  for (let x = -132; x <= 132; x += 18 + rng() * 9) {
    addCliff(x, -40 - rng() * 8, 6.5 + rng() * 6, 6 + rng() * 6, 6 + rng() * 7, rng(), .6)
    if (rng() < .8) addBoulder(x - 3 + rng() * 6, -35 - rng() * 9, 2.5 + rng() * 3, 2 + rng() * 2.6, 2.5 + rng() * 3, rng() * 6, .55)
  }
  for (let x = -140; x <= 140; x += 20 + rng() * 10) {
    addCliff(x, -55 - rng() * 14, 8 + rng() * 7, 7 + rng() * 6, 10 + rng() * 9, rng(), .35)
    if (rng() < .7) addBoulder(x + 4 + rng() * 8, -48 - rng() * 12, 3 + rng() * 4, 2.5 + rng() * 3.5, 3 + rng() * 4, rng() * 6, .3)
  }
  // A few big boulders on the near meadow to frame the camera.
  for (let index = 0; index < (phone ? 5 : 10); index++) {
    const side = index % 2 ? 1 : -1
    addBoulder(side * (24 + rng() * 52), 13 + rng() * 22, 1.1 + rng() * 1.1, .9 + rng() * .8, 1 + rng() * .9, rng() * 6, .85)
  }
  const cliffGeometry = mergeGeometries(cliffParts)
  for (const part of cliffParts) part.dispose()
  if (cliffGeometry) {
    const cliffs = new T.Mesh(cliffGeometry, new T.MeshStandardMaterial({
      vertexColors: true, roughness: 1, flatShading: true,
    }))
    cliffs.castShadow = true
    cliffs.receiveShadow = true
    scene.add(cliffs)
  }

  // ---- distant silhouette -------------------------------------------------
  if (!phone) {
    const backdropParts: T.BufferGeometry[] = []
    const layer = (depth: number, span: number, height: number, seed: number, hex: number) => {
      const positions: number[] = []
      const colors: number[] = []
      const layerColor = new T.Color(hex)
      const step = 16
      const ridge: number[] = []
      for (let x = -span; x <= span; x += step) ridge.push(height * (.4 + noise2(x * .021 + seed, seed * .37) * .75))
      for (let index = 0; index < ridge.length - 1; index++) {
        const x0 = -span + index * step
        const x1 = x0 + step
        const y0 = ridge[index] - 6
        const y1 = ridge[index + 1] - 6
        const quad = [x0, y0, x1, y0, x0, y1, x1, y0, x1, y1, x0, y1]
        for (let vertex = 0; vertex < quad.length; vertex += 2) {
          positions.push(quad[vertex], quad[vertex + 1], depth)
          colors.push(layerColor.r, layerColor.g, layerColor.b)
        }
      }
      const geometry = new T.BufferGeometry()
      geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
      geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      backdropParts.push(geometry)
    }
    layer(-104, 210, 26, 3.1, backdropFar)
    layer(-92, 190, 18, 8.7, backdropNear)
    const backdrop = new T.Mesh(mergeGeometries(backdropParts)!, new T.MeshBasicMaterial({
      vertexColors: true, fog: false, side: T.DoubleSide,
    }))
    backdrop.frustumCulled = false
    scene.add(backdrop)
    for (const part of backdropParts) part.dispose()
  }

  // ---- decorations (kept: trees, props, camp) -----------------------------
  const decorations: { name: DecorationName; x: number; z: number; h: number; a: number; fallback?: T.Group }[] = []
  for (let i = 0; i < 62; i++) {
    const x = rng() * 178 - 89
    const z = i < 53 ? -11 - rng() * 42 : 15 + rng() * 11
    if (Math.abs(x) < 8 && z > -16 && z < 16) continue
    const h = 2.0 + rng() * (z < -24 ? 6.6 : 3.25)
    const a = rng() * 6
    const name = rng() < .75 ? 'pine' : 'tree'
    const fallback = new T.Group()
    fallback.position.set(x, heightAt(x, z) - .1, z)
    piece(fallback, 'cylinder', 0x4f3d2d, 0, h * .22, 0, h * .105, h * .44, h * .105)
    for (let level = 0; level < 3; level++) {
      const size = h * (.75 - level * .14)
      piece(fallback, 'cone', sample(forest), 0, h * (.43 + .20 * level), 0, size, h * .55, size, a + level * .2)
    }
    scene.add(fallback)
    decorations.push({ name, x, z, h, a, fallback })
  }
  for (const sx of [-1, 1]) for (let i = 0; i < 5; i++) {
    const x = sx * (58 + i * 4)
    const z = -7.9 - (i % 2) * .72
    decorations.push({ name: i < 3 ? 'wall' : 'rock', x, z, h: i < 3 ? 2.4 : 1.8, a: i < 3 ? 0 : rng() * 6 })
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
      model.position.set(x, heightAt(x, z) - .14, z)
      model.rotation.y = a
      scene.add(model)
    }
    invalidate()
  }).catch(() => undefined)

  // ---- midfield disc and lane markers ------------------------------------
  const disc = new T.Mesh(new T.CylinderGeometry(3.4, 3.5, .22, 8), material(0x7a6a52))
  disc.position.set(0, .11, 0)
  disc.rotation.y = Math.PI / 8
  disc.receiveShadow = true
  scene.add(disc)
  const circle = new T.Mesh(new T.RingGeometry(2.42, 2.58, 40), new T.MeshBasicMaterial({
    color: 0xe4c489, transparent: true, opacity: .62, side: T.DoubleSide,
  }))
  circle.position.y = .235
  circle.rotation.x = -Math.PI / 2
  scene.add(circle)
  piece(scene, 'box', 0xd9b374, 0, .232, 0, 1.3, .03, 1.3, Math.PI / 4)
  piece(scene, 'box', 0x584a37, 0, .246, 0, .92, .04, .92, Math.PI / 4)

  const markerSpots: { x: number; z: number; tint: number; w: number }[] = []
  for (const side of [0, 1] as const) {
    const direction = side === 0 ? -1 : 1
    for (const x of [17, 34, 51]) for (const z of [-5.52, 5.52]) {
      markerSpots.push({ x: direction * x, z, tint: 0x9b8b6f, w: .36 })
      markerSpots.push({ x: direction * x, z, tint: faction[side], w: .24 })
    }
  }
  const markers = new T.InstancedMesh(tileGeometry, new T.MeshStandardMaterial({
    roughness: .9, flatShading: true, vertexColors: true,
  }), markerSpots.length)
  markerSpots.forEach((spot, index) => {
    dummy.position.set(spot.x, .045 + index % 2 * .02, spot.z)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(spot.w, .06 + index % 2 * .02, .78)
    dummy.updateMatrix()
    markers.setMatrixAt(index, dummy.matrix)
    markers.setColorAt(index, scratchColor.setHex(spot.tint))
  })
  markers.receiveShadow = true
  scene.add(markers)

  // Banner standards, merged per batch to keep their draw calls down.
  const standardParts: T.BufferGeometry[] = []
  const bake = (source: T.BufferGeometry, hex: number, x: number, y: number, z: number, w: number, h: number, d: number) => {
    const geometry = source.index ? source.toNonIndexed() : source
    geometry.scale(w, h, d)
    geometry.translate(x, y, z)
    paint(geometry, scratchColor.setHex(hex))
    standardParts.push(geometry)
  }
  for (const side of [0, 1] as const) {
    const direction = side === 0 ? -1 : 1
    for (const z of [-7.25, 7.25]) {
      const x = direction * 44
      bake(new T.BoxGeometry(1, 1, 1), 0x8f7856, x, .82, z, .17, 1.65, .17)
      bake(new T.BoxGeometry(1, 1, 1), 0x625449, x, .19, z, .61, .38, .61)
      bake(new T.OctahedronGeometry(1, 0), 0xe5a460, x, 1.80, z, .24, .48, .24)
      bake(new T.OctahedronGeometry(1, 0), 0xffce88, x, 1.79, z, .14, .30, .14)
    }
  }
  const standardGeometry = mergeGeometries(standardParts)
  for (const part of standardParts) part.dispose()
  if (standardGeometry) {
    const standards = new T.Mesh(standardGeometry, new T.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: .85,
    }))
    standards.castShadow = true
    standards.receiveShadow = true
    scene.add(standards)
  }

  const damp = reducedMotion?.matches ? .22 : 1
  return {
    update(time: number) {
      wind.value = time / 1000 * damp
    },
  }
}
