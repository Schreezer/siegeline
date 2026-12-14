import type { Announcement, AnnouncementIcon } from './announcements.js'

const SHOW_MS = 2600
const GAP_MS = 220
const MAX_QUEUE = 3

const ICONS: Record<AnnouncementIcon, string> = {
  turret: '<path d="M14 40h20l-2-18H16z"/><path d="M13 22h22v-8h-4v4h-4v-4h-6v4h-4v-4h-4z"/>',
  skull: '<path d="M24 6c-9 0-15 6-15 14 0 5 2 8 5 10v6h20v-6c3-2 5-5 5-10 0-8-6-14-15-14z"/><circle cx="18" cy="21" r="4" fill="#120d0b"/><circle cx="30" cy="21" r="4" fill="#120d0b"/><path d="M19 36v6M24 36v6M29 36v6" stroke="#120d0b" stroke-width="2"/>',
  blood: '<path d="M24 5c6 10 13 17 13 25a13 13 0 0 1-26 0c0-8 7-15 13-25z"/><path d="M18 30a6 6 0 0 0 6 6" stroke="#fff" stroke-opacity=".5" stroke-width="2.5" fill="none" stroke-linecap="round"/>',
  horn: '<path d="M8 30c10-2 20-10 26-20l4 3c-2 12-10 22-24 26z"/><circle cx="11" cy="34" r="5"/>',
  keep: '<path d="M8 42V18h6v-6h6v6h8v-6h6v6h6v24H28V32h-8v10z"/>',
  clock: '<circle cx="24" cy="24" r="16" fill="none" stroke="currentColor" stroke-width="4"/><path d="M24 14v11l7 5" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>',
  crown: '<path d="M7 36l-2-22 10 9 9-15 9 15 10-9-2 22z"/><rect x="7" y="38" width="34" height="4"/>',
  star: '<path d="M24 4l5.6 13.6L44 18.6l-11 9.4 3.4 14.4L24 34.6l-12.4 7.8L15 28 4 18.6l14.4-1z"/>',
  crystal: '<path d="M24 3l10 15-10 25-10-25z"/><path d="M8 40h32l-4-6H12z" opacity=".6"/>',
}

export function createAnnouncer(host: HTMLElement, onShow?: (announcement: Announcement) => void) {
  const layer = document.createElement('div')
  layer.className = 'announcer'
  layer.setAttribute('role', 'status')
  layer.setAttribute('aria-live', 'polite')
  host.append(layer)
  const queue: Announcement[] = []
  const seen = new Set<string>()
  let current: { announcement: Announcement; element: HTMLElement; timer: number } | null = null

  function show(announcement: Announcement) {
    const element = document.createElement('div')
    element.className = `announce tone-${announcement.tone}`
    element.innerHTML = `<i class="announce-icon"><svg viewBox="0 0 48 48" aria-hidden="true" fill="currentColor">${ICONS[announcement.icon]}</svg></i>
      <div class="announce-text"><strong></strong>${announcement.subtitle ? '<span></span>' : ''}</div>`
    element.querySelector('strong')!.textContent = announcement.title
    if (announcement.subtitle) element.querySelector('span')!.textContent = announcement.subtitle
    layer.replaceChildren(element)
    onShow?.(announcement)
    const timer = window.setTimeout(() => dismiss(), SHOW_MS)
    current = { announcement, element, timer }
  }

  function dismiss() {
    if (!current) return
    const { element, timer } = current
    window.clearTimeout(timer)
    current = null
    element.classList.add('leaving')
    window.setTimeout(() => {
      element.remove()
      next()
    }, GAP_MS)
  }

  function next() {
    if (current) return
    const announcement = queue.shift()
    if (announcement) show(announcement)
  }

  return {
    announce(list: readonly Announcement[]) {
      for (const announcement of list) {
        if (seen.has(announcement.key)) continue
        seen.add(announcement.key)
        queue.push(announcement)
      }
      queue.sort((a, b) => b.priority - a.priority)
      queue.splice(MAX_QUEUE)
      // A much bigger moment cuts a minor one short.
      if (current && queue[0] && queue[0].priority >= current.announcement.priority + 3) dismiss()
      else next()
    },
    reset() {
      queue.length = 0
      seen.clear()
      if (current) window.clearTimeout(current.timer)
      current = null
      layer.replaceChildren()
    },
  }
}
