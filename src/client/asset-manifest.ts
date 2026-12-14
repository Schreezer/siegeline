export const decorationNames = ['tree', 'pine', 'rock', 'wall', 'tent', 'barrel', 'banner', 'chest'] as const
export type DecorationName = typeof decorationNames[number]
export const soundCues = [
  'click', 'wave', 'impact', 'upgrade', 'victory', 'defeat', 'collapse',
  'melee-hit', 'arrow-hit', 'arrow-fire', 'magic-hit', 'death', 'hoof', 'ram-impact',
  'turret-arrow', 'mortar-fire', 'mortar-blast', 'frost-hit', 'turret-destroyed', 'keep-hit',
  'wave-horn', 'hero-vanguard', 'hero-ranger', 'hero-arcanist', 'hero-engineer',
  'level-up', 'low-keep',
  'voice-first-blood', 'voice-enemy-slain', 'voice-ally-slain', 'voice-turret-destroyed', 'voice-turret-lost',
  'voice-armies-march', 'voice-late-game', 'voice-overtime', 'voice-sudden-death', 'voice-keep-siege',
  'voice-enemy-keep', 'voice-ultimate', 'voice-victory', 'voice-defeat',
  'voice-warden-awakens', 'voice-warden-ally', 'voice-warden-enemy',
  'voice-killing-spree', 'voice-rampage', 'voice-unstoppable', 'voice-shutdown',
  'voice-hero-vanguard-pick', 'voice-hero-vanguard-ult', 'voice-hero-ranger-pick', 'voice-hero-ranger-ult', 'voice-hero-arcanist-pick', 'voice-hero-arcanist-ult', 'voice-hero-engineer-pick', 'voice-hero-engineer-ult',
] as const
export type SoundCue = typeof soundCues[number]
export const musicMoods = ['battle', 'tense'] as const
export type MusicMood = typeof musicMoods[number]

interface AssetManifest {
  models?: Partial<Record<DecorationName, string>>
  sounds?: Partial<Record<SoundCue, string | string[]>>
  music?: Partial<Record<MusicMood, string>>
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
