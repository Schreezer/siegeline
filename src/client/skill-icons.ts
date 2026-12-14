import type { HeroGear, HeroKind } from '../game/types.js'

/**
 * Painted ability icons for the hero bar: one glyph per skill on a class-coloured enamel tile, plus a
 * crest for each class portrait. Plain SVG strings so the HUD needs no image requests.
 */

const PALETTE: Record<HeroKind, { deep: string; mid: string; glow: string; ink: string }> = {
  vanguard: { deep: '#1d2a3c', mid: '#3d5a80', glow: '#9fc3ff', ink: '#f4e6c8' },
  ranger: { deep: '#18301f', mid: '#3e7a4c', glow: '#a8f0a0', ink: '#f2f0d0' },
  arcanist: { deep: '#2a1838', mid: '#6b3fa0', glow: '#e0b0ff', ink: '#fbe9ff' },
  engineer: { deep: '#3a2412', mid: '#a0602a', glow: '#ffc980', ink: '#fff0d8' },
}

// Glyphs drawn on a 48×48 grid. `currentColor` is the class ink; `var(--glow)` the class glow.
const GLYPHS: Record<HeroKind, readonly [string, string, string, string]> = {
  vanguard: [
    // Shield Charge: a shield driving forward with speed lines.
    `<path d="M27 9l12 4v10c0 8-5 13-12 16-7-3-12-8-12-16V13z" fill="currentColor"/><path d="M27 14l7 2.4v6.6c0 5-3 8-7 10z" fill="var(--glow)" opacity=".55"/><path d="M5 18h8M3 25h9M6 32h8" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>`,
    // Oathbreak Slam: a maul striking cracked ground.
    `<path d="M13 8l12 12-4 4L9 12z" fill="currentColor"/><path d="M20 21l14 14" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M6 40h36M24 40l-5-6M24 40l4-7M24 40l9-3M24 40l-10-2" stroke="var(--glow)" stroke-width="2.2" stroke-linecap="round"/>`,
    // Guardian's Oath: a shield with a mending cross.
    `<path d="M24 6l14 5v11c0 9-6 15-14 19-8-4-14-10-14-19V11z" fill="currentColor"/><path d="M24 15v16M16 23h16" stroke="var(--glow)" stroke-width="4.5" stroke-linecap="round"/>`,
    // Bastion Challenge: crossed blades over a war cry ring.
    `<circle cx="24" cy="24" r="16" fill="none" stroke="var(--glow)" stroke-width="2" stroke-dasharray="4 3"/><path d="M12 36L34 10M36 36L14 10" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M10 31l7 7M38 31l-7 7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>`,
  ],
  ranger: [
    // Piercing Arrow: one arrow through three marks.
    `<path d="M6 34L38 12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M42 9l-10 2 5 6z" fill="currentColor"/><path d="M6 34l-1 7 6-4M9 36l-2 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="17" cy="26.5" r="3" fill="var(--glow)"/><circle cx="26" cy="20.3" r="3" fill="var(--glow)"/>`,
    // Tumble: a rolling arc with a burst at its end.
    `<path d="M10 34c0-12 8-20 18-20 6 0 10 3 10 8" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M33 22l5 6 4-7z" fill="currentColor"/><path d="M8 40h10" stroke="var(--glow)" stroke-width="2.5" stroke-linecap="round"/><circle cx="12" cy="34" r="3.5" fill="var(--glow)"/>`,
    // Hunter's Snare: sprung trap jaws.
    `<path d="M8 30c4-10 10-14 16-14s12 4 16 14" fill="none" stroke="currentColor" stroke-width="3"/><path d="M11 27l3-6 3 5 3-7 4 7 4-7 3 7 3-5 3 6" fill="none" stroke="var(--glow)" stroke-width="2.2" stroke-linejoin="round"/><ellipse cx="24" cy="34" rx="16" ry="4" fill="none" stroke="currentColor" stroke-width="2.6"/>`,
    // Rain of Arrows: a volley falling on a target.
    `<path d="M12 6v20M24 4v24M36 6v20" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><path d="M8 24l4 6 4-6zM20 26l4 6 4-6zM32 24l4 6 4-6z" fill="currentColor"/><ellipse cx="24" cy="39" rx="17" ry="4.5" fill="none" stroke="var(--glow)" stroke-width="2.4"/>`,
  ],
  arcanist: [
    // Ember Sigil: a burning star in a rune circle.
    `<circle cx="24" cy="24" r="16" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M24 11l3.6 9.2 9.4.6-7.3 6 2.4 9.4L24 31l-8.1 5.2 2.4-9.4-7.3-6 9.4-.6z" fill="var(--glow)"/><circle cx="24" cy="24" r="3" fill="currentColor"/>`,
    // Null Lattice: a hex net.
    `<path d="M24 6l15 8.5v17L24 40 9 31.5v-17z" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M24 6v34M9 14.5l30 17M39 14.5l-30 17" stroke="var(--glow)" stroke-width="1.8"/><circle cx="24" cy="23" r="4" fill="currentColor"/>`,
    // Blink: a dotted jump between two stars.
    `<path d="M10 36c4-14 14-22 26-24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-dasharray="1 5" stroke-linecap="round"/><path d="M10 31l1.6 4 4 .4-3 2.6 1 4-3.6-2.2-3.6 2.2 1-4-3-2.6 4-.4z" fill="currentColor" opacity=".6"/><path d="M37 5l2.4 6 6.2.5-4.7 4 1.5 6-5.4-3.3-5.4 3.3 1.5-6-4.7-4 6.2-.5z" fill="var(--glow)"/>`,
    // Starfall: a comet striking down.
    `<path d="M8 6l20 24" stroke="var(--glow)" stroke-width="6" stroke-linecap="round" opacity=".45"/><path d="M12 8l17 21" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="31" cy="32" r="7" fill="currentColor"/><path d="M18 42h26M31 42l-6-3M31 42l7-3" stroke="var(--glow)" stroke-width="2.2" stroke-linecap="round"/>`,
  ],
  engineer: [
    // Shrapnel Charge: a lit bomb bursting.
    `<circle cx="21" cy="28" r="12" fill="currentColor"/><path d="M28 18l5-5" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M36 6l1.2 4 4-1-2.6 3.2 3.4 2.4-4.2.2.4 4.2-2.8-3-2.8 3 .4-4.2-4.2-.2 3.4-2.4-2.6-3.2 4 1z" fill="var(--glow)"/><path d="M15 24a7 7 0 0 1 6-4" stroke="var(--glow)" stroke-width="2.4" fill="none" stroke-linecap="round"/>`,
    // Field Repair: a wrench over a mending spark.
    `<path d="M33 7a9 9 0 0 0-9 12L9 34a3.5 3.5 0 0 0 5 5l15-15a9 9 0 0 0 12-9l-5 5-5-1-1-5z" fill="currentColor"/><path d="M38 30v10M33 35h10" stroke="var(--glow)" stroke-width="3.4" stroke-linecap="round"/>`,
    // Sentry Post: a little gun tower.
    `<path d="M14 40h20l-3-14H17z" fill="currentColor"/><rect x="15" y="16" width="18" height="11" rx="2" fill="currentColor"/><path d="M33 20h10" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="24" cy="21.5" r="3" fill="var(--glow)"/><path d="M24 16V8M20 9h8" stroke="var(--glow)" stroke-width="2" stroke-linecap="round"/>`,
    // Fortbreaker: a wall blown apart.
    `<path d="M5 40V22h8v-5h8v5h6v-5h8v5h8v18z" fill="currentColor"/><path d="M24 4l3 9 8-4-4 8 9 3-9 3 4 8-8-4-3 9-3-9-8 4 4-8-9-3 9-3-4-8 8 4z" fill="var(--glow)" stroke="#000" stroke-opacity=".25"/>`,
  ],
}

