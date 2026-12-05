import { TICK_RATE } from '../game/catalog.js'
import { HERO, HERO_RECALL_TICKS } from '../game/heroes.js'
import type { HeroView } from '../game/protocol.js'
import type { HeroSkill } from '../game/types.js'

const KEYS = ['Q', 'W', 'E', 'R'] as const
const SKILLS = [0, 1, 2, 3] as const

export function createHeroHud(root: HTMLElement, select: (skill: HeroSkill) => void, recall: () => void) {
  root.innerHTML = `<div class="hero-vitals"><strong></strong><span></span><button type="button" class="hero-recall" title="Channel for 4s to return to your gate (B)" aria-label="Recall to gate (B)"><kbd>B</kbd> Recall</button><div class="hero-health"><i></i></div><div class="hero-recall-bar" hidden><i></i><span></span></div></div>
    <div class="hero-skills">${KEYS.map(key => `<button type="button"><kbd>${key}</kbd><span></span><small></small></button>`).join('')}</div>`
  const name = root.querySelector<HTMLElement>('.hero-vitals strong')!
  const hp = root.querySelector<HTMLElement>('.hero-vitals > span')!
  const health = root.querySelector<HTMLElement>('.hero-health i')!
  const recallButton = root.querySelector<HTMLButtonElement>('.hero-recall')!
  const recallBar = root.querySelector<HTMLElement>('.hero-recall-bar')!
  const recallFill = recallBar.querySelector<HTMLElement>('i')!
  const recallText = recallBar.querySelector<HTMLElement>('span')!
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.hero-skills button'))
  const labels = buttons.map(button => button.querySelector('span')!)
  const timers = buttons.map(button => button.querySelector('small')!)
  let lastKind: HeroView['kind'] | null = null
  for (const skill of SKILLS) buttons[skill].addEventListener('click', () => select(skill))
  recallButton.addEventListener('click', recall)

  return {
    update(hero: HeroView | null, tick: number, armed: HeroSkill | null, ended: boolean) {
      root.hidden = !hero
      if (!hero) return
      if (hero.kind !== lastKind) {
        lastKind = hero.kind
        name.textContent = HERO[hero.kind].name
        for (const skill of SKILLS) {
          const details = HERO[hero.kind].skills[skill]
          labels[skill].textContent = details.name
          buttons[skill].title = details.description
          buttons[skill].setAttribute('aria-label', `${details.name} (${KEYS[skill]}). ${details.description}`)
        }
      }
      const dead = hero.hp <= 0
      hp.textContent = dead ? `Respawn ${Math.max(0, Math.ceil((hero.respawnAt - tick) / TICK_RATE))}s` : `${Math.ceil(hero.hp)} / ${hero.maxHp}`
      health.style.width = `${Math.max(0, hero.hp / hero.maxHp * 100)}%`
      const recalling = !dead && hero.recallUntil !== undefined && hero.recallUntil > tick
      recallButton.disabled = dead || ended
      recallButton.setAttribute('aria-pressed', String(recalling))
      recallBar.hidden = !recalling
      if (recalling && hero.recallUntil !== undefined) {
        const remaining = Math.max(0, hero.recallUntil - tick)
        const progress = Math.max(0, Math.min(1, 1 - remaining / HERO_RECALL_TICKS))
        recallFill.style.width = `${progress * 100}%`
        recallText.textContent = `Recalling ${(remaining / TICK_RATE).toFixed(1)}s`
      }
      for (const skill of SKILLS) {
        const remaining = Math.max(0, Math.ceil((hero.cooldowns[skill] - tick) / TICK_RATE))
        timers[skill].textContent = remaining ? `${remaining}s` : ''
        buttons[skill].disabled = dead || ended || remaining > 0
        buttons[skill].setAttribute('aria-pressed', String(armed === skill))
      }
    },
  }
}
