import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appendVoiceTranscript,
  createVoiceInput,
  createVoiceSession,
  type VoiceRecognitionAlternative,
  type VoiceRecognitionLike,
  type VoiceState,
  type VoiceTextField,
} from '../src/client/voice.js'

class FakeRecognition implements VoiceRecognitionLike {
  continuous = false
  interimResults = false
  lang = ''
  onstart: (() => void) | null = null
  onresult: VoiceRecognitionLike['onresult'] = null
  onerror: VoiceRecognitionLike['onerror'] = null
  onend: (() => void) | null = null
  starts = 0
  stops = 0
  aborts = 0

  start() {
    this.starts++
  }

  stop() {
    this.stops++
  }

  abort() {
    this.aborts++
  }

  emitStart() {
    this.onstart?.()
  }

  emitResults(parts: readonly (readonly [string, boolean])[]) {
    const results = parts.map(([transcript, isFinal]) => Object.assign<VoiceRecognitionAlternative[], { isFinal: boolean }>([{ transcript }], { isFinal }))
    this.onresult?.({ resultIndex: 0, results })
  }

  emitError(error: string) {
    this.onerror?.({ error })
  }

  emitEnd() {
    this.onend?.()
  }
}

function harness(options: Parameters<typeof createVoiceSession>[0] = {}) {
  const recognition = new FakeRecognition()
  const feedback: string[] = []
  const inserted: string[] = []
  const states: VoiceState[] = []
  const session = createVoiceSession({
    createRecognition: () => recognition,
    feedback: message => feedback.push(message),
    insertTranscript: transcript => inserted.push(transcript),
    onStateChange: state => states.push(state),
    language: 'en-US',
    ...options,
  })
  return { recognition, feedback, inserted, states, session }
}

function textField(value: string, selectionStart = value.length, selectionEnd = selectionStart) {
  let inputEvents = 0
  const field: VoiceTextField = {
    value,
    selectionStart,
    selectionEnd,
    setSelectionRange(start, end) {
      field.selectionStart = start
      field.selectionEnd = end
    },
    dispatchEvent() {
      inputEvents++
      return true
    },
  }
  return {
    field,
    inputEvents: () => inputEvents,
  }
}

class FakeWindow extends EventTarget {}

class FakeDocument extends EventTarget {
  readonly defaultView = new FakeWindow()
  visibilityState: 'visible' | 'hidden' = 'visible'
}

class FakeElement extends EventTarget {
  readonly dataset: Record<string, string> = {}
  readonly attributes = new Map<string, string>()
  readonly classes = new Set<string>()
  readonly classList = {
    add: (name: string) => this.classes.add(name),
    toggle: (name: string, force?: boolean) => {
      if (force === false) this.classes.delete(name)
      else if (force === true) this.classes.add(name)
      else if (this.classes.has(name)) this.classes.delete(name)
      else this.classes.add(name)
    },
  }

  constructor(readonly ownerDocument: FakeDocument) {
    super()
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }
}

class FakeButton extends FakeElement {
  readonly captures = new Set<number>()

  setPointerCapture(pointerId: number) {
    this.captures.add(pointerId)
  }

  hasPointerCapture(pointerId: number) {
    return this.captures.has(pointerId)
  }

  releasePointerCapture(pointerId: number) {
    this.captures.delete(pointerId)
  }
}

class FakeField extends FakeElement {
  value = ''
  selectionStart = 0
  selectionEnd = 0
  maxLength = -1
  disabled = false
  readOnly = false
  focusCount = 0

  setSelectionRange(start: number, end: number) {
    this.selectionStart = start
    this.selectionEnd = end
  }

  focus() {
    this.focusCount++
  }
}

function domVoiceInput(options: { supported?: boolean; factory?: () => VoiceRecognitionLike | null } = {}) {
  const documentRef = new FakeDocument()
  const button = new FakeButton(documentRef) as unknown as HTMLButtonElement
  const keyTarget = new FakeElement(documentRef) as unknown as HTMLElement
  const label = new FakeElement(documentRef) as unknown as HTMLElement
  const status = new FakeElement(documentRef) as unknown as HTMLElement
  const field = new FakeField(documentRef)
  const recognition = new FakeRecognition()
  const feedback: string[] = []
  const input = createVoiceInput({
    button,
    field: field as unknown as HTMLTextAreaElement,
    keyTarget,
    label,
    status,
    feedback: message => feedback.push(message),
    createRecognition: options.factory ?? (() => recognition),
    isSupported: () => options.supported ?? true,
    focusOnTranscript: true,
  })
  return { documentRef, button, keyTarget, label, status, field, recognition, feedback, input }
}

