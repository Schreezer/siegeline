import { TICK_RATE } from '../game/catalog.js'
import { HERO_ULT_UNLOCK_LEVEL } from '../game/heroes.js'
import type { MatchView } from '../game/protocol.js'
import type { GameEvent } from '../game/types.js'
import { heroClassLabel, KEEP_ALERT_LEVELS } from './hero-readability.js'

/**
 * The big centre-screen call-outs: turrets falling, heroes slain, first blood, phase changes and a
 * Keep under siege. Pure, so the rules are tested without a DOM; announcer.ts draws them.
 */
export type AnnouncementTone = 'ally' | 'enemy' | 'neutral' | 'epic'
export type AnnouncementIcon = 'turret' | 'skull' | 'blood' | 'horn' | 'keep' | 'clock' | 'crown' | 'star' | 'crystal'
export type AnnouncementVoice =
  | 'first-blood' | 'enemy-slain' | 'ally-slain' | 'turret-destroyed' | 'turret-lost'
  | 'armies-march' | 'late-game' | 'overtime' | 'sudden-death' | 'keep-siege' | 'enemy-keep' | 'ultimate'
  | 'warden-awakens' | 'warden-ally' | 'warden-enemy'
  | 'killing-spree' | 'rampage' | 'unstoppable' | 'shutdown'

export interface Announcement {
  /** Unique per match, so one call-out never shows twice. */
  key: string
  title: string
  subtitle?: string
  tone: AnnouncementTone
  icon: AnnouncementIcon
  voice: AnnouncementVoice
  /** Higher pushes lower ones out of the queue. */
  priority: number
}

export interface AnnouncerMemory {
  lastEventId: number
  firstBlood: boolean
  ownKeepFired: number
  enemyKeepFired: number
}

export const freshAnnouncerMemory = (): AnnouncerMemory => ({ lastEventId: 0, firstBlood: false, ownKeepFired: 100, enemyKeepFired: 100 })

/** Events older than this when first seen (a resumed match, a slow tab) are not announced. */
const STALE_TICKS = 4 * TICK_RATE

const turretName = (text: string) => text.replace(/ turret falls$/, '')
const PHASE_CALLS: Partial<Record<string, Omit<Announcement, 'key'>>> = {
  'Late game': { title: 'Late game', subtitle: 'Troops hit structures at full strength', tone: 'neutral', icon: 'clock', voice: 'late-game', priority: 3 },
  Overtime: { title: 'Overtime', subtitle: 'Faster waves · cheaper troops', tone: 'epic', icon: 'clock', voice: 'overtime', priority: 4 },
  'Sudden death': { title: 'Sudden death', subtitle: 'Keeps lose their armor', tone: 'epic', icon: 'skull', voice: 'sudden-death', priority: 5 },
}

function heroLabel(view: Pick<MatchView, 'heroes'>, event: GameEvent) {
  const kind = event.side === undefined ? undefined : view.heroes?.[event.side]?.kind
  return kind ? heroClassLabel(kind) : 'hero'
}

