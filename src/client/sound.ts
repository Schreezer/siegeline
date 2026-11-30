import { assetUrl, loadAssetManifest } from './asset-manifest.js'
import type { SoundCue } from './asset-manifest.js'
export interface SoundController {
  toggle(): boolean
  play(cue: SoundCue): void
  enabled(): boolean
}
const CUE_VOLUME: Record<SoundCue, number> = {
  click: .5,
  wave: .68,
  impact: .69,
  collapse: .82,
  upgrade: .66,
  victory: .9,
  defeat: .86,
}
const THROTTLE_MS: Record<SoundCue, number> = {
  click: 70,
  wave: 450,
  impact: 180,
  collapse: 400,
  upgrade: 220,
  victory: 1200,
  defeat: 1200,
}
const MAX_CONCURRENT: Record<SoundCue, number> = {
  click: 2,
  wave: 1,
  impact: 2,
  collapse: 1,
  upgrade: 2,
  victory: 1,
  defeat: 1,
}
const MAX_VOICES = 7
const STORAGE_KEY = 'siegeline:sound'

function clamp(min: number, value: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function normalizationGain(buffer: AudioBuffer) {
  let sumSquares = 0
  let count = 0
  let peak = 0
  const stride = Math.max(1, Math.floor(buffer.length / 8192))
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel)
    for (let index = 0; index < data.length; index += stride) {
      const sample = Math.abs(data[index] ?? 0)
      sumSquares += sample * sample
      peak = Math.max(peak, sample)
      count++
    }
  }
  if (!count || peak <= 0) return 1
  const rms = Math.sqrt(sumSquares / count)
  if (rms <= 0) return 1
  return clamp(.25, Math.min(.18 / rms, .96 / peak), 2.75)
}

function isOgg(bytes: ArrayBuffer) {
  if (bytes.byteLength < 4) return false
  const view = new DataView(bytes)
  return view.getUint8(0) === 0x4f && view.getUint8(1) === 0x67 && view.getUint8(2) === 0x67 && view.getUint8(3) === 0x53
}

interface SynthVoice {
  source: AudioScheduledSourceNode
  end: number
}

function tone(context: AudioContext, destination: AudioNode, frequency: number, start: number, duration: number, volume: number, type: OscillatorType = 'sine', endFrequency = frequency): SynthVoice {
  const oscillator = context.createOscillator()
  const gain = context.createGain()
  oscillator.type = type
  oscillator.frequency.setValueAtTime(frequency, start)
  if (endFrequency !== frequency) oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), start + duration)
  gain.gain.setValueAtTime(.0001, start)
  gain.gain.exponentialRampToValueAtTime(Math.max(.0001, volume), start + .012)
  gain.gain.exponentialRampToValueAtTime(.0001, start + duration)
  oscillator.connect(gain)
  gain.connect(destination)
  oscillator.start(start)
  oscillator.stop(start + duration + .025)
  return { source: oscillator, end: start + duration + .025 }
}

function noise(context: AudioContext, destination: AudioNode, start: number, duration: number, volume: number, frequency: number): SynthVoice {
  const length = Math.max(1, Math.ceil(context.sampleRate * duration))
  const buffer = context.createBuffer(1, length, context.sampleRate)
  const data = buffer.getChannelData(0)
  for (let index = 0; index < length; index++) data[index] = Math.random() * 2 - 1
  const source = context.createBufferSource()
  const filter = context.createBiquadFilter()
  const gain = context.createGain()
  source.buffer = buffer
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(frequency, start)
  gain.gain.setValueAtTime(.0001, start)
  gain.gain.exponentialRampToValueAtTime(Math.max(.0001, volume), start + .01)
  gain.gain.exponentialRampToValueAtTime(.0001, start + duration)
  source.connect(filter)
  filter.connect(gain)
  gain.connect(destination)
  source.start(start)
  source.stop(start + duration + .025)
  return { source, end: start + duration + .025 }
}

