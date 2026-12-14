import { TICK_RATE } from '../game/catalog.js'
import { HERO, HERO_GEAR, HERO_GEAR_MAX_RANK, HERO_GEAR_SPEC, HERO_MAX_LEVEL, HERO_RECALL_TICKS, HERO_ULT_UNLOCK_LEVEL, SKILL_MAX_RANK, SKILL_POINT_AUTO_TICKS, gearRank, heroGearCost, heroSkillUnlocked, heroXpProgress, skillCooldown, skillRank } from '../game/heroes.js'
import type { HeroView } from '../game/protocol.js'
import type { HeroGear, HeroSkill } from '../game/types.js'
import { activeHeroStatuses, cooldownFraction } from './hero-readability.js'
import { flashIcon, gearIcon, heroColor, heroCrest, recallIcon, skillIcon } from './skill-icons.js'

const KEYS = ['Q', 'W', 'E', 'R'] as const
const SKILLS = [0, 1, 2, 3] as const

export interface GearShop { gold: number; open: boolean }

export function gearSummary(gear: HeroGear, rank: number) {
  const spec = HERO_GEAR_SPEC[gear]
  return `+${Math.round(spec.perRank * rank * 100)}% ${spec.stat}`
}

export function createHeroHud(root: HTMLElement, select: (skill: HeroSkill) => void, recall: () => void, buyGear: (gear: HeroGear) => void = () => {}, rankUp: (skill: 0 | 1 | 2) => void = () => {}, flash: () => void = () => {}) {
  root.innerHTML = `<div class="hero-vitals"><div class="hero-identity"><i class="hero-crest" aria-hidden="true"></i><b class="hero-level"></b><strong></strong></div><span></span><button type="button" class="hero-recall" title="Channel for 4s to return to your gate (B)" aria-label="Recall to gate (B)"><i class="recall-art" aria-hidden="true">${recallIcon()}</i><kbd>B</kbd> <span>Recall</span></button><button type="button" class="hero-flash" aria-label="Flash (D)"><i class="recall-art" aria-hidden="true">${flashIcon()}</i><kbd>D</kbd> <span>Flash</span></button><div class="hero-health"><i></i></div><div class="hero-xp"><i></i></div><div class="hero-recall-bar" hidden><i></i><span></span></div></div>
    <div class="hero-statuses" aria-label="Hero statuses" hidden></div>
    <div class="hero-skills">${KEYS.map((key, index) => `<button type="button"><i class="skill-art" aria-hidden="true"></i><kbd>${key}</kbd><span></span><small></small><em class="skill-pips" aria-hidden="true">${'<b></b>'.repeat(index === 3 ? 3 : SKILL_MAX_RANK)}</em></button>`).join('')}${KEYS.slice(0, 3).map((key, index) => `<button type="button" class="rank-up" data-rank="${index}" aria-label="Rank up skill ${key} (Shift+${key})" hidden>+</button>`).join('')}<em class="rank-auto" hidden></em></div>
    <div class="hero-gear" aria-label="Gear, bought at your gate">${HERO_GEAR.map(gear => `<button type="button" data-gear="${gear}" data-tip=""><i class="gear-art" aria-hidden="true">${gearIcon(gear)}</i><span class="gear-pips">${'<b></b>'.repeat(HERO_GEAR_MAX_RANK)}</span><small></small></button>`).join('')}</div>`
  const levelBadge = root.querySelector<HTMLElement>('.hero-level')!
  const name = root.querySelector<HTMLElement>('.hero-vitals strong')!
  const hp = root.querySelector<HTMLElement>('.hero-vitals > span')!
  const health = root.querySelector<HTMLElement>('.hero-health i')!
  const xpBar = root.querySelector<HTMLElement>('.hero-xp')!
  const xpFill = root.querySelector<HTMLElement>('.hero-xp i')!
  const recallButton = root.querySelector<HTMLButtonElement>('.hero-recall')!
  const recallBar = root.querySelector<HTMLElement>('.hero-recall-bar')!
  const recallFill = recallBar.querySelector<HTMLElement>('i')!
  const recallText = recallBar.querySelector<HTMLElement>('span')!
  const statusRow = root.querySelector<HTMLElement>('.hero-statuses')!
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.hero-skills button:not(.rank-up)'))
  const labels = buttons.map(button => button.querySelector('span')!)
  const art = buttons.map(button => button.querySelector<HTMLElement>('.skill-art')!)
  const crest = root.querySelector<HTMLElement>('.hero-crest')!
  const timers = buttons.map(button => button.querySelector('small')!)
  let lastKind: HeroView['kind'] | null = null
  let lastUltLocked: boolean | null = null
  let lastStatusKey = ''
  let lastLevel: number | null = null
  for (const skill of SKILLS) {
    buttons[skill].dataset.skill = String(skill)
    buttons[skill].addEventListener('click', () => select(skill))
  }
  recallButton.addEventListener('click', recall)
  const flashButton = root.querySelector<HTMLButtonElement>('.hero-flash')!
  const flashLabel = flashButton.querySelector('span')!
  flashButton.addEventListener('click', flash)
  const rankButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('.rank-up'))
  rankButtons.forEach((button, index) => button.addEventListener('click', () => rankUp(index as 0 | 1 | 2)))
  const pips = buttons.map(button => Array.from(button.querySelectorAll<HTMLElement>('.skill-pips b')))
  let lastRankKey = ''
  const rankAuto = root.querySelector<HTMLElement>('.rank-auto')!
  const gearRow = root.querySelector<HTMLElement>('.hero-gear')!
  const gearButtons = HERO_GEAR.map(gear => gearRow.querySelector<HTMLButtonElement>(`[data-gear="${gear}"]`)!)
  gearButtons.forEach((button, index) => button.addEventListener('click', () => {
    if (button.getAttribute('aria-disabled') !== 'true') buyGear(HERO_GEAR[index])
  }))
  let lastGearKey = ''

  return {
    update(hero: HeroView | null, tick: number, armed: HeroSkill | null, ended: boolean, shop: GearShop = { gold: 0, open: false }) {
      root.hidden = !hero
      if (!hero) {
        lastLevel = null
        if (lastStatusKey) {
          lastStatusKey = ''
          statusRow.hidden = true
          statusRow.replaceChildren()
        }
        return
      }
      const ultLocked = !heroSkillUnlocked(hero, 3)
      if (hero.kind !== lastKind) {
        lastKind = hero.kind
        lastUltLocked = null
        name.textContent = HERO[hero.kind].name
        crest.innerHTML = heroCrest(hero.kind)
        root.style.setProperty('--hero-glow', heroColor(hero.kind).glow)
        root.dataset.kind = hero.kind
        for (const skill of SKILLS) {
          const details = HERO[hero.kind].skills[skill]
          labels[skill].textContent = details.name
          art[skill].innerHTML = skillIcon(hero.kind, skill)
          buttons[skill].dataset.baseTitle = details.description
          buttons[skill].title = details.description
          buttons[skill].setAttribute('aria-label', `${details.name} (${KEYS[skill]}). ${details.description}`)
        }
      }
      if (ultLocked !== lastUltLocked) {
        lastUltLocked = ultLocked
        const ult = HERO[hero.kind].skills[3]
        const prefix = ultLocked ? `Unlocks at level ${HERO_ULT_UNLOCK_LEVEL}. ` : ''
        buttons[3].title = `${prefix}${ult.description}`
        buttons[3].setAttribute('aria-label', `${ult.name} (${KEYS[3]}). ${prefix}${ult.description}`)
      }
      // A level gained flashes the portrait once.
      if (lastLevel !== null && hero.level > lastLevel) {
        root.classList.remove('leveled')
        void root.offsetWidth
        root.classList.add('leveled')
      }
      lastLevel = hero.level
      levelBadge.textContent = `Lv ${hero.level}`
      levelBadge.setAttribute('aria-label', `Level ${hero.level}`)
      const xp = heroXpProgress(hero)
      xpFill.style.width = `${xp.ratio * 100}%`
      xpBar.title = xp.max ? `Level ${HERO_MAX_LEVEL} (Max)` : `XP ${Math.floor(xp.current)} / ${xp.needed}`
      const dead = hero.hp <= 0
      hp.textContent = dead ? `Respawn ${Math.max(0, Math.ceil((hero.respawnAt - tick) / TICK_RATE))}s` : `${Math.ceil(hero.hp)} / ${hero.maxHp}`
      health.style.width = `${Math.max(0, hero.hp / hero.maxHp * 100)}%`
      const recalling = !dead && hero.recallUntil !== undefined && hero.recallUntil > tick
      const recallReason = dead ? 'Hero is down' : ended ? 'The match is over' : recalling ? 'Already recalling' : null
      recallButton.setAttribute('aria-disabled', String(Boolean(recallReason)))
      recallButton.title = recallReason ?? 'Channel for 4s to return to your gate (B)'
      recallButton.setAttribute('aria-pressed', String(recalling))
      const flashLeft = Math.max(0, Math.ceil(((hero.flashAt ?? 0) - tick) / TICK_RATE))
      const flashReason = dead ? 'Hero is down' : ended ? 'The match is over' : flashLeft ? `Ready in ${flashLeft}s` : null
      flashLabel.textContent = flashLeft && !dead ? `${flashLeft}s` : 'Flash'
      flashButton.setAttribute('aria-disabled', String(Boolean(flashReason)))
      flashButton.classList.toggle('cooling', flashLeft > 0)
      flashButton.title = flashReason ? `Flash · ${flashReason}` : 'Flash (D): blink a short way toward the cursor'
      recallBar.hidden = !recalling
      if (recalling && hero.recallUntil !== undefined) {
        const remaining = Math.max(0, hero.recallUntil - tick)
        const progress = Math.max(0, Math.min(1, 1 - remaining / HERO_RECALL_TICKS))
        recallFill.style.width = `${progress * 100}%`
        recallText.textContent = `Recalling ${(remaining / TICK_RATE).toFixed(1)}s`
      }
      const statuses = activeHeroStatuses(hero, tick)
      const statusKey = statuses.map(status => status.key).join(',')
      if (statusKey !== lastStatusKey) {
        lastStatusKey = statusKey
        statusRow.hidden = statuses.length === 0
        statusRow.replaceChildren(...statuses.map(status => {
          const chip = document.createElement('span')
          chip.className = `hero-status status-${status.key}`
          chip.textContent = status.label
          return chip
        }))
      }
      for (const skill of SKILLS) {
        const spec = HERO[hero.kind].skills[skill]
        const locked = !heroSkillUnlocked(hero, skill)
        const remaining = Math.max(0, Math.ceil((hero.cooldowns[skill] - tick) / TICK_RATE))
        const fraction = locked ? 0 : cooldownFraction(hero.cooldowns[skill], tick, skillCooldown(hero, skill))
        timers[skill].textContent = locked ? `Lv ${HERO_ULT_UNLOCK_LEVEL}` : remaining ? `${remaining}s` : ''
        buttons[skill].classList.toggle('locked', locked)
        buttons[skill].classList.toggle('cooling', fraction > 0)
        const ready = !locked && fraction === 0 && !dead && !ended
        // A skill coming off cooldown flashes once, the way a ready ability should catch the eye.
        if (ready && buttons[skill].classList.contains('cooling-was')) {
          buttons[skill].classList.remove('flash')
          void buttons[skill].offsetWidth
          buttons[skill].classList.add('flash')
        }
        buttons[skill].classList.toggle('cooling-was', fraction > 0)
        buttons[skill].classList.toggle('ready', ready)
        buttons[skill].style.setProperty('--cd', fraction.toFixed(4))
        const reason = dead ? 'Hero is down' : ended ? 'The match is over' : locked ? `Unlocks at level ${HERO_ULT_UNLOCK_LEVEL}` : remaining > 0 ? `Ready in ${remaining}s` : null
        buttons[skill].setAttribute('aria-disabled', String(Boolean(reason)))
        buttons[skill].dataset.reason = reason ?? ''
        buttons[skill].title = reason ? `${buttons[skill].dataset.baseTitle ?? ''} · ${reason}` : buttons[skill].dataset.baseTitle ?? ''
        buttons[skill].setAttribute('aria-pressed', String(armed === skill))
      }
      const points = ended ? 0 : hero.points ?? 0
      const autoIn = points > 0 ? Math.max(0, Math.ceil(((hero.pointSince ?? tick) + SKILL_POINT_AUTO_TICKS - tick) / TICK_RATE)) : 0
      const rankKey = `${points}|${autoIn}|${SKILLS.map(skill => skillRank(hero, skill)).join('')}`
      if (rankKey !== lastRankKey) {
        lastRankKey = rankKey
        root.classList.toggle('has-points', points > 0)
        rankAuto.hidden = points <= 0
        rankAuto.textContent = `${points > 1 ? `${points} points` : 'Skill point'} · auto in ${autoIn}s`
        rankAuto.classList.toggle('soon', autoIn <= 5)
        SKILLS.forEach(skill => pips[skill].forEach((pip, at) => pip.classList.toggle('on', at < skillRank(hero, skill))))
        rankButtons.forEach((button, index) => {
          const rank = skillRank(hero, index as 0 | 1 | 2)
          button.hidden = points <= 0 || rank >= SKILL_MAX_RANK
          button.title = `Rank up ${HERO[hero.kind].skills[index as 0 | 1 | 2].name} to ${rank + 1} (Shift+${KEYS[index]}) · ${points} point${points === 1 ? '' : 's'} left`
        })
      }
      const shopOpen = shop.open && !ended
      root.classList.toggle('shop-open', shopOpen)
      const gearKey = `${shopOpen}|${Math.floor(shop.gold)}|${HERO_GEAR.map(gear => gearRank(hero, gear)).join('')}`
      if (gearKey !== lastGearKey) {
        lastGearKey = gearKey
        HERO_GEAR.forEach((gear, index) => {
          const button = gearButtons[index]
          const rank = gearRank(hero, gear)
          const cost = heroGearCost(hero, gear)
          const spec = HERO_GEAR_SPEC[gear]
          const reason = cost === undefined ? 'Fully upgraded' : !shopOpen ? 'Buy at your gate, or while your hero is down' : shop.gold < cost ? `Need ${cost} gold` : null
          button.classList.toggle('maxed', cost === undefined)
          button.classList.toggle('can-buy', reason === null)
          button.querySelectorAll('.gear-pips b').forEach((pip, at) => pip.classList.toggle('on', at < rank))
          button.querySelector('small')!.textContent = cost === undefined ? 'Max' : `${cost}g`
          button.setAttribute('aria-disabled', String(reason !== null))
          button.dataset.reason = reason ?? ''
          button.setAttribute('aria-label', `${spec.name}, rank ${rank} of ${HERO_GEAR_MAX_RANK}${rank ? ` (${gearSummary(gear, rank)})` : ''}. ${cost === undefined ? '' : `Next rank ${cost} gold: ${gearSummary(gear, rank + 1)}. `}${reason ?? 'Click to buy.'}`)
          button.title = button.getAttribute('aria-label')!
        })
      }
    },
  }
}
