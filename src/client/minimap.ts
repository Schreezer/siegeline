import type { MatchView } from '../game/protocol.js'
import type { HeroPoint } from '../game/types.js'

const WIDTH = 320
const HEIGHT = 82
const X_SPAN = 144
const Z_SPAN = 40
const xPixel = (x: number) => (x / X_SPAN + .5) * WIDTH
const zPixel = (z: number) => (z / Z_SPAN + .5) * HEIGHT
const TEAM = ['#9ce3c9', '#ff9677']

export function createMinimap(host: HTMLButtonElement, focus: (point: HeroPoint) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  canvas.setAttribute('aria-hidden', 'true')
  host.append(canvas)
  const ctx = canvas.getContext('2d')
  let view: MatchView | null = null
  function draw(center?: HeroPoint) {
    if (!ctx || !view || host.hidden) return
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
    for (const hero of view.heroes ?? []) {
      if (!hero || hero.hp <= 0) continue
      ctx.fillStyle = TEAM[hero.side]
      ctx.beginPath()
      ctx.arc(xPixel(hero.x), zPixel(hero.z), 5, 0, 2 * Math.PI)
      ctx.fill()
      ctx.strokeStyle = '#f7e4ba'
      ctx.stroke()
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
  return { update(next: MatchView, center?: HeroPoint) { view = next; draw(center) } }
}
