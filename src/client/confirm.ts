export interface ConfirmOptions {
  eyebrow?: string
  title: string
  body: string
  accept: string
  cancel: string
}

export function createConfirm() {
  const dialog = document.createElement('dialog')
  dialog.className = 'guide confirm'
  dialog.innerHTML = `
    <span class="eyebrow" data-confirm-eyebrow></span>
    <h2 data-confirm-title></h2>
    <p data-confirm-body></p>
    <div class="confirm-actions">
      <button type="button" class="secondary" data-confirm-cancel></button>
      <button type="button" class="primary danger" data-confirm-accept></button>
    </div>`
  document.body.append(dialog)
  const eyebrow = dialog.querySelector<HTMLElement>('[data-confirm-eyebrow]')!
  const title = dialog.querySelector<HTMLElement>('[data-confirm-title]')!
  const body = dialog.querySelector<HTMLElement>('[data-confirm-body]')!
  const cancel = dialog.querySelector<HTMLButtonElement>('[data-confirm-cancel]')!
  const accept = dialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!
  let resolve: ((confirmed: boolean) => void) | null = null
  function finish(confirmed: boolean) {
    if (!dialog.open) return
    dialog.close(confirmed ? 'confirm' : 'cancel')
  }
  dialog.addEventListener('close', () => {
    const pending = resolve
    resolve = null
    pending?.(dialog.returnValue === 'confirm')
  })
  cancel.addEventListener('click', () => finish(false))
  accept.addEventListener('click', () => finish(true))
  return {
    ask(options: ConfirmOptions) {
      eyebrow.textContent = options.eyebrow ?? ''
      eyebrow.hidden = !options.eyebrow
      title.textContent = options.title
      body.textContent = options.body
      accept.textContent = options.accept
      cancel.textContent = options.cancel
      resolve?.(false)
      return new Promise<boolean>(done => {
        resolve = done
        dialog.returnValue = 'cancel'
        dialog.showModal()
        cancel.focus()
      })
    },
  }
}
