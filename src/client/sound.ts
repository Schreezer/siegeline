import { assetUrl, loadAssetManifest } from './asset-manifest.js'
import { soundCues, type MusicMood, type SoundCue } from './asset-manifest.js'
import { VoiceBudget } from './combat-audio.js'

export interface CueOptions {
  x?: number
  z?: number
  gain?: number
  rate?: number
}
export interface SoundController {
  toggle(): boolean
  enabled(): boolean
  toggleMusic(): boolean
  musicEnabled(): boolean
  play(cue: SoundCue): void
  playCue(cue: SoundCue, options?: CueOptions): void
  setListener(x: number): void
  startMusic(): void
  setMusicMood(mood: MusicMood): void
  stopMusic(): void
  volume(kind: VolumeKind): number
  setVolume(kind: VolumeKind, value: number): void
}

export type VolumeKind = 'master' | 'effects' | 'voice' | 'music'
const VOLUME_KEY = 'siegeline:volumes'
const DEFAULT_VOLUMES: Record<VolumeKind, number> = { master: .85, effects: 1, voice: 1, music: 1 }
function readVolumes(): Record<VolumeKind, number> {
  try {
    const stored = JSON.parse(globalThis.localStorage?.getItem(VOLUME_KEY) ?? 'null') as Partial<Record<VolumeKind, unknown>> | null
    const volumes = { ...DEFAULT_VOLUMES }
    for (const kind of Object.keys(DEFAULT_VOLUMES) as VolumeKind[]) {
      const value = stored?.[kind]
      if (typeof value === 'number' && Number.isFinite(value)) volumes[kind] = clamp(0, value, 1)
    }
    return volumes
  } catch {
    return { ...DEFAULT_VOLUMES }
  }
}

interface CueSpec {
  volume: number
  throttle: number
  maxVoices: number
  jitter?: number
  duckMs?: number
}

// The announcer's spoken lines: one voice at a time, ducking the battle underneath.
const ANNOUNCER_VOICES = soundCues.filter((cue): cue is AnnouncerVoiceCue => cue.startsWith('voice-'))
type AnnouncerVoiceCue = Extract<SoundCue, `voice-${string}`>

const CUE_SPEC: Record<SoundCue, CueSpec> = {
  click: { volume: .45, throttle: 60, maxVoices: 2 },
  wave: { volume: .6, throttle: 450, maxVoices: 1 },
  impact: { volume: .7, throttle: 150, maxVoices: 3 },
  upgrade: { volume: .62, throttle: 250, maxVoices: 2 },
  victory: { volume: .9, throttle: 1000, maxVoices: 1 },
  defeat: { volume: .85, throttle: 1000, maxVoices: 1 },
  collapse: { volume: .85, throttle: 300, maxVoices: 2, duckMs: 500 },
  'melee-hit': { volume: .55, throttle: 55, maxVoices: 4, jitter: .09 },
  'arrow-hit': { volume: .55, throttle: 70, maxVoices: 3, jitter: .11 },
  'arrow-fire': { volume: .42, throttle: 90, maxVoices: 2, jitter: .07 },
  'magic-hit': { volume: .55, throttle: 90, maxVoices: 3, jitter: .11 },
  death: { volume: .7, throttle: 110, maxVoices: 3, jitter: .1 },
  hoof: { volume: .34, throttle: 180, maxVoices: 3, jitter: .13 },
  'ram-impact': { volume: .8, throttle: 140, maxVoices: 2, jitter: .07, duckMs: 400 },
  'turret-arrow': { volume: .5, throttle: 130, maxVoices: 3, jitter: .08 },
  'mortar-fire': { volume: .6, throttle: 200, maxVoices: 2, jitter: .05 },
  'mortar-blast': { volume: .85, throttle: 130, maxVoices: 3, jitter: .06, duckMs: 550 },
  'frost-hit': { volume: .5, throttle: 90, maxVoices: 3, jitter: .1 },
  'turret-destroyed': { volume: 1, throttle: 260, maxVoices: 2, duckMs: 900 },
  'keep-hit': { volume: .9, throttle: 120, maxVoices: 3, jitter: .05, duckMs: 500 },
  'wave-horn': { volume: .8, throttle: 700, maxVoices: 1 },
  'hero-vanguard': { volume: .7, throttle: 150, maxVoices: 2, jitter: .05 },
  'hero-ranger': { volume: .7, throttle: 150, maxVoices: 2, jitter: .05 },
  'hero-arcanist': { volume: .75, throttle: 150, maxVoices: 2, jitter: .05 },
  'hero-engineer': { volume: .7, throttle: 150, maxVoices: 2, jitter: .05 },
  'level-up': { volume: .8, throttle: 400, maxVoices: 1 },
  'low-keep': { volume: .8, throttle: 1500, maxVoices: 1 },
  ...Object.fromEntries(ANNOUNCER_VOICES.map(cue => [cue, { volume: 1.05, throttle: 400, maxVoices: 1, duckMs: 1400 }])) as Record<AnnouncerVoiceCue, CueSpec>,
}

