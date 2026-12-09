// One rendering tier for the whole battlefield, decided once when the arena is built.
// Phones get the light tier whichever way they are held (a landscape phone is wider than
// any width breakpoint), and so do narrow windows: no shadow maps, no fullscreen grade,
// fewer instances and a lower frame cap.
export const LIGHT_QUALITY_QUERY = '(max-width: 699px), (pointer: coarse) and (max-height: 500px), (pointer: coarse) and (max-width: 500px)'
export const lightQuality = () => typeof matchMedia === 'function' && matchMedia(LIGHT_QUALITY_QUERY).matches
