import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import type { Side, UnitKind } from '../game/types.js'
import { faction } from './geometry.js'

type FigureName = 'knight' | 'orc-raider' | 'archer'
type GearName = 'sword' | 'shield-round' | 'bow'
type Figure = { model: T.Group; animate: (moving: boolean, strike: boolean, seconds: number) => void; release: () => void }
const modelPaths = ['knight', 'orc-raider', 'archer'] as const
const gearPaths = ['sword', 'shield-round', 'bow'] as const
const loader = new GLTFLoader()
const models = new Map<FigureName, Awaited<ReturnType<GLTFLoader['loadAsync']>>>()
const gear = new Map<GearName, T.Object3D>()
const teamRings = faction.map(color => new T.MeshBasicMaterial({ color, transparent: true, opacity: .78, side: T.DoubleSide, depthWrite: false }))
const teamCapes = faction.map(color => new T.MeshStandardMaterial({ color, flatShading: true, roughness: .82 }))
const scratch = { matrix: new T.Matrix4(), euler: new T.Euler(), quaternion: new T.Quaternion(), position: new T.Vector3(), scale: new T.Vector3() }

// The team marker is a painted tabard and cape hanging from the shoulders: the
// same silhouette the faction cloth has on primitives, shared between figures.
const cape = (() => {
  const panels: T.BufferGeometry[] = []
  const panel = (w: number, h: number, d: number, x: number, y: number, z: number, rz: number) => {
    const geometry = new T.BoxGeometry(w, h, d).toNonIndexed()
    scratch.position.set(x, y, z)
    scratch.scale.set(1, 1, 1)
    scratch.quaternion.setFromEuler(scratch.euler.set(0, 0, rz))
    panels.push(geometry.applyMatrix4(scratch.matrix.compose(scratch.position, scratch.quaternion, scratch.scale)))
  }
  panel(.13, .09, .74, -.14, 1.12, 0, 0)
  panel(.07, .5, .6, -.3, .84, 0, -.2)
  panel(.07, .26, .46, -.4, .52, 0, -.34)
  return mergeGeometries(panels)
})()
// A crisper tabletop base: inner disc, outer stroke and four pips in one mesh.
const base = (() => {
  const parts: T.BufferGeometry[] = []
  const flat = (geometry: T.BufferGeometry, x: number, y: number, z: number, rz: number) => {
    const solid = geometry.toNonIndexed()
    scratch.position.set(x, y, z)
    scratch.scale.set(1, 1, 1)
    scratch.quaternion.setFromEuler(scratch.euler.set(-Math.PI / 2, 0, rz))
    parts.push(solid.applyMatrix4(scratch.matrix.compose(scratch.position, scratch.quaternion, scratch.scale)))
  }
  flat(new T.RingGeometry(.45, .62, 26), 0, .045, 0, 0)
  flat(new T.RingGeometry(.66, .7, 26), 0, .045, 0, 0)
  for (const index of [0, 1, 2, 3]) {
    const angle = index * Math.PI / 2
    flat(new T.BoxGeometry(.06, .16, .02), Math.cos(angle) * .74, .046, Math.sin(angle) * .74, angle)
  }
  return mergeGeometries(parts)
})()

export async function loadFigures() {
  const base = import.meta.env.BASE_URL
  await Promise.allSettled([
    ...modelPaths.map(async name => { models.set(name, await loader.loadAsync(`${base}assets/models/units/${name}.glb`)) }),
    ...gearPaths.map(async name => { gear.set(name, (await loader.loadAsync(`${base}assets/models/weapons/${name}.glb`)).scene) }),
  ])
}
export function createFigure(kind: UnitKind, side: Side): Figure | null {
  if (kind !== 'footman' && kind !== 'archer' && kind !== 'shieldbearer') return null
  const source = models.get(kind === 'archer' ? 'archer' : side === 0 ? 'knight' : 'orc-raider')
  if (!source) return null
  const model = new T.Group()
  const figure = clone(source.scene)
  const bounds = new T.Box3().setFromObject(figure)
  const size = bounds.getSize(new T.Vector3())
  const center = bounds.getCenter(new T.Vector3())
  const scale = (kind === 'shieldbearer' ? 1.99 : 1.75) / Math.max(size.y, .1)
  const pivot = new T.Group()
  figure.position.set(-center.x * scale, -bounds.min.y * scale, -center.z * scale)
  figure.scale.setScalar(scale)
  pivot.rotation.y = Math.PI / 2
  pivot.add(figure)
  model.add(pivot)
  const emblem = new T.Mesh(base, teamRings[side])
  model.add(emblem)
  const tabard = new T.Mesh(cape, teamCapes[side])
  tabard.castShadow = false
  model.add(tabard)
  figure.traverse(child => {
    if ((child as T.Mesh).isMesh) child.castShadow = false
  })
  const item = gear.get(kind === 'archer' ? 'bow' : kind === 'shieldbearer' ? 'shield-round' : 'sword')?.clone()
  if (item) {
    item.position.set(kind === 'shieldbearer' ? .55 : .37, .95, kind === 'shieldbearer' ? .05 : .41)
    item.scale.setScalar(kind === 'shieldbearer' ? 2.45 : 1.68)
    item.rotation.y = kind === 'shieldbearer' ? Math.PI / 2 : 0
    item.rotation.z = kind === 'footman' ? -.55 : 0
    model.add(item)
  }
  const mixer = new T.AnimationMixer(figure)
  const idle = source.animations.find(clip => clip.name === 'idle')
  const walk = source.animations.find(clip => clip.name === 'walk')
  let action: T.AnimationAction | undefined
  return {
    model,
    animate(moving, strike, seconds) {
      const clip = moving ? walk : idle
      if (clip && action?.getClip() !== clip) {
        const next = mixer.clipAction(clip).reset().play()
        if (action) next.crossFadeFrom(action, .12, false)
        action = next
      }
      pivot.rotation.x = strike ? .1 : 0
      mixer.update(seconds)
    },
    release() {
      mixer.stopAllAction()
      mixer.uncacheRoot(figure)
    },
  }
}