function fromEvent(event: GameEvent, view: Pick<MatchView, 'side' | 'heroes'>, memory: AnnouncerMemory): Announcement | null {
  const key = `e${event.id}`
  const ours = event.side === view.side
  switch (event.kind) {
    case 'turretDown':
      if (event.side === undefined) return null
      return ours
        ? { key, title: 'Your turret has fallen', subtitle: turretName(event.text), tone: 'enemy', icon: 'turret', voice: 'turret-lost', priority: 6 }
        : { key, title: 'Enemy turret destroyed', subtitle: turretName(event.text), tone: 'ally', icon: 'turret', voice: 'turret-destroyed', priority: 6 }
    case 'heroDown': {
      if (event.side === undefined) return null
      const bounty = /\(\+(\d+)g\)/.exec(event.text)?.[1]
      const label = heroLabel(view, event)
      if (!memory.firstBlood) {
        memory.firstBlood = true
        return {
          key, title: 'First blood', tone: ours ? 'enemy' : 'epic', icon: 'blood', voice: 'first-blood', priority: 8,
          subtitle: ours ? `Your ${label} fell` : `Enemy ${label} slain${bounty ? ` · +${bounty} gold` : ''}`,
        }
      }
      if (event.shutdown) {
        return ours
          ? { key, title: 'Shut down', subtitle: `Your ${label}'s streak is over`, tone: 'enemy', icon: 'skull', voice: 'shutdown', priority: 8 }
          : { key, title: 'Shut down!', subtitle: `Enemy ${label} · +${bounty} gold`, tone: 'epic', icon: 'skull', voice: 'shutdown', priority: 8 }
      }
      if (event.streak && event.streak >= 3) {
        const call = event.streak >= 5 ? ['Unstoppable', 'unstoppable'] as const : event.streak >= 4 ? ['Rampage', 'rampage'] as const : ['Killing spree', 'killing-spree'] as const
        return ours
          ? { key, title: `Enemy ${call[0].toLowerCase()}`, subtitle: `Their hero has ${event.streak} kills · end it for bonus gold`, tone: 'enemy', icon: 'skull', voice: call[1], priority: 8 }
          : { key, title: call[0], subtitle: `${event.streak} kills without dying${bounty ? ` · +${bounty} gold` : ''}`, tone: 'epic', icon: 'skull', voice: call[1], priority: 8 }
      }
      return ours
        ? { key, title: 'Your hero has fallen', subtitle: label, tone: 'enemy', icon: 'skull', voice: 'ally-slain', priority: 7 }
        : { key, title: 'Enemy hero slain', subtitle: bounty ? `${label} · +${bounty} gold` : label, tone: 'ally', icon: 'skull', voice: 'enemy-slain', priority: 7 }
    }
    case 'heroLevel':
      if (!ours || event.text !== `Level ${HERO_ULT_UNLOCK_LEVEL}`) return null
      return { key, title: 'Ultimate unlocked', subtitle: 'R is ready', tone: 'epic', icon: 'star', voice: 'ultimate', priority: 4 }
    case 'wave':
      if (!ours || !/^Wave 1 /.test(event.text)) return null
      return { key, title: 'The armies march', subtitle: 'First wave deployed', tone: 'neutral', icon: 'horn', voice: 'armies-march', priority: 2 }
    case 'warden':
      if (event.side === undefined) return { key, title: 'The Warden awakens', subtitle: 'Strike it with your hero to claim its blessing', tone: 'neutral', icon: 'crystal', voice: 'warden-awakens', priority: 3 }
      return ours
        ? { key, title: "Warden's Blessing", subtitle: 'Your army hits 20% harder for 90s', tone: 'epic', icon: 'crystal', voice: 'warden-ally', priority: 6 }
        : { key, title: 'The enemy claims the Warden', subtitle: 'Their army hits 20% harder for 90s', tone: 'enemy', icon: 'crystal', voice: 'warden-enemy', priority: 6 }
    case 'phase': {
      const call = PHASE_CALLS[event.text]
      return call ? { key, ...call } : null
    }
    default:
      return null
  }
}

function crossed(percent: number, fired: number): number | null {
  let level: number | null = null
  for (const mark of KEEP_ALERT_LEVELS) if (mark < fired && percent < mark) level = mark
  return level
}

/** New announcements for this view, oldest first. Updates `memory` in place. */
export function collectAnnouncements(view: Pick<MatchView, 'side' | 'heroes' | 'events' | 'tick' | 'keeps' | 'winner'>, memory: AnnouncerMemory): Announcement[] {
  const out: Announcement[] = []
  for (const event of view.events) {
    if (event.id <= memory.lastEventId) continue
    memory.lastEventId = event.id
    // First blood is decided by the first kill even when it is too old to call out.
    const announcement = fromEvent(event, view, memory)
    if (announcement && view.tick - event.tick <= STALE_TICKS) out.push(announcement)
  }
  if (view.winner !== null) return out
  const own = view.keeps[view.side]
  const ownLevel = crossed(own.hp / Math.max(1, own.maxHp) * 100, memory.ownKeepFired)
  if (ownLevel !== null) {
    memory.ownKeepFired = ownLevel
    out.push({ key: `own-keep-${ownLevel}`, title: 'Your Keep is under siege', subtitle: `${ownLevel}% remaining`, tone: 'enemy', icon: 'keep', voice: 'keep-siege', priority: 5 + (75 - ownLevel) / 25 })
  }
  const enemy = view.keeps[view.side === 0 ? 1 : 0]
  if (enemy.visible) {
    const enemyLevel = crossed(enemy.hp / Math.max(1, enemy.maxHp) * 100, memory.enemyKeepFired)
    if (enemyLevel !== null) {
      memory.enemyKeepFired = enemyLevel
      out.push({ key: `enemy-keep-${enemyLevel}`, title: 'Enemy Keep breached', subtitle: `${enemyLevel}% remaining`, tone: 'ally', icon: 'crown', voice: 'enemy-keep', priority: 5 + (75 - enemyLevel) / 25 })
    }
  }
  return out
}
