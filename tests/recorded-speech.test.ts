import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { recordSpeech } from '../src/client/recorded-speech.js'

function mockMedia(getUserMedia: () => Promise<unknown>) {
  const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const savedRecorder = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder')
  class Recorder extends EventTarget {
    state = 'inactive'
    mimeType = 'audio/webm;codecs=opus'
    start() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob([new Uint8Array(80)]) }))
        this.dispatchEvent(new Event('stop'))
      })
    }
  }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia } } })
  Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, value: Recorder })
  return () => {
    if (savedNavigator) Object.defineProperty(globalThis, 'navigator', savedNavigator)
    else Reflect.deleteProperty(globalThis, 'navigator')
    if (savedRecorder) Object.defineProperty(globalThis, 'MediaRecorder', savedRecorder)
    else Reflect.deleteProperty(globalThis, 'MediaRecorder')
  }
}

test('recording starts on hold, uploads on release, and stops the microphone before transcribing', async () => {
  const events: string[] = []
  const restore = mockMedia(async () => ({ getTracks: () => [{ stop: () => events.push('mic released') }] }))
  try {
    const capture = recordSpeech('audio/webm;codecs=opus', async audio => {
      assert.equal(audio.size, 80)
      assert.equal(audio.type, 'audio/webm;codecs=opus')
      events.push('uploaded')
      return 'Hold at midfield.'
    }, {
      started: () => events.push('started'),
      processing: () => events.push('processing'),
      transcript: text => events.push(text),
      error: message => assert.fail(message),
      ended: () => events.push('ended'),
    })
    await setImmediate()
    assert.deepEqual(events, ['started'])
    capture.stop()
    await setImmediate()
    assert.deepEqual(events, ['started', 'mic released', 'processing', 'uploaded', 'Hold at midfield.', 'ended'])
  } finally {
    restore()
  }
})

test('cancelling an unresolved permission request releases the late stream and skips transcription', async () => {
  let grant: ((stream: unknown) => void) | undefined
  let stopped = false
  let ended = 0
  const restore = mockMedia(() => new Promise(resolve => { grant = resolve }))
  try {
    const capture = recordSpeech('audio/webm', async () => assert.fail('cancelled recording was uploaded'), {
      started: () => assert.fail('cancelled recording started'),
      processing: () => assert.fail('cancelled recording processed'),
      transcript: () => assert.fail('cancelled recording delivered'),
      error: message => assert.fail(message),
      ended: () => { ended++ },
    })
    capture.cancel()
    grant?.({ getTracks: () => [{ stop: () => { stopped = true } }] })
    await setImmediate()
    assert.equal(stopped, true)
    assert.equal(ended, 1)
  } finally {
    restore()
  }
})
