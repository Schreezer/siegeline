import './console.css'

import {
  ABILITIES,
  ABILITY,
  DOCTRINE,
  DOCTRINES,
  SLOTS,
  TICK_RATE,
  TURRET,
  TURRET_KINDS,
  TURRET_NAMES,
  UNIT,
  UNIT_KINDS,
  UPGRADES,
  incomeAfterUpkeep,
  compositionCost,
  compositionSlots,
  isEndgame,
  isRamReady,
  rebuildCost,
  rebuildTicks,
  swapCost,
  turretSafe,
  turretUpgradeCost,
  unitCost,
  upgradeCost,
  waveSlots,
} from '../game/catalog.js'
import { heldWaveCount } from '../game/sim.js'
import { suggestWave, waveLabel } from './suggested-wave.js'
import { goldNudge } from './treasury.js'
import { abilityIcon, unitIcon } from './army-icons.js'
import { replyText, stampReply, type ReplyStamp } from './general-reply.js'
import { createVoiceInput, type VoiceRecognitionFactory } from './voice.js'
import type { MatchView } from '../game/protocol.js'
import type {
  Ability,
  Command,
  Composition,
  Doctrine,
  Personality,
  Purchase,
  StandingOrders,
  Tier,
  Turret,
  TurretKind,
  TurretSlot,
  UnitKind,
  Upgrade,
} from '../game/types.js'

export interface ConsoleActions {
  send: (command: Command) => void
  ask: (text: string, personality: Personality) => boolean
  aim: (ability: Ability) => void
  scout: () => void
  /** Closes the landscape phone drawer (the close buttons in its headers). */
  closeDrawer?: () => void
  /** Shows the reason a denied control refused. */
  notify?: (message: string) => void
  voiceRecognition: VoiceRecognitionFactory
  voiceSupported: () => boolean
}

export interface ConsoleHandle {
  /** Slot meter and gold nudge, always visible on phones; the host places it beside the treasury. */
  glance: HTMLElement
  /** Fills the draft with the suggested wave, as the Army panel button does. */
  suggest: () => void
  update: (view: MatchView, ai: { enabled: boolean; message: string; busy: boolean }, aim: Ability | null) => void
  resetVoice: (clearDraft?: boolean) => void
}

type Tab = 'army' | 'keep' | 'defenses'
type Nullable<T> = T | null

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'army', label: 'Army' },
  { id: 'keep', label: 'Keep' },
  { id: 'defenses', label: 'Defenses' },
]
const PERSONALITIES: readonly Personality[] = ['cautious', 'aggressive', 'economist']
const ROMAN: readonly string[] = ['0', 'I', 'II', 'III']
const EDITABLE = 'input, textarea, select, [contenteditable="true"]'

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

function query<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector)
  if (!found) throw new Error(`Console markup is missing ${selector}`)
  return found
}

function seconds(ticks: number) {
  return Math.max(0, Math.ceil(ticks / TICK_RATE))
}

function normalizeComposition(composition: Composition): Composition {
  const normalized: Composition = {}
  for (const kind of UNIT_KINDS) {
    const count = composition[kind] ?? 0
    if (count > 0) normalized[kind] = count
  }
  return normalized
}

function sameComposition(left: Composition, right: Composition) {
  return UNIT_KINDS.every(kind => (left[kind] ?? 0) === (right[kind] ?? 0))
}

function compositionLabel(composition: Composition) {
  return UNIT_KINDS
    .filter(kind => (composition[kind] ?? 0) > 0)
    .map(kind => `${composition[kind]} ${UNIT[kind].name}`)
    .join(' · ') || 'empty wave'
}

function purchaseLabel(purchase: Purchase) {
  if (purchase.kind === 'upgrade') return purchase.upgrade
  if (purchase.kind === 'doctrine') return DOCTRINE[purchase.doctrine].name
  if (purchase.kind === 'swap') return `${TURRET_NAMES[purchase.slot]} → ${TURRET[purchase.turret].name}`
  return `${purchase.kind === 'rebuild' ? 'rebuild' : 'upgrade'} ${TURRET_NAMES[purchase.slot]}`
}

function ordersLabel(orders: StandingOrders | null | undefined) {
  if (!orders || !Object.keys(orders).length) return '—'
  const parts: string[] = []
  if (orders.composition) parts.push(compositionLabel(orders.composition))
  if (orders.posture) parts.push(orders.posture)
  if (orders.releaseAt) parts.push(`release at ${orders.releaseAt}`)
  if (orders.buyQueue?.length) parts.push(`queue ${orders.buyQueue.map(purchaseLabel).join(' → ')}`)
  if (orders.conditions?.length) {
    parts.push(...orders.conditions.map(rule => `if ${rule.atLeast}+ ${UNIT[rule.unit].name}: ${compositionLabel(rule.composition)}`))
  }
  if (orders.rebuild?.length) parts.push(`rebuild ${orders.rebuild.map(slot => TURRET_NAMES[slot]).join(', ')}`)
  return parts.join(' · ') || '—'
}

function isEditable(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest(EDITABLE))
}

