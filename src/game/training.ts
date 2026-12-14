// Training Grounds: short scripted lessons played in the local sim.
// The contract between lesson content (src/game) and the lesson runner (src/client).
// Everything here is pure and deterministic so lessons can be tested headlessly.
import { TICK_RATE, UNIT, UNIT_KINDS, compositionSlots, keepVulnerability, unitStructureDamage } from './catalog.js'
import { applyCommand, createGame, heldWaveCount } from './sim.js'
import type { Command, Composition, GameState, HeroKind, Side, TurretSlot, Unit, UnitKind } from './types.js'

export type LessonId = string

// Everything the runner knows that a step predicate may need beyond the state.
export interface LessonContext {
  // Player (side 0) commands accepted by applyCommand since the lesson started, oldest first.
  commands: Command[]
  // Same list, but only those accepted since the current step became active.
  stepCommands: Command[]
  lessonStartTick: number
  stepStartTick: number
  // Client-only actions the sim never sees (e.g. 'scout'), reported since the step began.
  stepSignals?: string[]
}

export interface LessonStep {
  id: string
  // Short imperative for the objective tracker, e.g. "Add 2 archers to your wave".
  objective: string
  // One or two plain sentences that teach why. Shown on the coach card.
  coach: string
  // Optional CSS selector the runner spotlights (must exist in the match HUD).
  anchor?: string
  // Optional battlefield point the camera eases to when the step starts.
  focus?: { x: number; z?: number }
  // true: the sim waits on this card until the player presses "Got it" (no objective to do).
  // false/absent: the sim runs and the step completes when done() returns true.
  read?: boolean
  done?(state: GameState, ctx: LessonContext): boolean
}

export interface Lesson {
  id: LessonId
  title: string
  // One sentence for the lesson picker.
  blurb: string
  // Rough minutes, for the picker.
  minutes: number
  heroes: false | HeroKind
  // Called once on a fresh createGame() result before the first tick: gold, keep tier,
  // turrets, pre-placed units, enemy keep HP, wave timer, etc.
  setup(state: GameState): void
  // Called every tick for side 1 instead of the normal bot. Scripted, deterministic.
  enemy(state: GameState, side: Side): void
  steps: LessonStep[]
  // Lesson fails when this returns a reason (e.g. "Your Keep fell"). Optional.
  failed?(state: GameState, ctx: LessonContext): string | null
}

export function createLessonGame(lesson: Lesson): GameState {
  const state = createGame({ heroes: Boolean(lesson.heroes), heroClasses: [lesson.heroes || 'vanguard', 'vanguard'] })
  lesson.setup(state)
  // A setup may stage the board "as if at" a later minute (state.tick) so structures crack
  // like they would then. Play still starts at 0:00, so convert: shrink every structure's
  // HP by how much harder the same hits land at that minute, then rewind the clock.
  // The phase, clock, wave timer and late-game warnings stay those of a fresh match.
  const staged = state.tick
  if (staged > 0) {
    const wall = unitStructureDamage(staged) / unitStructureDamage(0)
    const keep = wall * keepVulnerability(staged) / keepVulnerability(0)
    const shrink = (target: { hp: number; maxHp: number }, by: number) => {
      target.maxHp = Math.max(1, Math.round(target.maxHp / by))
      target.hp = Math.max(0, Math.min(target.maxHp, Math.round(target.hp / by)))
    }
    for (const target of state.keeps) shrink(target, keep)
    for (const side of state.turrets) for (const turret of side) shrink(turret, wall)
    // The player's own Keep starts the lesson full; only the enemy shows its wear.
    state.keeps[0].maxHp = Math.max(1, state.keeps[0].hp)
    state.tick = 0
  }
  return state
}

// Stars: 3 for a clean clear, fewer when the player needed retries or lost a lot of Keep.
export function lessonStars(result: { keepFraction: number; retries: number }): 1 | 2 | 3 {
  if (result.retries === 0 && result.keepFraction >= .75) return 3
  if (result.retries <= 1 && result.keepFraction >= .4) return 2
  return 1
}

