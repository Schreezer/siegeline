export const decorationNames = ['tree', 'pine', 'rock', 'wall', 'tent', 'barrel', 'banner', 'chest'] as const
export type DecorationName = typeof decorationNames[number]
export const soundCues = ['click', 'wave', 'impact', 'upgrade', 'victory', 'defeat', 'collapse'] as const
export type SoundCue = typeof soundCues[number]

interface AssetManifest {
  models?: Partial<Record<DecorationName, string>>
  sounds?: Partial<Record<SoundCue, string>>
}
const base = import.meta.env.BASE_URL
export function assetUrl(path: string | undefined) {
  return typeof path === 'string' && /^assets\/[a-zA-Z0-9/_.-]+$/.test(path) && !path.includes('..') ? `${base}${path}` : null
}
let manifest: Promise<AssetManifest> | undefined
export function loadAssetManifest(): Promise<AssetManifest> {
  return manifest ??= fetch(`${base}assets/field-assets.json`)
    .then(async response => response.ok ? await response.json() as AssetManifest : {})
    .catch(() => ({}))
}
