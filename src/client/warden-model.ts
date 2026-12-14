import * as T from 'three'
import type { MatchView } from '../game/protocol.js'
import { WARDEN_X, WARDEN_Z } from '../game/warden.js'

/**
 * The Warden on the battlefield: a stepped stone plinth ringed by rune pillars, with a violet
 * crystal floating above it. Dormant, the crystal sinks and dims; provoked, it spins faster and
 * its ground ring turns hot.
 */
const BASE_Y = -.18
const CRYSTAL_Y = 2.75
const IDLE = new T.Color(0x9d7bff)
const ANGRY = new T.Color(0xff7a5c)

export function createWardenModel(scene: T.Scene) {
  const group = new T.Group()
  group.position.set(WARDEN_X, BASE_Y, WARDEN_Z)
  group.visible = false
  scene.add(group)
  const disposables: Array<{ dispose(): void }> = []
  const keep = <V extends { dispose(): void }>(value: V) => { disposables.push(value); return value }

  const stone = keep(new T.MeshStandardMaterial({ color: 0x8a847a, roughness: .95, flatShading: true }))
  const darkStone = keep(new T.MeshStandardMaterial({ color: 0x625d56, roughness: 1, flatShading: true }))
  const steps: Array<[number, number, number, T.Material]> = [[2.1, .32, 0, darkStone], [1.65, .34, .32, stone], [1.15, .3, .66, darkStone]]
  for (const [radius, height, y, material] of steps) {
    const mesh = new T.Mesh(keep(new T.CylinderGeometry(radius * .94, radius, height, 8)), material)
    mesh.position.y = y + height / 2
    mesh.rotation.y = Math.PI / 8
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }

  const runeMaterial = keep(new T.MeshStandardMaterial({ color: 0x2b2140, emissive: IDLE.clone(), emissiveIntensity: .9, roughness: .6 }))
  const pillarGeometry = keep(new T.BoxGeometry(.42, 1.6, .42))
  const runeGeometry = keep(new T.BoxGeometry(.08, .9, .44))
  for (let index = 0; index < 4; index++) {
    const angle = Math.PI / 4 + index * Math.PI / 2
    const pillar = new T.Group()
    pillar.position.set(Math.cos(angle) * 2.45, 0, Math.sin(angle) * 2.45)
    pillar.rotation.set((index % 2 ? .08 : -.06), -angle, (index % 2 ? -.05 : .07))
    const body = new T.Mesh(pillarGeometry, stone)
    body.position.y = .8
    body.castShadow = true
    pillar.add(body)
    const rune = new T.Mesh(runeGeometry, runeMaterial)
    rune.position.set(-.2, .9, 0)
    pillar.add(rune)
    group.add(pillar)
  }

  const crystalMaterial = keep(new T.MeshStandardMaterial({
    color: 0xd6c2ff, emissive: IDLE.clone(), emissiveIntensity: 1.1, roughness: .22, metalness: .05, flatShading: true,
  }))
  const crystal = new T.Mesh(keep(new T.OctahedronGeometry(.8, 0)), crystalMaterial)
  crystal.scale.set(1, 1.75, 1)
  crystal.castShadow = true
  group.add(crystal)

  const shardGeometry = keep(new T.TetrahedronGeometry(.24, 0))
  const shards = [0, 1, 2].map(() => {
    const shard = new T.Mesh(shardGeometry, crystalMaterial)
    group.add(shard)
    return shard
  })

  const ringMaterial = keep(new T.MeshBasicMaterial({ color: IDLE.clone(), transparent: true, opacity: .35, depthWrite: false, blending: T.AdditiveBlending }))
  const ring = new T.Mesh(keep(new T.RingGeometry(2.6, 3.05, 40)), ringMaterial)
  ring.rotation.x = -Math.PI / 2
  ring.position.y = .06
  group.add(ring)

  const glowCanvas = document.createElement('canvas')
  glowCanvas.width = glowCanvas.height = 64
  const paint = glowCanvas.getContext('2d')
  if (paint) {
    const gradient = paint.createRadialGradient(32, 32, 0, 32, 32, 32)
    gradient.addColorStop(0, 'rgba(255,255,255,1)')
    gradient.addColorStop(.35, 'rgba(255,255,255,.35)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    paint.fillStyle = gradient
    paint.fillRect(0, 0, 64, 64)
  }
  const glowTexture = keep(new T.CanvasTexture(glowCanvas))
  const glowMaterial = keep(new T.SpriteMaterial({ map: glowTexture, color: IDLE.clone(), transparent: true, opacity: .5, depthWrite: false, blending: T.AdditiveBlending }))
  const glow = new T.Sprite(glowMaterial)
  glow.scale.set(3.4, 3.4, 1)
  group.add(glow)

  let awake = false
  let provoked = false
  let wake = 0
  let flash = 0
  const color = new T.Color()

  return {
    /** Mirrors the Warden's state; returns true when the model changed enough to redraw shadows. */
    sync(view: Pick<MatchView, 'warden'>) {
      const warden = view.warden
      const show = Boolean(warden)
      const changed = group.visible !== show
      group.visible = show
      if (!warden) return changed
      const nowAwake = warden.respawnAt === 0 && (warden.hp === undefined || warden.hp > 0)
      if (nowAwake && !awake) flash = 1
      awake = nowAwake
      provoked = Boolean(warden.provoked)
      return changed
    },
    /** Called on claim: a bright burst that fades. */
    burst() { flash = 1.4 },
    update(time: number, delta: number) {
      if (!group.visible) return false
      wake += ((awake ? 1 : 0) - wake) * Math.min(1, delta * 2.4)
      flash = Math.max(0, flash - delta * 1.6)
      const spin = provoked ? 2.4 : .7
      crystal.rotation.y = time * spin
      const bob = Math.sin(time * 1.7) * .14 * wake
      crystal.position.y = .9 + (CRYSTAL_Y - .9) * wake + bob
      const size = .45 + .55 * wake + flash * .12
      crystal.scale.set(size, size * 1.75, size)
      color.copy(IDLE).lerp(ANGRY, provoked ? .7 + Math.sin(time * 9) * .15 : 0)
      crystalMaterial.emissive.copy(color)
      crystalMaterial.emissiveIntensity = .12 + wake * (1 + Math.sin(time * 2.2) * .25) + flash * 1.5
      runeMaterial.emissive.copy(color)
      runeMaterial.emissiveIntensity = .1 + wake * .85 + flash
      ringMaterial.color.copy(color)
      ringMaterial.opacity = (.08 + wake * (.28 + Math.sin(time * 2.6) * .08)) * (provoked ? 1.5 : 1) + flash * .3
      ring.scale.setScalar(1 + flash * .35)
      glowMaterial.color.copy(color)
      glowMaterial.opacity = wake * .42 + flash * .5
      glow.position.y = crystal.position.y
      shards.forEach((shard, index) => {
        const angle = time * (provoked ? 2.2 : 1.1) + index * Math.PI * 2 / 3
        shard.visible = wake > .2
        shard.position.set(Math.cos(angle) * 1.25, crystal.position.y + Math.sin(time * 2 + index) * .3, Math.sin(angle) * 1.25)
        shard.rotation.set(time * 1.3 + index, time * 1.9, 0)
        shard.scale.setScalar(wake)
      })
      return true
    },
    /** World point a bolt leaves from. */
    muzzle() { return { x: WARDEN_X, y: BASE_Y + crystal.position.y, z: WARDEN_Z } },
    dispose() {
      scene.remove(group)
      for (const item of disposables) item.dispose()
    },
  }
}