const WARM_CUES: SoundCue[] = [
  'melee-hit', 'arrow-hit', 'arrow-fire', 'magic-hit', 'death', 'hoof', 'ram-impact',
  'turret-arrow', 'mortar-fire', 'mortar-blast', 'frost-hit', 'turret-destroyed', 'keep-hit',
  'wave-horn', 'hero-vanguard', 'hero-ranger', 'hero-arcanist', 'hero-engineer', 'level-up', 'low-keep',
  ...ANNOUNCER_VOICES,
]
const MAX_VOICES = 22
const MAX_DISTANCE = 120
const MUSIC_LEVEL = .5
const STORAGE_KEY = 'siegeline:sound'
const MUSIC_KEY = 'siegeline:music'

type SynthFamily = 'click' | 'wave' | 'impact' | 'collapse' | 'upgrade' | 'victory' | 'defeat'

function clamp(min: number, value: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function readSetting(key: string, fallback: boolean) {
  try {
    const stored = globalThis.localStorage?.getItem(key)
    return stored === undefined || stored === null ? fallback : stored !== 'off'
  } catch {
    return fallback
  }
}

function writeSetting(key: string, value: boolean) {
  try {
    globalThis.localStorage?.setItem(key, value ? 'on' : 'off')
  } catch {
    // The current session can still play audio.
  }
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

function synthFamily(cue: SoundCue): SynthFamily {
  if (cue === 'click') return 'click'
  if (cue === 'wave' || cue === 'wave-horn') return 'wave'
  if (cue === 'upgrade' || cue === 'level-up' || cue.startsWith('hero-')) return 'upgrade'
  if (cue === 'victory') return 'victory'
  if (cue === 'defeat' || cue === 'low-keep') return 'defeat'
  if (cue === 'collapse' || cue === 'ram-impact' || cue === 'mortar-blast' || cue === 'turret-destroyed' || cue === 'keep-hit') return 'collapse'
  return 'impact'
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
  const family = synthFamily(cue)
  const voices: SynthVoice[] = []
  if (family === 'click') {
    voices.push(tone(context, destination, 1250, now, .055, .16, 'triangle', 760))
  } else if (family === 'wave') {
    voices.push(noise(context, destination, now, .32, .12, 1400))
    voices.push(tone(context, destination, 220, now, .26, .11, 'sine', 330))
  } else if (family === 'impact' || family === 'collapse') {
    voices.push(noise(context, destination, now, .16, .24, 520))
    voices.push(tone(context, destination, 105, now, .12, .2, 'sine', 58))
  } else if (family === 'upgrade') {
    voices.push(tone(context, destination, 440, now, .075, .13, 'triangle'))
    voices.push(tone(context, destination, 554, now + .065, .075, .13, 'triangle'))
    voices.push(tone(context, destination, 659, now + .13, .11, .15, 'triangle'))
  } else if (family === 'victory') {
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

interface Clip {
  buffer: AudioBuffer
  level: number
}

export function createSound(): SoundController {
  let sfxOn = readSetting(STORAGE_KEY, true)
  let musicOn = readSetting(MUSIC_KEY, true)

  let context: AudioContext | null = null
  let master: GainNode | null = null
  let sfxBus: GainNode | null = null
  let voiceBus: GainNode | null = null
  let effectsBus: GainNode | null = null
  const volumes = readVolumes()
  let musicBus: GainNode | null = null
  let listenerX = 0
  let warmed = false

  let musicWanted = false
  let musicMood: MusicMood = 'battle'
  let musicSource: AudioBufferSourceNode | null = null
  let musicSourceGain: GainNode | null = null
  let musicToken = 0
  let musicDuck = 1
  let duckTimer = 0

  const gate = new VoiceBudget()
  const buffers = new Map<SoundCue, Promise<Clip[]>>()
  const musicBuffers = new Map<MusicMood, Promise<AudioBuffer | null>>()

  const getContext = () => {
    if (context) return context
    const constructor = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!constructor) return null
    context = new constructor()
    master = context.createGain()
    master.gain.value = volumes.master
    master.connect(context.destination)
    sfxBus = context.createGain()
    sfxBus.gain.value = sfxOn ? 1 : 0
    sfxBus.connect(master)
    // Effects and the announcer share the sound switch but have their own levels.
    voiceBus = context.createGain()
    voiceBus.gain.value = volumes.voice
    voiceBus.connect(sfxBus)
    effectsBus = context.createGain()
    effectsBus.gain.value = volumes.effects
    effectsBus.connect(sfxBus)
    musicBus = context.createGain()
    musicBus.gain.value = musicOn ? MUSIC_LEVEL * musicDuck * volumes.music : 0
    musicBus.connect(master)
    return context
  }

  const loadClips = (audioContext: AudioContext, cue: SoundCue) => {
    let cached = buffers.get(cue)
    if (cached) return cached
    cached = (async () => {
      try {
        const { sounds } = await loadAssetManifest()
        const entry = sounds?.[cue]
        const paths = typeof entry === 'string' ? [entry] : entry ?? []
        const clips = await Promise.all(paths.map(async path => {
          const url = assetUrl(path)
          if (!url) return null
          const response = await fetch(url)
          if (!response.ok) return null
          const bytes = await response.arrayBuffer()
          if (!isOgg(bytes)) return null
          const buffer = await audioContext.decodeAudioData(bytes)
          return { buffer, level: normalizationGain(buffer) }
        }))
        return clips.filter((clip): clip is Clip => clip !== null)
      } catch {
        return []
      }
    })()
    buffers.set(cue, cached)
    return cached
  }

  const loadMusic = (audioContext: AudioContext, mood: MusicMood) => {
    let cached = musicBuffers.get(mood)
    if (cached) return cached
    cached = (async () => {
      try {
        const { music } = await loadAssetManifest()
        const url = assetUrl(music?.[mood])
        if (!url) return null
        const response = await fetch(url)
        if (!response.ok) return null
        const bytes = await response.arrayBuffer()
        if (!isOgg(bytes)) return null
        return await audioContext.decodeAudioData(bytes)
      } catch {
        return null
      }
    })()
    musicBuffers.set(mood, cached)
    return cached
  }

  const applyMusicBus = () => {
    if (!context || !musicBus) return
    musicBus.gain.setTargetAtTime(musicOn ? MUSIC_LEVEL * musicDuck * volumes.music : 0, context.currentTime, .08)
  }

  const duck = (duration: number) => {
    if (!context || !musicBus) return
    musicDuck = .35
    applyMusicBus()
    window.clearTimeout(duckTimer)
    duckTimer = window.setTimeout(() => {
      musicDuck = 1
      applyMusicBus()
    }, duration)
  }

  const fadeOutSource = (source: AudioBufferSourceNode, gain: GainNode, fade: number) => {
    if (!context) return
    const now = context.currentTime
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.linearRampToValueAtTime(0, now + fade)
    try {
      source.stop(now + fade + .05)
    } catch {
      // Already stopped.
    }
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
    }
  }

  const switchTrack = async (mood: MusicMood, fade: number) => {
    const audioContext = getContext()
    if (!audioContext || !musicBus) return
    const token = ++musicToken
    const buffer = await loadMusic(audioContext, mood)
    if (!buffer || token !== musicToken || !musicWanted || !musicOn || audioContext.state === 'closed' || !musicBus) return
    // The mood can change while the track is still loading. Honour the mood
    // that is current now rather than the one requested when loading began.
    if (mood !== musicMood) { void switchTrack(musicMood, fade); return }
    if (musicSource && musicSourceGain) fadeOutSource(musicSource, musicSourceGain, fade)
    const source = audioContext.createBufferSource()
    const gain = audioContext.createGain()
    source.buffer = buffer
    source.loop = true
    gain.gain.setValueAtTime(.0001, audioContext.currentTime)
    gain.gain.linearRampToValueAtTime(1, audioContext.currentTime + fade)
    source.connect(gain)
    gain.connect(musicBus)
    source.start()
    musicSource = source
    musicSourceGain = gain
  }

  const warm = (audioContext: AudioContext) => {
    if (warmed) return
    warmed = true
    for (const cue of WARM_CUES) void loadClips(audioContext, cue)
  }

  const unlock = () => {
    if (!sfxOn && !musicOn) return
    const audioContext = getContext()
    if (!audioContext) return
    if (audioContext.state === 'suspended') void audioContext.resume().catch(() => undefined)
    warm(audioContext)
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', unlock, { passive: true })
    document.addEventListener('keydown', unlock)
    document.addEventListener('touchstart', unlock, { passive: true })
  }

  const placement = (x?: number) => {
    if (x === undefined) return { gain: 1, pan: 0 }
    const dx = x - listenerX
    return {
      gain: clamp(.12, 1 - Math.abs(dx) / MAX_DISTANCE, 1),
      pan: clamp(-.85, dx / 38, .85),
    }
  }

  const playLoaded = async (audioContext: AudioContext, cue: SoundCue, volume: number, pan: number, rate: number) => {
    let released = false
    const finish = () => {
      if (released) return
      released = true
      gate.release(cue)
    }
    try {
      const clips = await loadClips(audioContext, cue)
      if (!sfxOn || audioContext.state === 'closed' || !sfxBus) {
        finish()
        return
      }
      if (!clips.length) {
        // A missing voice line stays silent rather than standing in with a synth tone.
        if (cue.startsWith('voice-')) { finish(); return }
        synthCue(audioContext, effectsBus ?? sfxBus, cue, finish)
        return
      }
      const clip = clips[Math.floor(Math.random() * clips.length)]!
      const source = audioContext.createBufferSource()
      const gain = audioContext.createGain()
      source.buffer = clip.buffer
      source.playbackRate.value = rate
      gain.gain.value = clamp(0, volume * clip.level, 2.2)
      let tail: AudioNode = gain
      if (typeof audioContext.createStereoPanner === 'function') {
        const panner = audioContext.createStereoPanner()
        panner.pan.value = pan
        gain.connect(panner)
        tail = panner
      }
      source.connect(gain)
      tail.connect((cue.startsWith('voice-') ? voiceBus : effectsBus) ?? sfxBus)
      source.onended = () => {
        finish()
        source.disconnect()
        gain.disconnect()
        if (tail !== gain) tail.disconnect()
      }
      source.start()
    } catch {
      finish()
    }
  }

  const controller: SoundController = {
    toggle() {
      sfxOn = !sfxOn
      writeSetting(STORAGE_KEY, sfxOn)
      if (context && sfxBus) sfxBus.gain.setTargetAtTime(sfxOn ? 1 : 0, context.currentTime, .04)
      if (sfxOn) unlock()
      return sfxOn
    },
    enabled() {
      return sfxOn
    },
    toggleMusic() {
      musicOn = !musicOn
      writeSetting(MUSIC_KEY, musicOn)
      if (musicOn) {
        unlock()
        applyMusicBus()
        if (musicWanted && !musicSource) void switchTrack(musicMood, 1.8)
      } else {
        applyMusicBus()
      }
      return musicOn
    },
    musicEnabled() {
      return musicOn
    },
    play(cue) {
      controller.playCue(cue)
    },
    playCue(cue, options) {
      if (!sfxOn) return
      const audioContext = getContext()
      if (!audioContext) return
      const spec = CUE_SPEC[cue]
      if (!gate.tryAcquire(cue, spec.throttle, spec.maxVoices, MAX_VOICES)) return
      if (audioContext.state === 'suspended') void audioContext.resume().catch(() => undefined)
      if (spec.duckMs) duck(spec.duckMs)
      const place = placement(options?.x)
      const volume = spec.volume * place.gain * (options?.gain ?? 1)
      const rate = clamp(.7, (options?.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (spec.jitter ?? 0)), 1.5)
      void playLoaded(audioContext, cue, volume, place.pan, rate)
    },
    setListener(x) {
      listenerX = x
    },
    startMusic() {
      musicWanted = true
      if (!musicOn) return
      const audioContext = getContext()
      if (!audioContext) return
      if (audioContext.state === 'suspended') void audioContext.resume().catch(() => undefined)
      warm(audioContext)
      if (!musicSource) void switchTrack(musicMood, 2.4)
    },
    setMusicMood(mood) {
      if (mood === musicMood) return
      musicMood = mood
      if (musicWanted && musicOn) void switchTrack(mood, 1.6)
    },
    volume(kind) {
      return volumes[kind]
    },
    setVolume(kind, value) {
      volumes[kind] = clamp(0, value, 1)
      try { globalThis.localStorage?.setItem(VOLUME_KEY, JSON.stringify(volumes)) } catch { /* Storage unavailable. */ }
      if (!context) return
      const bus = kind === 'master' ? master : kind === 'voice' ? voiceBus : kind === 'effects' ? effectsBus : null
      if (bus) bus.gain.setTargetAtTime(volumes[kind], context.currentTime, .04)
      if (kind === 'music') applyMusicBus()
    },
    stopMusic() {
      musicWanted = false
      musicMood = 'battle'
      if (!musicSource || !musicSourceGain) return
      fadeOutSource(musicSource, musicSourceGain, 1.4)
      musicSource = null
      musicSourceGain = null
    },
  }
  return controller
}
