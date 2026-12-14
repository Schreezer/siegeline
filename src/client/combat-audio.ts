import type { MatchView } from '../game/protocol.js'
import type { HeroKind, Side, TurretKind, UnitKind } from '../game/types.js'
import { wellInsideVision } from '../game/vision.js'
import type { SoundCue } from './asset-manifest.js'
import type { SoundController } from './sound.js'

export interface CueEvent {
  cue: SoundCue
  x?: number
  z?: number
  side?: Side
  gain?: number
  delayMs?: number
}

interface UnitSnapshot {
  id: number
  side: Side
  kind: UnitKind
  x: number
  z: number
  hp: number
  maxHp: number
}

function clamp(min: number, value: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function heroCue(kind: HeroKind): SoundCue {
  if (kind === 'ranger') return 'hero-ranger'
  if (kind === 'arcanist') return 'hero-arcanist'
  if (kind === 'engineer') return 'hero-engineer'
  return 'hero-vanguard'
}

function heroHitCue(kind: HeroKind): SoundCue {
  if (kind === 'ranger') return 'arrow-hit'
  if (kind === 'arcanist') return 'magic-hit'
  return 'melee-hit'
}

function hitCue(attacker: UnitKind | HeroKind | undefined, defender: UnitKind): SoundCue {
  if (attacker === 'archer' || attacker === 'ranger') return 'arrow-hit'
  if (attacker === 'mage' || attacker === 'arcanist' || attacker === 'healer') return 'magic-hit'
  if (attacker === 'ram') return 'ram-impact'
  if (attacker === 'sapper') return 'mortar-blast'
  if (defender === 'ram') return 'ram-impact'
  return 'melee-hit'
}

function structureCue(kind: TurretKind): SoundCue {
  if (kind === 'frost') return 'frost-hit'
  if (kind === 'mortar') return 'keep-hit'
  return 'ram-impact'
}

function damageGain(drop: number, maxHp: number) {
  return clamp(.45, .62 + drop / Math.max(1, maxHp), 1.15)
}

function heroAt(view: MatchView, side: Side, x: number, z: number, tick: number) {
  const hero = view.heroes?.[side]
  if (!hero || hero.hp <= 0 || hero.strike?.tick !== tick) return undefined
  return Math.hypot(hero.x - x, hero.z - z) <= 2.2 ? hero : undefined
}

function turretAttacker(view: MatchView, defender: UnitSnapshot, tick: number): TurretKind | undefined {
  for (const side of [0, 1] as const) {
    if (side === defender.side) continue
    for (const turret of view.turrets[side]) {
      const strike = turret.strike
      if (turret.visible && strike && strike.tick === tick
        && Math.hypot(strike.x - defender.x, strike.z - defender.z) <= 2.6) return turret.kind
    }
  }
  return undefined
}

export function diffSnapshots(prev: MatchView | null, next: MatchView): CueEvent[] {
  if (!prev || next.tick <= prev.tick) return []
  const cues: CueEvent[] = []
  const before = new Map<number, UnitSnapshot>(prev.units.map(unit => [unit.id, unit]))
  const after = new Map<number, UnitSnapshot>(next.units.map(unit => [unit.id, unit]))
  const previousEventIds = new Set(prev.events.map(event => event.id))
  const newEvents = next.events.filter(event => !previousEventIds.has(event.id))

  for (const event of newEvents) {
    if (event.kind === 'wave') {
      cues.push({ cue: 'wave-horn', x: event.x ?? next.keeps[next.side].x, side: event.side, gain: .95 })
    } else if (event.kind === 'release') {
      cues.push({ cue: 'wave-horn', x: next.keeps[next.side].x, side: event.side, gain: .5 })
    } else if (event.kind === 'impact') {
      cues.push({ cue: 'mortar-blast', x: event.x, z: event.z, side: event.side, gain: .9 })
    } else if (event.kind === 'turretDown') {
      cues.push({ cue: 'turret-destroyed', x: event.x, z: event.z, side: event.side, gain: 1 })
    } else if (event.kind === 'heroSkill') {
      const hero = event.side === undefined ? undefined : next.heroes?.[event.side]
      if (hero) cues.push({ cue: heroCue(hero.kind), x: event.x, z: event.z, side: event.side, gain: .9 })
    } else if (event.kind === 'heroFlash') {
      cues.push({ cue: 'magic-hit', x: event.x, z: event.z, side: event.side, gain: .6 })
    } else if (event.kind === 'heroDown') {
      cues.push({ cue: 'death', x: event.x, z: event.z, side: event.side, gain: 1 })
    } else if (event.kind === 'heroLevel') {
      cues.push({ cue: 'level-up', x: next.keeps[event.side ?? next.side].x, side: event.side, gain: .85 })
    } else if (event.kind === 'upgrade' || event.kind === 'heroGear') {
      cues.push({ cue: 'upgrade', x: next.keeps[event.side ?? next.side].x, side: event.side, gain: .8 })
    }
  }

  const wardenStrike = next.warden?.strike
  if (wardenStrike && wardenStrike.tick !== prev.warden?.strike?.tick && next.tick - wardenStrike.tick < 3) {
    cues.push({ cue: 'magic-hit', x: wardenStrike.x, z: wardenStrike.z, gain: .9 })
  }

  const waveAnnounced = newEvents.some(event => event.kind === 'wave')
  if (!waveAnnounced && next.wave > prev.wave) {
    cues.push({ cue: 'wave-horn', x: next.keeps[next.side].x, side: next.side, gain: .9 })
  }

  for (const unit of next.units) {
    const old = before.get(unit.id)
    if (!old) continue
    if (unit.hp < old.hp) {
      const turret = turretAttacker(next, unit, next.tick)
      if (turret !== 'mortar' && turret !== 'frost') {
        const attacker = next.units.find(other => other.side !== unit.side && other.strike
          && other.strike.tick === next.tick
          && Math.hypot(other.strike.x - unit.x, other.strike.z - unit.z) <= 2.6)
        const heroAttacker = heroAt(next, unit.side === 0 ? 1 : 0, unit.x, unit.z, next.tick)
        const attackerKind = turret === 'arrow' ? 'archer' : attacker?.kind ?? heroAttacker?.kind
        cues.push({
          cue: hitCue(attackerKind, unit.kind), x: unit.x, z: unit.z, side: unit.side,
          gain: damageGain(old.hp - unit.hp, unit.maxHp),
        })
      }
    }
    if (unit.kind === 'cavalry' && unit.hp > 0 && Math.abs(unit.x - old.x) > .15) {
      cues.push({ cue: 'hoof', x: unit.x, z: unit.z, side: unit.side, gain: .32 })
    }
  }

  for (const [id, old] of before) {
    if (after.has(id)) continue
    const dead = old.side === next.side || old.hp <= 0 || wellInsideVision(next.visibility, old.x, old.z)
    if (dead) cues.push({ cue: 'death', x: old.x, z: old.z, side: old.side, gain: .9 })
  }

  for (const side of [0, 1] as const) {
    for (let slot = 0; slot < 3; slot++) {
      const old = prev.turrets[side][slot]
      const turret = next.turrets[side][slot]
      if (!old.visible || !turret.visible) continue
      const strike = turret.strike
      if (strike && strike.tick === next.tick) {
        if (turret.kind === 'arrow') {
          cues.push({ cue: 'turret-arrow', x: turret.x, z: 0, side, gain: .62 })
        } else if (turret.kind === 'mortar') {
          cues.push({ cue: 'mortar-fire', x: turret.x, z: 0, side, gain: .7 })
          cues.push({ cue: 'mortar-blast', x: strike.x, z: strike.z, side, gain: .8, delayMs: 320 })
        } else {
          cues.push({ cue: 'frost-hit', x: strike.x, z: strike.z, side, gain: .6 })
        }
      }
      if (turret.hp < old.hp) {
        if (turret.hp <= 0) continue
        cues.push({ cue: structureCue(turret.kind), x: turret.x, z: 0, side, gain: .65 })
      }
    }
  }

  for (const side of [0, 1] as const) {
    const old = prev.keeps[side]
    const keep = next.keeps[side]
    if (!old.visible || !keep.visible) continue
    if (keep.hp < old.hp) {
      cues.push({ cue: 'keep-hit', x: keep.x, z: 0, side, gain: damageGain(old.hp - keep.hp, keep.maxHp) })
    }
  }

  const own = next.side
  const oldRatio = prev.keeps[own].hp / Math.max(1, prev.keeps[own].maxHp)
  const newRatio = next.keeps[own].hp / Math.max(1, next.keeps[own].maxHp)
  if (next.keeps[own].visible && oldRatio > .3 && newRatio <= .3) {
    cues.push({ cue: 'low-keep', x: next.keeps[own].x, side: own, gain: 1 })
  }

  if (prev.heroes && next.heroes) {
    for (const side of [0, 1] as const) {
      const old = prev.heroes[side]
      const hero = next.heroes[side]
      if (old && hero && hero.hp > 0 && hero.hp < old.hp) {
        cues.push({ cue: heroHitCue(hero.kind), x: hero.x, z: hero.z, side, gain: .55 })
      }
    }
  }

  return cues
}

export class VoiceBudget {
  private active = new Map<string, number>()
  private last = new Map<string, number>()
  private total = 0

  constructor(private readonly now: () => number = () => Date.now()) {}

  tryAcquire(cue: string, cooldownMs: number, maxVoices: number, maxTotal = Infinity): boolean {
    const at = this.now()
    if (at - (this.last.get(cue) ?? -Infinity) < cooldownMs) return false
    if ((this.active.get(cue) ?? 0) >= maxVoices) return false
    if (this.total >= maxTotal) return false
    this.last.set(cue, at)
    this.active.set(cue, (this.active.get(cue) ?? 0) + 1)
    this.total++
    return true
  }

  release(cue: string) {
    const active = this.active.get(cue) ?? 0
    if (active <= 0) return
    this.active.set(cue, active - 1)
    this.total = Math.max(0, this.total - 1)
  }

  activeCount(cue: string) {
    return this.active.get(cue) ?? 0
  }

  get totalActive() {
    return this.total
  }

  reset() {
    this.active.clear()
    this.last.clear()
    this.total = 0
  }
}

export interface CombatAudio {
  update(view: MatchView, listenerX: number): void
  reset(): void
}

export function createCombatAudio(sound: SoundController): CombatAudio {
  let previous: MatchView | null = null
  let musicStarted = false

  return {
    update(view, listenerX) {
      sound.setListener(listenerX)
      if (previous && view.tick < previous.tick) {
        previous = null
        musicStarted = false
        sound.stopMusic()
      }
      if (previous && view.tick === previous.tick) return
      const cues = diffSnapshots(previous, view)
      previous = view
      for (const cue of cues) {
        if (cue.delayMs) setTimeout(() => sound.playCue(cue.cue, cue), cue.delayMs)
        else sound.playCue(cue.cue, cue)
      }
      if (view.winner !== null) {
        if (musicStarted) {
          musicStarted = false
          sound.stopMusic()
        }
        return
      }
      if (!musicStarted) {
        musicStarted = true
        sound.startMusic()
      }
      sound.setMusicMood(view.phase === 'overtime' || view.phase === 'sudden' ? 'tense' : 'battle')
    },
    reset() {
      previous = null
      musicStarted = false
      sound.setMusicMood('battle')
      sound.stopMusic()
    },
  }
}