// Lessons that end with a Keep kill stage their structures as if at 12:00, when they take
// real damage; createLessonGame turns that into worn-down HP and starts the clock at 0:00.
const LATE_TICK = 12 * 60 * TICK_RATE
const keepFell = (state: GameState): string | null =>
  state.keeps[0].hp <= 0 ? 'Your Keep fell. Take a breath, then try again.' : null

const sameComposition = (a: Composition, b: Composition) => UNIT_KINDS.every(kind => (a[kind] ?? 0) === (b[kind] ?? 0))

// Enemy scripts only ever move side 1, and only with accepted commands, so they stay
// deterministic and replayable. Setting the same draft twice is a no-op.
function draft(state: GameState, side: Side, composition: Composition) {
  if (sameComposition(state.players[side].composition, composition)) return
  applyCommand(state, side, { type: 'composition', composition })
}

// A fixed list of wave drafts, one per deployment, holding the last draft until stopAfter.
function wavePlan(plans: Composition[], stopAfter = plans.length) {
  return (state: GameState, side: Side) => {
    if (state.wave >= stopAfter) draft(state, side, {})
    else draft(state, side, plans[Math.min(state.wave, plans.length - 1)])
  }
}

function onlyFirstWave(composition: Composition) {
  return (state: GameState, side: Side) => {
    if (state.wave >= 1) draft(state, side, {})
    else draft(state, side, composition)
  }
}

function place(state: GameState, side: Side, kind: UnitKind, x: number, z = 0, stance: Unit['stance'] = 'march', hp?: number) {
  const maxHp = UNIT[kind].hp
  state.units.push({
    id: state.nextId++, side, kind, wave: state.wave, x, z,
    hp: hp ?? maxHp, maxHp, nextAttack: 0, slowUntil: 0, stance,
  })
}

function hurtTurret(state: GameState, side: Side, slot: TurretSlot, fraction: number) {
  const turret = state.turrets[side][slot]
  turret.hp = Math.max(0, Math.round(turret.maxHp * fraction))
}

const readStep = (id: string, objective: string, coach: string, extra: Partial<LessonStep> = {}): LessonStep =>
  ({ id, objective, coach, read: true, ...extra })

const hasCommand = (ctx: LessonContext, predicate: (command: Command) => boolean) => ctx.stepCommands.some(predicate)
const shotAbility = (ctx: LessonContext, ability: 'rally' | 'bombard' | 'repair' | 'recall') =>
  hasCommand(ctx, command => command.type === 'ability' && command.ability === ability)

