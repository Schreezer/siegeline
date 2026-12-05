import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import type { HeroKind, Side } from '../game/types.js'
import { faction, material } from './geometry.js'

export type HeroMotion = 'idle' | 'move' | 'attack' | 'dead'
export interface HeroInstance {
  root: T.Group
  update(dt: number, motion: HeroMotion): void
  dispose(): void
}
type HeroSource = { scene: T.Group; animations: T.AnimationClip[] }
type Rig = {
  group: T.Group
  root: T.Object3D
  mixer: T.AnimationMixer
  actions: Partial<Record<HeroMotion, T.AnimationAction>>
  current?: T.AnimationAction
}
type Fallback = {
  root: T.Group
  body: T.Group
  leftArm: T.Group
  rightArm: T.Group
}

const heroHeight = 3.5
const loader = new GLTFLoader()
const sources = new Map<HeroKind, Promise<HeroSource | null>>()
const clipNames: Record<HeroKind, Record<HeroMotion, string>> = {
  vanguard: { idle: 'Idle_Weapon', move: 'Run_Weapon', attack: 'Sword_AttackFast', dead: 'Death' },
  ranger: { idle: 'Idle_Weapon', move: 'Run_Holding', attack: 'Bow_Attack_Shoot', dead: 'Death' },
  arcanist: { idle: 'Idle_Weapon', move: 'Run_Weapon', attack: 'Spell1', dead: 'Death' },
  engineer: { idle: 'Idle', move: 'Run', attack: 'Attack', dead: 'Death' },
}
const shapes = {
  box: new T.BoxGeometry(1, 1, 1),
  sphere: new T.IcosahedronGeometry(1, 0),
  octa: new T.OctahedronGeometry(1),
  cylinder: new T.CylinderGeometry(.5, .5, 1, 8),
  cone: new T.ConeGeometry(.5, 1, 7),
  lens: new T.TorusGeometry(.12, .026, 6, 12),
  wrenchHead: new T.TorusGeometry(.2, .052, 6, 10),
  bow: new T.TorusGeometry(.55, .035, 5, 14, Math.PI * 1.28),
  ring: new T.RingGeometry(.73, .93, 36),
}
const mats = {
  steel: material(0x9ba69f, .28),
  darkSteel: material(0x4c5552, .35),
  leather: material(0x5d422e),
  wood: material(0x6d4a2f),
  clothDark: material(0x343b34),
  skin: material(0xd6ad91),
  brass: material(0xb28b4f, .34),
  rubber: material(0x252927),
  arcane: new T.MeshStandardMaterial({ color: 0x8f74de, emissive: 0x4d2faf, emissiveIntensity: .55, flatShading: true, roughness: .52 }),
  crystal: new T.MeshStandardMaterial({ color: 0x91e5dc, emissive: 0x2d968b, emissiveIntensity: .7, flatShading: true, roughness: .38 }),
}
const teamRings = faction.map(color => new T.MeshBasicMaterial({ color, transparent: true, opacity: .74, side: T.DoubleSide, depthWrite: false }))