function synthCue(context: AudioContext, destination: AudioNode, cue: SoundCue, done: () => void) {
  const now = context.currentTime
  const voices: SynthVoice[] = []
  if (cue === 'click') {
    voices.push(tone(context, destination, 1250, now, .055, .16, 'triangle', 760))
  } else if (cue === 'wave') {
    voices.push(noise(context, destination, now, .32, .12, 1400))
    voices.push(tone(context, destination, 220, now, .26, .11, 'sine', 330))
  } else if (cue === 'impact' || cue === 'collapse') {
    voices.push(noise(context, destination, now, .16, .24, 520))
    voices.push(tone(context, destination, 105, now, .12, .2, 'sine', 58))
  } else if (cue === 'upgrade') {
    voices.push(tone(context, destination, 440, now, .075, .13, 'triangle'))
    voices.push(tone(context, destination, 554, now + .065, .075, .13, 'triangle'))
    voices.push(tone(context, destination, 659, now + .13, .11, .15, 'triangle'))
  } else if (cue === 'victory') {
    voices.push(tone(context, destination, 523, now, .11, .15, 'triangle'))
    voices.push(tone(context, destination, 659, now + .1, .11, .15, 'triangle'))
    voices.push(tone(context, destination, 784, now + .2, .13, .15, 'triangle'))
    voices.push(tone(context, destination, 1047, now + .32, .24, .16, 'triangle'))
  } else {
    voices.push(tone(context, destination, 392, now, .16, .15, 'triangle'))
    voices.push(tone(context, destination, 330, now + .14, .16, .14, 'triangle'))
    voices.push(tone(context, destination, 262, now + .28, .3, .14, 'triangle', 196))
  }
  const latest = voices.reduce((winner, voice) => voice.end > winner.end ? voice : winner)
  latest.source.onended = done
}

export function createSound(): SoundController {
  let on = true
  try {
    on = globalThis.localStorage?.getItem(STORAGE_KEY) !== 'off'
  } catch {
    on = true
  }

  let context: AudioContext | null = null
  let master: GainNode | null = null
  let activeVoices = 0
  const activeByCue = new Map<SoundCue, number>()
  const lastPlay = new Map<SoundCue, number>()
  const buffers = new Map<SoundCue, Promise<{ buffer: AudioBuffer; level: number } | null>>()

  const getContext = () => {
    if (context) return context
    const constructor = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!constructor) return null
    context = new constructor()
    master = context.createGain()
    master.gain.value = .82
    master.connect(context.destination)
    return context
  }

  const unlock = () => {
    if (!on) return
    const audioContext = getContext()
    if (audioContext?.state === 'suspended') void audioContext.resume().catch(() => undefined)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', unlock, { passive: true })
    document.addEventListener('keydown', unlock)
    document.addEventListener('touchstart', unlock, { passive: true })
  }

  const finishVoice = (cue: SoundCue) => {
    activeVoices = Math.max(0, activeVoices - 1)
    activeByCue.set(cue, Math.max(0, (activeByCue.get(cue) ?? 0) - 1))
  }

  const reserveVoice = (cue: SoundCue) => {
    if (activeVoices >= MAX_VOICES || (activeByCue.get(cue) ?? 0) >= MAX_CONCURRENT[cue]) return false
    activeVoices++
    activeByCue.set(cue, (activeByCue.get(cue) ?? 0) + 1)
    return true
  }

  const loadBuffer = (audioContext: AudioContext, cue: SoundCue) => {
    let cached = buffers.get(cue)
    if (cached) return cached
    cached = (async () => {
      try {
        const { sounds } = await loadAssetManifest()
        const url = assetUrl(sounds?.[cue])
        if (!url) return null
        const response = await fetch(url)
        if (!response.ok) return null
        const bytes = await response.arrayBuffer()
        if (!isOgg(bytes)) return null
        const buffer = await audioContext.decodeAudioData(bytes)
        return { buffer, level: normalizationGain(buffer) }
      } catch {
        return null
      }
    })()
    buffers.set(cue, cached)
    return cached
  }

  const playLoaded = async (audioContext: AudioContext, cue: SoundCue) => {
    if (!reserveVoice(cue)) return
    let started = false
    try {
      const clip = await loadBuffer(audioContext, cue)
      if (!on || audioContext.state === 'closed' || !master) return
      if (!clip) {
        synthCue(audioContext, master, cue, () => finishVoice(cue))
        started = true
        return
      }
      const source = audioContext.createBufferSource()
      const gain = audioContext.createGain()
      source.buffer = clip.buffer
      gain.gain.value = CUE_VOLUME[cue] * clip.level
      source.connect(gain)
      gain.connect(master)
      source.onended = () => finishVoice(cue)
      source.start()
      started = true
    } catch {
      return
    } finally {
      if (!started) finishVoice(cue)
    }
  }

  return {
    toggle() {
      on = !on
      try {
        globalThis.localStorage?.setItem(STORAGE_KEY, on ? 'on' : 'off')
      } catch {
        // The current session can still play audio.
      }
      const audioContext = on ? getContext() : context
      if (master) master.gain.value = on ? .82 : 0
      if (on && audioContext?.state === 'suspended') void audioContext.resume().catch(() => undefined)
      return on
    },
    play(cue) {
      if (!on) return
      const audioContext = context
      if (!audioContext) return
      const now = Date.now()
      if (now - (lastPlay.get(cue) ?? -Infinity) < THROTTLE_MS[cue]) return
      lastPlay.set(cue, now)
      if (audioContext.state === 'suspended') void audioContext.resume().catch(() => undefined)
      void playLoaded(audioContext, cue)
    },
    enabled() {
      return on
    },
  }
}
