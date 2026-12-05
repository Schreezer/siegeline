import { previewOrders } from '../game/orders.js'
import { DOCTRINE, DOCTRINES, SLOTS, TURRET, TURRET_KINDS, TURRET_NAMES, UNIT, UNIT_KINDS, UPGRADE, UPGRADES, compositionSlots, waveSlots } from '../game/catalog.js'
import type { MatchView } from '../game/protocol.js'
import type { Command, Composition, Condition, Purchase, StandingOrders, UnitKind } from '../game/types.js'

export function createPlanner(dialog: HTMLDialogElement, send: (command: Command) => void) {
  dialog.innerHTML = `
    <header><div><span class="eyebrow">NEXT WAVE</span><h2>Standing orders</h2></div><button class="utility" type="button" data-close aria-label="Close standing orders">×</button></header>
    <form>
      <label>Wave posture <select name="posture"><option value="">Keep current</option><option value="hold">Hold at midfield</option><option value="march">March</option></select></label>
      <label>Release once <select name="release"><option value="">Manually released</option><option value="1">One held wave arrives</option><option value="2">Two held waves arrive</option><option value="3">Three held waves arrive</option><option value="4">Four held waves arrive</option></select></label>
      <fieldset><legend>Buy queue</legend><div class="plan-add"><select name="purchase" aria-label="Purchase to queue"></select><button type="button" class="secondary" data-add-purchase>Add</button></div><ol data-queue></ol></fieldset>
      <fieldset><legend>Rebuild when safe</legend><div class="plan-slots">${SLOTS.map(slot => `<label><input type="checkbox" name="slot" value="${slot}"> ${TURRET_NAMES[slot]}</label>`).join('')}</div></fieldset>
      <fieldset><legend>Counter an enemy formation</legend><div data-conditions></div><button type="button" class="secondary" data-add-condition>Add condition</button></fieldset>
      <p class="plan-error" role="status"></p>
      <div class="plan-footer"><button type="button" class="secondary" data-undo hidden>Undo last plan</button><button type="button" class="secondary" data-clear>Clear plan</button><button type="submit" class="primary">Queue plan</button></div>
    </form>`
  const form = dialog.querySelector('form')!
  const posture = form.elements.namedItem('posture') as HTMLSelectElement
  const release = form.elements.namedItem('release') as HTMLSelectElement
  const purchases = form.elements.namedItem('purchase') as HTMLSelectElement
  const queueElement = dialog.querySelector<HTMLOListElement>('[data-queue]')!
  const conditionsElement = dialog.querySelector<HTMLDivElement>('[data-conditions]')!
  const error = dialog.querySelector<HTMLElement>('.plan-error')!
  const purchaseOptions: { value: Purchase; label: string }[] = [
    ...UPGRADES.map(kind => ({ value: { kind: 'upgrade', upgrade: kind } as const, label: `Upgrade ${UPGRADE[kind].name}` })),
    ...DOCTRINES.map(doctrine => ({ value: { kind: 'doctrine', doctrine } as const, label: `Adopt ${DOCTRINE[doctrine].name}` })),
    ...SLOTS.flatMap(slot => [
      { value: { kind: 'turret-upgrade', slot } as const, label: `Upgrade ${TURRET_NAMES[slot]}` },
      ...TURRET_KINDS.map(turret => ({ value: { kind: 'swap', slot, turret } as const, label: `Refit ${TURRET_NAMES[slot]} to ${TURRET[turret].name}` })),
    ]),
  ]
  for (const [index, option] of purchaseOptions.entries()) purchases.add(new Option(option.label, String(index)))
  let current: MatchView | null = null
  let queue: Purchase[] = []

  function button(selector: string, click: () => void) {
    dialog.querySelector<HTMLButtonElement>(selector)!.addEventListener('click', click)
  }
  function renderQueue() {
    const rows = queue.map((purchase, index) => {
      const row = document.createElement('li')
      row.textContent = purchaseOptions.find(option => JSON.stringify(option.value) === JSON.stringify(purchase))?.label ?? `Rebuild ${'slot' in purchase ? TURRET_NAMES[purchase.slot] : ''}`
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'utility'
      remove.textContent = 'Remove'
      remove.addEventListener('click', () => { queue.splice(index, 1); renderQueue() })
      row.append(remove)
      return row
    })
    queueElement.replaceChildren(...rows)
  }
  function conditionRow(rule?: Condition) {
    if (!current || conditionsElement.children.length >= 4) return
    const row = document.createElement('div')
    row.className = 'plan-rule'
    row.innerHTML = `
      <div class="plan-add"><label>If at least <input type="number" value="${rule?.atLeast ?? 3}" min="1" max="48" required aria-label="Enemy count"></label>
        <select aria-label="Enemy unit">${UNIT_KINDS.map(kind => `<option value="${kind}">${UNIT[kind].name}</option>`).join('')}</select>
        <button type="button" class="utility">Remove</button></div>
      <div class="plan-units">${UNIT_KINDS.filter(kind => UNIT[kind].tier <= current!.own.keep).map(kind =>
        `<label>${UNIT[kind].name}<input data-unit="${kind}" aria-label="${UNIT[kind].name} count" type="number" value="${(rule?.composition ?? current!.own.composition)[kind] ?? 0}" min="0" max="${kind === 'ram' ? 1 : 12}" required></label>`).join('')}</div>
      <span class="eyebrow" data-capacity></span>`
    row.querySelector('select')!.value = rule?.unit ?? 'archer'
    row.querySelector('button')!.addEventListener('click', () => row.remove())
    const capacity = row.querySelector<HTMLElement>('[data-capacity]')!
    const refresh = () => {
      const used = compositionSlots(readComposition(row))
      const available = waveSlots(current!.own.keep)
      capacity.textContent = `${used} / ${available} slots`
      capacity.classList.toggle('over', used > available)
    }
    row.addEventListener('input', refresh)
    conditionsElement.append(row)
    refresh()
  }
  function readComposition(row: Element) {
    const out: Composition = {}
    for (const input of row.querySelectorAll<HTMLInputElement>('[data-unit]')) {
      if (input.valueAsNumber > 0) out[input.dataset.unit as UnitKind] = input.valueAsNumber
    }
    return out
  }
  function close() { dialog.close() }
  button('[data-close]', close)
  button('[data-undo]', () => { send({ type: 'undo' }); close() })
  button('[data-add-purchase]', () => {
    if (queue.length === 8) { error.textContent = 'The queue is full.'; return }
    queue.push(purchaseOptions[Number(purchases.value)].value)
    error.textContent = ''
    renderQueue()
  })
  button('[data-add-condition]', () => conditionRow())
  button('[data-clear]', () => {
    send({ type: 'orders', orders: { buyQueue: [], conditions: [], rebuild: [] } })
    close()
  })
  form.addEventListener('submit', event => {
    event.preventDefault()
    if (!current) return
    const conditions: Condition[] = Array.from(conditionsElement.children).map(row => ({
      unit: row.querySelector('select')!.value as UnitKind,
      atLeast: row.querySelector<HTMLInputElement>('.plan-add input')!.valueAsNumber,
      composition: readComposition(row),
    }))
    if (conditions.some(condition => compositionSlots(condition.composition) > waveSlots(current!.own.keep))) {
      error.textContent = 'A conditional formation exceeds your slot limit.'
      return
    }
    const orders: StandingOrders = {
      buyQueue: queue,
      conditions,
      rebuild: Array.from(form.querySelectorAll<HTMLInputElement>('[name="slot"]:checked')).map(input => Number(input.value) as 0 | 1 | 2),
    }
    if (posture.value === 'march' || posture.value === 'hold') orders.posture = posture.value
    if (release.value) {
      if ((orders.posture ?? current.own.posture) !== 'hold') {
        error.textContent = 'Choose hold posture for automatic release.'
        return
      }
      orders.releaseAt = Number(release.value)
    }
    // The planner edits the whole plan, so it replaces the queue, rules, rebuilds and release trigger.
    send({ type: 'orders', orders, clear: ['buyQueue', 'conditions', 'rebuild', 'releaseAt'] })
    close()
  })
  return {
    open(view: MatchView) {
      if (view.winner !== null) return
      current = view
      dialog.querySelector<HTMLButtonElement>('[data-undo]')!.hidden = !view.own.undoOrders
      const plan = previewOrders(view.own)
      form.reset()
      error.textContent = ''
      queue = [...(plan.buyQueue ?? [])]
      posture.value = plan.posture ?? ''
      release.value = plan.releaseAt?.toString() ?? ''
      for (const checkbox of form.querySelectorAll<HTMLInputElement>('[name="slot"]')) {
        checkbox.checked = Boolean(plan.rebuild?.includes(Number(checkbox.value) as 0 | 1 | 2))
      }
      renderQueue()
      conditionsElement.replaceChildren()
      for (const condition of plan.conditions ?? []) conditionRow(condition)
      dialog.showModal()
    },
  }
}