const CREST: Record<HeroKind, string> = {
  vanguard: `<path d="M24 5l15 5v12c0 10-6 17-15 21-9-4-15-11-15-21V10z" fill="currentColor"/><path d="M24 12v24M15 21h18" stroke="var(--deep)" stroke-width="3.4" stroke-linecap="round"/>`,
  ranger: `<path d="M14 6c14 6 14 30 0 36" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round"/><path d="M14 6v36" stroke="var(--glow)" stroke-width="1.6"/><path d="M8 24h32" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M42 24l-7-4v8z" fill="currentColor"/>`,
  arcanist: `<path d="M24 4l4.8 12.4L42 17l-10 8.4 3.2 13L24 31.4 12.8 38.4l3.2-13L6 17l13.2-.6z" fill="currentColor"/><circle cx="24" cy="24" r="5" fill="var(--glow)"/>`,
  engineer: `<circle cx="24" cy="24" r="11" fill="none" stroke="currentColor" stroke-width="6" stroke-dasharray="5.2 3.4"/><circle cx="24" cy="24" r="8" fill="currentColor"/><circle cx="24" cy="24" r="3.5" fill="var(--glow)"/>`,
}

const RECALL = `<circle cx="24" cy="24" r="15" fill="none" stroke="#88e6ff" stroke-width="2.6" stroke-dasharray="70 30" stroke-linecap="round"/><path d="M30 8l7 2-3 6" fill="none" stroke="#88e6ff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 27l8-8 8 8v8H16z" fill="#e6f9ff"/><rect x="22" y="29" width="4" height="6" fill="#17303b"/>`

