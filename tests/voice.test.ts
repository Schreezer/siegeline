import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appendVoiceTranscript,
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