function keyEvent(type: string, key: string, repeat = false) {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), { key, repeat }) as KeyboardEvent
}

function pointerEvent(type: string, pointerId = 7) {
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerId, pointerType: 'mouse', button: 0 }) as PointerEvent
}

test('a held recognition round inserts its transcript only after release completes', () => {
  const { recognition, inserted, states, session } = harness()
  assert.equal(session.press(), true)
  assert.equal(session.state(), 'starting')
  assert.equal(recognition.continuous, true)
  assert.equal(recognition.interimResults, true)
  assert.equal(recognition.lang, 'en-US')

  recognition.emitStart()
  assert.equal(session.state(), 'listening')
  recognition.emitResults([['hold the line', false]])
  assert.deepEqual(inserted, [])

  assert.equal(session.release(), true)
  assert.equal(session.state(), 'stopping')
  assert.equal(recognition.stops, 1)
  recognition.emitResults([['hold the line', true]])
  assert.deepEqual(inserted, [])

  recognition.emitEnd()
  assert.deepEqual(inserted, ['hold the line'])
  assert.equal(session.state(), 'idle')
  assert.deepEqual(states, ['starting', 'listening', 'stopping', 'idle'])
})

test('final and remaining interim phrases are combined in speaking order', () => {
  const { recognition, inserted, session } = harness()
  session.press()
  recognition.emitStart()
  recognition.emitResults([['field four archers', true], ['and hold', false]])
  session.release()
  recognition.emitEnd()
  assert.deepEqual(inserted, ['field four archers and hold'])
})

test('a release requested before the start event still stops the round promptly', () => {
  const { recognition, feedback, inserted, session } = harness()
  session.press()
  assert.equal(session.release(), true)
  assert.equal(recognition.stops, 1)
  recognition.emitStart()
  assert.equal(recognition.stops, 2)
  recognition.emitEnd()
  assert.equal(session.state(), 'idle')
  assert.deepEqual(inserted, [])
  assert.deepEqual(feedback, ['No speech heard'])
})

test('cancellation aborts recognition and stale callbacks cannot insert text', () => {
  const { recognition, feedback, inserted, session } = harness()
  session.press()
  recognition.emitStart()
  recognition.emitResults([['hold the line', true]])
  const staleResult = recognition.onresult
  const staleEnd = recognition.onend

  session.cancel()
  assert.equal(session.state(), 'idle')
  assert.equal(recognition.aborts, 1)
  assert.equal(recognition.onresult, null)
  assert.equal(recognition.onend, null)

  staleResult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'stale' }], { isFinal: true })] })
  staleEnd?.()
  assert.deepEqual(inserted, [])
  assert.deepEqual(feedback, [])
})

test('permission and network failures surface distinct feedback and reset the session', () => {
  for (const [error, message] of [
    ['not-allowed', 'Microphone permission blocked'],
    ['network', 'Voice recognition network error'],
  ] as const) {
    const { recognition, feedback, inserted, session } = harness()
    session.press()
    recognition.emitStart()
    const staleEnd = recognition.onend
    recognition.emitError(error)
    assert.equal(session.state(), 'idle')
    assert.deepEqual(feedback, [message])
    staleEnd?.()
    assert.deepEqual(inserted, [])
  }
})

test('unsupported recognition and blocked starts report feedback without changing state', () => {
  const unsupported = harness({ createRecognition: () => null })
  assert.equal(unsupported.session.press(), false)
  assert.equal(unsupported.session.state(), 'idle')
  assert.deepEqual(unsupported.feedback, ['Voice input is not supported in this browser'])

  const blocked = harness({ canStart: () => 'General busy' })
  assert.equal(blocked.session.press(), false)
  assert.equal(blocked.recognition.starts, 0)
  assert.deepEqual(blocked.feedback, ['General busy'])
})

test('transcript insertion preserves typed text and places the caret after inserted speech', () => {
  const empty = textField('hold')
  assert.equal(appendVoiceTranscript(empty.field, 'release  at two'), true)
  assert.equal(empty.field.value, 'hold release at two')
  assert.equal(empty.field.selectionStart, 'hold release at two'.length)
  assert.equal(empty.inputEvents(), 1)

  const middle = textField('hold fast', 5, 5)
  assert.equal(appendVoiceTranscript(middle.field, 'now'), true)
  assert.equal(middle.field.value, 'hold now fast')
  assert.equal(middle.field.selectionStart, 9)

  const selected = textField('hold fast', 5, 9)
  assert.equal(appendVoiceTranscript(selected.field, 'now'), true)
  assert.equal(selected.field.value, 'hold fast now')
  assert.equal(selected.field.selectionStart, 'hold fast now'.length)
})

