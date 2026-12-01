export type VoiceState = 'idle' | 'starting' | 'listening' | 'stopping'

export interface VoiceRecognitionAlternative {
  transcript: string
}

export interface VoiceRecognitionResult extends ArrayLike<VoiceRecognitionAlternative> {
  isFinal: boolean
}

export interface VoiceRecognitionResultEvent {
  resultIndex: number
  results: ArrayLike<VoiceRecognitionResult>
}

export interface VoiceRecognitionErrorEvent {
  error?: string
  message?: string
}

export interface VoiceRecognitionLike {
  continuous: boolean
  interimResults: boolean
  lang: string
  onstart: (() => void) | null
  onresult: ((event: VoiceRecognitionResultEvent) => void) | null
  onerror: ((event: VoiceRecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

export type VoiceRecognitionFactory = () => VoiceRecognitionLike | null

type VoiceRecognitionConstructor = new () => VoiceRecognitionLike

type VoiceWindow = Window & {
  SpeechRecognition?: VoiceRecognitionConstructor
  webkitSpeechRecognition?: VoiceRecognitionConstructor
}

function speechConstructor(win: Window | undefined | null) {
  if (!win) return null
  const voiceWindow = win as VoiceWindow
  return voiceWindow.SpeechRecognition ?? voiceWindow.webkitSpeechRecognition ?? null
}

export function voiceRecognitionSupported(win?: Window | null) {
  const target = win === undefined ? (typeof window !== 'undefined' ? window : null) : win
  return Boolean(speechConstructor(target))
}

export function browserVoiceRecognitionFactory(): VoiceRecognitionLike | null {
  const Constructor = speechConstructor(typeof window !== 'undefined' ? window : null)
  return Constructor ? new Constructor() : null
}

export function normalizeVoiceTranscript(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

export interface VoiceTextField {
  value: string
  maxLength?: number
  selectionStart: number | null
  selectionEnd: number | null
  setSelectionRange?: (start: number, end: number) => void
  dispatchEvent?: (event: Event) => boolean
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function appendVoiceTranscript(field: VoiceTextField, transcript: string) {
  const clean = normalizeVoiceTranscript(transcript)
  if (!clean) return false
  const value = field.value
  const length = value.length
  const selectionStart = clamp(typeof field.selectionStart === 'number' ? field.selectionStart : length, 0, length)
  const selectionEnd = clamp(typeof field.selectionEnd === 'number' ? field.selectionEnd : selectionStart, 0, length)
  const insertionPoint = Math.max(selectionStart, selectionEnd)
  const before = value.slice(0, insertionPoint)
  const after = value.slice(insertionPoint)
  const leading = before && !/\s$/.test(before) ? ' ' : ''
  const trailing = after && !/^\s/.test(after) ? ' ' : ''
  const available = typeof field.maxLength === 'number' && field.maxLength >= 0 ? field.maxLength - length : Infinity
  const spoken = clean.slice(0, Math.max(0, available - leading.length - trailing.length)).trimEnd()
  if (!spoken) return false
  const insertion = `${leading}${spoken}${trailing}`
  field.value = `${before}${insertion}${after}`
  const caret = insertionPoint + insertion.length
  field.setSelectionRange?.(caret, caret)
  if (typeof Event !== 'undefined') field.dispatchEvent?.(new Event('input', { bubbles: true }))
  return true
}

export interface VoiceSessionOptions {
  createRecognition?: VoiceRecognitionFactory
  canStart?: () => string | null
  insertTranscript?: (transcript: string) => void
  feedback?: (message: string) => void
  onStateChange?: (state: VoiceState) => void
  language?: string | (() => string)
}

export interface VoiceSession {
  press: () => boolean
  release: () => boolean
  cancel: () => void
  state: () => VoiceState
}

interface ActiveVoiceSession {
  id: number
  recognition: VoiceRecognitionLike
  finalTranscript: string
  interimTranscript: string
  stopRequested: boolean
  cancelled: boolean
}

function ignoreErrors(action: () => void) {
  try {
    action()
  } catch {
    return
  }
}

function errorMessage(event: VoiceRecognitionErrorEvent) {
  switch (event.error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission blocked'
    case 'network':
      return 'Voice recognition network error'
    case 'audio-capture':
      return 'Microphone unavailable'
    case 'no-speech':
      return 'No speech heard'
    case 'language-not-supported':
      return 'Voice language unsupported'
    case 'aborted':
      return ''
    default:
      return event.message || 'Voice input unavailable'
  }
}

export function createVoiceSession(options: VoiceSessionOptions = {}): VoiceSession {
  let state: VoiceState = 'idle'
  let sequence = 0
  let active: ActiveVoiceSession | null = null
  const createRecognition = options.createRecognition ?? browserVoiceRecognitionFactory

  function setState(next: VoiceState) {
    if (state === next) return
    state = next
    options.onStateChange?.(next)
  }

  function current(session: ActiveVoiceSession) {
    return active?.id === session.id
  }

  function detach(session: ActiveVoiceSession) {
    session.recognition.onstart = null
    session.recognition.onresult = null
    session.recognition.onerror = null
    session.recognition.onend = null
  }

  function finish(session: ActiveVoiceSession) {
    if (!current(session)) return false
    active = null
    detach(session)
    setState('idle')
    return true
  }

  function transcript(session: ActiveVoiceSession) {
    return normalizeVoiceTranscript(`${session.finalTranscript} ${session.interimTranscript}`)
  }

  function captureResults(session: ActiveVoiceSession, event: VoiceRecognitionResultEvent) {
    const finalParts: string[] = []
    const interimParts: string[] = []
    for (let index = 0; index < event.results.length; index++) {
      const result = event.results[index]
      const text = result?.[0]?.transcript ?? ''
      if (!text) continue
      if (result.isFinal) finalParts.push(text)
      else interimParts.push(text)
    }
    session.finalTranscript = finalParts.join(' ')
    session.interimTranscript = interimParts.join(' ')
  }

  function requestStop(session: ActiveVoiceSession) {
    session.stopRequested = true
    setState('stopping')
    ignoreErrors(() => session.recognition.stop())
  }

  function fail(session: ActiveVoiceSession, event: VoiceRecognitionErrorEvent) {
    if (!current(session)) return
    finish(session)
    const message = errorMessage(event)
    if (message) options.feedback?.(message)
  }

  function complete(session: ActiveVoiceSession) {
    if (!finish(session)) return
    const text = transcript(session)
    if (text) options.insertTranscript?.(text)
    else options.feedback?.('No speech heard')
  }

  function cancelActive() {
    const session = active
    if (!session) return
    session.cancelled = true
    finish(session)
    ignoreErrors(() => session.recognition.abort())
  }

  return {
    press() {
      if (active) return false
      const blocked = options.canStart?.() ?? null
      if (blocked) {
        options.feedback?.(blocked)
        return false
      }
      let recognition: VoiceRecognitionLike | null = null
      try {
        recognition = createRecognition()
      } catch {
        recognition = null
      }
      if (!recognition) {
        options.feedback?.('Voice input is not supported in this browser')
        return false
      }
      const session: ActiveVoiceSession = {
        id: ++sequence,
        recognition,
        finalTranscript: '',
        interimTranscript: '',
        stopRequested: false,
        cancelled: false,
      }
      active = session
      recognition.continuous = true
      recognition.interimResults = true
      recognition.lang = typeof options.language === 'function' ? options.language() : options.language ?? ''
      recognition.onstart = () => {
        if (!current(session)) return
        if (session.stopRequested) requestStop(session)
        else setState('listening')
      }
      recognition.onresult = event => {
        if (!current(session)) return
        captureResults(session, event)
      }
      recognition.onerror = event => {
        if (!current(session) || session.cancelled) return
        fail(session, event)
      }
      recognition.onend = () => {
        if (!current(session) || session.cancelled) return
        complete(session)
      }
      setState('starting')
      try {
        recognition.start()
      } catch {
        finish(session)
        options.feedback?.('Voice input unavailable')
        return false
      }
      return true
    },
    release() {
      if (!active || active.cancelled) return false
      requestStop(active)
      return true
    },
    cancel: cancelActive,
    state: () => state,
  }
}

export interface VoiceInputOptions {
  button: HTMLButtonElement
  field: HTMLTextAreaElement
  keyTarget?: HTMLElement
  label?: HTMLElement
  status?: HTMLElement
  feedback: (message: string) => void
  canStart?: () => string | null
  canInsert?: () => string | null
  createRecognition?: VoiceRecognitionFactory
  isSupported?: () => boolean
  language?: string | (() => string)
  focusOnTranscript?: boolean
}

export interface VoiceInputHandle {
  press: () => boolean
  release: () => boolean
  cancel: () => void
  reset: () => void
  destroy: () => void
  state: () => VoiceState
  supported: boolean
}

const voiceLabels: Record<VoiceState, string> = {
  idle: 'Mic',
  starting: 'Starting',
  listening: 'Listening',
  stopping: 'Finishing',
}

function isVoiceKey(event: KeyboardEvent) {
  return (event.key ?? '').toLowerCase() === 'v'
}

function isHoldKey(event: KeyboardEvent) {
  return event.key === ' ' || event.key === 'Enter' || event.key === 'Spacebar'
}

function isEditableTarget(target: EventTarget | null) {
  return typeof Element !== 'undefined' && target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

export function createVoiceInput(options: VoiceInputOptions): VoiceInputHandle {
  const { button, field } = options
  const documentRef = button.ownerDocument
  const windowRef = documentRef.defaultView
  const keyTarget = options.keyTarget ?? documentRef.documentElement
  const supported = () => options.isSupported?.() ?? (options.createRecognition ? true : voiceRecognitionSupported(windowRef))
  let surfaceKeyHeld = false
  let buttonKeyHeld = false
  let activePointerId: number | null = null

  const session = createVoiceSession({
    createRecognition: options.createRecognition,
    canStart: options.canStart,
    language: options.language,
    feedback: options.feedback,
    insertTranscript(transcript) {
      const blocked = options.canInsert?.() ?? options.canStart?.() ?? null
      if (blocked) {
        options.feedback(blocked)
        return
      }
      if (field.disabled || field.readOnly) {
        options.feedback('Order field unavailable')
        return
      }
      if (!appendVoiceTranscript(field, transcript)) options.feedback('The order box is full')
      else if (options.focusOnTranscript !== false) field.focus()
    },
    onStateChange: sync,
  })

  function sync(state: VoiceState) {
    const active = state !== 'idle'
    const label = voiceLabels[state]
    button.classList.toggle('is-listening', active)
    button.dataset.voiceState = state
    button.setAttribute('aria-pressed', String(active))
    button.setAttribute('aria-label', active ? label : 'Hold to dictate an order')
    if (options.label) options.label.textContent = label
    if (options.status) {
      options.status.textContent = supported()
        ? active ? label : ''
        : 'Voice input unsupported'
    }
  }

  function capturePointer(pointerId: number) {
    ignoreErrors(() => button.setPointerCapture?.(pointerId))
  }

  function releasePointer(pointerId: number) {
    ignoreErrors(() => {
      if (!button.hasPointerCapture || button.hasPointerCapture(pointerId)) button.releasePointerCapture?.(pointerId)
    })
  }

  function cancelEveryHold() {
    surfaceKeyHeld = false
    buttonKeyHeld = false
    if (activePointerId !== null) {
      const pointerId = activePointerId
      activePointerId = null
      releasePointer(pointerId)
    }
    session.cancel()
  }

  function onSurfaceKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && session.state() !== 'idle') cancelEveryHold()
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || !isVoiceKey(event) || isEditableTarget(event.target)) return
    if (!event.repeat && !surfaceKeyHeld && supported()) surfaceKeyHeld = session.press()
    if (surfaceKeyHeld) event.preventDefault()
  }

  function onWindowKeyUp(event: KeyboardEvent) {
    if (!isVoiceKey(event) || !surfaceKeyHeld) return
    surfaceKeyHeld = false
    event.preventDefault()
    session.release()
  }

  function onButtonKeyDown(event: KeyboardEvent) {
    if (!isHoldKey(event) || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    if (event.repeat || buttonKeyHeld) return
    buttonKeyHeld = true
    session.press()
  }

  function onButtonKeyUp(event: KeyboardEvent) {
    if (!isHoldKey(event) || !buttonKeyHeld) return
    event.preventDefault()
    buttonKeyHeld = false
    session.release()
  }

  function onButtonBlur() {
    buttonKeyHeld = false
    session.cancel()
  }

  function onPointerDown(event: PointerEvent) {
    if (activePointerId !== null || (event.pointerType === 'mouse' && event.button !== 0)) return
    if (!session.press()) return
    activePointerId = event.pointerId
    capturePointer(event.pointerId)
  }

  function finishPointer(event: PointerEvent, cancelled: boolean) {
    if (activePointerId !== event.pointerId) return
    activePointerId = null
    releasePointer(event.pointerId)
    event.preventDefault()
    if (cancelled) session.cancel()
    else session.release()
  }

  function onPointerUp(event: PointerEvent) {
    finishPointer(event, false)
  }

  function onPointerCancel(event: PointerEvent) {
    finishPointer(event, true)
  }

  function onPointerLeave(event: PointerEvent) {
    finishPointer(event, true)
  }

  function onLostPointerCapture(event: PointerEvent) {
    if (activePointerId !== event.pointerId) return
    activePointerId = null
    session.cancel()
  }

  function onVisibilityChange() {
    if (documentRef.visibilityState === 'hidden') cancelEveryHold()
  }

  keyTarget.addEventListener('keydown', onSurfaceKeyDown)
  windowRef?.addEventListener('keyup', onWindowKeyUp)
  windowRef?.addEventListener('blur', cancelEveryHold)
  windowRef?.addEventListener('pagehide', cancelEveryHold)
  windowRef?.addEventListener('pointerup', onPointerUp)
  windowRef?.addEventListener('pointercancel', onPointerCancel)
  documentRef.addEventListener('visibilitychange', onVisibilityChange)
  button.addEventListener('keydown', onButtonKeyDown)
  button.addEventListener('keyup', onButtonKeyUp)
  button.addEventListener('blur', onButtonBlur)
  button.addEventListener('pointerdown', onPointerDown)
  button.addEventListener('pointerup', onPointerUp)
  button.addEventListener('pointercancel', onPointerCancel)
  button.addEventListener('pointerleave', onPointerLeave)
  button.addEventListener('lostpointercapture', onLostPointerCapture)

  sync(session.state())

  return {
    press: () => session.press(),
    release: () => session.release(),
    cancel: cancelEveryHold,
    reset: cancelEveryHold,
    destroy() {
      cancelEveryHold()
      keyTarget.removeEventListener('keydown', onSurfaceKeyDown)
      windowRef?.removeEventListener('keyup', onWindowKeyUp)
      windowRef?.removeEventListener('blur', cancelEveryHold)
      windowRef?.removeEventListener('pagehide', cancelEveryHold)
      windowRef?.removeEventListener('pointerup', onPointerUp)
      windowRef?.removeEventListener('pointercancel', onPointerCancel)
      documentRef.removeEventListener('visibilitychange', onVisibilityChange)
      button.removeEventListener('keydown', onButtonKeyDown)
      button.removeEventListener('keyup', onButtonKeyUp)
      button.removeEventListener('blur', onButtonBlur)
      button.removeEventListener('pointerdown', onPointerDown)
      button.removeEventListener('pointerup', onPointerUp)
      button.removeEventListener('pointercancel', onPointerCancel)
      button.removeEventListener('pointerleave', onPointerLeave)
      button.removeEventListener('lostpointercapture', onLostPointerCapture)
    },
    state: () => session.state(),
    get supported() { return supported() },
  }
}
