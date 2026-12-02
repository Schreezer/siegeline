import { TICK_RATE } from '../game/catalog.js'
import { HERO } from '../game/heroes.js'
import type { Hero, HeroSkill } from '../game/types.js'

const KEYS = ['Q', 'W', 'E', 'R'] as const
const SKILLS = [0, 1, 2, 3] as const

export function createHeroHud(root: HTMLElement, select: (skill: HeroSkill) => void) {
  root.innerHTML = `<div class="hero-vitals"><strong></strong><span></span><div class="hero-health"><i></i></div></div>
    <div class="hero-skills">${KEYS.map(key => `<button type="button"><kbd>${key}</kbd><span></span><small></small></button>`).join('')}</div>`
  const name = root.querySelector<HTMLElement>('.hero-vitals strong')!
  const hp = root.querySelector<HTMLElement>('.hero-vitals span')!
  const health = root.querySelector<HTMLElement>('.hero-health i')!
  const buttons = Array.from(root.querySelectorAll('button'))
  const labels = buttons.map(button => button.querySelector('span')!)
  const timers = buttons.map(button => button.querySelector('small')!)
  let lastKind: Hero['kind'] | null = null
  for (const skill of SKILLS) buttons[skill].addEventListener('click', () => select(skill))

  return {
    update(hero: Hero | null, tick: number, armed: HeroSkill | null, ended: boolean) {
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
      for (const skill of SKILLS) {
        const remaining = Math.max(0, Math.ceil((hero.cooldowns[skill] - tick) / TICK_RATE))
        timers[skill].textContent = remaining ? `${remaining}s` : ''
        buttons[skill].disabled = dead || ended || remaining > 0
        buttons[skill].setAttribute('aria-pressed', String(armed === skill))
      }
    },
  }
}
