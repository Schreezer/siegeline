import { TICK_RATE, otherSide } from '../game/catalog.js'
import type { MatchView } from '../game/protocol.js'
import type { HeroPoint, Side } from '../game/types.js'
import { heroSpawnPoint, updateEnemyGhost, type EnemyGhostDisplay, type EnemyGhostMemory } from './hero-readability.js'

const WIDTH = 320
const HEIGHT = 82
const X_SPAN = 144
const Z_SPAN = 40
const xPixel = (x: number) => (x / X_SPAN + .5) * WIDTH
const zPixel = (z: number) => (z / Z_SPAN + .5) * HEIGHT
const TEAM = ['#9ce3c9', '#ff9677']

export function createMinimap(host: HTMLButtonElement, focus: (point: HeroPoint) => void) {
  const canvas = document.createElement('canvas')
  // Drawn at the screen's pixel density (up to 2×) so the map stays crisp on high-DPI displays.
  const density = Math.min(2, Math.max(1, Math.round(globalThis.devicePixelRatio || 1)))
  canvas.width = WIDTH * density
  canvas.height = HEIGHT * density
  canvas.setAttribute('aria-hidden', 'true')
  host.append(canvas)
  const ctx = canvas.getContext('2d')
  let view: MatchView | null = null
  let ghostMemory: EnemyGhostMemory | null = null
  let ghostDisplay: EnemyGhostDisplay | null = null
  let lastSide: Side | null = null
  let lastTick = -1

  function draw(center?: HeroPoint) {
    if (!ctx || !view || host.hidden) return
    ctx.setTransform(density, 0, 0, density, 0, 0)
    ctx.globalAlpha = 1
    ctx.fillStyle = '#101613'
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
    ctx.save()
    ctx.beginPath()
    for (const spot of view.visibility.sources) {
      const x = xPixel(spot.x)
      const z = zPixel(spot.z)
      ctx.moveTo(x + spot.radius * WIDTH / X_SPAN, z)
      ctx.ellipse(x, z, spot.radius * WIDTH / X_SPAN, spot.radius * HEIGHT / Z_SPAN, 0, 0, 2 * Math.PI)
    }
    ctx.clip()
    ctx.fillStyle = '#292e24'
    ctx.fillRect(0, 0, WIDTH, HEIGHT)
    ctx.fillStyle = '#4f4b37'
    ctx.fillRect(0, HEIGHT * .32, WIDTH, HEIGHT * .36)
    ctx.restore()
    for (const side of [0, 1] as const) {
      const spots = [view.keeps[side], ...view.turrets[side]]
      for (const [index, item] of spots.entries()) {
        const size = index === 0 ? 11 : 7
        const x = xPixel(item.x) - size / 2
        const y = HEIGHT / 2 - size / 2
        ctx.fillStyle = ctx.strokeStyle = item.visible ? TEAM[side] : '#6c6a58'
        if (item.visible && item.hp > 0) ctx.fillRect(x, y, size, size)
        else ctx.strokeRect(x, y, size, size)
      }
    }
    for (const unit of view.units) {
      ctx.fillStyle = TEAM[unit.side]
      ctx.fillRect(xPixel(unit.x) - 1.5, zPixel(unit.z) - 1.5, 3, 3)
    }
    if (ghostDisplay) {
      const enemySide = otherSide(view.side)
      const gx = xPixel(ghostDisplay.x)
      const gz = zPixel(ghostDisplay.z)
      ctx.save()
      ctx.globalAlpha = .82 * ghostDisplay.alpha
      ctx.fillStyle = TEAM[enemySide]
      ctx.beginPath()
      ctx.arc(gx, gz, 5.5, 0, 2 * Math.PI)
      ctx.globalAlpha = .22 * ghostDisplay.alpha
      ctx.fill()
      ctx.globalAlpha = .9 * ghostDisplay.alpha
      ctx.strokeStyle = TEAM[enemySide]
      ctx.lineWidth = 1.5
      ctx.setLineDash([2.5, 2])
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = '#ffe3cc'
      ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('?', gx, gz + .5)
      ctx.restore()
    }
    if (view.warden) {
      // The Warden: a violet diamond, hollow while it sleeps.
      const wx = xPixel(view.warden.x)
      const wz = zPixel(view.warden.z)
      const awake = view.warden.respawnAt === 0
      ctx.save()
      ctx.translate(wx, wz)
      ctx.rotate(Math.PI / 4)
      ctx.fillStyle = ctx.strokeStyle = view.warden.provoked ? '#ff9a7c' : '#b99aff'
      ctx.lineWidth = 1.5
      if (awake) ctx.fillRect(-4, -4, 8, 8)
      else ctx.strokeRect(-3.5, -3.5, 7, 7)
      ctx.restore()
    }
    for (const hero of view.heroes ?? []) {
      if (!hero || hero.hp <= 0) continue
      ctx.fillStyle = TEAM[hero.side]
      ctx.beginPath()
      ctx.arc(xPixel(hero.x), zPixel(hero.z), 5, 0, 2 * Math.PI)
      ctx.fill()
      ctx.strokeStyle = '#f7e4ba'
      ctx.stroke()
    }
    const ownHero = view.heroes?.[view.side]
    if (ownHero && ownHero.hp <= 0 && ownHero.respawnAt > view.tick) {
      const spawn = heroSpawnPoint(view.side)
      const sx = xPixel(spawn.x)
      const sz = zPixel(spawn.z)
      const seconds = Math.max(0, Math.ceil((ownHero.respawnAt - view.tick) / TICK_RATE))
      ctx.save()
      ctx.fillStyle = 'rgba(20, 22, 19, 0.92)'
      ctx.beginPath()
      ctx.arc(sx, sz, 11, 0, 2 * Math.PI)
      ctx.fill()
      ctx.strokeStyle = TEAM[view.side]
      ctx.lineWidth = 1.5
      ctx.setLineDash([3, 2])
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = '#f8e7cd'
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(`${seconds}s`, sx, sz + .5)
      ctx.restore()
    }
    if (center) {
      ctx.strokeStyle = '#f6d995'
      ctx.lineWidth = 1.5
      ctx.strokeRect(xPixel(center.x) - 8, zPixel(center.z) - 8, 16, 16)
    }
  }
  host.addEventListener('click', event => {
    if (!view) return
    if (event.detail === 0) {
      focus({ x: 0, z: 0 })
      return
    }
    const rect = canvas.getBoundingClientRect()
    focus({
      x: ((event.clientX - rect.left) / rect.width - .5) * X_SPAN,
      z: ((event.clientY - rect.top) / rect.height - .5) * Z_SPAN,
    })
  })
  return {
    update(next: MatchView, center?: HeroPoint) {
      const reset = lastSide !== next.side || next.tick < lastTick
      lastSide = next.side
      lastTick = next.tick
      const updated = updateEnemyGhost(ghostMemory, next, performance.now(), reset)
      ghostMemory = updated.memory
      ghostDisplay = updated.ghost
      view = next
      draw(center)
    },
  }
}
