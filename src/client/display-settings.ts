/**
 * Display options from the Settings dialog, kept in localStorage. Graphics quality is read once
 * when the battlefield is built, so a change applies the next time the page loads.
 */
export type GraphicsSetting = 'auto' | 'high' | 'low'
export type DisplayFlag = 'damageNumbers' | 'shake'
interface DisplaySettings { graphics: GraphicsSetting; damageNumbers: boolean; shake: boolean }

const KEY = 'siegeline.display'
const DEFAULTS: DisplaySettings = { graphics: 'auto', damageNumbers: true, shake: true }
let cached: DisplaySettings | null = null

function read(): DisplaySettings {
  if (cached) return cached
  let stored: Partial<DisplaySettings> = {}
  try { stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<DisplaySettings> } catch { stored = {} }
  cached = {
    graphics: stored.graphics === 'high' || stored.graphics === 'low' ? stored.graphics : 'auto',
    damageNumbers: stored.damageNumbers !== false,
    shake: stored.shake !== false,
  }
  return cached
}

function write(next: DisplaySettings) {
  cached = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* private mode: keep it for this session */ }
}

export const graphicsSetting = () => typeof localStorage === 'undefined' ? DEFAULTS.graphics : read().graphics
export const setGraphicsSetting = (graphics: GraphicsSetting) => write({ ...read(), graphics })
export const displayFlag = (flag: DisplayFlag) => typeof localStorage === 'undefined' ? DEFAULTS[flag] : read()[flag]
export const setDisplayFlag = (flag: DisplayFlag, value: boolean) => write({ ...read(), [flag]: value })
