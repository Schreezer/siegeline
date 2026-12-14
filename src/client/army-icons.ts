import type { Ability, UnitKind } from '../game/types.js'

/** Glyphs for the army console: a badge per unit kind and an enamel tile per command ability. */

const UNIT_GLYPHS: Record<UnitKind, string> = {
  footman: '<path d="M30 6l4 4-14 14-4-4z"/><path d="M14 22l12 12-3 3-3-3-6 6-3-3 6-6-3-3z"/>',
  archer: '<path d="M14 6c14 4 20 14 20 18s-6 14-20 18" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/><path d="M14 6v36" stroke="currentColor" stroke-width="1.4"/><path d="M8 24h28" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M40 24l-6-4v8z"/>',
  shieldbearer: '<path d="M24 5l15 5v12c0 10-6 17-15 21-9-4-15-11-15-21V10z"/><path d="M24 10v28" stroke="#0004" stroke-width="2.5"/>',
  cavalry: '<path d="M12 40l3-12c-3-3-3-8 0-11l8-7 6 1 7-4-1 7 4 6-3 4-5-2-3 4 3 14z"/><circle cx="29" cy="14" r="1.6" fill="#0006"/>',
  mage: '<path d="M14 42L30 18" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/><circle cx="33" cy="13" r="7"/><path d="M33 3v4M43 13h-4M33 23v-4M23 13h4" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".7"/>',
  healer: '<path d="M19 8h10v11h11v10H29v11H19V29H8V19h11z"/>',
  sapper: '<circle cx="21" cy="28" r="12"/><path d="M28 18l5-5" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M36 4l2 5 5 1-4 3 1 5-4-3-4 3 1-5-4-3 5-1z"/>',
  ram: '<rect x="4" y="18" width="34" height="9" rx="3"/><path d="M38 16h6v13h-6z"/><circle cx="12" cy="35" r="5"/><circle cx="30" cy="35" r="5"/><path d="M8 18l6-8h14l6 8" fill="none" stroke="currentColor" stroke-width="2.6"/>',
}

const ABILITY_GLYPHS: Record<Ability, string> = {
  rally: '<path d="M12 42V6" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M14 8h22l-6 7 6 7H14z"/><path d="M30 34h12M34 28l8 6-8 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
  bombard: '<circle cx="28" cy="30" r="10"/><path d="M6 6l14 15M12 4l10 12M4 13l13 10" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" opacity=".7"/>',
  repair: '<path d="M30 6l8 8-5 5-3-3-16 16 3 3-5 5-8-8 5-5 3 3 16-16-3-3z"/><path d="M36 30v12M30 36h12" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>',
  recall: '<path d="M36 18a14 14 0 1 0 2 12" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round"/><path d="M38 6v13H25z"/>',
}

export function unitIcon(kind: UnitKind) {
  return `<svg viewBox="0 0 48 48" aria-hidden="true" fill="currentColor">${UNIT_GLYPHS[kind]}</svg>`
}

export function abilityIcon(kind: Ability) {
  return `<svg viewBox="0 0 48 48" aria-hidden="true" fill="currentColor">${ABILITY_GLYPHS[kind]}</svg>`
}