test('blank transcripts leave the order field untouched', () => {
  const target = textField('typed order', 3, 5)
  assert.equal(appendVoiceTranscript(target.field, ' \n\t '), false)
  assert.equal(target.field.value, 'typed order')
  assert.equal(target.field.selectionStart, 3)
  assert.equal(target.field.selectionEnd, 5)
  assert.equal(target.inputEvents(), 0)
})

test('transcript insertion respects the order field maximum length', () => {
  const target = textField('hold')
  target.field.maxLength = 10
  assert.equal(appendVoiceTranscript(target.field, 'release now'), true)
  assert.equal(target.field.value, 'hold relea')
  assert.equal(target.field.value.length, 10)

  const full = textField('already full')
  full.field.maxLength = full.field.value.length
  assert.equal(appendVoiceTranscript(full.field, 'discard'), false)
  assert.equal(full.field.value, 'already full')
})

test('holding V outside editable controls starts capture and release inserts into the focused order field', () => {
  const { documentRef, button, keyTarget, label, field, recognition, input } = domVoiceInput()
  const down = keyEvent('keydown', 'v')
  keyTarget.dispatchEvent(down)
  assert.equal(down.defaultPrevented, true)
  assert.equal(recognition.starts, 1)
  recognition.emitStart()
  assert.equal(label.textContent, 'Listening')

  recognition.emitResults([['hold at midfield', true]])
  const up = keyEvent('keyup', 'v')
  documentRef.defaultView.dispatchEvent(up)
  assert.equal(up.defaultPrevented, true)
  assert.equal(recognition.stops, 1)
  recognition.emitEnd()

  assert.equal(field.value, 'hold at midfield')
  assert.equal(field.focusCount, 1)
  assert.equal(label.textContent, 'Mic')
  assert.equal((button as unknown as FakeButton).attributes.get('aria-pressed'), 'false')
  assert.equal(input.state(), 'idle')
  input.destroy()
})

test('the V hotkey reports unsupported input without swallowing the key', () => {
  const { keyTarget, recognition, feedback, input } = domVoiceInput({ supported: false, factory: () => null })
  const down = keyEvent('keydown', 'v')
  keyTarget.dispatchEvent(down)
  assert.equal(recognition.starts, 0)
  assert.equal(down.defaultPrevented, false)
  assert.deepEqual(feedback, ['Voice input is not supported in this browser'])
  assert.equal(input.state(), 'idle')
  input.destroy()
})

test('a focused microphone button holds with Enter or Space', () => {
  for (const key of ['Enter', ' '] as const) {
    const { button, field, recognition, input } = domVoiceInput()
    const down = keyEvent('keydown', key)
    button.dispatchEvent(down)
    assert.equal(down.defaultPrevented, true)
    assert.equal(recognition.starts, 1)
    recognition.emitStart()
    recognition.emitResults([['field archers', true]])

    const up = keyEvent('keyup', key)
    button.dispatchEvent(up)
    assert.equal(up.defaultPrevented, true)
    assert.equal(recognition.stops, 1)
    recognition.emitEnd()
    assert.equal(field.value, 'field archers')
    assert.equal(input.state(), 'idle')
    input.destroy()
  }
})

test('pointer cancellation releases capture, aborts recognition, and drops the transcript', () => {
  const { documentRef, button, field, recognition, input } = domVoiceInput()
  button.dispatchEvent(pointerEvent('pointerdown'))
  assert.equal(recognition.starts, 1)
  assert.equal((button as unknown as FakeButton).captures.has(7), true)
  recognition.emitStart()
  recognition.emitResults([['discard this', true]])

  documentRef.defaultView.dispatchEvent(pointerEvent('pointercancel'))
  assert.equal((button as unknown as FakeButton).captures.has(7), false)
  assert.equal(recognition.aborts, 1)
  recognition.emitEnd()
  assert.equal(field.value, '')
  assert.equal(input.state(), 'idle')
  input.destroy()
})

test('window blur and document hidden both cancel an active hold', () => {
  for (const trigger of ['blur', 'hidden'] as const) {
    const { documentRef, recognition, input } = domVoiceInput()
    input.press()
    recognition.emitStart()
    if (trigger === 'blur') {
      documentRef.defaultView.dispatchEvent(new Event('blur'))
    } else {
      documentRef.visibilityState = 'hidden'
      documentRef.dispatchEvent(new Event('visibilitychange'))
    }
    assert.equal(recognition.aborts, 1)
    assert.equal(input.state(), 'idle')
    input.destroy()
  }
})
