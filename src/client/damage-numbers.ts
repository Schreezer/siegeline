import type { DamageDelta } from './hero-readability.js'

const DURATION_MS = 800
const MAX_ACTIVE = 18

interface ActiveNumber {
  element: HTMLElement
  x: number
  z: number
  start: number
  jitterX: number
}

export function createDamageNumbers(root: HTMLElement) {
  const layer = document.createElement('div')
  layer.className = 'damage-layer'
  layer.setAttribute('aria-hidden', 'true')
  root.append(layer)
  const items: ActiveNumber[] = []
  let serial = 0

  function push(deltas: readonly DamageDelta[], time: number) {
    for (const delta of deltas) {
      while (items.length >= MAX_ACTIVE) {
        items.shift()?.element.remove()
      }
      const element = document.createElement('span')
      element.className = `damage-number damage-${delta.kind}`
      element.textContent = delta.kind === 'own' ? `-${delta.value}` : String(delta.value)
      layer.append(element)
      const jitterX = ((serial++ % 5) - 2) * 8
      items.push({ element, x: delta.x, z: delta.z, start: time, jitterX })
    }
  }

  function update(
    time: number,
    project: (x: number, y: number, z: number) => { x: number; y: number; visible: boolean },
  ) {
    for (let index = items.length - 1; index >= 0; index--) {
      const item = items[index]
      const elapsed = (time - item.start) / DURATION_MS
      if (elapsed >= 1) {
        item.element.remove()
        items.splice(index, 1)
        continue
      }
      const t = Math.max(0, elapsed)
      const screen = project(item.x, 2.75 + t * 1.1, item.z)
      if (!screen.visible) {
        item.element.style.visibility = 'hidden'
        continue
      }
      const scale = t < .16 ? .85 + (t / .16) * .28 : 1.13 - Math.min(.13, (t - .16) * .2)
      const opacity = t < .22 ? 1 : 1 - (t - .22) / .78
      item.element.style.visibility = ''
      item.element.style.opacity = String(Math.max(0, Math.min(1, opacity)))
      item.element.style.transform = `translate3d(${screen.x + item.jitterX}px,${screen.y - t * 28}px,0) translate(-50%,-100%) scale(${scale.toFixed(3)})`
    }
    return items.length > 0
  }

  function clear() {
    for (const item of items) item.element.remove()
    items.length = 0
  }

  function dispose() {
    clear()
    layer.remove()
  }

  return {
    push,
    update,
    clear,
    dispose,
    hasActive: () => items.length > 0,
  }
}