function tile(kind: HeroKind, glyph: string, id: string, ultimate = false) {
  const color = PALETTE[kind]
  return `<svg viewBox="0 0 48 48" aria-hidden="true" class="skill-icon" style="color:${color.ink};--glow:${color.glow};--deep:${color.deep}">
    <defs><radialGradient id="${id}" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="${color.mid}"/><stop offset="1" stop-color="${color.deep}"/></radialGradient></defs>
    <rect width="48" height="48" fill="url(#${id})"/>
    ${ultimate ? `<rect x="1.5" y="1.5" width="45" height="45" fill="none" stroke="${color.glow}" stroke-opacity=".55" stroke-width="1.5"/>` : ''}
    <g>${glyph}</g>
    <rect width="48" height="22" fill="#fff" opacity=".06"/>
  </svg>`
}

let serial = 0
export function skillIcon(kind: HeroKind, skill: 0 | 1 | 2 | 3): string {
  return tile(kind, GLYPHS[kind][skill], `si${serial++}`, skill === 3)
}

export function heroCrest(kind: HeroKind): string {
  return tile(kind, CREST[kind], `hc${serial++}`)
}

export function recallIcon(): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true" class="skill-icon"><rect width="48" height="48" fill="#17303b"/>${RECALL}</svg>`
}

export function heroColor(kind: HeroKind) { return PALETTE[kind] }

// Gear glyphs on a bronze tile, drawn on the same 48×48 grid.
const GEAR_GLYPHS: Record<HeroGear, string> = {
  // Warblade: a broad sword, point up.
  blade: `<path d="M24 4l5 6v20h-10V10z" fill="#f2e3c4"/><path d="M24 7v22" stroke="#9c8a6c" stroke-width="1.6"/><path d="M13 30h22v4H13z" fill="#e0a85a"/><path d="M22 34h4v8h-4z" fill="#7a4e2a"/><circle cx="24" cy="44" r="2.6" fill="#e0a85a"/>`,
  // Bulwark Plate: a breastplate with a rivet line.
  plate: `<path d="M10 12l8-5c2 3 4 4 6 4s4-1 6-4l8 5-3 8v18c-4 3-7 4-11 4s-7-1-11-4V20z" fill="#d9dde3"/><path d="M24 12v28" stroke="#8a929c" stroke-width="2"/><path d="M14 22c3 2 6 3 10 3s7-1 10-3" fill="none" stroke="#8a929c" stroke-width="2"/><circle cx="17" cy="30" r="1.6" fill="#e0a85a"/><circle cx="31" cy="30" r="1.6" fill="#e0a85a"/>`,
  // Striders: a winged boot.
  boots: `<path d="M16 8h10v20l12 6c2 1 3 3 3 5v3H12V28z" fill="#c98a4b"/><path d="M12 38h29" stroke="#5a3820" stroke-width="3"/><path d="M26 12c5-4 11-5 16-3-4 1-7 3-9 6 3-1 6-1 8 0-4 1-8 3-11 6" fill="#f2e3c4"/>`,
  // Runed Sigil: a glowing rune stone.
  sigil: `<path d="M24 5l15 9v20l-15 9-15-9V14z" fill="#4b3a6e"/><path d="M24 12v24M17 18l14 12M31 18L17 30" stroke="#d6b4ff" stroke-width="2.6" stroke-linecap="round"/><circle cx="24" cy="24" r="4" fill="#fff0c8"/>`,
}

export function gearIcon(gear: HeroGear): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true" class="skill-icon"><defs><radialGradient id="gear-${gear}" cx="50%" cy="35%" r="70%"><stop offset="0" stop-color="#5a4630"/><stop offset="1" stop-color="#231a12"/></radialGradient></defs><rect width="48" height="48" fill="url(#gear-${gear})"/>${GEAR_GLYPHS[gear]}</svg>`
}

// Flash: a bright spark with a short trail.
const FLASH = `<path d="M8 36l14-8" stroke="#ffe7a8" stroke-width="3" stroke-linecap="round" opacity=".55"/><path d="M12 40l10-6" stroke="#ffe7a8" stroke-width="2" stroke-linecap="round" opacity=".35"/><path d="M31 8l3.4 9.6L44 21l-9.6 3.4L31 34l-3.4-9.6L18 21l9.6-3.4z" fill="#fff4cf"/><circle cx="31" cy="21" r="3.2" fill="#ffd36a"/>`

export function flashIcon(): string {
  return `<svg viewBox="0 0 48 48" aria-hidden="true" class="skill-icon"><rect width="48" height="48" fill="#3a2c12"/>${FLASH}</svg>`
}