export function createConsole(root: HTMLElement, actions: ConsoleActions): ConsoleHandle {
  root.classList.add('slc-host')

  const shell = node('section', 'slc')
  shell.setAttribute('aria-label', 'Order console')
  shell.innerHTML = `
    <div class="slc-commandbar">
      <div class="slc-posture" role="group" aria-label="Posture">
        <button type="button" data-posture="march" title="Future waves march (H)">March</button>
        <button type="button" data-posture="hold" title="Future waves hold at midfield (H)">Hold</button>
      </div>
      <button type="button" class="slc-release" data-ref="release" title="Release held formations (R)">Release</button>
      <div class="slc-abilities" data-ref="abilities" aria-label="Abilities"></div>
      <div class="slc-aim" data-ref="aimStatus" aria-live="polite"></div>
    </div>
    <div class="slc-sheet">
    <div class="slc-top">
      <div class="slc-tabs" role="tablist" aria-label="Console sections">
        ${TABS.map((tab, index) => `<button type="button" class="slc-tab" role="tab" id="slc-tab-${tab.id}" aria-controls="slc-panel-${tab.id}" aria-selected="${index === 0}" data-tab="${tab.id}">${tab.label}</button>`).join('')}
      </div>
      <div class="slc-meta" aria-label="Match resources">
        <span class="slc-metric"><span>Gold</span><strong data-ref="gold">—</strong></span>
        <span class="slc-metric"><span>Wave</span><strong data-ref="wave">—</strong></span>
        <span class="slc-metric"><span>Income</span><strong data-ref="income">—</strong></span>
        <span class="slc-metric"><span>Slots</span><strong data-ref="slots">—</strong></span>
        <span class="slc-metric"><span>Cost</span><strong data-ref="cost">—</strong></span>
      </div>
      <button type="button" class="slc-scout" data-ref="scout" title="Scout enemy formations (S)">Scout</button>
      <button type="button" class="slc-close" data-ref="closeArmy" aria-label="Close army panel">×</button>
    </div>
    <div class="slc-body">
      <div class="slc-panels">
        <section class="slc-panel slc-panel-army" role="tabpanel" id="slc-panel-army" aria-labelledby="slc-tab-army" data-panel="army">
          <div class="slc-armyhead">
            <div class="slc-slotmeter" aria-hidden="true"><span data-ref="slotFill"></span></div>
            <div class="slc-army-numbers"><span data-ref="slotText">—</span><span data-ref="costText">—</span></div>
          </div>
          <p class="slc-nudge" data-ref="nudge" role="status" hidden></p>
          <div class="slc-composition" data-ref="compositionStrip" aria-label="Wave composition"></div>
          <div class="slc-suggestrow">
            <span class="slc-nextwave" data-ref="nextWave">Next wave in —</span>
            <button type="button" class="slc-suggest" data-ref="suggest" title="Fill the draft with a composition that fits this Keep tier and gold income">Suggested wave</button>
          </div>
          <div class="slc-unitgrid" data-ref="unitGrid"></div>
        </section>
        <section class="slc-panel slc-panel-keep" role="tabpanel" id="slc-panel-keep" aria-labelledby="slc-tab-keep" data-panel="keep" hidden>
          <div class="slc-keepgrid">
            <section class="slc-group"><h3>Economy</h3><div class="slc-cardgrid" data-ref="economyGrid"></div></section>
            <section class="slc-group"><h3>Tech</h3><div class="slc-cardgrid" data-ref="techGrid"></div></section>
            <section class="slc-group slc-doctrines"><h3>Doctrine</h3><div class="slc-cardgrid" data-ref="doctrineGrid"></div></section>
          </div>
        </section>
        <section class="slc-panel slc-panel-defenses" role="tabpanel" id="slc-panel-defenses" aria-labelledby="slc-tab-defenses" data-panel="defenses" hidden>
          <div class="slc-turretgrid" data-ref="turretGrid"></div>
        </section>
      </div>
      <aside class="slc-ai" aria-label="AI general">
        <div class="slc-aihead"><h2>General</h2><span data-ref="aiState">—</span><button type="button" class="slc-close" data-ref="closeGeneral" aria-label="Close general panel">×</button></div>
        <div class="slc-readback" data-ref="readback" aria-live="polite">—</div>
        <form class="slc-aiform" data-ref="aiForm">
          <select data-ref="personality" aria-label="General personality">
            ${PERSONALITIES.map(personality => `<option value="${personality}">${personality}</option>`).join('')}
          </select>
          <textarea data-ref="orderText" rows="2" maxlength="420" placeholder="Order the general" aria-label="Order the general"></textarea>
          <div class="slc-aiactions">
            <button type="button" class="slc-mic" data-ref="voice" aria-pressed="false" aria-label="Hold to dictate an order" title="Hold to dictate an order (V)">
              <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.25" y="1.75" width="5.5" height="8.5" rx="2.75"></rect><path d="M3.25 7a4.75 4.75 0 0 0 9.5 0M8 11.75v2M5.75 13.75h4.5"></path></svg>
              <span data-ref="voiceLabel">Mic</span>
            </button>
            <button type="button" class="slc-undo" data-ref="undo" title="Undo the last standing order">Undo</button>
            <button type="submit" class="slc-send" data-ref="sendOrder">Send</button>
          </div>
          <div class="slc-voicestatus" data-ref="voiceStatus" aria-live="polite">Voice input idle</div>
        </form>
        <div class="slc-orderlines">
          <span title="Active standing orders"><em>Standing</em><b data-ref="standingOrders">—</b></span>
          <span title="Queued for the next wave"><em>Queued</em><b data-ref="pendingOrders">—</b></span>
        </div>
      </aside>
    </div>
    </div>
    <div class="slc-glance" data-ref="glance" aria-label="Wave slots">
      <span class="slc-glancebar" aria-hidden="true"><span data-ref="glanceFill"></span></span>
      <span class="slc-glancetext" data-ref="glanceText">—</span>
      <p class="slc-glancenudge" data-ref="glanceNudge" role="status" hidden></p>
    </div>
    <div class="slc-status" data-ref="status" role="status" aria-live="polite"></div>
  `
  root.append(shell)

  const refs = {
    gold: query<HTMLElement>(shell, '[data-ref="gold"]'),
    wave: query<HTMLElement>(shell, '[data-ref="wave"]'),
    income: query<HTMLElement>(shell, '[data-ref="income"]'),
    slots: query<HTMLElement>(shell, '[data-ref="slots"]'),
    cost: query<HTMLElement>(shell, '[data-ref="cost"]'),
    scout: query<HTMLButtonElement>(shell, '[data-ref="scout"]'),
    slotFill: query<HTMLElement>(shell, '[data-ref="slotFill"]'),
    slotText: query<HTMLElement>(shell, '[data-ref="slotText"]'),
    nudge: query<HTMLElement>(shell, '[data-ref="nudge"]'),
    costText: query<HTMLElement>(shell, '[data-ref="costText"]'),
    compositionStrip: query<HTMLElement>(shell, '[data-ref="compositionStrip"]'),
    nextWave: query<HTMLElement>(shell, '[data-ref="nextWave"]'),
    suggest: query<HTMLButtonElement>(shell, '[data-ref="suggest"]'),
    unitGrid: query<HTMLElement>(shell, '[data-ref="unitGrid"]'),
    economyGrid: query<HTMLElement>(shell, '[data-ref="economyGrid"]'),
    techGrid: query<HTMLElement>(shell, '[data-ref="techGrid"]'),
    doctrineGrid: query<HTMLElement>(shell, '[data-ref="doctrineGrid"]'),
    turretGrid: query<HTMLElement>(shell, '[data-ref="turretGrid"]'),
    aiState: query<HTMLElement>(shell, '[data-ref="aiState"]'),
    readback: query<HTMLElement>(shell, '[data-ref="readback"]'),
    aiForm: query<HTMLFormElement>(shell, '[data-ref="aiForm"]'),
    personality: query<HTMLSelectElement>(shell, '[data-ref="personality"]'),
    orderText: query<HTMLTextAreaElement>(shell, '[data-ref="orderText"]'),
    voice: query<HTMLButtonElement>(shell, '[data-ref="voice"]'),
    voiceLabel: query<HTMLElement>(shell, '[data-ref="voiceLabel"]'),
    voiceStatus: query<HTMLElement>(shell, '[data-ref="voiceStatus"]'),
    undo: query<HTMLButtonElement>(shell, '[data-ref="undo"]'),
    sendOrder: query<HTMLButtonElement>(shell, '[data-ref="sendOrder"]'),
    standingOrders: query<HTMLElement>(shell, '[data-ref="standingOrders"]'),
    pendingOrders: query<HTMLElement>(shell, '[data-ref="pendingOrders"]'),
    glance: query<HTMLElement>(shell, '[data-ref="glance"]'),
    glanceFill: query<HTMLElement>(shell, '[data-ref="glanceFill"]'),
    glanceText: query<HTMLElement>(shell, '[data-ref="glanceText"]'),
    glanceNudge: query<HTMLElement>(shell, '[data-ref="glanceNudge"]'),
    closeArmy: query<HTMLButtonElement>(shell, '[data-ref="closeArmy"]'),
    closeGeneral: query<HTMLButtonElement>(shell, '[data-ref="closeGeneral"]'),
    release: query<HTMLButtonElement>(shell, '[data-ref="release"]'),
    abilities: query<HTMLElement>(shell, '[data-ref="abilities"]'),
    aimStatus: query<HTMLElement>(shell, '[data-ref="aimStatus"]'),
    status: query<HTMLElement>(shell, '[data-ref="status"]'),
  }

  let view: Nullable<MatchView> = null
  let ai = { enabled: false, message: '', busy: false }
  let replyStamp: ReplyStamp | null = null
  let activeAim: Ability | null = null
  let activeTab: Tab = 'army'
  let compositionEcho: { composition: Composition; expires: number } | null = null
  let postureEcho: { posture: 'march' | 'hold'; expires: number } | null = null
  let statusTimer = 0
  const pendingPurchases = new Map<string, number>()

  const voiceInput = createVoiceInput({
    button: refs.voice,
    field: refs.orderText,
    label: refs.voiceLabel,
    status: refs.voiceStatus,
    feedback(message) { if (!root.hidden && !document.querySelector('dialog[open]')) flash(message) },
    createRecognition: actions.voiceRecognition,
    isSupported: actions.voiceSupported,
    canStart() {
      if (root.hidden || document.querySelector('dialog[open]')) return 'Return to the battlefield to record'
      if (!ai.enabled) return 'General offline'
      if (view && view.winner !== null) return 'The match is over'
      return null
    },
    language: () => document.documentElement.lang || navigator.language || 'en-US',
  })

  function flash(message: string) {
    refs.status.textContent = message
    shell.classList.add('has-status')
    window.clearTimeout(statusTimer)
    statusTimer = window.setTimeout(() => {
      refs.status.textContent = ''
      shell.classList.remove('has-status')
    }, 1800)
  }

  function deny(element: HTMLElement, reason: string) {
    element.classList.remove('slc-shake')
    void element.offsetWidth
    element.classList.add('slc-shake')
    if (actions.notify) actions.notify(reason)
    else flash(reason)
  }

  function setActionable(element: HTMLButtonElement, reason: string | null) {
    if (element.dataset.baseTitle === undefined) element.dataset.baseTitle = element.title
    const infeasible = Boolean(reason)
    element.setAttribute('aria-disabled', String(infeasible))
    element.classList.toggle('is-denied', infeasible)
    element.dataset.reason = reason ?? ''
    element.title = reason ? `${element.dataset.baseTitle}${element.dataset.baseTitle ? ' · ' : ''}${reason}` : element.dataset.baseTitle
  }

  function purchasePending(key: string) {
    const expiry = pendingPurchases.get(key)
    if (!expiry) return false
    if (expiry > performance.now()) return true
    pendingPurchases.delete(key)
    return false
  }

  function markPurchase(key: string) {
    pendingPurchases.set(key, performance.now() + 900)
  }

  function send(command: Command) {
    if (!view) {
      flash('Waiting for match state')
      return false
    }
    if (view.winner !== null) {
      flash('The match is over')
      return false
    }
    actions.send(command)
    return true
  }

  function heldWaves(arrived = false) {
    return view ? heldWaveCount(view, view.side, arrived) : 0
  }

  function currentComposition() {
    if (!view) return compositionEcho?.composition ?? {}
    if (compositionEcho) {
      if (sameComposition(view.own.composition, compositionEcho.composition) || compositionEcho.expires < performance.now()) compositionEcho = null
      else return compositionEcho.composition
    }
    return view.own.composition
  }

  function currentPosture() {
    if (!view) return postureEcho?.posture ?? 'march'
    if (postureEcho) {
      if (view.own.posture === postureEcho.posture || postureEcho.expires < performance.now()) postureEcho = null
      else return postureEcho.posture
    }
    return view.own.posture
  }

  function compositionBlocker(kind: UnitKind, composition: Composition): string | null {
    if (!view) return 'Waiting for match state'
    const count = composition[kind] ?? 0
    if (kind === 'ram' && count >= 1) return 'Ram limit 1'
    if (kind !== 'ram' && count >= 12) return 'Unit limit 12'
    if (UNIT[kind].tier > view.own.keep) return `Requires Keep ${ROMAN[UNIT[kind].tier]}`
    if (compositionSlots(composition) + UNIT[kind].slots > waveSlots(view.own.keep)) return 'Wave full'
    return null
  }

  function setComposition(next: Composition) {
    const composition = normalizeComposition(next)
    compositionEcho = { composition, expires: performance.now() + 1500 }
    if (send({ type: 'composition', composition })) render()
    else compositionEcho = null
  }

  function adjustUnit(kind: UnitKind, delta: number, source: HTMLElement) {
    if (!view) {
      deny(source, 'Waiting for match state')
      return
    }
    const composition = { ...currentComposition() }
    const count = composition[kind] ?? 0
    if (delta > 0) {
      const reason = compositionBlocker(kind, composition)
      if (reason) {
        deny(source, reason)
        return
      }
    } else if (count <= 0) {
      deny(source, `No ${UNIT[kind].name} in wave`)
      return
    }
    const next = Math.max(0, count + delta)
    if (next) composition[kind] = next
    else delete composition[kind]
    setComposition(composition)
  }

  function releaseBlocker(): string | null {
    if (!view) return 'Waiting for match state'
    return heldWaves() ? null : 'No formations are holding'
  }

  function abilityBlocker(kind: Ability): string | null {
    if (!view) return 'Waiting for match state'
    const cooldown = view.own.cooldowns[kind] - view.tick
    if (cooldown > 0) return `${ABILITY[kind].name} ready in ${seconds(cooldown)}s`
    if (kind === 'rally' && !view.units.some(unit => unit.side === view!.side)) return 'No formation deployed'
    if (kind === 'recall' && !heldWaves()) return 'No formations are holding'
    if (kind === 'repair' && !view.turrets[view.side].some(turret => turret.hp > 0 && turret.hp < turret.maxHp)) return 'No damaged turret'
    return null
  }

  function useAbility(kind: Ability, source: HTMLButtonElement) {
    const reason = abilityBlocker(kind)
    if (reason) {
      deny(source, reason)
      return
    }
    if (!view || view.winner !== null) {
      deny(source, 'The match is over')
      return
    }
    if (kind === 'bombard' || kind === 'repair') actions.aim(kind)
    else send({ type: 'ability', ability: kind })
  }

  function upgradeBlocker(kind: Upgrade): string | null {
    if (!view) return 'Waiting for match state'
    if (purchasePending(`upgrade:${kind}`)) return 'Sent'
    const player = view.own
    const cost = upgradeCost(player, kind)
    if (cost === undefined) return 'Max level'
    if (kind !== 'keep' && kind !== 'mine' && player[kind] >= player.keep) return 'Capped by Keep'
    if (player.gold < cost) return `Not enough gold (need ${cost})`
    return null
  }

  function doctrineBlocker(kind: Doctrine): string | null {
    if (!view) return 'Waiting for match state'
    if (purchasePending(`doctrine:${kind}`)) return 'Sent'
    const cost = DOCTRINE[kind].cost
    if (view.own.doctrine === kind) return 'Active'
    if (view.own.keep < 2) return 'Requires Keep II'
    if (view.own.doctrine) return 'Doctrine chosen'
    if (view.own.gold < cost) return `Not enough gold (need ${cost})`
    return null
  }

  function rebuildBlocker(turret: Turret): string | null {
    if (!view) return 'Waiting for match state'
    if (purchasePending(`rebuild:${turret.slot}`)) return 'Sent'
    if (isEndgame(view.phase)) return 'Unavailable after overtime begins'
    if (turret.destroyedAt === null) return 'Turret intact'
    const remaining = rebuildTicks(view.own.doctrine) - (view.tick - turret.destroyedAt)
    if (remaining > 0) return `${seconds(remaining)}s cooldown`
    if (!turretSafe(view.units, view.side, turret.slot, turret.kind, turret.tier, view.heroes?.[view.side === 0 ? 1 : 0])) return 'Enemy in range'
    const cost = rebuildCost(turret.kind, turret.tier)
    if (view.own.gold < cost) return `Not enough gold (need ${cost})`
    return null
  }

  function turretUpgradeBlocker(turret: Turret): string | null {
    if (!view) return 'Waiting for match state'
    if (purchasePending(`turret-upgrade:${turret.slot}`)) return 'Sent'
    if (turret.hp <= 0 || turret.destroyedAt !== null || turret.swap) return 'Turret unavailable'
    if (turret.tier >= view.own.keep) return 'Capped by Keep'
    const cost = turretUpgradeCost(turret.kind, turret.tier)
    if (view.own.gold < cost) return `Not enough gold (need ${cost})`
    return null
  }

  function swapBlocker(turret: Turret, kind: TurretKind): string | null {
    if (!view) return 'Waiting for match state'
    if (purchasePending(`swap:${turret.slot}:${kind}`)) return 'Sent'
    if (turret.kind === kind) return 'Current type'
    if (turret.hp <= 0 || turret.destroyedAt !== null || turret.swap) return 'Turret unavailable'
    const cost = swapCost(kind)
    if (view.own.gold < cost) return `Not enough gold (need ${cost})`
    return null
  }

  function buy(purchase: Purchase, source: HTMLButtonElement, key: string) {
    if (!view) {
      deny(source, 'Waiting for match state')
      return
    }
    let reason: string | null = null
    if (purchase.kind === 'upgrade') reason = upgradeBlocker(purchase.upgrade)
    else if (purchase.kind === 'doctrine') reason = doctrineBlocker(purchase.doctrine)
    else {
      const turret = view.turrets[view.side][purchase.slot]
      reason = purchase.kind === 'rebuild' ? rebuildBlocker(turret) : purchase.kind === 'turret-upgrade' ? turretUpgradeBlocker(turret) : swapBlocker(turret, purchase.turret)
    }
    if (reason) {
      deny(source, reason)
      return
    }
    if (send({ type: 'purchase', purchase })) {
      markPurchase(key)
      render()
    }
  }

  function activateTab(tab: Tab, focus = false) {
    activeTab = tab
    renderTabs()
    if (focus) tabButtons.get(tab)?.focus()
  }

  const tabButtons = new Map<Tab, HTMLButtonElement>()
  for (const tab of TABS) {
    const button = query<HTMLButtonElement>(shell, `[data-tab="${tab.id}"]`)
    tabButtons.set(tab.id, button)
    button.addEventListener('click', () => activateTab(tab.id))
  }
  query<HTMLElement>(shell, '.slc-tabs').addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const index = TABS.findIndex(tab => tab.id === activeTab)
    const offset = event.key === 'ArrowRight' ? 1 : -1
    const next = TABS[(index + offset + TABS.length) % TABS.length]
    activateTab(next.id, true)
  })

  interface UnitCard {
    root: HTMLElement
    add: HTMLButtonElement
    remove: HTMLButtonElement
    count: HTMLOutputElement
    cost: HTMLElement
    meta: HTMLElement
    note: HTMLElement
    chip: HTMLButtonElement
  }
  const unitCards = new Map<UnitKind, UnitCard>()
  const emptyComposition = node('span', 'slc-emptycomp', 'Empty wave')
  refs.compositionStrip.append(emptyComposition)
  UNIT_KINDS.forEach((kind, index) => {
    const card = node('article', 'slc-unit')
    card.dataset.unit = kind
    card.dataset.tip = ''
    const head = node('div', 'slc-unithead')
    const badge = node('i', 'slc-unitbadge')
    badge.innerHTML = unitIcon(kind)
    const hotkey = node('kbd', 'slc-unitkey', String(index + 1))
    badge.append(hotkey)
    const identity = node('div', 'slc-unitidentity')
    const name = node('strong', '', UNIT[kind].name)
    const role = node('span', '', UNIT[kind].role)
    identity.append(name, role)
    const cost = node('span', 'slc-unitcost')
    head.append(badge, identity, cost)
    const meta = node('div', 'slc-unitmeta')
    const controls = node('div', 'slc-unitcontrols')
    const remove = node('button', 'slc-step', '−')
    remove.type = 'button'
    remove.title = `Remove ${UNIT[kind].name} (Shift+${index + 1})`
    remove.setAttribute('aria-label', `Remove ${UNIT[kind].name}`)
    const count = node('output', 'slc-count', '0')
    count.setAttribute('aria-label', `${UNIT[kind].name} count`)
    const add = node('button', 'slc-step slc-add', '+')
    add.type = 'button'
    add.title = `Add ${UNIT[kind].name} (${index + 1})`
    add.setAttribute('aria-label', `Add ${UNIT[kind].name}`)
    controls.append(remove, count, add)
    const note = node('div', 'slc-unitnote')
    card.append(head, meta, controls, note)
    refs.unitGrid.append(card)
    const chip = node('button', 'slc-chip')
    chip.type = 'button'
    chip.hidden = true
    chip.title = `Remove one ${UNIT[kind].name}`
    refs.compositionStrip.append(chip)
    add.addEventListener('click', () => adjustUnit(kind, 1, add))
    remove.addEventListener('click', () => adjustUnit(kind, -1, remove))
    chip.addEventListener('click', () => adjustUnit(kind, -1, chip))
    unitCards.set(kind, { root: card, add, remove, count, cost, meta, note, chip })
  })

  interface UpgradeCard {
    button: HTMLButtonElement
    level: HTMLElement
    cost: HTMLElement
    pips: HTMLElement[]
    note: HTMLElement
  }
  const upgradeCards = new Map<Upgrade, UpgradeCard>()
  const upgradeNotes: Record<Upgrade, string> = {
    keep: '+3 wave slots · raises caps',
    mine: '+gold income',
    weapons: '+unit damage',
    armor: '+unit health',
  }
  for (const kind of UPGRADES) {
    const button = node('button', 'slc-upgrade')
    button.type = 'button'
    const top = node('span', 'slc-cardtop')
    const name = node('strong', '', kind === 'keep' ? 'Keep' : kind === 'mine' ? 'Mine' : kind === 'weapons' ? 'Weapons' : 'Armor')
    const cost = node('span', 'slc-cardcost')
    top.append(name, cost)
    const level = node('span', 'slc-level')
    const pipRow = node('span', 'slc-pips')
    const pips = [0, 1, 2].map(() => {
      const pip = node('i')
      pipRow.append(pip)
      return pip
    })
    const note = node('span', 'slc-cardnote', upgradeNotes[kind])
    button.append(top, level, pipRow, note)
    button.addEventListener('click', () => buy({ kind: 'upgrade', upgrade: kind }, button, `upgrade:${kind}`))
    upgradeCards.set(kind, { button, level, cost, pips, note })
    ;(kind === 'keep' || kind === 'mine' ? refs.economyGrid : refs.techGrid).append(button)
  }

  interface DoctrineCard {
    button: HTMLButtonElement
    cost: HTMLElement
  }
  const doctrineCards = new Map<Doctrine, DoctrineCard>()
  for (const kind of DOCTRINES) {
    const button = node('button', 'slc-doctrine')
    button.type = 'button'
    const top = node('span', 'slc-cardtop')
    const name = node('strong', '', DOCTRINE[kind].name)
    const cost = node('span', 'slc-cardcost')
    top.append(name, cost)
    const role = node('span', 'slc-cardnote', DOCTRINE[kind].role)
    button.append(top, role)
    button.addEventListener('click', () => buy({ kind: 'doctrine', doctrine: kind }, button, `doctrine:${kind}`))
    doctrineCards.set(kind, { button, cost })
    refs.doctrineGrid.append(button)
  }

  interface TurretCard {
    root: HTMLElement
    kind: HTMLElement
    tier: HTMLElement
    hpFill: HTMLElement
    hpText: HTMLElement
    state: HTMLElement
    upgrade: HTMLButtonElement
    rebuild: HTMLButtonElement
    swaps: Map<TurretKind, HTMLButtonElement>
  }
  const turretCards = new Map<TurretSlot, TurretCard>()
  for (const slot of SLOTS) {
    const card = node('article', 'slc-turret')
    const head = node('div', 'slc-turrethead')
    const identity = node('div', 'slc-turretidentity')
    identity.append(node('span', '', TURRET_NAMES[slot]), node('strong', '', '—'))
    const tier = node('span', 'slc-tier', 'T1')
    head.append(identity, tier)
    const hp = node('div', 'slc-hp')
    const hpFill = node('span')
    hp.append(hpFill)
    const hpText = node('div', 'slc-hptext', '—')
    const state = node('div', 'slc-turretstate', '—')
    const actionsRow = node('div', 'slc-turretactions')
    const upgrade = node('button', '', 'Upgrade')
    upgrade.type = 'button'
    const rebuild = node('button', '', 'Rebuild')
    rebuild.type = 'button'
    actionsRow.append(upgrade, rebuild)
    const swapRow = node('div', 'slc-swaprow')
    swapRow.append(node('span', 'slc-swaplabel', 'Swap'))
    const swapButtons = new Map<TurretKind, HTMLButtonElement>()
    const swapGroup = node('div', 'slc-swapbuttons')
    for (const kind of TURRET_KINDS) {
      const button = node('button', '', TURRET[kind].name)
      button.type = 'button'
      button.addEventListener('click', () => buy({ kind: 'swap', slot, turret: kind }, button, `swap:${slot}:${kind}`))
      swapButtons.set(kind, button)
      swapGroup.append(button)
    }
    swapRow.append(swapGroup)
    card.append(head, hp, hpText, state, actionsRow, swapRow)
    refs.turretGrid.append(card)
    upgrade.addEventListener('click', () => buy({ kind: 'turret-upgrade', slot }, upgrade, `turret-upgrade:${slot}`))
    rebuild.addEventListener('click', () => buy({ kind: 'rebuild', slot }, rebuild, `rebuild:${slot}`))
    turretCards.set(slot, {
      root: card,
      kind: identity.querySelector('strong') as HTMLElement,
      tier,
      hpFill,
      hpText,
      state,
      upgrade,
      rebuild,
      swaps: swapButtons,
    })
  }

  interface AbilityButton {
    button: HTMLButtonElement
    cooldown: HTMLElement
  }
  const abilityButtons = new Map<Ability, AbilityButton>()
  for (const kind of ABILITIES) {
    const button = node('button', 'slc-ability')
    button.type = 'button'
    button.title = ABILITY[kind].role
    button.dataset.ability = kind
    const art = node('i', 'slc-abilityart')
    art.innerHTML = abilityIcon(kind)
    const name = node('span', 'slc-abilityname', ABILITY[kind].name)
    const cooldown = node('span', 'slc-cooldown')
    button.append(art, name, cooldown)
    button.addEventListener('click', () => useAbility(kind, button))
    abilityButtons.set(kind, { button, cooldown })
    refs.abilities.append(button)
  }

  refs.suggest.addEventListener('click', () => {
    if (!view) {
      deny(refs.suggest, 'Waiting for match state')
      return
    }
    if (view.winner !== null) {
      deny(refs.suggest, 'The match is over')
      return
    }
    const composition = suggestWave({
      keep: view.own.keep,
      doctrine: view.own.doctrine,
      phase: view.phase,
      gold: view.own.gold,
      income: incomeAfterUpkeep(view.own.mine, heldWaves(true)),
    })
    setComposition(composition)
    flash(`Suggested wave: ${waveLabel(composition)}`)
  })

  for (const close of [refs.closeArmy, refs.closeGeneral]) close.addEventListener('click', () => actions.closeDrawer?.())

  refs.release.addEventListener('click', () => {
    const reason = releaseBlocker()
    if (reason) deny(refs.release, reason)
    else send({ type: 'release' })
  })

  const postureButtons = new Map<'march' | 'hold', HTMLButtonElement>()
  for (const posture of ['march', 'hold'] as const) {
    const button = query<HTMLButtonElement>(shell, `[data-posture="${posture}"]`)
    postureButtons.set(posture, button)
    button.addEventListener('click', () => {
      if (!view) {
        deny(button, 'Waiting for match state')
        return
      }
      if (currentPosture() === posture) return
      postureEcho = { posture, expires: performance.now() + 1200 }
      if (!send({ type: 'posture', posture })) postureEcho = null
      render()
    })
  }

  refs.scout.addEventListener('click', () => {
    if (!view) {
      deny(refs.scout, 'Waiting for match state')
      return
    }
    if (ai.busy) {
      deny(refs.scout, 'General busy')
      return
    }
    actions.scout()
    flash('Scouting')
  })

  refs.undo.addEventListener('click', () => {
    if (!view) {
      deny(refs.undo, 'Waiting for match state')
      return
    }
    if (!view.own.undoOrders) {
      deny(refs.undo, 'No standing order to undo')
      return
    }
    send({ type: 'undo' })
  })

  refs.aiForm.addEventListener('submit', event => {
    event.preventDefault()
    const text = refs.orderText.value.trim()
    const reason = !ai.enabled ? 'General offline' : ai.busy ? 'General busy' : !text ? 'Write an order' : null
    if (reason) {
      deny(refs.sendOrder, reason)
      return
    }
    if (!actions.ask(text, refs.personality.value as Personality)) {
      deny(refs.sendOrder, 'Waiting for the arena server')
      return
    }
    refs.orderText.value = ''
    refs.orderText.focus()
    flash('Order sent')
  })
  for (const control of [refs.personality, refs.orderText]) {
    control.addEventListener('click', () => { if (!ai.enabled) deny(control, 'General offline') })
  }
  refs.orderText.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey) return
    event.preventDefault()
    refs.aiForm.requestSubmit()
  })

  shell.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isEditable(event.target)) return
    const digitMatch = /^Digit([1-8])$/.exec(event.code)
    const digit = digitMatch ? Number(digitMatch[1]) - 1 : -1
    if (digit >= 0) {
      const kind = UNIT_KINDS[digit]
      const card = unitCards.get(kind)
      if (!card) return
      event.preventDefault()
      adjustUnit(kind, event.shiftKey ? -1 : 1, event.shiftKey ? card.remove : card.add)
      return
    }
    const key = event.key.toLowerCase()
    if (key === 'h') {
      event.preventDefault()
      const next = currentPosture() === 'hold' ? 'march' : 'hold'
      postureButtons.get(next)?.click()
    } else if (key === 'r' && !view?.heroes) {
      event.preventDefault()
      refs.release.click()
    } else if (key === 's') {
      event.preventDefault()
      refs.scout.click()
    }
  })

  function renderTabs() {
    for (const tab of TABS) {
      const selected = tab.id === activeTab
      const button = tabButtons.get(tab.id)!
      button.setAttribute('aria-selected', String(selected))
      button.tabIndex = selected ? 0 : -1
      const panel = query<HTMLElement>(shell, `[data-panel="${tab.id}"]`)
      panel.hidden = !selected
    }
  }

  function renderMeta(composition: Composition) {
    if (!view) return
    const own = view.own
    const used = compositionSlots(composition)
    const capacity = waveSlots(own.keep)
    const cost = compositionCost(composition, own.doctrine, view.phase)
    const income = incomeAfterUpkeep(own.mine, heldWaves(true))
    refs.gold.textContent = String(Math.floor(own.gold))
    refs.wave.textContent = `${view.wave + 1} · ${seconds(view.nextWaveAt - view.tick)}s`
    refs.nextWave.textContent = `Next wave in ${seconds(view.nextWaveAt - view.tick)}s`
    refs.income.textContent = `+${Number(income.toFixed(1))}/s`
    refs.slots.textContent = `${used}/${capacity}`
    refs.cost.textContent = `${cost}g`
    refs.cost.classList.toggle('is-over', cost > own.gold)
    refs.costText.classList.toggle('is-over', cost > own.gold)
    refs.slotFill.style.width = `${Math.min(100, used / capacity * 100)}%`
    refs.slotFill.parentElement?.classList.toggle('is-empty', used < capacity)
    const forgeCost = Math.min(...(['weapons', 'armor'] as const).map(kind => own[kind] < own.keep ? upgradeCost(own, kind) ?? Infinity : Infinity))
    const nudge = goldNudge({
      gold: own.gold,
      waveCost: cost,
      usedSlots: used,
      capacity,
      unitCost: unitCost('footman', own.doctrine, view.phase),
      keepCost: upgradeCost(own, 'keep') ?? null,
      forgeCost: Number.isFinite(forgeCost) ? forgeCost : null,
    })
    const shown = view.winner === null ? nudge : null
    refs.nudge.hidden = !shown
    if (shown) refs.nudge.textContent = shown
    refs.slotText.textContent = `${used}/${capacity} slots`
    refs.costText.textContent = `${cost}g wave`
    refs.glanceFill.style.width = `${Math.min(100, used / capacity * 100)}%`
    refs.glanceText.textContent = `${used}/${capacity} slots`
    refs.glance.classList.toggle('is-over', cost > own.gold)
    refs.glanceNudge.hidden = !shown
    if (shown) refs.glanceNudge.textContent = shown
  }

  function renderArmy(composition: Composition) {
    if (!view) return
    const own = view.own
    let occupied = 0
    for (const kind of UNIT_KINDS) {
      const card = unitCards.get(kind)!
      const count = composition[kind] ?? 0
      const definition = UNIT[kind]
      const locked = definition.tier > own.keep
      const addReason = compositionBlocker(kind, composition)
      const removeReason = count ? null : `No ${definition.name} in wave`
      occupied += count
      card.count.value = String(count)
      card.count.textContent = String(count)
      card.cost.textContent = `${unitCost(kind, own.doctrine, view.phase)}g`
      card.meta.textContent = `${definition.slots} slot${definition.slots === 1 ? '' : 's'} · Keep ${ROMAN[definition.tier]}`
      card.root.classList.toggle('is-locked', locked)
      card.root.classList.toggle('is-empty', count === 0)
      const ramWaiting = kind === 'ram' && !isRamReady(own, view.nextWaveAt)
      card.root.classList.toggle('is-waiting', !locked && ramWaiting)
      card.note.textContent = locked ? `Requires Keep ${ROMAN[definition.tier]}` : ramWaiting ? 'Not eligible next wave' : addReason === 'Wave full' ? 'No free slot' : ''
      setActionable(card.add, addReason)
      setActionable(card.remove, removeReason)
      card.chip.hidden = count === 0
      card.chip.textContent = `${count} × ${definition.name}`
      card.chip.setAttribute('aria-label', `Remove one ${definition.name}; ${count} in wave`)
    }
    emptyComposition.hidden = occupied > 0
  }

  function renderKeep() {
    if (!view) return
    const own = view.own
    for (const kind of UPGRADES) {
      const card = upgradeCards.get(kind)!
      const level = kind === 'keep' ? own.keep : own[kind]
      const cost = upgradeCost(own, kind)
      const reason = upgradeBlocker(kind)
      card.level.textContent = kind === 'keep' ? `Tier ${ROMAN[level as Tier]}` : `Level ${level}`
      card.cost.textContent = cost === undefined ? 'Max' : `${cost}g`
      card.pips.forEach((pip, index) => pip.classList.toggle('is-filled', index < level))
      card.button.classList.toggle('is-maxed', cost === undefined)
      card.button.classList.toggle('is-unaffordable', cost !== undefined && own.gold < cost)
      setActionable(card.button, reason)
    }
    for (const kind of DOCTRINES) {
      const card = doctrineCards.get(kind)!
      const reason = doctrineBlocker(kind)
      card.cost.textContent = own.doctrine === kind ? 'Active' : `${DOCTRINE[kind].cost}g`
      card.button.classList.toggle('is-active', own.doctrine === kind)
      card.button.classList.toggle('is-unaffordable', own.gold < DOCTRINE[kind].cost)
      setActionable(card.button, reason)
    }
  }

  function renderDefenses() {
    if (!view) return
    for (const slot of SLOTS) {
      const turret = view.turrets[view.side][slot]
      const card = turretCards.get(slot)!
      const hpRatio = turret.maxHp ? Math.max(0, turret.hp / turret.maxHp) : 0
      const destroyed = turret.destroyedAt !== null || turret.hp <= 0
      card.kind.textContent = TURRET[turret.kind].name
      card.tier.textContent = `T${turret.tier}`
      card.hpFill.style.width = `${hpRatio * 100}%`
      card.hpText.textContent = `${Math.ceil(turret.hp)} / ${Math.ceil(turret.maxHp)}`
      card.root.classList.toggle('is-destroyed', destroyed)
      card.root.classList.toggle('is-critical', !destroyed && hpRatio < .35)
      if (turret.swap) {
        card.state.textContent = `Refit ${TURRET[turret.swap.kind].name} · ${seconds(turret.swap.readyAt - view.tick)}s`
      } else if (destroyed && turret.destroyedAt !== null) {
        const blocker = rebuildBlocker(turret)
        card.state.textContent = isEndgame(view.phase) ? 'Destroyed · fallen turrets stay down'
          : blocker && blocker !== 'Sent' ? `Destroyed · ${blocker}` : 'Destroyed · rebuild ready'
      } else {
        card.state.textContent = TURRET[turret.kind].role
      }
      const upgradeCostValue = turretUpgradeCost(turret.kind, turret.tier)
      const rebuildCostValue = rebuildCost(turret.kind, turret.tier)
      card.upgrade.textContent = `Upgrade ${upgradeCostValue}g`
      card.rebuild.textContent = `Rebuild ${rebuildCostValue}g`
      setActionable(card.upgrade, turretUpgradeBlocker(turret))
      setActionable(card.rebuild, rebuildBlocker(turret))
      for (const kind of TURRET_KINDS) {
        const button = card.swaps.get(kind)!
        const reason = swapBlocker(turret, kind)
        button.classList.toggle('is-current', turret.kind === kind)
        button.classList.toggle('is-target', turret.swap?.kind === kind)
        setActionable(button, reason)
      }
    }
  }

  function renderCommandbar() {
    if (!view) return
    const posture = currentPosture()
    for (const [key, button] of postureButtons) {
      button.classList.toggle('is-active', key === posture)
      button.setAttribute('aria-pressed', String(key === posture))
    }
    const held = heldWaves()
    refs.release.textContent = held ? `Release ${held}` : 'Release'
    refs.release.title = view.heroes ? 'Release held formations' : 'Release held formations (R)'
    setActionable(refs.release, releaseBlocker())
    for (const kind of ABILITIES) {
      const card = abilityButtons.get(kind)!
      const cooldown = Math.max(0, view.own.cooldowns[kind] - view.tick)
      card.cooldown.textContent = cooldown > 0 ? `${seconds(cooldown)}s` : activeAim === kind ? 'aim' : ''
      card.button.style.setProperty('--cd', (cooldown / ABILITY[kind].cooldown).toFixed(4))
      card.button.classList.toggle('is-cooling', cooldown > 0)
      card.button.classList.toggle('is-active', activeAim === kind)
      setActionable(card.button, abilityBlocker(kind))
    }
    refs.aimStatus.textContent = activeAim ? `${ABILITY[activeAim].name}: choose ${activeAim === 'bombard' ? 'a lane point' : 'a turret'}` : ''
    shell.classList.toggle('is-aiming', activeAim !== null)
  }

  function renderAi() {
    refs.aiState.textContent = ai.busy ? 'Thinking' : ai.enabled ? 'Ready' : 'Offline'
    refs.aiState.classList.toggle('is-busy', ai.busy)
    replyStamp = stampReply(replyStamp, ai.message, view?.tick ?? 0, view?.wave ?? 0)
    const reply = replyText(replyStamp, TICK_RATE, view?.wave ?? 0)
    refs.readback.textContent = reply.text
    refs.readback.classList.toggle('is-stale', reply.stale)
    refs.readback.title = reply.stale ? 'Sent before the latest wave deployed' : ''
    refs.personality.setAttribute('aria-disabled', String(!ai.enabled))
    refs.personality.title = ai.enabled ? 'General personality' : 'General offline'
    refs.orderText.readOnly = !ai.enabled
    refs.orderText.title = ai.enabled ? '' : 'General offline'
    refs.sendOrder.textContent = ai.busy ? '…' : 'Send'
    setActionable(refs.sendOrder, !ai.enabled ? 'General offline' : ai.busy ? 'General busy' : null)
    setActionable(refs.voice, !voiceInput.supported ? 'Voice input unsupported' : !ai.enabled ? 'General offline' : null)
    if (voiceInput.state() === 'idle') {
      const hint = voiceInput.supported ? '' : 'Voice input unsupported'
      if (refs.voiceStatus.textContent !== hint) refs.voiceStatus.textContent = hint
    }
    setActionable(refs.scout, ai.busy ? 'General busy' : null)
    if (view) {
      setActionable(refs.undo, view.own.undoOrders ? null : 'No standing order to undo')
      refs.standingOrders.textContent = ordersLabel(view.own.orders)
      refs.pendingOrders.textContent = ordersLabel(view.own.pendingOrders)
    } else {
      setActionable(refs.undo, 'Waiting for match state')
    }
  }

  function render() {
    renderTabs()
    if (!view) return
    const composition = currentComposition()
    renderMeta(composition)
    renderArmy(composition)
    renderKeep()
    renderDefenses()
    renderCommandbar()
    renderAi()
  }

  render()

  return {
    glance: refs.glance,
    suggest: () => refs.suggest.click(),
    resetVoice(clearDraft = false) {
      voiceInput.reset()
      if (clearDraft) refs.orderText.value = ''
    },
    update(nextView, nextAi, aim) {
      if (nextView.winner !== null || !nextAi.enabled) voiceInput.reset()
      view = nextView
      ai = nextAi
      activeAim = aim
      render()
    },
  }
}
