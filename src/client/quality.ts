import { graphicsSetting } from './display-settings.js'

// One rendering tier for the whole battlefield, decided once when the arena is built.
// Phones get the light tier whichever way they are held (a landscape phone is wider than
// any width breakpoint), and so do narrow windows: no shadow maps, no fullscreen grade,
// fewer instances and a lower frame cap.
export const LIGHT_QUALITY_QUERY = '(max-width: 699px), (pointer: coarse) and (max-height: 500px), (pointer: coarse) and (max-width: 500px)'
// The Settings dialog can force either tier.
export const lightQuality = () => {
  const forced = graphicsSetting()
  if (forced !== 'auto') return forced === 'low'
  return typeof matchMedia === 'function' && matchMedia(LIGHT_QUALITY_QUERY).matches
}