export const LESSONS: Lesson[] = [
  {
    id: 'first-wave',
    title: 'Your first wave',
    blurb: 'Meet your Keep, add two units, and break a wounded turret.',
    minutes: 2,
    heroes: false,
    setup(state) {
      state.players[0].gold = 300
      state.players[0].composition = { footman: 1 }
      state.players[1].gold = 120
      state.players[1].composition = { footman: 1 }
      // A wounded outer turret so the first wave can finish the job.
      state.turrets[1][0].hp = 90
    },
    enemy: onlyFirstWave({ footman: 1 }),
    steps: [
      readStep('welcome', 'Meet your Keep', 'This is your Keep. If it falls, you lose. Every 15 seconds it sends your wave down the lane, and the soldiers fight on their own.', { focus: { x: -60 } }),
      {
        id: 'add-footman',
        objective: 'Add a second footman to your wave',
        coach: 'Your wave already has one footman. Tap + on the Footman card for another: footmen are cheap front-line fighters who soak hits.',
        anchor: '.slc-unit[data-unit="footman"]',
        done: state => (state.players[0].composition.footman ?? 0) >= 2,
      },
      {
        id: 'add-archer',
        objective: 'Add an archer to your wave',
        coach: 'Archers stand behind the front line and shoot. One footman in front plus one archer behind is a solid start.',
        anchor: '.slc-unit[data-unit="archer"]',
        done: state => (state.players[0].composition.archer ?? 0) >= 1,
      },
      {
        id: 'watch-wave',
        objective: 'Watch your wave deploy',
        coach: 'Your wave marches by itself. You do not need to steer individual soldiers.',
        focus: { x: -30 },
        done: state => state.units.some(unit => unit.side === 0),
      },
      {
        id: 'first-fight',
        objective: 'Watch your wave win its first fight',
        coach: 'Your units pick targets on their own. More units in the lane usually beats fewer units.',
        focus: { x: -8 },
        done: state => state.players[0].stats.kills >= 1,
      },
      {
        id: 'break-turret',
        objective: 'Knock down their wounded Outer turret',
        coach: 'That turret is nearly broken. Push now and it falls, which opens the road toward their Keep.',
        focus: { x: 17 },
        done: state => state.turrets[1][0].destroyedAt !== null,
      },
    ],
    failed: keepFell,
  },
  {
    id: 'gold-and-keep',
    title: 'Gold and your Keep',
    blurb: 'Turn piled-up gold into a Keep upgrade, a full wave, and a Mine.',
    minutes: 3,
    heroes: false,
    setup(state) {
      state.tick = LATE_TICK
      state.players[0].gold = 620
      state.players[0].composition = {}
      state.players[1].gold = 900
      state.players[1].keep = 2
      state.keeps[1].hp = 900
      hurtTurret(state, 1, 0, .45)
      hurtTurret(state, 1, 1, .55)
      hurtTurret(state, 1, 2, .6)
    },
    // The rival's waves grow, so a player who only sits on gold gets pushed back.
    enemy: wavePlan([
      { footman: 2 },
      { footman: 3, archer: 1 },
      { footman: 3, archer: 2, shieldbearer: 1 },
    ], 8),
    steps: [
      readStep('gold', 'Read the gold counter', 'Gold piles up when you do not spend it. A Keep II costs 340 gold and adds three wave slots plus stronger units. Gold sitting in the bank wins nothing.', { anchor: '.slc-meta [data-ref="gold"]' }),
      {
        id: 'upgrade-keep',
        objective: 'Upgrade your Keep to II',
        coach: 'Open the Keep tab and buy the Keep upgrade. More slots mean a bigger wave every few seconds.',
        anchor: '[data-ref="economyGrid"] .slc-upgrade:nth-child(1)',
        done: state => state.players[0].keep >= 2,
      },
      {
        id: 'fill-slots',
        objective: 'Fill all 9 wave slots',
        coach: 'You just unlocked slots. Empty slots are free damage you are leaving at home, so add units until the slot meter is full.',
        anchor: '.slc-tab[data-tab="army"]',
        done: state => compositionSlots(state.players[0].composition) >= 9,
      },
      {
        id: 'buy-mine',
        objective: 'Buy a Mine for steady income',
        coach: 'A Mine pays out every second for the rest of the match. It is the best gold you will ever spend.',
        anchor: '[data-ref="economyGrid"] .slc-upgrade:nth-child(2)',
        done: state => state.players[0].mine >= 1,
      },
      {
        id: 'break-keep',
        objective: 'Break their Keep',
        coach: 'Your fuller waves should now carry the lane. Stay on the attack.',
        focus: { x: 65 },
        done: state => state.winner === 0,
      },
    ],
    failed: keepFell,
  },
  {
    id: 'defenses',
    title: 'Your defenses',
    blurb: 'Rebuild a fallen turret, upgrade one, swap one to Frost, and repair.',
    minutes: 3,
    heroes: false,
    setup(state) {
      state.players[0].keep = 2
      state.players[0].gold = 620
      // The Outer turret fell in the last assault and its rebuild timer has passed.
      state.turrets[0][0].hp = 0
      state.turrets[0][0].destroyedAt = -10000
      hurtTurret(state, 0, 1, .45)
      state.players[1].gold = 400
    },
    enemy: wavePlan([
      { footman: 2, archer: 1 },
      { footman: 2, archer: 2 },
    ], 6),
    steps: [
      readStep('turrets', 'Read your turret line', 'Three turrets guard your half. Outer meets them first, Inner backs it up, and Gate is the last wall before your Keep. Open the Defenses tab to work on them.', { anchor: '.slc-tab[data-tab="defenses"]', focus: { x: -34 } }),
      {
        id: 'rebuild-outer',
        objective: 'Rebuild your fallen Outer turret',
        coach: 'Your Outer turret is down. Rebuild it to plug the lane before the next wave arrives.',
        anchor: '.slc-panel-defenses .slc-turret:nth-child(1)',
        focus: { x: -17 },
        done: state => state.turrets[0][0].destroyedAt === null && state.turrets[0][0].hp > 0,
      },
      {
        id: 'upgrade-inner',
        objective: 'Upgrade your Inner turret to tier 2',
        coach: 'A higher tier adds damage and health. Tier 2 is your current Keep cap.',
        anchor: '.slc-panel-defenses .slc-turret:nth-child(2)',
        focus: { x: -34 },
        done: state => state.turrets[0][1].tier >= 2,
      },
      {
        id: 'swap-gate',
        objective: 'Swap your Gate turret to Frost',
        coach: 'Frost slows a rush so your other turrets can keep shooting. Mortar splashes tight clumps. Arrow is steady single-target damage. The swap takes 15 seconds.',
        anchor: '.slc-panel-defenses .slc-turret:nth-child(3)',
        focus: { x: -51 },
        done: state => state.turrets[0][2].kind === 'frost',
      },
      {
        id: 'repair-inner',
        objective: 'Use Repair on a damaged turret',
        coach: 'Repair heals a turret over 8 seconds and costs no gold. Use it before a damaged turret is lost for 45 seconds.',
        anchor: '.slc-ability[data-ability="repair"]',
        done: (_state, ctx) => shotAbility(ctx, 'repair'),
      },
      {
        id: 'hold-line',
        objective: 'Hold the line',
        coach: 'Turrets buy time for your waves. As long as a few of them stand, the lane stays yours.',
        focus: { x: -34 },
        done: state => state.winner !== null || state.wave >= 8,
      },
    ],
    failed: keepFell,
  },
  {
    id: 'counters',
    title: 'Read and counter',
    blurb: 'Scout their formation and answer cavalry, archers, and clumps with the right units.',
    minutes: 3,
    heroes: false,
    setup(state) {
      state.tick = LATE_TICK
      state.players[0].keep = 3
      state.players[0].gold = 800
      state.players[0].composition = { footman: 1 }
      state.players[1].keep = 2
      state.players[1].gold = 900
      state.keeps[1].hp = 1200
      hurtTurret(state, 1, 0, .4)
      hurtTurret(state, 1, 1, .5)
      hurtTurret(state, 1, 2, .6)
    },
    // Cavalry, then archers, then a footman clump. Each one has a clean answer.
    enemy: wavePlan([
      { cavalry: 2, footman: 1 },
      { cavalry: 2, footman: 2 },
      { archer: 4, footman: 2 },
      { archer: 4, footman: 2 },
      { footman: 5, archer: 2 },
      { footman: 5, archer: 3 },
    ], 8),
    steps: [
      {
        id: 'scout',
        objective: 'Scout their formation',
        coach: 'Tap Scout to read the enemy draft. The report names the biggest group and suggests a counter. Scout as often as you like; it is free.',
        anchor: '.slc-scout',
        done: (_state, ctx) => Boolean(ctx.stepSignals?.includes('scout')),
      },
      {
        id: 'answer-cavalry',
        objective: 'Add 2 shieldbearers to blunt their cavalry',
        coach: 'Cavalry flanks ranged units and dies to a wall of shields. Shieldbearers also soak turret fire.',
        anchor: '.slc-unit[data-unit="shieldbearer"]',
        done: state => (state.players[0].composition.shieldbearer ?? 0) >= 2,
      },
      {
        id: 'answer-archers',
        objective: 'Add 2 cavalry to run down their archers',
        coach: 'Cavalry closes the gap fast and shreds archers before they can shoot much.',
        anchor: '.slc-unit[data-unit="cavalry"]',
        done: state => (state.players[0].composition.cavalry ?? 0) >= 2,
      },
      {
        id: 'answer-clump',
        objective: 'Add a mage to punish their clump',
        coach: 'Mages deal damage in an area, so they love a tight group of footmen. One mage is enough to make a clump pay.',
        anchor: '.slc-unit[data-unit="mage"]',
        done: state => (state.players[0].composition.mage ?? 0) >= 1,
      },
      {
        id: 'break-keep',
        objective: 'Break their Keep with your counter wave',
        coach: 'Your counters should win the lane fights now. Push while their preferred troops are dead.',
        focus: { x: 65 },
        done: state => state.winner === 0,
      },
    ],
    failed: keepFell,
  },
  {
    id: 'hold-and-release',
    title: 'Hold and release',
    blurb: 'Stack three waves at midfield, then release them together to crack a turret line.',
    minutes: 3,
    heroes: false,
    setup(state) {
      state.tick = LATE_TICK
      state.players[0].keep = 2
      state.players[0].gold = 420
      state.players[0].composition = { footman: 2, archer: 2 }
      state.players[1].gold = 500
      state.keeps[1].hp = 1100
      hurtTurret(state, 1, 0, .35)
      hurtTurret(state, 1, 1, .55)
      hurtTurret(state, 1, 2, .7)
    },
    // A steady trickle keeps the lane busy but cannot survive a stacked push.
    enemy: wavePlan([
      { footman: 1, archer: 1 },
    ], 12),
    steps: [
      readStep('hold', 'Meet the Hold button', 'Hold parks every new wave at midfield instead of marching it in. Release sends everything you have held at once.', { anchor: '.slc-posture [data-posture="hold"]' }),
      {
        id: 'set-hold',
        objective: 'Set your posture to Hold',
        coach: 'Press Hold. Your next waves will gather at midfield and wait for your order.',
        anchor: '.slc-posture [data-posture="hold"]',
        done: state => state.players[0].posture === 'hold',
      },
      {
        id: 'stack-three',
        objective: 'Gather 3 formations at midfield',
        coach: 'Each held wave costs some income, so do not wait forever. Three waves is the classic stacking point.',
        focus: { x: 0 },
        done: state => heldWaveCount(state, 0, true) >= 3,
      },
      {
        id: 'release',
        objective: 'Release all three at once',
        coach: 'Press Release. Three waves arriving together hit like one much larger army.',
        anchor: '.slc-release',
        done: (_state, ctx) => hasCommand(ctx, command => command.type === 'release'),
      },
      {
        id: 'break-turret',
        objective: 'Break their Outer turret',
        coach: 'The stacked wave should overwhelm one turret before it can pick units off one at a time.',
        focus: { x: 17 },
        done: state => state.turrets[1][0].destroyedAt !== null,
      },
      {
        id: 'break-keep',
        objective: 'Take their Keep',
        coach: 'Keep the pressure on. A released stack that lives past the turret line can end the match.',
        focus: { x: 65 },
        done: state => state.winner === 0,
      },
    ],
    failed: keepFell,
  },
  {
    id: 'abilities',
    title: 'Abilities',
    blurb: 'Rally a push, aim Bombard, Recall a stranded stack, and Repair a turret.',
    minutes: 3,
    heroes: false,
    setup(state) {
      state.tick = LATE_TICK
      state.players[0].keep = 2
      state.players[0].gold = 500
      // No automatic waves: the pre-placed formation is the whole army here, so
      // nothing wins the match on its own while the cards are being read.
      state.players[0].composition = {}
      // A formation holding at midfield so every ability has a legal target and
      // nothing pushes on its own while the player reads the cards.
      place(state, 0, 'footman', -2, 0, 'hold')
      place(state, 0, 'footman', -2, -1.3, 'hold')
      place(state, 0, 'footman', -2, 1.3, 'hold')
      place(state, 0, 'archer', -2, .65, 'hold')
      place(state, 0, 'archer', -2, -1.95, 'hold')
      // A wounded turret and a clump of enemies worth bombing.
      hurtTurret(state, 0, 1, .55)
      place(state, 1, 'footman', 8)
      place(state, 1, 'footman', 9.3)
      place(state, 1, 'footman', 6.7)
      place(state, 1, 'archer', 5.5)
      state.players[1].gold = 200
      state.players[1].composition = { footman: 2, archer: 1 }
    },
    // Two more small waves keep the fight going after the first clump is gone.
    enemy: wavePlan([{ footman: 2, archer: 1 }], 3),
    steps: [
      readStep('abilities', 'Meet your abilities', 'Four buttons sit above the lane: Rally, Bombard, Repair, and Recall. Each has a long cooldown, so make each one count.', { anchor: '.slc-abilities' }),
      {
        id: 'rally',
        objective: 'Use Rally on your formation',
        coach: 'Rally speeds your lead wave by 30% for 10 seconds. Use it to win a race to a turret or to close on archers.',
        anchor: '.slc-ability[data-ability="rally"]',
        done: (_state, ctx) => shotAbility(ctx, 'rally'),
      },
      {
        id: 'bombard',
        objective: 'Aim Bombard at their clump',
        coach: 'Bombard lands after 2 seconds. Aim where their troops are packed, or on a turret you want to crack.',
        anchor: '.slc-ability[data-ability="bombard"]',
        done: (_state, ctx) => hasCommand(ctx, command => command.type === 'ability' && command.ability === 'bombard' && command.x !== undefined),
      },
      {
        id: 'recall',
        objective: 'Recall a held stack to your gate',
        coach: 'Recall pulls every held formation back to your gate. It is the emergency brake when a push is about to be swallowed.',
        anchor: '.slc-ability[data-ability="recall"]',
        done: (_state, ctx) => shotAbility(ctx, 'recall'),
      },
      {
        id: 'repair',
        objective: 'Repair a damaged turret',
        coach: 'Repair heals a chosen turret over 8 seconds. Save it for a turret about to fall.',
        anchor: '.slc-ability[data-ability="repair"]',
        done: (_state, ctx) => shotAbility(ctx, 'repair'),
      },
      {
        id: 'clear-the-attack',
        objective: 'Wipe out their attack',
        coach: 'A rally and a well-placed Bombard turn a close fight into a clean wipe. Watch your turrets finish the survivors.',
        focus: { x: 4 },
        done: state => state.players[0].stats.kills >= 8,
      },
    ],
    failed: keepFell,
  },
  {
    id: 'heroes',
    title: 'Your hero',
    blurb: 'Move Mira the Ranger, attack, cast a skill, recall, and level up.',
    minutes: 3,
    heroes: 'ranger',
    setup(state) {
      state.players[0].gold = 300
      const hero = state.heroes?.[0]
      if (hero) {
        // A step or two from level 2, so a short fight finishes the lesson.
        hero.xp = 70
      }
      // Wounded enemies near the hero give it something to hit.
      place(state, 1, 'footman', -44, 0, 'march', 46)
      place(state, 1, 'footman', -42, 1.3, 'march', 46)
      place(state, 1, 'archer', -41, -1.3, 'march', 28)
      place(state, 1, 'footman', -38, 0, 'march', 46)
      place(state, 1, 'archer', -36, 1.3, 'march', 28)
      place(state, 1, 'footman', -34, -1.3, 'march', 46)
      state.players[1].gold = 60
      state.players[1].composition = {}
    },
    enemy: onlyFirstWave({}),
    steps: [
      readStep('hero', 'Meet Mira the Ranger', 'Your hero is a single unit you control directly. She is strong, but she is not an army. Right-click or tap the field to move her.', { anchor: '#hero-hud .hero-skills', focus: { x: -55 } }),
      {
        id: 'move',
        objective: 'Move Mira toward the fight',
        coach: 'Right-click or tap the field to set her destination. She walks there on her own.',
        focus: { x: -40 },
        done: (_state, ctx) => hasCommand(ctx, command => command.type === 'hero-move'),
      },
      {
        id: 'attack',
        objective: 'Attack an enemy',
        coach: 'Right-click an enemy to attack it, or use the attack command. Mira shoots from range.',
        focus: { x: -42 },
        done: (_state, ctx) => hasCommand(ctx, command => command.type === 'hero-attack'),
      },
      {
        id: 'skill',
        objective: 'Cast Piercing Arrow',
        coach: 'Skills sit above the lane on Mira\'s bar. Piercing Arrow hits everything in a line.',
        anchor: '#hero-hud .hero-skills',
        done: (_state, ctx) => hasCommand(ctx, command => command.type === 'hero-skill' && command.skill === 0),
      },
      {
        id: 'recall',
        objective: 'Recall Mira to your gate',
        coach: 'Recall channels for 4 seconds to bring her home. Use it when she is hurt or far from safety.',
        anchor: '.hero-recall',
        done: (_state, ctx) => hasCommand(ctx, command => command.type === 'hero-recall'),
      },
      {
        id: 'level',
        objective: 'Reach level 2',
        coach: 'Heroes gain XP by fighting. Levels add health and unlock the ultimate at level 4.',
        anchor: '#hero-hud .hero-vitals',
        done: state => (state.heroes?.[0].level ?? 1) >= 2,
      },
    ],
    failed: keepFell,
  },
  {
    id: 'final-exam',
    title: 'Final exam',
    blurb: 'A short real match. Use everything you learned and break their Keep.',
    minutes: 4,
    heroes: false,
    setup(state) {
      state.tick = LATE_TICK
      state.players[0].gold = 480
      state.players[1].gold = 500
      // Both Keeps have been worn down, so the match can finish in a few minutes.
      state.keeps[0].hp = 3200
      state.keeps[1].hp = 2600
      hurtTurret(state, 1, 0, .8)
      hurtTurret(state, 1, 1, .9)
      hurtTurret(state, 1, 2, 1)
    },
    // A plain, patient opponent: no holds, no upgrades, just waves.
    enemy: wavePlan([
      { footman: 2, archer: 1 },
      { footman: 2, archer: 2 },
    ], 12),
    steps: [
      readStep('brief', 'Read the briefing', 'This is a real match. Upgrade your Keep when you pass 300 gold. Buy a Mine when you can spare it. In online matches you can also give an AI general plain-language orders in the box below.', { anchor: '.slc-aiform' }),
      {
        id: 'upgrade-keep',
        objective: 'Upgrade your Keep to II',
        coach: 'Do it early. The extra slots matter more than saving the gold.',
        anchor: '[data-ref="economyGrid"] .slc-upgrade:nth-child(1)',
        done: state => state.players[0].keep >= 2,
      },
      {
        id: 'fill-slots',
        objective: 'Fill all 9 wave slots',
        coach: 'A full wave every 15 seconds is how you actually apply pressure.',
        anchor: '.slc-tab[data-tab="army"]',
        done: state => compositionSlots(state.players[0].composition) >= 9,
      },
      {
        id: 'buy-mine',
        objective: 'Buy a Mine',
        coach: 'More income means a bigger wave every few seconds. It pays for itself quickly.',
        anchor: '[data-ref="economyGrid"] .slc-upgrade:nth-child(2)',
        done: state => state.players[0].mine >= 1,
      },
      {
        id: 'break-keep',
        objective: 'Break their Keep',
        coach: 'That is the whole game. Keep your waves full and your Keep standing.',
        focus: { x: 65 },
        done: state => state.winner === 0,
      },
    ],
    failed: keepFell,
  },
]

export const lessonById = (id: LessonId) => LESSONS.find(lesson => lesson.id === id)
