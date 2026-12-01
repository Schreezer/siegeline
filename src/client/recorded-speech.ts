import type { VoiceRecognitionLike } from './voice.js'

const supportedFormats = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
const maxRecordingMs = 12_000

export function recordingFormat() {
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return undefined
  return supportedFormats.find(format => MediaRecorder.isTypeSupported(format))
}

type RecordingCallbacks = {
  started(): void
  processing(): void
  transcript(text: string): void
  error(message: string): void
  ended(): void
}

export function recordSpeech(format: string, transcribe: (audio: Blob, signal: AbortSignal) => Promise<string>, callbacks: RecordingCallbacks) {
  const controller = new AbortController()
  const chunks: Blob[] = []
  let recorder: MediaRecorder | undefined
  let stream: MediaStream | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let ended = false

  function stopTracks() {
    stream?.getTracks().forEach(track => track.stop())
    stream = undefined
  }

  function finish() {
    if (ended) return
    ended = true
    clearTimeout(timer)
    stopTracks()
    callbacks.ended()
  }

  function stop() {
    if (ended) return
    if (!recorder) {
      finish()
      return
    }
    if (recorder.state === 'recording') recorder.stop()
  }

  function cancel() {
    controller.abort()
    if (recorder?.state === 'recording') recorder.stop()
    finish()
  }

  async function begin() {
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (ended) {
        input.getTracks().forEach(track => track.stop())
        return
      }
      stream = input
      recorder = new MediaRecorder(stream, { mimeType: format, audioBitsPerSecond: 48_000 })
      recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data) })
      recorder.addEventListener('error', () => {
        if (!ended) callbacks.error('The microphone stopped recording. Try again or type your order.')
        finish()
      })
      recorder.addEventListener('stop', () => {
        if (ended) return
        clearTimeout(timer)
        stopTracks()
        const audio = new Blob(chunks, { type: recorder?.mimeType || format })
        if (audio.size < 64) {
          callbacks.error('No speech was recorded. Hold the microphone button while speaking.')
          finish()
          return
        }
        callbacks.processing()
        void transcribe(audio, controller.signal).then(text => {
          if (!ended) callbacks.transcript(text)
        }).catch(error => {
          if (!ended) callbacks.error(error instanceof Error ? error.message : 'Transcription failed. Try typing your order.')
        }).finally(finish)
      })
      recorder.start()
      timer = setTimeout(stop, maxRecordingMs)
      callbacks.started()
    } catch (error) {
      if (ended) return
      const denied = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')
      callbacks.error(denied ? 'Allow microphone access or type your order.' : 'No microphone is available. Type your order instead.')
      finish()
    }
  }

  void begin()
  return { stop, cancel }
}

export async function uploadRecording(audio: Blob, token: string | undefined, signal: AbortSignal) {
  if (!token) throw new Error('Join an active match before recording.')
  const response = await fetch('/api/transcribe', {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: audio, signal,
  })
  const result = await response.json().catch(() => ({})) as { text?: unknown; error?: unknown }
  if (!response.ok || typeof result.text !== 'string') {
    throw new Error(typeof result.error === 'string' ? result.error : 'Transcription failed. Try typing your order.')
  }
  return result.text
}

export function recordedSpeechRecognition(transcribe: (audio: Blob, signal: AbortSignal) => Promise<string>): VoiceRecognitionLike | null {
  const format = recordingFormat()
  if (!format) return null
  let session: ReturnType<typeof recordSpeech> | undefined
  const recognition: VoiceRecognitionLike = {
    continuous: false,
    interimResults: false,
    lang: '',
    onstart: null,
    onresult: null,
    onerror: null,
    onend: null,
    start() {
      session = recordSpeech(format, transcribe, {
        started: () => recognition.onstart?.(),
        processing() {},
        transcript: text => recognition.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }),
        error: message => recognition.onerror?.({ error: 'transcription-failed', message }),
        ended: () => recognition.onend?.(),
      })
    },
    stop: () => session?.stop(),
    abort: () => session?.cancel(),
  }
  return recognition
}