function mesh(host: T.Object3D, geometry: T.BufferGeometry, surface: T.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0) {
  const part = new T.Mesh(geometry, surface)
  part.position.set(x, y, z)
  part.scale.set(sx, sy, sz)
  part.rotation.set(rx, ry, rz)
  part.castShadow = true
  part.receiveShadow = true
  host.add(part)
  return part
}
function attach(figure: T.Object3D, bone: string, object: T.Object3D) {
  const target = figure.getObjectByName(bone)
  if (target) target.add(object)
  else figure.add(object)
}
function loadHero(kind: HeroKind) {
  let source = sources.get(kind)
  if (!source) {
    source = loader.loadAsync(`${import.meta.env.BASE_URL}assets/models/heroes/${kind}.glb`)
      .then(gltf => ({ scene: gltf.scene, animations: gltf.animations }))
      .catch(() => null)
    sources.set(kind, source)
  }
  return source
}
function teamAccent(figure: T.Object3D, side: Side) {
  const accent = material(faction[side])
  const sash = new T.Group()
  mesh(sash, shapes.box, accent, -.06, -.07, .325, .17, .9, .052, 0, 0, -.53)
  mesh(sash, shapes.box, accent, 0, .28, .325, .62, .12, .055)
  mesh(sash, shapes.octa, mats.brass, 0, .28, .37, .08, .11, .045)
  attach(figure, 'Torso', sash)
}
function addVanguardGear(figure: T.Object3D, side: Side) {
  const shield = new T.Group()
  mesh(shield, shapes.cylinder, mats.steel, 0, 0, 0, .94, .12, .94)
  mesh(shield, shapes.cylinder, material(faction[side]), 0, .071, 0, .72, .025, .72)
  mesh(shield, shapes.octa, mats.brass, 0, .13, 0, .13, .08, .13)
  shield.position.y = .16
  attach(figure, 'FistL', shield)
}
function addRangerGear(figure: T.Object3D, side: Side) {
  const quiver = new T.Group()
  quiver.position.set(.34, -.03, -.34)
  quiver.rotation.z = -.18
  mesh(quiver, shapes.cylinder, mats.leather, 0, 0, 0, .28, .78, .28)
  mesh(quiver, shapes.cylinder, material(faction[side]), 0, .28, 0, .30, .08, .30)
  for (const x of [-.06, .03, .10]) {
    mesh(quiver, shapes.cylinder, mats.wood, x, .57, 0, .035, .56, .035, 0, 0, x * .8)
    mesh(quiver, shapes.cone, mats.steel, x + x * .25, .87, 0, .07, .13, .07, 0, 0, x * .8)
  }
  attach(figure, 'Torso', quiver)
}
function addArcanistGear(figure: T.Object3D, side: Side) {
  const hat = new T.Group()
  hat.position.set(0, .56, .01)
  mesh(hat, shapes.cylinder, mats.arcane, 0, 0, 0, 1.04, .07, 1.04)
  mesh(hat, shapes.cone, mats.arcane, 0, .33, 0, .70, .66, .70, 0, .18, 0)
  mesh(hat, shapes.cylinder, material(faction[side]), 0, .10, 0, .66, .09, .66)
  attach(figure, 'Head', hat)
}
function addEngineerGear(figure: T.Object3D, side: Side) {
  const goggles = new T.Group()
  goggles.position.set(0, .47, .33)
  mesh(goggles, shapes.lens, mats.brass, -.145, 0, 0, 1, 1, 1)
  mesh(goggles, shapes.lens, mats.brass, .145, 0, 0, 1, 1, 1)
  mesh(goggles, shapes.box, mats.rubber, 0, 0, -.025, .52, .055, .05)
  attach(figure, 'Head', goggles)

  const pack = new T.Group()
  pack.position.set(0, .02, -.39)
  mesh(pack, shapes.box, mats.leather, 0, -.02, 0, .58, .74, .24)
  for (const x of [-.18, .18]) {
    mesh(pack, shapes.cylinder, mats.brass, x, .02, -.17, .22, .62, .22)
    mesh(pack, shapes.cylinder, material(faction[side]), x, .39, -.17, .23, .08, .23)
  }
  mesh(pack, shapes.box, mats.darkSteel, 0, .43, -.03, .42, .10, .16)
  attach(figure, 'Torso', pack)

  const wrench = new T.Group()
  wrench.position.set(-.051, .087, -.046)
  wrench.quaternion.set(-.7060456871986389, .7060456275939941, .03872402012348175, .038723960518836975)
  wrench.scale.setScalar(.63)
  mesh(wrench, shapes.box, mats.darkSteel, 0, .31, 0, .15, 1.02, .10)
  mesh(wrench, shapes.box, material(faction[side]), 0, .05, 0, .18, .22, .12)
  mesh(wrench, shapes.wrenchHead, mats.steel, 0, .98, 0, 1, 1, 1)
  mesh(wrench, shapes.box, mats.steel, -.15, 1.15, 0, .17, .12, .10, 0, 0, -.35)
  mesh(wrench, shapes.box, mats.steel, .15, 1.15, 0, .17, .12, .10, 0, 0, .35)
  attach(figure, 'WeaponR', wrench)
}
function enhanceFigure(figure: T.Object3D, kind: HeroKind, side: Side) {
  teamAccent(figure, side)
  if (kind === 'vanguard') addVanguardGear(figure, side)
  else if (kind === 'ranger') addRangerGear(figure, side)
  else if (kind === 'arcanist') addArcanistGear(figure, side)
  else addEngineerGear(figure, side)
}
function createRig(source: HeroSource, kind: HeroKind, side: Side): Rig {
  const figure = clone(source.scene)
  figure.traverse(child => {
    if (child instanceof T.Mesh) {
      child.castShadow = true
      child.receiveShadow = false
      child.frustumCulled = false
    }
  })
  enhanceFigure(figure, kind, side)
  figure.updateMatrixWorld(true)
  const bounds = new T.Box3().setFromObject(figure)
  const size = bounds.getSize(new T.Vector3())
  const scale = heroHeight / Math.max(size.y, .1)
  figure.scale.setScalar(scale)
  figure.position.y = -bounds.min.y * scale
  const group = new T.Group()
  group.add(figure)
  const mixer = new T.AnimationMixer(figure)
  const actions: Rig['actions'] = {}
  for (const motion of ['idle', 'move', 'attack', 'dead'] as const) {
    const wanted = clipNames[kind][motion]
    const clip = source.animations.find(item => item.name === wanted) ?? source.animations[0]
    if (!clip) continue
    const action = mixer.clipAction(clip)
    action.setLoop(motion === 'dead' ? T.LoopOnce : T.LoopRepeat, Infinity)
    action.clampWhenFinished = motion === 'dead'
    actions[motion] = action
  }
  return { group, root: figure, mixer, actions }
}
function play(rig: Rig, motion: HeroMotion) {
  const next = rig.actions[motion] ?? rig.actions.idle
  if (!next || rig.current === next) return
  next.reset()
  next.enabled = true
  next.setEffectiveWeight(1)
  next.play()
  if (rig.current) next.crossFadeFrom(rig.current, motion === 'attack' ? .08 : .18, false)
  rig.current = next
}
function limb(body: T.Group, side: -1 | 1, x: number, y: number, color: T.Material) {
  const pivot = new T.Group()
  pivot.position.set(x * side, y, 0)
  mesh(pivot, shapes.box, color, 0, -.36, 0, .22, .72, .25)
  body.add(pivot)
  return pivot
}
function createFallback(kind: HeroKind, side: Side): Fallback {
  const root = new T.Group()
  const body = new T.Group()
  root.add(body)
  const accent = material(faction[side])
  const role = {
    vanguard: { torso: mats.steel, limbs: mats.darkSteel, width: 1.08, depth: .72 },
    ranger: { torso: material(0x405b43), limbs: mats.leather, width: .78, depth: .56 },
    arcanist: { torso: mats.arcane, limbs: mats.arcane, width: .88, depth: .62 },
    engineer: { torso: material(0x746044), limbs: mats.leather, width: 1.04, depth: .70 },
  }[kind]
  for (const x of [-.23, .23]) mesh(body, shapes.box, mats.rubber, x, .58, 0, .28, 1.16, .31)
  mesh(body, shapes.box, role.torso, 0, 1.72, 0, role.width, 1.22, role.depth)
  mesh(body, shapes.box, accent, -.05, 1.78, role.depth * .52, .18, 1.12, .055, 0, 0, -.52)
  mesh(body, shapes.box, mats.leather, 0, 1.15, 0, role.width * 1.04, .16, role.depth * 1.04)
  mesh(body, shapes.sphere, mats.skin, 0, 2.72, .02, .42, .48, .42)
  mesh(body, shapes.box, mats.skin, 0, 2.68, .39, .12, .12, .14)
  const leftArm = limb(body, -1, role.width * .55, 2.18, role.limbs)
  const rightArm = limb(body, 1, role.width * .55, 2.18, role.limbs)
  if (kind === 'vanguard') {
    mesh(body, shapes.sphere, mats.steel, 0, 2.91, .01, .47, .34, .45)
    mesh(body, shapes.box, accent, 0, 3.19, .02, .12, .34, .48)
    mesh(leftArm, shapes.cylinder, mats.steel, 0, -.72, .24, .82, .12, .82, Math.PI / 2)
    mesh(leftArm, shapes.cylinder, accent, 0, -.72, .31, .62, .025, .62, Math.PI / 2)
    mesh(rightArm, shapes.box, mats.wood, 0, -.79, .18, .12, .34, .12, .25)
    mesh(rightArm, shapes.box, mats.steel, 0, -1.25, .29, .13, 1.18, .065, .25)
  } else if (kind === 'ranger') {
    mesh(body, shapes.cone, material(0x324c38), 0, 3.03, .01, .70, .58, .68)
    mesh(leftArm, shapes.bow, mats.wood, 0, -.78, .18, .72, .72, .72, 0, Math.PI / 2, Math.PI * .36)
    mesh(rightArm, shapes.cylinder, mats.wood, 0, -.69, .20, .035, .72, .035, Math.PI / 2)
    mesh(body, shapes.cylinder, mats.leather, .36, 1.90, -.38, .25, .72, .25, 0, 0, -.18)
  } else if (kind === 'arcanist') {
    mesh(body, shapes.cone, mats.arcane, 0, 1.27, 0, 1.24, 1.55, .94)
    mesh(body, shapes.cylinder, mats.arcane, 0, 3.02, .01, 1.05, .07, 1.05)
    mesh(body, shapes.cone, mats.arcane, 0, 3.34, .01, .70, .64, .70, 0, .18)
    mesh(body, shapes.cylinder, accent, 0, 3.11, .01, .66, .08, .66)
    mesh(rightArm, shapes.cylinder, mats.wood, 0, -.82, .22, .09, 1.75, .09, .12)
    mesh(rightArm, shapes.octa, mats.crystal, 0, -1.71, .33, .18, .25, .18)
  } else {
    mesh(body, shapes.box, mats.leather, 0, 1.84, -.43, .56, .72, .25)
    for (const x of [-.17, .17]) mesh(body, shapes.cylinder, mats.brass, x, 1.87, -.60, .20, .57, .20)
    mesh(body, shapes.lens, mats.brass, -.14, 2.77, .40, 1, 1, 1)
    mesh(body, shapes.lens, mats.brass, .14, 2.77, .40, 1, 1, 1)
    mesh(body, shapes.box, mats.rubber, 0, 2.77, .36, .52, .055, .05)
    mesh(rightArm, shapes.box, mats.darkSteel, 0, -.83, .19, .14, .78, .10, .25)
    mesh(rightArm, shapes.wrenchHead, mats.steel, 0, -1.22, .30, .8, .8, .8, 0, 0, .25)
  }
  return { root, body, leftArm, rightArm }
}
function updateFallback(fallback: Fallback, dt: number, motion: HeroMotion, time: number, fall: number) {
  const stride = Math.sin(time * (motion === 'move' ? 9 : 2.1))
  const attack = motion === 'attack' ? Math.sin(time * 10.5) : 0
  const active = 1 - fall
  fallback.body.position.y = active * (motion === 'move' ? Math.abs(Math.cos(time * 9)) * .09 : Math.sin(time * 2.1) * .025) + fall * .22
  fallback.body.rotation.x = -fall * Math.PI / 2 + active * (motion === 'attack' ? .13 : motion === 'move' ? .07 : 0)
  fallback.body.rotation.z = active * (motion === 'move' ? stride * .035 : Math.sin(time * 1.7) * .012)
  fallback.leftArm.rotation.x = active * (motion === 'move' ? stride * .58 : stride * .055)
  fallback.rightArm.rotation.x = active * (motion === 'attack' ? -1.12 + attack * .48 : motion === 'move' ? -stride * .58 : -stride * .055)
  fallback.leftArm.rotation.z = active * (motion === 'attack' ? .20 : 0)
  fallback.rightArm.rotation.z = active * (motion === 'attack' ? -.16 : 0)
}
export function createHeroArt() {
  return {
    create(kind: HeroKind, side: Side): HeroInstance {
      const root = new T.Group()
      const fallback = createFallback(kind, side)
      root.add(fallback.root)
      const ring = new T.Mesh(shapes.ring, teamRings[side])
      ring.rotation.x = -Math.PI / 2
      ring.position.y = .045
      root.add(ring)
      let rig: Rig | null = null
      let motion: HeroMotion = 'idle'
      let time = 0
      let fall = 0
      let disposed = false
      void loadHero(kind).then(source => {
        if (!source || disposed) return
        rig = createRig(source, kind, side)
        root.add(rig.group)
        fallback.root.visible = false
        play(rig, motion)
      })
      return {
        root,
        update(dt, nextMotion) {
          const step = Number.isFinite(dt) ? Math.max(0, Math.min(dt, .12)) : 0
          motion = nextMotion
          time += step
          fall += ((motion === 'dead' ? 1 : 0) - fall) * Math.min(1, step * 5.5)
          if (fall < .015 && motion !== 'dead') fall = 0
          if (fallback.root.visible) updateFallback(fallback, step, motion, time, fall)
          if (rig) {
            play(rig, motion)
            rig.mixer.update(step)
          }
        },
        dispose() {
          disposed = true
          if (!rig) return
          rig.mixer.stopAllAction()
          rig.mixer.uncacheRoot(rig.root)
        },
      }
    },
  }
}
