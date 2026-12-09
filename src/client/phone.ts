/**
 * Phone detection and the landscape-only match rules.
 *
 * Matches are played in landscape on phones: the layout is a full-bleed battlefield with the controls
 * overlaid. This module classifies the device, keeps `data-phone` on the root element for the stylesheet,
 * and holds the best-effort fullscreen and orientation-lock calls.
 */

export type PhoneMode = 'landscape' | 'portrait' | null

export interface PhoneEnvironment {
  /** `(pointer: coarse)`: a touch screen is the primary input. */
  coarse: boolean
  /** The shorter side of the physical screen in CSS pixels, which does not change when the phone rotates. */
  screenShort: number
  /** Current layout viewport width in CSS pixels. */
  width: number
}

/** A touch device whose short side is at most this is a phone; tablets stay on the desktop layout. */
export const PHONE_MAX_SHORT_SIDE = 500
/** Phones are at most 500px wide upright and at least about 560px wide sideways. */
export const LANDSCAPE_MIN_WIDTH = 520

/**
 * Which phone layout applies, or null for desktops and tablets.
 * Width decides the orientation (not width versus height), so an open on-screen keyboard that squeezes
 * an upright phone below its width never reads as landscape.
 */
export function phoneMode({ coarse, screenShort, width }: PhoneEnvironment): PhoneMode {
  if (!coarse || !(screenShort > 0) || screenShort > PHONE_MAX_SHORT_SIDE) return null
  return width >= LANDSCAPE_MIN_WIDTH ? 'landscape' : 'portrait'
}

/** The match is on screen but the phone is upright, so the rotate overlay covers it and the clock holds. */
export function rotateBlocked(mode: PhoneMode, inMatch: boolean) {
  return inMatch && mode === 'portrait'
}

/** Height of the on-screen keyboard, from the layout and visual viewports; small differences are browser chrome. */
export function keyboardInset(layoutHeight: number, visualHeight: number, visualOffsetTop = 0) {
  const inset = Math.round(layoutHeight - visualHeight - visualOffsetTop)
  return inset >= 80 ? inset : 0
}

interface FullscreenDocument {
  fullscreenElement?: Element | null
  documentElement: { requestFullscreen?: (options?: { navigationUI?: 'hide' | 'show' | 'auto' }) => Promise<void> }
  exitFullscreen?: () => Promise<void>
}
interface OrientationScreen {
  orientation?: { lock?: (orientation: 'landscape') => Promise<void>; unlock?: () => void }
}

/**
 * Best effort: fullscreen, then lock to landscape. Android Chrome allows both from a tap; iOS Safari allows
 * neither on iPhone, so every step is allowed to fail and the rotate overlay is the actual guarantee.
 */
let entering: Promise<void> | null = null
export function enterLandscapeFullscreen(doc: FullscreenDocument = document, scr: OrientationScreen = screen): Promise<void> {
  // The match starts from a tap and again when the server answers; the second call joins the first.
  entering ??= (async () => {
    try {
      if (!doc.fullscreenElement && doc.documentElement.requestFullscreen) {
        await doc.documentElement.requestFullscreen({ navigationUI: 'hide' })
      }
    } catch { /* Refused or unsupported. */ }
    try { await scr.orientation?.lock?.('landscape') } catch { /* Needs fullscreen, or is unsupported. */ }
  })().finally(() => { entering = null })
  return entering
}

/** Undo `enterLandscapeFullscreen` when the match ends. */
export async function leaveLandscapeFullscreen(doc: FullscreenDocument = document, scr: OrientationScreen = screen) {
  try { scr.orientation?.unlock?.() } catch { /* Unsupported. */ }
  try { if (doc.fullscreenElement) await doc.exitFullscreen?.() } catch { /* Already left. */ }
}

export interface PhoneHandle {
  mode(): PhoneMode
  /** Re-read the device; called after rotation. */
  refresh(): void
}

/** Keeps `data-phone` on the root element current and reports changes. */
export function createPhone(onChange: (mode: PhoneMode) => void): PhoneHandle {
  const html = document.documentElement
  let mode: PhoneMode = null
  let started = false
  const read = () => phoneMode({
    coarse: typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches,
    screenShort: Math.min(screen.width, screen.height),
    width: window.innerWidth,
  })
  function refresh() {
    const next = read()
    if (started && next === mode) return
    const first = !started
    started = true
    mode = next
    if (next) html.dataset.phone = next
    else delete html.dataset.phone
    // The first read only sets the attribute; the host reads `mode()` once it has finished setting up.
    if (!first) onChange(next)
  }
  function keyboard() {
    const viewport = window.visualViewport
    const inset = viewport ? keyboardInset(window.innerHeight, viewport.height, viewport.offsetTop) : 0
    html.style.setProperty('--keyboard', `${inset}px`)
    // The stylesheet compacts the order box so it fits above the keyboard.
    if (inset) html.dataset.keyboard = ''
    else delete html.dataset.keyboard
  }
  window.addEventListener('resize', refresh)
  // iOS reports the new size a moment after the rotation event.
  window.addEventListener('orientationchange', () => { refresh(); window.setTimeout(refresh, 300) })
  window.visualViewport?.addEventListener('resize', keyboard)
  window.visualViewport?.addEventListener('scroll', keyboard)
  refresh()
  keyboard()
  return { mode: () => mode, refresh }
}
