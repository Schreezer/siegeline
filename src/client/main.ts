import {
  ENDGAME_WAVE_SECONDS, FIRST_WAVE_AT, HOLD_UPKEEP, KEEP_VULNERABILITY_RAMP_END, KEEP_X, MAX_MINUTE, MAX_TICKS, OVERTIME_MINUTE, OVERTIME_SPEED_BOOST,
  PHASE_NAMES, REBUILD_HEALTH, STRUCTURE_RAMP_END, SUDDEN_AT, SUDDEN_MINUTE, TICK_RATE, UNIT, WAVE_SECONDS, compositionCost, incomeAfterUpkeep, isEndgame, otherSide, waveTicks, direction as sideDirection,
} from '../game/catalog.js'
import { createBot } from '../game/bot.js'
import { DEFAULT_DIFFICULTY, DIFFICULTIES, DIFFICULTY_LABELS, isDifficulty } from '../game/difficulty.js'
import { WARDEN_RADIUS } from '../game/warden.js'
import { FLASH_RANGE, HERO, HERO_DEPTH, HERO_ULT_UNLOCK_LEVEL, heroAtShop, heroSkillUnlocked } from '../game/heroes.js'
import { keepDamageDealt } from '../game/outcome.js'
import { matchView } from '../game/protocol.js'
import type { HeroView, MatchView, ServerMessage } from '../game/protocol.js'
import { scoutReport } from '../game/scout.js'
import { applyCommand, createGame, heldWaveCount, stepGame } from '../game/sim.js'
import { createLessonGame } from '../game/training.js'
import type { Lesson } from '../game/training.js'
import { HERO_KINDS, type Ability, type Command, type GameState, type HeroGear, type HeroKind, type HeroPoint, type HeroSkill, type Personality, type GameEvent } from '../game/types.js'
import { isHeroKind } from '../game/validate.js'
import { createArena } from './arena.js'
import { createCombatAudio } from './combat-audio.js'
import { createConnection, createHostedConnection } from './connection.js'
import { setArmyDistanceScale, setViewInsets } from './camera.js'
import { createConfirm } from './confirm.js'
import { createConsole } from './console.js'
import { heroAimPreview } from './hero-effects.js'
import { createHeroHud } from './hero-hud.js'
import { applyRankResult, rankEmblem, rankFor, readRank, type RankResult } from './rank.js'
import { displayFlag, graphicsSetting, setDisplayFlag, setGraphicsSetting, type GraphicsSetting } from './display-settings.js'
import { recapHtml, recapRows } from './death-recap.js'
import { endMessage, formatFeedEvent, keepAlertLevel, turretFallToast } from './hero-readability.js'
import { createMinimap } from './minimap.js'
import { createPhone, enterLandscapeFullscreen, leaveLandscapeFullscreen, rotateBlocked, type PhoneMode } from './phone.js'
import { createPlanner } from './plans.js'
import { recordedSpeechRecognition, recordingFormat, uploadRecording } from './recorded-speech.js'
import { createSound, type VolumeKind } from './sound.js'
import { createTraining } from './training.js'
import { UPKEEP_HINT, treasuryState } from './treasury.js'
import { createTutorial } from './tutorial.js'
import { browserVoiceRecognitionFactory, voiceRecognitionSupported } from './voice.js'
import './style.css'
import './phone.css'
import './desktop.css'
import './announcer.css'
import { collectAnnouncements, freshAnnouncerMemory, type Announcement } from './announcements.js'
import { createAnnouncer } from './announcer.js'
import { freshMatchRecord, keepChart, recordView, resultRows } from './match-stats.js'
import { heroColor, heroCrest, skillIcon } from './skill-icons.js'
import { scoreboardHtml } from './scoreboard.js'
import { addHistory, readHistory, summarize, type MatchEntry } from './history.js'
import { installTooltips } from './tooltip.js'
import { registerGameTips } from './tips.js'

const root = document.querySelector<HTMLElement>('#app')!
const crest = '<span class="crest" aria-hidden="true"><i></i><i></i><i></i></span>'
const phaseKeys = Object.keys(PHASE_NAMES)
const LATE_BANNER_TICKS = 30 * TICK_RATE
const damageFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
const heroClasses = { vanguard: 'Vanguard · Tank', ranger: 'Ranger · Marksman', arcanist: 'Arcanist · Area damage', engineer: 'Engineer · Siege support' }
root.innerHTML = `
  <header class="topbar">
    <a class="brand" href="/" aria-label="Siegeline home">${crest}<span>SIEGELINE</span></a>
    <button type="button" class="utility menu-toggle" id="menu" aria-label="Menu" aria-expanded="false" aria-controls="tools"><span aria-hidden="true"></span></button>
    <nav class="tools" id="tools" aria-label="Game utilities">
      <button type="button" class="utility" id="help" aria-label="Field guide"><span class="long-label">Field guide</span><span class="short-label">Guide</span></button>
      <button type="button" class="utility" id="settings" aria-label="Settings"><span class="long-label">Settings</span><span class="short-label">Settings</span></button>
      <button type="button" class="utility" id="sound" aria-pressed="false">Sound off</button>
      <button type="button" class="utility" id="music" aria-pressed="false">Music off</button>
      <button type="button" class="utility" id="score-button" aria-label="Scoreboard (hold Tab)" aria-pressed="false" hidden><span class="long-label">Scoreboard</span><span class="short-label">Score</span></button>
      <button type="button" class="utility" id="plans" aria-label="Standing orders" hidden><span class="long-label">Standing orders</span><span class="short-label">Orders</span></button>
      <button type="button" class="utility back" id="back" aria-label="Leave match" hidden><span class="long-label">Leave match</span><span class="short-label">Leave</span></button>
    </nav>
  </header>
  <div class="stage">
    <div id="connection-banner" class="connection-banner" role="alert" hidden>
      <span>Connection lost — retrying…</span>
      <button type="button" id="banner-leave" class="secondary">Leave match</button>
    </div>
    <section class="match-header" id="match-header" aria-label="Match status">
      <div class="faction faction-left">
        <span class="faction-icon">${crest}</span>
        <div><span id="left-status" class="eyebrow">VERDANT</span><strong id="left-name">Verdant Keep</strong></div>
        <div class="keep-health"><b id="left-health"></b><span id="left-hp">100%</span></div>
      </div>
      <div class="match-clock">
        <span id="phase" class="eyebrow">OPENING</span>
        <strong id="clock">00:00</strong>
        <ol class="phases" id="phases" aria-label="Match phases">
          ${Object.values(PHASE_NAMES).map((name, index) => `<li ${index === 0 ? 'class="current" ' : ''}title="${name}"></li>`).join('')}
        </ol>
        <div class="buff-strip" id="buff-strip" aria-live="polite" hidden></div>
      </div>
      <div class="faction faction-right">
        <span class="faction-icon">${crest}</span>
        <div><span id="right-status" class="eyebrow">EMBER</span><strong id="right-name">Ember Keep</strong></div>
        <div class="keep-health"><b id="right-health"></b><span id="right-hp">100%</span></div>
      </div>
    </section>
    <section class="endgame-banner" id="endgame-banner" aria-label="Endgame phase" hidden>
      <div role="status"><strong id="endgame-phase"></strong><span id="endgame-rule"></span></div>
      <span class="endgame-timer" id="endgame-timer" role="timer" aria-label="Time remaining in phase"></span>
    </section>
    <div class="field-layout">
      <section id="field" class="field" aria-label="Ashenfall battlefield">
        <div class="field-top">
          <div class="map-name"><span class="map-glyph">◇</span> <span>ASHENFALL PASS</span></div>
          <div class="camera-controls">
            <button id="quick-cast" type="button" class="field-control" aria-pressed="false" title="Cast hero skills immediately at the cursor when pressing Q, W, E, or R" hidden>Quick cast</button>
            <button id="follow" type="button" class="field-control" aria-pressed="false" title="Toggle hero follow (F)" hidden>Follow hero</button>
            <button id="zoom" type="button" class="field-control" aria-pressed="false" hidden>Zoom in</button>
          </div>
        </div>
        <div id="target-hint" class="target-hint" hidden></div>
        <div id="versus" class="versus" aria-hidden="true" hidden></div>
        <div id="respawn" class="respawn" role="status" hidden><span class="eyebrow">YOUR ARMY FIGHTS ON</span><strong>Respawning in <b id="respawn-time">0</b></strong><div id="death-recap" class="death-recap"></div></div>
        <div id="hero-hud" class="hero-hud" aria-label="Hero skills" hidden></div>
        <button type="button" id="minimap" class="minimap" aria-label="Battlefield map. Select a position to move the camera." hidden></button>
        <div class="phone-rail" id="phone-rail" hidden>
          <button type="button" class="rail-button" id="quick-suggest" title="Fill the draft with a composition that fits this Keep tier and gold income">Suggest wave</button>
          <button type="button" class="rail-button" id="open-army" aria-expanded="false" aria-controls="orders">Army</button>
          <button type="button" class="rail-button" id="open-general" aria-expanded="false" aria-controls="orders">General</button>
        </div>
        <div class="field-bottom" id="field-bottom" hidden>
          <span id="live-status"><i></i> Live</span><span id="army-count"></span>
        </div>
        <section class="lobby" id="lobby" aria-label="Siegeline lobby">
          <div class="lobby-content">
            <div class="lobby-insignia">${crest}</div>
            <h1>Siegeline</h1>
            <p>Build your army. Hold the pass. Break the keep.</p>
            <form id="invite-gate" class="lobby-actions" hidden>
              <label for="access-code">Arena code</label>
              <input id="access-code" type="password" name="invite" required maxlength="128" autocomplete="off" spellcheck="false">
              <button id="unlock" class="primary" type="submit">Unlock arena</button>
            </form>
            <div class="lobby-actions" id="lobby-actions" hidden>
              <button id="solo" class="primary" type="button">Play vs AI <span aria-hidden="true">→</span></button>
              <button id="training" class="training-button" type="button"><span class="training-button-glyph" aria-hidden="true">✦</span> Training <small>Learn</small></button>
              <button id="create" class="secondary" type="button">Invite a friend</button>
              <button id="quick" class="secondary" type="button">Quick match</button>
            </div>
            <div class="lobby-actions" id="invite-actions" hidden>
              <button type="button" id="join-invite" class="primary">Join battle <span aria-hidden="true">→</span></button>
              <button type="button" id="decline-invite" class="secondary">Back</button>
            </div>
            <form id="code-join" class="lobby-actions" hidden>
              <label for="room-code">Friend's room code</label>
              <input id="room-code" name="room" required maxlength="6" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="ABC234">
              <button type="submit" class="secondary">Join</button>
            </form>
            <div class="lobby-secondary" id="match-options">
              <div class="lobby-option" id="difficulty-option">
                <label for="difficulty">AI difficulty</label>
                <select id="difficulty">
                  ${DIFFICULTIES.map(level => `<option value="${level}"${level === DEFAULT_DIFFICULTY ? ' selected' : ''}>${DIFFICULTY_LABELS[level]}</option>`).join('')}
                </select>
              </div>
              <div class="lobby-option" id="heroes-option">
                <label class="hero-toggle"><input id="heroes-enabled" type="checkbox"> Heroes</label>
              </div>
              <div class="lobby-option" id="hero-picker" hidden>
                <label for="hero-class">Choose hero</label>
                <select id="hero-class">
                  ${HERO_KINDS.map(kind => `<option value="${kind}">${heroClasses[kind]}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="hero-cards" id="hero-cards" role="radiogroup" aria-label="Choose hero" hidden></div>
            <div class="lobby-record" id="lobby-record" hidden></div>
            <aside class="whats-new" id="whats-new" hidden aria-label="What's new">
              <span class="eyebrow">WHAT'S NEW</span>
              <p>Heroes get gear, skill ranks (Shift+Q/W/E), Flash on D, kill streaks and the Warden at 3:00. Every match now counts toward a ranked ladder against the AI.</p>
              <button type="button" class="link-button" id="whats-new-close">Got it</button>
            </aside>
            <p class="training-nudge" id="training-nudge" hidden>New here? <button type="button" id="training-nudge-start">Start with Training</button></p>
            <p id="lobby-info" class="lobby-info" role="status"></p>
            <p class="landscape-note" id="landscape-note">Best played in landscape — turn your phone sideways.</p>
            <div id="waiting-actions" class="lobby-actions" hidden>
              <button id="copy-invite" class="primary" type="button" hidden>Copy invite link</button>
              <button id="cancel" class="secondary" type="button">Cancel</button>
            </div>
          </div>
        </section>
        <section class="result" id="result" aria-label="Match result" hidden>
          <div><span class="eyebrow">THE SIEGE ENDS</span><h2 id="result-title"></h2><p id="result-copy"></p>
          <dl class="result-damage" id="result-damage" aria-label="Damage dealt to enemy Keep" hidden>
            <div><dt>Keep damage you dealt</dt><dd id="result-own-damage"></dd></div>
            <div><dt>Keep damage rival dealt</dt><dd id="result-enemy-damage"></dd></div>
          </dl>
          <div class="result-stats" id="result-stats" hidden></div>
          <div class="result-rank" id="result-rank" hidden></div>
          <div class="lobby-actions"><button class="primary" id="return" type="button">Back to lobby</button>
          <button class="secondary" id="review-field" type="button">Review battlefield</button></div></div>
        </section>
        <div id="pause-veil" class="pause-veil" hidden>
          <div><span class="eyebrow">LOCAL BATTLE</span><strong>Paused</strong><span>The battle resumes when you return to this tab.</span></div>
        </div>
      </section>
      <p class="field-ticker" id="field-ticker"></p>
      <aside id="dispatch" class="dispatch" aria-label="Field dispatch" hidden>
        <div class="dispatch-heading"><h2>Field dispatch</h2><button type="button" id="scout" class="utility">Scout</button></div>
        <div class="income" id="treasury">
          <div><span class="eyebrow">TREASURY</span><strong><i></i><span id="gold">300</span></strong></div>
          <span id="income"></span>
        </div>
        <p class="wave-warning" id="wave-warning" role="status" hidden></p>
        <div class="next-wave">
          <div><span class="eyebrow" id="wave-index">WAVE 01</span><strong id="next-wave">in 8s</strong></div>
          <div class="wave-track"><i id="wave-progress"></i></div>
        </div>
        <div id="scout-line" class="scout-line" hidden><span class="eyebrow">LAST SCOUT REPORT</span><p></p></div>
        <ol id="feed" class="feed"></ol>
        <div id="rival-line" class="rival-line" hidden><span class="eyebrow">RIVAL GENERAL</span><p></p></div>
      </aside>
    </div>
    <div id="orders" hidden></div>
    <div role="status" id="toast" class="toast" hidden></div>
    <aside id="scoreboard" class="scoreboard" aria-label="Scoreboard" hidden></aside>
    <div id="review-bar" class="review-bar" role="status" hidden><span>Reviewing the battlefield · the match is over</span><button type="button" class="secondary" id="review-results">Results</button><button type="button" class="primary" id="review-lobby">Back to lobby</button></div>
    <footer class="lobby-footer" id="lobby-footer"><span>1v1 strategy</span><span>${WAVE_SECONDS}-second waves</span><span>Up to ${MAX_MINUTE} minutes</span></footer>
  </div>
  <div class="rotate-overlay" id="rotate-overlay" role="alert">
    <svg viewBox="0 0 64 64" aria-hidden="true"><g class="rotate-phone"><rect x="22" y="8" width="20" height="36" rx="4"/><path d="M29 38h6"/></g><path class="rotate-arrow" d="M12 52c8 8 24 9 36 0M44 44l5 7-8 2"/></svg>
    <strong>Rotate your phone</strong>
    <span>Siegeline is played in landscape.</span>
  </div>
  <dialog id="guide" class="guide">
    <form method="dialog"><button type="submit" class="utility close-guide" aria-label="Close field guide">×</button></form>
    <span class="eyebrow">ASHENFALL PASS</span>
    <h2>Field guide</h2>
    <p>Destroy the rival keep. Three towers stand between your army and its gate.</p>
    <dl>
      <dt>Draft a wave</dt><dd>Choose a recurring formation in Army. Units are paid for when they deploy. Leave enough gold in the bank for the next wave.</dd>
      <dt>Time the push</dt><dd>March through midfield or hold there and release several waves together. Each formation holding at midfield costs ${HOLD_UPKEEP * 100}% of passive income.</dd>
      <dt>Counter their line</dt><dd>Shieldbearers draw tower fire. Archers punish footmen. Cavalry hunt ranged troops. Mages hit clusters. Sappers and rams break structures.</dd>
      <dt>Grow the keep</dt><dd>Spend gold on income or upgrades. Higher Keep tiers unlock slots, troops, defenses and a doctrine. Rebuilt turrets return with ${REBUILD_HEALTH * 100}% health.</dd>
      <dt>Command the field</dt><dd>Fire Bombard by choosing a point on the lane. Aim Repair at one of your own damaged turrets. Rally and Recall act immediately.</dd>
      <dt>Move the camera</dt><dd>Click and drag in free camera. Alt-drag or middle-drag pans even while following a hero. In army-only mode, the arrow keys pan too. Scroll or pinch to zoom, or tap the minimap to jump.</dd>
      <dt>Play a hero</dt><dd>Right-click or tap open ground to move, or right-click/tap a visible enemy to focus-attack. Hold the arrow keys or drag while following your hero. Press Q, W, E or R, then click or tap to cast (out-of-range casts walk into range first; toggle Quick cast to fire at the cursor). Right-click cancels aim. Press D to Flash a short way toward the cursor (90-second cooldown). Press B or Recall to channel back to your gate for fast healing. Heroes also regenerate slowly out of combat and gain brief haste after respawning or recalling. Press F to toggle follow.</dd>
      <dt>Rank up skills</dt><dd>Each level gives a skill point: press Shift+Q, Shift+W or Shift+E, or click the + badge above a skill, to raise its rank (more power, a shorter cooldown). The ultimate ranks up by itself at levels 4, 7 and 10. An unspent point is spent for you after 20 seconds (the HUD counts down).</dd>
      <dt>Buy gear</dt><dd>The four slots under your skills are gear: Warblade, Bulwark Plate, Striders and Runed Sigil, three ranks each. They glow when you are near your gate (or waiting to respawn) and can afford the next rank. Gear spends the same gold as your waves.</dd>
      <dt>Streaks and bounties</dt><dd>Every hero kill without dying builds a streak and raises your bounty. Ending a rival's streak pays extra gold. Hold Tab to see both bounties.</dd>
      <dt>The Warden</dt><dd>From 3:00 a violet crystal guardian stands beside midfield. It ignores heroes until one strikes it, then fires back. Right-click it or hit it with skills; the side that finishes it earns 60 gold, hero XP and the Warden's Blessing: 20% more army damage for 90 seconds. It wakes again 2:30 later, and its timer shows on the field and the minimap.</dd>
      <dt>Scoreboard</dt><dd>Hold Tab to compare both sides: your Keep, upgrades and turrets, and whatever your scouts have seen of the rival's.</dd>
      <dt>Speak an order</dt><dd>With the general enabled, hold V or the microphone button, speak, then release. Review and send the transcript to queue the order for the next wave.</dd>
      <dt>Overtime at ${OVERTIME_MINUTE}:00</dt><dd>For five minutes, waves arrive every ${ENDGAME_WAVE_SECONDS} seconds and troops move ${OVERTIME_SPEED_BOOST * 100}% faster. Units cost less, Bombard strengthens, and fallen turrets stay down.</dd>
      <dt>Sudden death at ${SUDDEN_MINUTE}:00</dt><dd>Keep damage escalates while ${ENDGAME_WAVE_SECONDS}-second waves continue. If both Keeps stand at ${MAX_MINUTE}:00, the player who dealt more damage to the enemy Keep wins.</dd>
    </dl>
    <button type="button" class="utility replay-tutorial" id="replay-tutorial">Replay tutorial</button>
  </dialog>
  <dialog class="guide planner" id="planner"></dialog>
  <dialog class="guide history" id="history-dialog" aria-label="Match history">
    <form method="dialog"><button type="submit" class="utility close-guide" aria-label="Close match history">×</button></form>
    <span class="eyebrow">YOUR RECORD</span>
    <h2>Match history</h2>
    <div id="history-body"></div>
  </dialog>
  <dialog class="guide settings" id="settings-dialog" aria-label="Settings">
    <form method="dialog"><button type="submit" class="utility close-guide" aria-label="Close settings">×</button></form>
    <span class="eyebrow">OPTIONS</span>
    <h2>Settings</h2>
    <section class="settings-group">
      <h3>Sound</h3>
      <label class="settings-toggle"><input type="checkbox" id="set-sound"> Sound effects and announcer</label>
      <label class="settings-toggle"><input type="checkbox" id="set-music"> Music</label>
      ${(['master', 'effects', 'voice', 'music'] as const).map(kind => `<label class="settings-slider"><span>${{ master: 'Master', effects: 'Effects', voice: 'Announcer', music: 'Music' }[kind]}</span><input type="range" min="0" max="100" step="1" data-volume="${kind}"><output data-volume-out="${kind}"></output></label>`).join('')}
    </section>
    <section class="settings-group">
      <h3>Display</h3>
      <label class="settings-select"><span>Graphics</span><select id="set-graphics"><option value="auto">Auto (by screen)</option><option value="high">High: shadows and full effects</option><option value="low">Low: faster on older devices</option></select></label>
      <p class="settings-note" id="graphics-note" hidden>Graphics change on the next page load.</p>
      <label class="settings-toggle"><input type="checkbox" id="set-damage-numbers"> Damage numbers</label>
      <label class="settings-toggle"><input type="checkbox" id="set-shake"> Screen shake on big impacts</label>
    </section>
    <section class="settings-group">
      <h3>Heroes</h3>
      <label class="settings-toggle"><input type="checkbox" id="set-quick-cast"> Quick cast: Q, W, E and R cast at the cursor at once</label>
    </section>
  </dialog>`
function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}
const text = (id: string, value: string) => { if (element(id).textContent !== value) element(id).textContent = value }
const setHidden = (id: string, hidden: boolean) => { element(id).hidden = hidden }
const onClick = (id: string, listener: () => void) => element(id).addEventListener('click', listener)
const formatTime = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
let roomParameter = new URL(location.href).searchParams.get('room')?.trim() || ''
const LOCKED_MESSAGE = 'Enter the arena code to start a battle, or a friend\'s room code to join them.'
let inviteHeroMode = new URL(location.href).searchParams.get('heroes') !== '0'
const gameStatus = { mode: 'lobby' as 'lobby' | 'local' | 'online' | 'solo-online' }
const ai = { enabled: false, message: '', busy: false }
let serverHasGeneral = false
let serverTranscribes = false
let activeView: MatchView | null = null
let local: GameState | null = null
let localBot: ReturnType<typeof createBot> | null = null
let localTimer = 0
let waiting = false
let hosted = false
let unlocked = false
// A guest pass from a friend's link or room code opens that one room only.
let guestRoom: string | null = null
let ownRoom = false
let live = false
let zoomed = false
let quickCast = loadQuickCast()
let aim: Ability | null = null
let heroAim: HeroSkill | null = null
let lastCastAim: { skill: HeroSkill; at: number } | null = null
let moveSequence = 0
const arrows = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const
type Arrow = typeof arrows[number]
const heldArrows = new Set<Arrow>()
let nextKeyMoveAt = 0
let keySteeringHero = false
let resultShown = false
let versusShown = false
let goldSeen: { gold: number; tick: number } | null = null
let versusTimer = 0
let toastTimer = 0
let lastFeed = ''
let lastTurretToast = -1
let keepAlertFired = 100
let announcerMemory = freshAnnouncerMemory()
let matchRecord = freshMatchRecord()
const lastSeenKeep: ({ percent: number; at: string } | null)[] = [null, null]
let scoutPending = false
let lastUpdateSeconds = -1
let localPaused = false
let drawer: 'army' | 'general' | null = null
let tutorialForce = false
let tutorialAutoStarted = false

const sound = createSound()
const combatAudio = createCombatAudio(sound)
// Phones show the army controls in a drawer; the coach opens whichever one its step points at.
const COACH_DRAWER: Record<string, 'army' | 'general' | null> = { wave: null, units: 'army', hold: null, keep: 'army', general: 'general' }
const tutorial = createTutorial(undefined, {
  beforeStep(step) { if (phone.mode() === 'landscape' && step.id in COACH_DRAWER) setDrawer(COACH_DRAWER[step.id]) },
})
// Server-run solo matches hold their clock while the coach is open, the tab is hidden or a phone is upright, like local ones.
let soloPauseSent = false
const holdClock = () => document.hidden || rotateBlocked(phone.mode(), gameStatus.mode !== 'lobby')
window.setInterval(() => {
  const want = gameStatus.mode === 'solo-online' && activeView !== null && activeView.winner === null
    && (tutorial.active() || holdClock())
  if (want === soloPauseSent) return
  if (connection.send({ type: 'pause', paused: want })) soloPauseSent = want
}, 250)
const leaveConfirm = createConfirm()
const arena = createArena(element('field'), ({ x, slot }) => {
  if (aim === 'bombard') send({ type: 'ability', ability: aim, x })
  else if (aim === 'repair') {
    if (slot === undefined) {
      toast('Choose one of your own damaged turrets.')
      return
    }
    send({ type: 'ability', ability: aim, slot })
  }
  setAim(null)
}, { move: moveHero, cast: castHero, frame: driveArrowMovement })
const announcer = createAnnouncer(element('field'), playAnnouncementCue)
function playAnnouncementCue(announcement: Announcement) {
  sound.play(`voice-${announcement.voice}`)
}
const minimap = createMinimap(element<HTMLButtonElement>('minimap'), point => arena.focus(point))
const heroHud = createHeroHud(element('hero-hud'), selectHeroSkill, recallHero, buyHeroGear, rankHeroSkill, () => flashHero())
/** Flash toward a field point (the cursor), or along the hero's path, or forward. */
function flashHero(point?: HeroPoint) {
  const hero = activeView?.heroes?.[activeView.side]
  if (!activeView || !hero || hero.hp <= 0 || activeView.winner !== null) return
  if ((hero.flashAt ?? 0) > activeView.tick) {
    toast(`Flash is ready in ${Math.ceil(((hero.flashAt ?? 0) - activeView.tick) / TICK_RATE)}s.`)
    return
  }
  const from = arena.heroPosition() ?? hero
  const heading = Math.hypot(hero.destination.x - from.x, hero.destination.z - from.z) > .5 ? hero.destination
    : { x: from.x + sideDirection(activeView.side) * FLASH_RANGE, z: from.z }
  clearArrowMovement(false)
  if (aim !== null || heroAim !== null) setAim(null)
  send({ type: 'hero-flash', ...fieldPoint(point ?? heading) })
}
function rankHeroSkill(skill: 0 | 1 | 2) {
  if (!activeView?.heroes?.[activeView.side]?.points || activeView.winner !== null) return
  send({ type: 'hero-rank', skill })
}
function gearShop(view: MatchView, hero: HeroView | null) {
  return { gold: view.own.gold, open: Boolean(hero && heroAtShop(view, hero)) }
}
function buyHeroGear(gear: HeroGear) {
  if (!activeView?.heroes?.[activeView.side] || activeView.winner !== null) return
  send({ type: 'hero-gear', gear })
}
const planner = createPlanner(element<HTMLDialogElement>('planner'), send)
const orderConsole = createConsole(element('orders'), {
  send, ask, aim: setAim, scout, notify: toast, closeDrawer: () => setDrawer(null),
  voiceRecognition: () => serverTranscribes
    ? recordedSpeechRecognition((audio, signal) => uploadRecording(audio, connection.seat?.token, signal))
    : browserVoiceRecognitionFactory(),
  voiceSupported: () => serverTranscribes ? Boolean(recordingFormat()) : voiceRecognitionSupported(),
})
const training = createTraining({
  host: element('field'),
  sound,
  focus: point => arena.focus({ x: point.x, z: point.z ?? 0 }),
  reveal: revealAnchor,
  launch: (lesson, retries) => startTrainingLesson(lesson, retries),
  exit: () => exitTraining(),
})
// The slot meter and gold nudge sit with the treasury, where a phone keeps them in view.
element('next-wave').closest('.next-wave')!.after(orderConsole.glance)
const phone = createPhone(onPhoneChange)
/** Army-only camera distance on a landscape phone, relative to the desktop framing. */
const LANDSCAPE_ARMY_ZOOM = 1.2
/** Desktop windows this size play matches full screen with floating controls (desktop.css uses the same query). */
const battleHud = window.matchMedia('(min-width: 1100px) and (min-height: 640px)')
/** The full-screen desktop view is taller than the old letterboxed field, so army-only play pulls back to keep the lane in frame. */
const BATTLE_HUD_ARMY_ZOOM = 1.3
function refreshArmyZoom() {
  setArmyDistanceScale(phone.mode() === 'landscape' ? LANDSCAPE_ARMY_ZOOM : phone.mode() === null && battleHud.matches ? BATTLE_HUD_ARMY_ZOOM : 1)
}

function setDrawer(next: 'army' | 'general' | null) {
  if (next !== null && phone.mode() !== 'landscape') next = null
  drawer = next
  root.dataset.drawer = next ?? ''
  element('open-army').setAttribute('aria-expanded', String(next === 'army'))
  element('open-general').setAttribute('aria-expanded', String(next === 'general'))
  if (next === null && element('orders').contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
}
// The lane is framed in the screen the HUD leaves free: below the top strip and above an open drawer.
function refreshFraming() {
  if (gameStatus.mode !== 'lobby' && phone.mode() === null && battleHud.matches) {
    // Desktop battle HUD: the lane sits between the top strip and the console docked at the bottom.
    const strip = element('match-header').getBoundingClientRect()
    const console = element('orders').getBoundingClientRect()
    const consoleHeight = console.height > 0 ? window.innerHeight - console.top : 0
    root.style.setProperty('--console-h', `${Math.round(consoleHeight)}px`)
    setViewInsets(strip.bottom, consoleHeight)
    return
  }
  if (phone.mode() !== 'landscape' || gameStatus.mode === 'lobby') { setViewInsets(0, 0); return }
  const strip = element('match-header').getBoundingClientRect()
  const sheet = document.querySelector<HTMLElement>('.slc-sheet')!
  const open = drawer !== null && getComputedStyle(sheet).display !== 'none'
  // The formation controls ride on top of an open Army sheet, so they stay one tap away.
  const lift = open ? window.innerHeight - sheet.getBoundingClientRect().top : 0
  document.documentElement.style.setProperty('--sheet-lift', `${lift}px`)
  const bar = open && drawer === 'army' ? document.querySelector('.slc-commandbar')!.getBoundingClientRect().height + 6 : 0
  setViewInsets(strip.bottom, lift + bar)
}
new ResizeObserver(refreshFraming).observe(document.querySelector('.slc-sheet')!)
new ResizeObserver(refreshFraming).observe(element('orders'))
battleHud.addEventListener('change', () => { refreshFraming(); refreshArmyZoom() })
window.addEventListener('resize', refreshFraming)
// A lesson step can point at a card on a console tab that isn't selected, or inside a
// phone drawer that is closed. Open whatever holds it so the spotlight lands on something.
function revealAnchor(anchor: HTMLElement) {
  const panel = anchor.closest<HTMLElement>('[role="tabpanel"]')
  const tab = panel ? document.querySelector<HTMLButtonElement>(`[aria-controls="${panel.id}"]`) : null
  if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click()
  if (phone.mode() !== 'landscape') return
  if (anchor.closest('.slc-ai')) setDrawer('general')
  else if (anchor.closest('.slc-sheet')) setDrawer('army')
}
function toggleDrawer(which: 'army' | 'general') { setDrawer(drawer === which ? null : which) }
function setMenu(open: boolean) {
  element('menu').setAttribute('aria-expanded', String(open))
  root.classList.toggle('menu-open', open)
}
/** Dialogs sit above the rotate overlay in the browser's top layer, so they close when a match goes upright. */
function closeDialogs() {
  for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.close()
}
// The clock holds while the tab is hidden or the phone is upright; online matches cannot pause, so only the overlay shows.
function refreshHold() {
  setLocalPaused(holdClock())
}
function onPhoneChange(mode: PhoneMode) {
  if (mode !== 'landscape') { setDrawer(null); setMenu(false) }
  if (rotateBlocked(mode, gameStatus.mode !== 'lobby')) closeDialogs()
  refreshFraming()
  refreshHold()
  tutorial.refresh()
}

function toast(message: string) {
  text('toast', message)
  setHidden('toast', false)
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => setHidden('toast', true), 4200)
}
function connectionStatus(connected: boolean, resuming: boolean) {
  if (!connected) {
    serverHasGeneral = false
    ai.busy = false
    orderConsole.resetVoice()
  }
  if ((gameStatus.mode === 'online' || gameStatus.mode === 'solo-online') && resuming) {
    live = connected ? live : false
    element('live-status').innerHTML = '<i></i> Reconnecting'
  } else if (!connected && waiting) {
    text('lobby-info', 'Arena server unavailable. Retrying…')
  }
  refreshConnectionBanner(connected)
}
let connectionOnline = true
function refreshConnectionBanner(online = connectionOnline) {
  connectionOnline = online
  const inMatch = gameStatus.mode === 'online' || gameStatus.mode === 'solo-online'
  setHidden('connection-banner', !(inMatch && !online && activeView !== null))
}
let connection: ReturnType<typeof createConnection> = createConnection(receive, connectionStatus)
function selectMode(mode: typeof gameStatus.mode) {
  gameStatus.mode = mode
  const inLobby = mode === 'lobby'
  if (inLobby) orderConsole.resetVoice(true)
  root.classList.toggle('in-match', !inLobby)
  if (!inLobby) stopAttract()
  // A match's last toast does not follow the player back to the lobby.
  if (inLobby) { window.clearTimeout(toastTimer); setHidden('toast', true); setHidden('review-bar', true); root.classList.remove('match-over') }
  setHidden('lobby', !inLobby)
  for (const id of ['back', 'plans', 'score-button', 'dispatch', 'orders', 'zoom', 'field-bottom', 'minimap', 'phone-rail']) setHidden(id, inLobby)
  setDrawer(null)
  setMenu(false)
  refreshFraming()
  refreshArmyZoom()
  // A phone plays matches sideways and full screen; both are best effort and end with the match.
  if (phone.mode() !== null) void (inLobby ? leaveLandscapeFullscreen() : enterLandscapeFullscreen())
  if (!inLobby) closeDialogsIfBlocked()
  if (inLobby) {
    setHidden('follow', true)
    setHidden('quick-cast', true)
    heroHud.update(null, 0, null, false)
  }
  setHidden('lobby-footer', !inLobby)
  if (inLobby) setHidden('endgame-banner', true)
  refreshConnectionBanner()
}
function closeDialogsIfBlocked() {
  if (rotateBlocked(phone.mode(), true)) closeDialogs()
}
function setWaiting(active: boolean, message = '') {
  waiting = active
  const inviting = Boolean(roomParameter && roomParameter !== connection.seat?.room)
  const canJoin = unlocked || (inviting && guestRoom === roomParameter)
  setHidden('invite-gate', !hosted || unlocked || canJoin || active)
  setHidden('lobby-actions', !unlocked || active || inviting)
  setHidden('invite-actions', !canJoin || active || !inviting)
  setHidden('code-join', active || inviting)
  setHidden('match-options', !canJoin || active)
  if (!message && hosted && !unlocked && !active && !inviting) message = LOCKED_MESSAGE
  setHidden('difficulty-option', inviting)
  setHidden('heroes-option', inviting)
  showHeroPicker(inviting ? inviteHeroMode : heroesOn())
  setHidden('waiting-actions', !active)
  setHidden('copy-invite', !(active && ownRoom))
  if (active || inviting) setHidden('training-nudge', true)
  else training.refreshNudge()
  text('lobby-info', message)
}
function clearRoomQuery() {
  roomParameter = ''
  const url = new URL(location.href)
  if (!url.searchParams.has('room')) return
  url.searchParams.delete('room')
  url.searchParams.delete('heroes')
  history.replaceState(null, '', url)
}
function setAim(value: Ability | null) {
  aim = aim === value ? null : value
  heroAim = null
  refreshAim()
}
function refreshAim() {
  arena.aim(aim !== null)
  const hero = activeView?.heroes?.[activeView.side] ?? null
  arena.aimHero(hero && heroAim !== null ? heroAimPreview(hero.kind, HERO[hero.kind].skills[heroAim]) : null)
  element('field').classList.toggle('hero-aiming', heroAim !== null)
  setHidden('target-hint', aim === null && heroAim === null)
  if (aim) text('target-hint', aim === 'repair' ? 'Repair · select one of your damaged turrets' : 'Bombard · select a position on the lane')
  if (activeView) {
    orderConsole.update(activeView, ai, aim)
    if (heroAim !== null && hero) text('target-hint', `${HERO[hero.kind].skills[heroAim].name} · choose a target`)
    heroHud.update(hero, activeView.tick, heroAim, activeView.winner !== null, gearShop(activeView, hero))
  }
}
function selectHeroSkill(skill: HeroSkill) {
  const hero = activeView?.heroes?.[activeView.side]
  if (!activeView || !hero) return
  if (hero.hp <= 0) {
    toast(`Hero returns in ${Math.max(0, Math.ceil((hero.respawnAt - activeView.tick) / TICK_RATE))}s.`)
    return
  }
  if (activeView.winner !== null) {
    toast('The match is over.')
    return
  }
  if (!heroSkillUnlocked(hero, skill)) {
    toast(`Unlocks at level ${HERO_ULT_UNLOCK_LEVEL}.`)
    return
  }
  if (hero.cooldowns[skill] > activeView.tick) {
    toast(`${HERO[hero.kind].skills[skill].name} ready in ${Math.ceil((hero.cooldowns[skill] - activeView.tick) / TICK_RATE)}s.`)
    return
  }
  if (HERO[hero.kind].skills[skill].range === 0) {
    if (aim !== null || heroAim !== null) setAim(null)
    send({ type: 'hero-skill', ...fieldPoint(hero), skill })
    return
  }
  aim = null
  heroAim = heroAim === skill ? null : skill
  refreshAim()
}
function fieldPoint(point: HeroPoint) {
  return { x: Math.max(-KEEP_X, Math.min(KEEP_X, point.x)), z: Math.max(-HERO_DEPTH, Math.min(HERO_DEPTH, point.z)) }
}
function loadQuickCast() {
  try { return localStorage.getItem('siegeline.quickCast') === '1' } catch { return false }
}
function saveQuickCast(value: boolean) {
  try { localStorage.setItem('siegeline.quickCast', value ? '1' : '0') } catch { /* Storage unavailable. */ }
}
function refreshQuickCast() {
  text('quick-cast', quickCast ? 'Quick cast on' : 'Quick cast')
  element('quick-cast').setAttribute('aria-pressed', String(quickCast))
}
function focusTargetNear(view: MatchView, point: HeroPoint): HeroPoint | undefined {
  const enemyHero = view.heroes?.[otherSide(view.side)]
  if (enemyHero && enemyHero.hp > 0 && Math.hypot(enemyHero.x - point.x, enemyHero.z - point.z) <= 2.2) {
    return { x: enemyHero.x, z: enemyHero.z }
  }
  const unit = view.units
    .filter(item => item.side !== view.side && item.hp > 0 && Math.hypot(item.x - point.x, item.z - point.z) <= 1.8)
    .sort((a, b) => Math.hypot(a.x - point.x, a.z - point.z) - Math.hypot(b.x - point.x, b.z - point.z) || a.id - b.id)[0]
  if (unit) return { x: unit.x, z: unit.z }
  const warden = view.warden
  if (warden?.visible && warden.respawnAt === 0 && Math.hypot(warden.x - point.x, warden.z - point.z) <= WARDEN_RADIUS + 1) return { x: warden.x, z: warden.z }
  return undefined
}
// Desktop HUD: the General folds down to its header and latest reply until opened. Enter opens it
// and puts the cursor in the order box, the way a chat line opens in other games; Escape folds it.
function setGeneralOpen(open: boolean) {
  root.classList.toggle('general-open', open)
  const box = document.querySelector<HTMLTextAreaElement>('.slc-aiform textarea')
  if (open) box?.focus()
  else if (box && document.activeElement === box) box.blur()
}
document.querySelector('.slc-aihead')?.addEventListener('click', event => {
  if ((event.target as HTMLElement).closest('.slc-close') || phone.mode() !== null || !battleHud.matches) return
  setGeneralOpen(!root.classList.contains('general-open'))
})
window.addEventListener('keydown', event => {
  if (gameStatus.mode === 'lobby' || !ai.enabled || phone.mode() !== null || !battleHud.matches) return
  const box = document.querySelector<HTMLTextAreaElement>('.slc-aiform textarea')
  if (event.key === 'Escape' && document.activeElement === box) { setGeneralOpen(false); return }
  if (event.key !== 'Enter' || event.repeat || isTextControl(event.target) || document.querySelector('dialog[open]')) return
  // Enter on a focused button or select keeps its usual meaning.
  if ((event.target as HTMLElement).closest?.('button, select, a')) return
  event.preventDefault()
  setGeneralOpen(true)
})
// The cursor turns into a sword over an enemy the hero would attack on right-click.
let cursorFrame = 0
element('field').addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || cursorFrame) return
  cursorFrame = requestAnimationFrame(() => {
    cursorFrame = 0
    const hero = activeView?.heroes?.[activeView.side]
    const point = hero && hero.hp > 0 && activeView?.winner === null ? arena.hoveredPoint() : undefined
    root.classList.toggle('cursor-attack', Boolean(point && activeView && focusTargetNear(activeView, fieldPoint(point))))
  })
})
function moveHero(point: HeroPoint, allowAttack = false) {
  clearArrowMovement(false)
  if (aim !== null || heroAim !== null) setAim(null)
  if (allowAttack && activeView) {
    const to = fieldPoint(point)
    const target = focusTargetNear(activeView, to)
    if (target) {
      if (sendHeroAttack(to, target)) arena.pingMove(target, true)
      return
    }
  }
  sendHeroMove(point)
  if (allowAttack) arena.pingMove(point, false)
}
function sendHeroAttack(point: HeroPoint, target: HeroPoint) {
  const hero = activeView?.heroes?.[activeView.side]
  if (!hero || hero.hp <= 0 || activeView?.winner !== null || (gameStatus.mode !== 'local' && !live)) return false
  const sequence = ++moveSequence
  if (!send({ type: 'hero-attack', ...point, sequence })) return false
  if (gameStatus.mode !== 'local' && Math.hypot(hero.x - target.x, hero.z - target.z) > HERO[hero.kind].attack.range) {
    arena.queueHeroMove(target, sequence)
  }
  return true
}
function recallHero() {
  const hero = activeView?.heroes?.[activeView.side]
  if (!activeView || !hero) return
  if (hero.hp <= 0) {
    toast(`Hero returns in ${Math.max(0, Math.ceil((hero.respawnAt - activeView.tick) / TICK_RATE))}s.`)
    return
  }
  if (activeView.winner !== null) {
    toast('The match is over.')
    return
  }
  if (gameStatus.mode !== 'local' && !live) {
    toast('Waiting for the arena server.')
    return
  }
  clearArrowMovement(false)
  if (aim !== null || heroAim !== null) setAim(null)
  send({ type: 'hero-recall' })
}
function sendHeroMove(point: HeroPoint) {
  const hero = activeView?.heroes?.[activeView.side]
  if (!hero || hero.hp <= 0 || activeView?.winner !== null || (gameStatus.mode !== 'local' && !live)) return false
  const to = fieldPoint(point)
  const sequence = ++moveSequence
  if (!send({ type: 'hero-move', ...to, sequence })) return false
  if (gameStatus.mode !== 'local') arena.queueHeroMove(to, sequence)
  return true
}
function stopHeroMovement() {
  const hero = activeView?.heroes?.[activeView.side]
  if (!hero || hero.hp <= 0 || activeView?.winner !== null || (gameStatus.mode !== 'local' && !live)) return
  const position = arena.heroPosition() ?? hero
  const sequence = ++moveSequence
  if (send({ type: 'hero-stop', sequence }) && gameStatus.mode !== 'local') {
    arena.queueHeroMove({ x: position.x, z: position.z }, sequence)
  }
}
function isTextControl(target: EventTarget | null) {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable], dialog'))
}
function clearArrowMovement(stop = true) {
  const shouldStop = stop && keySteeringHero
  heldArrows.clear()
  keySteeringHero = false
  nextKeyMoveAt = 0
  if (shouldStop) stopHeroMovement()
}
function driveArrowMovement(time: number, delta: number) {
  if (!heldArrows.size) return
  if (!activeView || activeView.winner !== null || isTextControl(document.activeElement)) {
    clearArrowMovement()
    return
  }
  const horizontal = Number(heldArrows.has('ArrowRight')) - Number(heldArrows.has('ArrowLeft'))
  const vertical = Number(heldArrows.has('ArrowDown')) - Number(heldArrows.has('ArrowUp'))
  const hero = activeView.heroes?.[activeView.side]
  const direction = arena.screenDirection(horizontal, vertical)
  if (!hero) {
    if (horizontal || vertical) arena.pan(direction.x * 22 * delta, direction.z * 22 * delta)
    return
  }
  if (hero.hp <= 0) { clearArrowMovement(false); return }
  if (!horizontal && !vertical) {
    if (keySteeringHero) stopHeroMovement()
    keySteeringHero = false
    return
  }
  if (time < nextKeyMoveAt) return
  nextKeyMoveAt = time + 200
  // A nearby waypoint bounds travel if the window loses focus or the connection drops.
  const distance = HERO[hero.kind].speed * .55
  const predicted = arena.heroPosition() ?? hero
  const lead = (predicted.x - hero.x) * direction.x + (predicted.z - hero.z) * direction.z
  const position = lead > 0 ? predicted : hero
  keySteeringHero = sendHeroMove({ x: position.x + direction.x * distance, z: position.z + direction.z * distance })
    || keySteeringHero
}
function castHero(point: HeroPoint) {
  if (heroAim === null) return false
  const skill = heroAim
  if (send({ type: 'hero-skill', ...fieldPoint(point), skill })) {
    if (gameStatus.mode !== 'local') lastCastAim = { skill, at: performance.now() }
    heroAim = null
    refreshAim()
  }
  return true
}
function quickCastHero(skill: HeroSkill) {
  const hero = activeView?.heroes?.[activeView.side]
  if (!activeView || !hero || hero.hp <= 0 || activeView.winner !== null) return
  if (!heroSkillUnlocked(hero, skill)) {
    toast(`Unlocks at level ${HERO_ULT_UNLOCK_LEVEL}.`)
    return
  }
  if (hero.cooldowns[skill] > activeView.tick) {
    toast(`${HERO[hero.kind].skills[skill].name} ready in ${Math.ceil((hero.cooldowns[skill] - activeView.tick) / TICK_RATE)}s.`)
    return
  }
  if (HERO[hero.kind].skills[skill].range === 0) {
    if (aim !== null || heroAim !== null) setAim(null)
    send({ type: 'hero-skill', ...fieldPoint(hero), skill })
    return
  }
  const point = arena.hoveredPoint()
  if (!point) {
    selectHeroSkill(skill)
    return
  }
  if (aim !== null || heroAim !== null) setAim(null)
  send({ type: 'hero-skill', ...fieldPoint(point), skill })
}
function refreshSound() {
  const enabled = sound.enabled()
  text('sound', enabled ? 'Sound on' : 'Sound off')
  element('sound').setAttribute('aria-pressed', String(enabled))
  const music = sound.musicEnabled()
  text('music', music ? 'Music on' : 'Music off')
  element('music').setAttribute('aria-pressed', String(music))
}
const feedSvg = (body: string) => `<svg viewBox="0 0 48 48" fill="currentColor">${body}</svg>`
const FEED_ICONS: Partial<Record<GameEvent['kind'], string>> = {
  wave: feedSvg('<path d="M8 30c10-2 20-10 26-20l4 3c-2 12-10 22-24 26z"/><circle cx="11" cy="34" r="5"/>'),
  release: feedSvg('<path d="M10 24h22M24 12l12 12-12 12" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>'),
  turretDown: feedSvg('<path d="M14 40h20l-2-18H16z"/><path d="M13 22h22v-8h-4v4h-4v-4h-6v4h-4v-4h-4z"/>'),
  rebuild: feedSvg('<path d="M30 6l8 8-5 5-3-3-16 16 3 3-5 5-8-8 5-5 3 3 16-16-3-3z"/>'),
  upgrade: feedSvg('<path d="M24 6l14 14h-9v18H19V20h-9z"/>'),
  ability: feedSvg('<path d="M26 4L10 28h12l-4 16 20-26H26z"/>'),
  heroSkill: feedSvg('<path d="M24 4l5.6 13.6L44 18.6l-11 9.4 3.4 14.4L24 34.6l-12.4 7.8L15 28 4 18.6l14.4-1z"/>'),
  heroDown: feedSvg('<path d="M24 6c-9 0-15 6-15 14 0 5 2 8 5 10v6h20v-6c3-2 5-5 5-10 0-8-6-14-15-14z"/><circle cx="18" cy="21" r="4" fill="#120d0b"/><circle cx="30" cy="21" r="4" fill="#120d0b"/>'),
  heroRespawn: feedSvg('<path d="M36 18a14 14 0 1 0 2 12" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/><path d="M38 6v13H25z"/>'),
  heroRecall: feedSvg('<path d="M36 18a14 14 0 1 0 2 12" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/><path d="M38 6v13H25z"/>'),
  heroLevel: feedSvg('<path d="M24 6l14 14h-9v18H19V20h-9z"/>'),
  warden: feedSvg('<path d="M24 3l10 15-10 25-10-25z"/>'),
  heroGear: feedSvg('<path d="M24 4l5 6v20h-10V10z"/><path d="M13 30h22v4H13zM22 34h4v9h-4z"/>'),
  phase: feedSvg('<circle cx="24" cy="24" r="16" fill="none" stroke="currentColor" stroke-width="4"/><path d="M24 14v11l7 5" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>'),
  victory: feedSvg('<path d="M7 36l-2-22 10 9 9-15 9 15 10-9-2 22z"/>'),
  starved: feedSvg('<circle cx="24" cy="24" r="14" fill="none" stroke="currentColor" stroke-width="4"/><path d="M14 34L34 14" stroke="currentColor" stroke-width="4"/>'),
}
let lastBuffs = ''
let lastRecapKey = ''
let lastUltVoice = 0
/** The rival's hero class, remembered from the last sighting so recaps can name its skills in fog. */
let rivalHeroKind: HeroKind | undefined
let lastRivalHero: HeroView | null = null
/** Timers under the clock: the Warden's Blessing on either side. */
function updateBuffs(view: MatchView) {
  const crystal = '<svg viewBox="0 0 48 48" fill="currentColor" aria-hidden="true"><path d="M24 3l10 15-10 25-10-25z"/></svg>'
  const left = (until: number | undefined) => until !== undefined && until > view.tick && view.winner === null ? Math.ceil((until - view.tick) / TICK_RATE) : 0
  const own = left(view.own.blessingUntil)
  const rival = left(view.players[view.side === 0 ? 1 : 0].blessingUntil)
  const warden = view.warden
  const fighting = warden && warden.visible && warden.respawnAt === 0 && warden.provoked && warden.hp !== undefined && warden.maxHp
  const chips = [
    fighting ? `<span class="buff buff-warden" title="The Warden's health">${crystal}Warden <i><em style="width:${Math.max(0, warden.hp! / warden.maxHp! * 100).toFixed(1)}%"></em></i>${Math.ceil(warden.hp!)}</span>` : '',
    own ? `<span class="buff buff-ally" title="Warden's Blessing: your army deals 20% more damage">${crystal}Blessing ${mmss(own)}</span>` : '',
    rival ? `<span class="buff buff-enemy" title="The rival army deals 20% more damage">${crystal}Rival blessed ${mmss(rival)}</span>` : '',
  ].join('')
  if (chips === lastBuffs) return
  lastBuffs = chips
  const strip = element('buff-strip')
  strip.innerHTML = chips
  strip.hidden = !chips
}
function updateFeed(view: MatchView) {
  // Skill casts show on the battlefield; in the feed they would bury turrets, kills and waves.
  const events = view.events.filter(event => event.kind !== 'impact' && event.kind !== 'orders' && event.kind !== 'heroSkill' && event.kind !== 'heroFlash'
    && (event.kind !== 'wave' || event.side === view.side)
    && (event.kind !== 'heroLevel' || event.side === view.side)).slice(-5).reverse()
  const key = events.map(event => event.id).join(',')
  if (lastFeed === key) return
  lastFeed = key
  const items = events.map(event => {
    const item = document.createElement('li')
    const time = document.createElement('time')
    time.textContent = mmss(Math.floor(event.tick / TICK_RATE))
    const label = document.createElement('span')
    const icon = document.createElement('i')
    icon.className = `feed-icon feed-${event.kind}`
    icon.setAttribute('aria-hidden', 'true')
    icon.innerHTML = FEED_ICONS[event.kind] ?? ''
    const formatted = formatFeedEvent(event, view)
    label.textContent = formatted.text
    if (formatted.tone !== 'normal') item.className = formatted.tone
    item.append(time, icon, label)
    return item
  })
  if (!items.length) {
    const start = document.createElement('li')
    start.className = 'dispatch-empty'
    start.textContent = 'The first armies are mustering.'
    items.push(start)
  }
  element('feed').replaceChildren(...items)
  const latest = events[0]
  text('field-ticker', latest
    ? `${mmss(Math.floor(latest.tick / TICK_RATE))} · ${formatFeedEvent(latest, view).text}`
    : 'The first armies are mustering.')
}
function announceLosses(view: MatchView) {
  for (const event of view.events) {
    if (event.id <= lastTurretToast || event.kind !== 'turretDown') continue
    lastTurretToast = event.id
    const message = view.tick - event.tick <= TICK_RATE * 3 ? turretFallToast(event, view) : null
    if (message) toast(message)
  }
  const own = view.keeps[view.side]
  // Outside training the announcer calls the Keep alerts out in the middle of the screen.
  const level = view.winner === null && training.active() ? keepAlertLevel(own.hp, own.maxHp, keepAlertFired) : null
  if (level !== null) {
    keepAlertFired = level
    toast(`Your Keep is under attack — ${level}% left`)
    if (level === 50) sound.play('low-keep')
  }
}
function render(view: MatchView) {
  activeView = view
  root.classList.toggle('without-general', !ai.enabled)
  root.classList.toggle('has-hero', Boolean(view.heroes?.[view.side]))
  root.classList.toggle('match-over', view.winner !== null)
  // The first-match guide waits for the versus card to clear, so its spotlight lands on a drawn HUD.
  if ((gameStatus.mode === 'local' || gameStatus.mode === 'solo-online') && !training.active() && !tutorial.active() && !tutorialAutoStarted
    && versusShown && element('versus').hidden) {
    tutorialAutoStarted = true
    tutorial.start(tutorialForce)
    tutorialForce = false
  }
  arena.update(view)
  if (!versusShown && view.winner === null && !training.active()) showVersus(view)
  const hero = view.heroes?.[view.side] ?? null
  if (hero) moveSequence = Math.max(moveSequence, hero.moveSequence)
  if (lastCastAim && (!hero || hero.hp <= 0 || hero.cooldowns[lastCastAim.skill] > view.tick
    || hero.castIntent?.skill === lastCastAim.skill || performance.now() - lastCastAim.at > 1500)) {
    lastCastAim = null
  }
  if (hero && (hero.hp <= 0 || view.winner !== null) && heroAim !== null) {
    heroAim = null
    refreshAim()
  }
  heroHud.update(hero, view.tick, heroAim, view.winner !== null, gearShop(view, hero))
  const seenRival = view.heroes?.[otherSide(view.side)]
  if (seenRival) { rivalHeroKind = seenRival.kind; lastRivalHero = seenRival }
  if (view.tick < TICK_RATE) { rivalHeroKind = seenRival?.kind; lastRivalHero = seenRival ?? null }
  // A fallen hero greys the battlefield and counts down to the respawn; a wounded one tints the edges.
  const heroDown = Boolean(hero && hero.hp <= 0 && view.winner === null)
  root.classList.toggle('hero-dead', heroDown)
  root.classList.toggle('hero-low', Boolean(hero && hero.hp > 0 && hero.hp / hero.maxHp < .3 && view.winner === null))
  setHidden('respawn', !heroDown)
  if (heroDown && hero) {
    text('respawn-time', `${Math.max(0, Math.ceil((hero.respawnAt - view.tick) / TICK_RATE))}`)
    const key = `${hero.respawnAt}`
    if (key !== lastRecapKey) {
      lastRecapKey = key
      const rivalKind = view.heroes?.[otherSide(view.side)]?.kind ?? rivalHeroKind
      element('death-recap').innerHTML = recapHtml(recapRows(hero.deathRecap, rivalKind), rivalKind)
    }
  }
  setHidden('follow', !hero)
  setHidden('quick-cast', !hero)
  refreshFollow()
  minimap.update(view, arena.viewport())
  orderConsole.update(view, ai, aim)
  const second = Math.floor(view.tick / TICK_RATE)
  text('clock', formatTime(second))
  text('phase', PHASE_NAMES[view.phase])
  const phaseIndex = phaseKeys.indexOf(view.phase)
  element('phases').querySelectorAll('li').forEach((mark, index) => {
    mark.classList.toggle('current', index === phaseIndex)
    mark.classList.toggle('past', index < phaseIndex)
  })
  const showEndgame = isEndgame(view.phase) && view.winner === null
  // Late game gets the same banner for its first seconds, so the rule change is not only a feed line.
  const showLate = view.phase === 'late' && view.winner === null && view.tick < STRUCTURE_RAMP_END + LATE_BANNER_TICKS
  setHidden('endgame-banner', !showEndgame && !showLate)
  setHidden('endgame-timer', !showEndgame)
  if (showLate) {
    element('endgame-banner').classList.remove('sudden')
    text('endgame-phase', PHASE_NAMES.late)
    text('endgame-rule', `Troops hit structures at full strength · Keep armor fades until ${KEEP_VULNERABILITY_RAMP_END / TICK_RATE / 60}:00`)
  }
  if (showEndgame) {
    const sudden = view.phase === 'sudden'
    element('endgame-banner').classList.toggle('sudden', sudden)
    text('endgame-phase', PHASE_NAMES[view.phase])
    text('endgame-rule', sudden
      ? `Keep damage escalates · Damage tiebreak at ${MAX_MINUTE}:00`
      : `${ENDGAME_WAVE_SECONDS}-second waves · Troops move ${OVERTIME_SPEED_BOOST * 100}% faster`)
    const deadline = sudden ? MAX_TICKS : SUDDEN_AT
    text('endgame-timer', formatTime(Math.max(0, Math.ceil((deadline - view.tick) / TICK_RATE))))
  }
  for (const side of [0, 1] as const) {
    const name = side === 0 ? 'left' : 'right'
    const percent = Math.max(0, view.keeps[side].hp / view.keeps[side].maxHp * 100)
    text(`${name}-status`, side === view.side ? 'YOUR KEEP' : 'RIVAL KEEP')
    const visible = view.keeps[side].visible
    if (visible) lastSeenKeep[side] = { percent: Math.ceil(percent), at: formatTime(Math.floor(view.tick / TICK_RATE)) }
    const seen = lastSeenKeep[side]
    text(`${name}-hp`, visible ? `${Math.ceil(percent)}%` : seen ? `~${seen.percent}%` : 'Not in sight')
    element(`${name}-hp`).title = visible ? ''
      : seen ? `Last seen at ${seen.percent}% at ${seen.at} · hidden by fog now`
        : 'Rival Keep health is hidden by fog until your troops, turrets or hero can see it.'
    element(`${name}-health`).style.width = visible ? `${percent}%` : seen ? `${seen.percent}%` : '0%'
    element(`${name}-health`).style.opacity = visible || !seen ? '' : '.4'
  }
  const held = heldWaveCount(view, view.side, true)
  const income = incomeAfterUpkeep(view.own.mine, held)
  const treasury = treasuryState({
    income,
    waveCost: compositionCost(view.own.composition, view.own.doctrine, view.phase),
    heldWaves: held,
    gold: view.own.gold,
  })
  text('gold', String(Math.floor(view.own.gold)))
  // Gold beyond the steady income is a bounty (a turret or a hero): it pops up by the treasury.
  if (goldSeen && view.tick > goldSeen.tick && view.tick - goldSeen.tick < 3 * TICK_RATE) {
    const bonus = view.own.gold - goldSeen.gold - income * (view.tick - goldSeen.tick) / TICK_RATE
    if (bonus >= 20 && view.winner === null) popGold(Math.round(bonus))
  }
  goldSeen = { gold: view.own.gold, tick: view.tick }
  text('income', treasury.summary)
  element('treasury').classList.toggle('is-short', treasury.shortfall > 0)
  element('treasury').title = treasury.warning ?? (treasury.upkeep ? UPKEEP_HINT : 'Net income, and the cost of the drafted wave.')
  setHidden('wave-warning', !treasury.warning)
  if (treasury.warning) text('wave-warning', treasury.warning)
  const nextWave = Math.max(0, view.nextWaveAt - view.tick)
  text('wave-index', `WAVE ${String(view.wave + 1).padStart(2, '0')}`)
  text('next-wave', `in ${Math.ceil(nextWave / TICK_RATE)}s`)
  element('next-wave').title = `Next wave deploys in ${Math.ceil(nextWave / TICK_RATE)} seconds`
  element('wave-progress').style.width = `${Math.max(0, 100 - nextWave / (view.wave ? waveTicks(view.phase) : FIRST_WAVE_AT) * 100)}%`
  if (lastUpdateSeconds !== second) {
    lastUpdateSeconds = second
    const friendly = view.units.filter(unit => unit.side === view.side).length
    const enemy = view.units.length - friendly
    text('army-count', `${friendly} allies · ${enemy} rivals seen`)
  }
  combatAudio.update(view, arena.viewport().x)
  // Heroes shout when they unleash an ultimate (yours, or the rival's when it is in sight).
  for (const event of view.events) {
    if (event.id <= lastUltVoice) continue
    lastUltVoice = event.id
    const caster = event.side === undefined ? undefined : view.heroes?.[event.side]
    if (event.kind === 'heroSkill' && event.skill === 3 && caster && view.tick - event.tick < TICK_RATE) sound.play(`voice-hero-${caster.kind}-ult`)
  }
  updateFeed(view)
  updateBuffs(view)
  announceLosses(view)
  if (!training.active()) announcer.announce(collectAnnouncements(view, announcerMemory))
  if (!training.active()) recordView(matchRecord, view)
  if (scoreboardOpen) renderScoreboard(view)
  if (view.winner !== null && !resultShown && gameStatus.mode !== 'lobby' && !training.active()) {
    resultShown = true
    const won = view.winner === view.side
    text('result-title', view.winner === 'draw' ? 'Draw' : won ? 'Victory' : 'Defeat')
    const end = view.events.findLast(event => event.kind === 'victory')
    text('result-copy', `${end ? endMessage(end, view.side) : 'The siege has ended'} · ${formatTime(second)}`)
    setHidden('result-damage', view.endReason !== 'tiebreak')
    if (view.endReason === 'tiebreak') {
      text('result-own-damage', damageFormat.format(keepDamageDealt(view, view.side)))
      text('result-enemy-damage', damageFormat.format(keepDamageDealt(view, otherSide(view.side))))
    }
    renderResultStats(view)
    announcer.reset()
    const entry: MatchEntry = {
      at: Date.now(),
      result: view.winner === 'draw' ? 'draw' : won ? 'victory' : 'defeat',
      mode: gameStatus.mode === 'online' ? 'online' : 'ai',
      ...(gameStatus.mode === 'online' ? {} : { difficulty: selectedDifficulty() }),
      ...(view.heroes?.[view.side] ? { hero: view.heroes[view.side]!.kind } : {}),
      seconds: second,
      keepDamage: Math.round(keepDamageDealt(view, view.side)),
      turrets: view.players[view.side].stats?.turretKills ?? 0,
    }
    addHistory(entry)
    showRankResult(applyRankResult(entry))
    element('result').dataset.outcome = view.winner === 'draw' ? 'draw' : won ? 'victory' : 'defeat'
    setHidden('result', false)
    sound.play(won ? 'victory' : 'defeat')
    if (view.winner !== 'draw') window.setTimeout(() => sound.play(won ? 'voice-victory' : 'voice-defeat'), 700)
    setAim(null)
  }
}
// The match opens on a short versus card: both Keeps, who commands each, and their heroes.
function showVersus(view: MatchView) {
  versusShown = true
  if (view.tick > 3 * TICK_RATE) return
  const rival = gameStatus.mode === 'online' ? 'Rival commander' : `${DIFFICULTY_LABELS[selectedDifficulty()]} AI`
  const side = (index: 0 | 1) => {
    const hero = view.heroes?.[index]
    const own = index === view.side
    return `<div class="versus-side versus-${index === 0 ? 'verdant' : 'ember'}${own ? ' is-you' : ''}">
      ${hero ? `<span class="versus-crest" style="--hero-glow:${heroColor(hero.kind).glow}">${heroCrest(hero.kind)}</span>` : `<span class="versus-crest versus-keep">${crest}</span>`}
      <span class="eyebrow">${own ? 'You' : rival}</span>
      <strong>${index === 0 ? 'Verdant Keep' : 'Ember Keep'}</strong>
      <small>${hero ? `${HERO[hero.kind].name} · ${heroClasses[hero.kind]}` : view.heroes ? 'Hero hidden by fog' : 'Army command'}</small>
    </div>`
  }
  const host = element('versus')
  host.innerHTML = `${side(0)}<div class="versus-mark">VS</div>${side(1)}<p class="versus-map">Ashenfall Pass · first wave at 0:08</p>`
  host.classList.remove('leaving')
  setHidden('versus', false)
  window.clearTimeout(versusTimer)
  versusTimer = window.setTimeout(() => {
    host.classList.add('leaving')
    versusTimer = window.setTimeout(() => setHidden('versus', true), 500)
  }, 2600)
}
let scoreboardOpen = false
function renderScoreboard(view: MatchView) {
  const rival = gameStatus.mode === 'online' ? 'Rival commander' : `${DIFFICULTY_LABELS[selectedDifficulty()]} AI`
  element('scoreboard').innerHTML = scoreboardHtml(view, matchRecord, rival, lastRivalHero)
}
function setScoreboard(open: boolean) {
  scoreboardOpen = open && activeView !== null && gameStatus.mode !== 'lobby'
  if (scoreboardOpen && activeView) renderScoreboard(activeView)
  setHidden('scoreboard', !scoreboardOpen)
}
let pointerFocused: Element | null = null
document.addEventListener('pointerdown', event => { pointerFocused = (event.target as Element | null)?.closest('button, a, input, select, [tabindex]') ?? null }, true)
// Hold Tab for the scoreboard, the way most real-time games show one.
window.addEventListener('keydown', event => {
  if (event.key !== 'Tab' || event.repeat || gameStatus.mode === 'lobby' || isTextControl(event.target) || document.querySelector('dialog[open]')) return
  // Leave Tab to move focus after the match ends, or while someone is already tabbing through buttons.
  // A button that was just clicked keeps focus, but that is not keyboard navigation.
  const focused = document.activeElement
  const tabbing = focused instanceof HTMLElement && focused !== document.body && focused !== pointerFocused && focused.matches(':focus-visible')
  if (element('app').classList.contains('match-over') || tabbing) return
  event.preventDefault()
  setScoreboard(true)
})
window.addEventListener('keyup', event => { if (event.key === 'Tab' && scoreboardOpen) setScoreboard(false) })
window.addEventListener('blur', () => { if (scoreboardOpen) setScoreboard(false) })
// The lobby shows the record against the selected AI level and the last few results; History lists them all.
const RESULT_MARK = { victory: 'W', defeat: 'L', draw: 'D' } as const
function refreshRecord() {
  const entries = readHistory()
  const host = element('lobby-record')
  refreshWhatsNew()
  if (!entries.length) { setHidden('lobby-record', true); return }
  const level = selectedDifficulty()
  const vs = summarize(entries, entry => entry.mode === 'ai' && entry.difficulty === level)
  const streak = summarize(entries).streak
  const ladder = readRank()
  const rank = rankFor(ladder.points)
  host.innerHTML = `${ladder.games ? `<span class="record-rank" title="Ranked ladder against the AI: wins against stronger bots pay more">${rankEmblem(rank, 22)}<b>${rank.label}</b> ${rank.lp} LP</span>` : ''}<span>vs ${DIFFICULTY_LABELS[level].split(' · ')[0]} <b>${vs.wins}–${vs.losses}</b></span>
    ${streak && streak.count > 1 && streak.result !== 'draw' ? `<span class="record-streak is-${streak.result}">${streak.count} ${streak.result === 'victory' ? 'wins' : 'losses'} in a row</span>` : ''}
    <span class="record-recent" aria-label="Recent results">${entries.slice(0, 8).map(entry => `<i class="is-${entry.result}" title="${new Date(entry.at).toLocaleString()} · ${historyLabel(entry)}">${RESULT_MARK[entry.result]}</i>`).join('')}</span>
    <button type="button" id="open-history" class="link-button">History</button>`
  setHidden('lobby-record', false)
}
/** The result card's ladder line: emblem, rank, the LP swing and a bar that fills to the new LP. */
function showRankResult(result: RankResult) {
  const host = element('result-rank')
  const sign = result.change > 0 ? '+' : result.change < 0 ? '−' : '±'
  const note = result.promoted ? `<strong class="rank-promoted">Promoted to ${result.after.label}</strong>`
    : result.demoted ? `<strong class="rank-demoted">Demoted to ${result.after.label}</strong>` : ''
  host.innerHTML = `${rankEmblem(result.after, 34)}<div><span class="rank-label">${result.after.label} · ${result.after.lp} LP</span>
    <span class="rank-bar"><i style="width:${result.after.lp}%"></i></span></div>
    <b class="rank-change is-${result.change > 0 ? 'up' : result.change < 0 ? 'down' : 'even'}">${sign}${Math.abs(result.change)} LP</b>${note}`
  host.hidden = false
}
// Returning players see one short card about this round of hero features, until they dismiss it.
const WHATS_NEW_KEY = 'siegeline.seen.hero-depth'
function refreshWhatsNew() {
  let seen = true
  try { seen = localStorage.getItem(WHATS_NEW_KEY) === '1' } catch { /* storage off: never show */ }
  setHidden('whats-new', seen || readHistory().length === 0)
}
element('whats-new-close').addEventListener('click', () => {
  try { localStorage.setItem(WHATS_NEW_KEY, '1') } catch { /* storage off */ }
  setHidden('whats-new', true)
})
function historyLabel(entry: MatchEntry) {
  const against = entry.mode === 'online' ? 'Online rival' : entry.difficulty ? DIFFICULTY_LABELS[entry.difficulty].split(' · ')[0] : 'AI'
  return `${against}${entry.hero ? ` · ${HERO[entry.hero].name}` : ''} · ${formatTime(entry.seconds)}`
}
function openHistory() {
  const entries = readHistory()
  const all = summarize(entries)
  element('history-body').innerHTML = `<p class="history-total"><b>${all.wins}</b> wins · <b>${all.losses}</b> losses${all.draws ? ` · <b>${all.draws}</b> draws` : ''}</p>
    <ol class="history-list">${entries.map(entry => `<li class="is-${entry.result}"><b>${entry.result === 'victory' ? 'Victory' : entry.result === 'defeat' ? 'Defeat' : 'Draw'}</b>
      <span>${historyLabel(entry)}</span><small>${entry.keepDamage.toLocaleString()} Keep damage · ${entry.turrets} turret${entry.turrets === 1 ? '' : 's'} · ${new Date(entry.at).toLocaleDateString()}</small></li>`).join('')}</ol>`
  element<HTMLDialogElement>('history-dialog').showModal()
}
element('lobby-record').addEventListener('click', event => { if ((event.target as HTMLElement).id === 'open-history') openHistory() })
function popGold(amount: number) {
  const pop = document.createElement('span')
  pop.className = 'gold-pop'
  pop.textContent = `+${amount}`
  element('treasury').append(pop)
  pop.addEventListener('animationend', () => pop.remove())
  sound.play('upgrade')
}
function renderResultStats(view: MatchView) {
  recordView(matchRecord, view)
  const host = element('result-stats')
  const rows = resultRows(view, matchRecord)
  const cell = (value: string, win: boolean) => `<td${win ? ' class="best"' : ''}>${value}</td>`
  host.innerHTML = `<table class="result-table"><thead><tr><th></th><th class="you">You</th><th class="rival">Rival</th></tr></thead><tbody>${rows
    .map(row => `<tr><th scope="row">${row.label}</th>${cell(row.you, row.better === 'you')}${cell(row.rival, row.better === 'rival')}</tr>`).join('')}</tbody></table>
    <figure class="result-chart">${keepChart(matchRecord.samples, 420, 132, matchRecord.moments)}<figcaption><i class="you"></i>Your Keep <i class="rival"></i>Rival Keep <span>dashed: hidden by fog · ■ turret ● hero ◆ Warden</span></figcaption></figure>`
  setHidden('result-stats', false)
}
function selectedDifficulty() {
  const level = element<HTMLSelectElement>('difficulty').value
  return isDifficulty(level) ? level : DEFAULT_DIFFICULTY
}
const heroesOn = () => element<HTMLInputElement>('heroes-enabled').checked
// The hero select: one card per class with its crest and skills, kept in step with the #hero-class select.
function buildHeroCards() {
  const host = element('hero-cards')
  const select = element<HTMLSelectElement>('hero-class')
  host.innerHTML = HERO_KINDS.map(kind => `<button type="button" role="radio" class="hero-card" data-kind="${kind}" aria-checked="false" style="--hero-glow:${heroColor(kind).glow}">
      <span class="hero-card-crest">${heroCrest(kind)}</span>
      <span class="hero-card-text"><strong>${HERO[kind].name}</strong><small>${heroClasses[kind]}</small></span>
      <span class="hero-card-skills">${HERO[kind].skills.map((skill, index) => `<i title="${'QWER'[index]} · ${skill.name}">${skillIcon(kind, index as 0 | 1 | 2 | 3)}</i>`).join('')}</span>
    </button>`).join('')
  const refresh = () => host.querySelectorAll<HTMLElement>('.hero-card').forEach(card => card.setAttribute('aria-checked', String(card.dataset.kind === select.value)))
  host.addEventListener('click', event => {
    const card = (event.target as HTMLElement).closest<HTMLElement>('.hero-card')
    if (!card?.dataset.kind) return
    const changed = select.value !== card.dataset.kind
    select.value = card.dataset.kind
    select.dispatchEvent(new Event('change', { bubbles: true }))
    refresh()
    // The hero introduces itself, the way a pick does in a hero game's draft.
    if (changed || !card.dataset.spoke) {
      card.dataset.spoke = '1'
      sound.play(`voice-hero-${card.dataset.kind as HeroKind}-pick`)
    }
  })
  select.addEventListener('change', refresh)
  refresh()
}
function showHeroPicker(show: boolean) {
  setHidden('hero-picker', !show)
  setHidden('hero-cards', !show)
}
function chosenHero() {
  const value = element<HTMLSelectElement>('hero-class').value
  return isHeroKind(value) ? value : 'vanguard'
}
const lobbyOptions = () => ({ heroes: heroesOn(), hero: chosenHero() })

// Training runs entirely in the local sim: the lesson script replaces the bot,
// and the runner owns the clock's read-step holds, step checks and star screen.
function startTrainingLesson(lesson: Lesson, retries = 0) {
  window.clearInterval(localTimer)
  ai.enabled = false
  ai.busy = false
  ai.message = ''
  tutorialForce = false
  tutorialAutoStarted = true
  tutorial.stop()
  local = createLessonGame(lesson)
  localBot = (state, side) => lesson.enemy(state, side)
  localPaused = false
  resetDisplay()
  selectMode('local')
  training.begin(lesson, retries)
  element('live-status').innerHTML = '<i></i> Training'
  if (local) render(matchView(local, 0))
  startLocalClock()
}
function exitTraining() {
  if (gameStatus.mode !== 'lobby') returnToLobby()
  training.openPicker()
}

function startLocal() {
  if (!unlocked || hosted) return
  training.stop()
  ai.enabled = false
  ai.busy = false
  ai.message = ''
  const difficulty = selectedDifficulty()
  local = createGame({
    heroes: heroesOn(),
    heroClasses: [chosenHero(), HERO_KINDS[Math.floor(Math.random() * HERO_KINDS.length)]],
  })
  localBot = createBot(difficulty, Math.floor(Math.random() * 0x100000000))
  resetDisplay()
  selectMode('local')
  element('live-status').innerHTML = '<i></i> Local battle'
  render(matchView(local, 0))
  startLocalClock()
  refreshHold()
}
const LOCAL_TICK_MS = 1000 / TICK_RATE
// Slow devices fire timers late; catch up a few ticks per wake so the match keeps real time.
const LOCAL_MAX_CATCH_UP = 5
// Dev builds accept ?speed=N (up to 40) so playtests can reach overtime without waiting 20 minutes.
// Dev builds also expose the local match state to playtest scripts (never in production).
if (import.meta.env.DEV) (window as unknown as { siegelineLocal?: () => GameState | null }).siegelineLocal = () => local
const LOCAL_SPEED = import.meta.env.DEV ? Math.min(40, Math.max(1, Math.floor(Number(new URL(location.href).searchParams.get('speed')) || 1))) : 1
function startLocalClock() {
  window.clearInterval(localTimer)
  let due = performance.now()
  localTimer = window.setInterval(() => {
    if (localPaused || !local || !localBot || local.winner !== null) return
    // A read step or a lesson result holds the clock; the first-match coach
    // dims the field, so the vs-AI clock waits while it is open too.
    if (training.active() ? training.paused() : tutorial.active()) {
      due = performance.now()
      return
    }
    const now = performance.now()
    let steps = 0
    while (due <= now && steps < LOCAL_MAX_CATCH_UP && local.winner === null) {
      for (let step = 0; step < LOCAL_SPEED && local.winner === null; step++) {
        localBot(local, 1)
        stepGame(local)
        if (training.active()) training.tick(local)
        if (training.paused()) break
      }
      due += LOCAL_TICK_MS
      steps++
    }
    // Past the catch-up cap the match slows down instead of fast-forwarding a long stall.
    if (due <= now) due = now + LOCAL_TICK_MS
    if (steps) render(matchView(local, 0))
  }, LOCAL_TICK_MS)
}
function setLocalPaused(paused: boolean) {
  if (gameStatus.mode !== 'local' || !local || local.winner !== null || localPaused === paused) return
  localPaused = paused
  setHidden('pause-veil', !paused)
  if (paused) {
    window.clearInterval(localTimer)
    element('live-status').innerHTML = '<i></i> Paused'
  } else {
    startLocalClock()
    element('live-status').innerHTML = '<i></i> Local battle'
  }
}
function noteCommand(command: Command) {
  if (training.active()) return
  if (command.type === 'purchase' && command.purchase.kind === 'upgrade' && command.purchase.upgrade === 'keep') tutorial.signal('keep')
  else tutorial.signal(command.type)
}
function send(command: Command) {
  const move = command.type === 'hero-move' || command.type === 'hero-stop' || command.type === 'hero-attack'
  if (gameStatus.mode === 'local' && local) {
    const result = applyCommand(local, 0, command)
    if (!result.ok) toast(result.reason)
    else {
      if (!move) sound.play('click')
      if (command.type === 'undo') ai.message = 'Standing orders restored.'
      if (command.type === 'orders') toast('Standing orders queued for the next wave.')
      if (training.active()) training.command(command, local)
      noteCommand(command)
      render(matchView(local, 0))
    }
    return result.ok
  }
  if (!live || !connection.send({ type: 'command', command })) toast('Waiting for the arena server.')
  else {
    if (!move) sound.play('click')
    noteCommand(command)
    if (command.type === 'undo') {
      ai.message = 'Standing orders restored.'
      if (activeView) orderConsole.update(activeView, ai, aim)
    }
    return true
  }
  return false
}
function ask(value: string, personality: Personality) {
  if (!ai.enabled || ai.busy || !live) return false
  const order = value.trim()
  if (!order || !connection.send({ type: 'general', text: order, personality })) return false
  ai.busy = true
  ai.message = 'Reading your order…'
  if (activeView) orderConsole.update(activeView, ai, aim)
  return true
}
function scout() {
  if (!activeView) return
  if (gameStatus.mode === 'local' || !live || !ai.enabled) {
    const message = scoutReport(activeView, activeView.side)
    if (training.active() && local) training.signal('scout', local)
    ai.message = message
    showScout(message)
    toast(message)
    orderConsole.update(activeView, ai, aim)
  } else if (!ai.busy) {
    ai.busy = connection.send({ type: 'scout' })
    scoutPending = ai.busy
    if (ai.busy) toast('Scouting the field…')
    orderConsole.update(activeView, ai, aim)
  }
}
function showScout(message: string) {
  element('scout-line').querySelector('p')!.textContent = message
  setHidden('scout-line', false)
}
function resetDisplay() {
  scoutPending = false
  setHidden('scout-line', true)
  lastTurretToast = -1
  keepAlertFired = 100
  announcerMemory = freshAnnouncerMemory()
  announcer.reset()
  matchRecord = freshMatchRecord()
  setHidden('result-stats', true)
  setHidden('result-rank', true)
  lastRecapKey = ''
  lastBuffs = ''
  lastUltVoice = 0
  lastSeenKeep.fill(null)
  clearArrowMovement(false)
  localPaused = false
  setHidden('pause-veil', true)
  lastFeed = '__reset__'
  lastUpdateSeconds = -1
  moveSequence = 0
  lastCastAim = null
  resultShown = false
  versusShown = false
  goldSeen = null
  window.clearTimeout(versusTimer)
  setHidden('versus', true)
  setHidden('result', true)
  setHidden('rival-line', true)
  setAim(null)
  zoomed = false
  arena.zoom(false)
  text('zoom', 'Zoom in')
  element('zoom').setAttribute('aria-pressed', 'false')
}
function resetHeader() {
  for (const name of ['left', 'right']) {
    text(`${name}-hp`, '100%')
    element(`${name}-hp`).title = ''
    element(`${name}-health`).style.width = '100%'
    element(`${name}-health`).style.opacity = ''
  }
  text('left-status', 'VERDANT')
  text('right-status', 'EMBER')
  text('clock', formatTime(0))
  text('phase', PHASE_NAMES.opening)
  element('phases').querySelectorAll('li').forEach((mark, index) => {
    mark.classList.toggle('current', index === 0)
    mark.classList.remove('past')
  })
  setHidden('endgame-banner', true)
}
function returnToLobby() {
  soloPauseSent = false
  window.clearInterval(localTimer)
  local = null
  localBot = null
  localPaused = false
  tutorialForce = false
  tutorialAutoStarted = false
  tutorial.stop()
  training.stop()
  setHidden('pause-veil', true)
  if (waiting || gameStatus.mode === 'online' || gameStatus.mode === 'solo-online') connection.send({ type: 'leave' })
  connection.forget()
  ownRoom = false
  live = false
  ai.busy = false
  ai.message = ''
  clearRoomQuery()
  setWaiting(false)
  activeView = null
  combatAudio.reset()
  selectMode('lobby')
  resetDisplay()
  resetHeader()
  const empty = matchView(createGame(), 0)
  arena.update(empty)
  startAttract()
  refreshRecord()
}
function requestLeave() {
  if (gameStatus.mode === 'lobby') return
  // A lesson is not a ranked match: leaving drops back to the picker, no forfeit.
  if (training.active()) {
    exitTraining()
    return
  }
  if (!activeView || activeView.winner !== null) {
    returnToLobby()
    return
  }
  void leaveConfirm.ask({
    eyebrow: 'FORFEIT',
    title: 'Leave the battle?',
    body: 'Leaving now forfeits this match and counts as a defeat for your keep.',
    accept: 'Leave match',
    cancel: 'Stay',
  }).then(confirmed => { if (confirmed) returnToLobby() })
}
function replayTutorial() {
  element<HTMLDialogElement>('guide').close()
  // Training has its own coach; the first-match tour would fight it.
  if (training.active()) return
  if (gameStatus.mode !== 'lobby') {
    tutorial.start(true)
    return
  }
  if (!unlocked) return
  tutorialForce = true
  element<HTMLButtonElement>('solo').click()
}
function receive(message: ServerMessage) {
  switch (message.type) {
    case 'hello':
      serverHasGeneral = message.generalEnabled
      serverTranscribes = Boolean(message.transcriptionEnabled)
      return
    case 'seat':
      if (ownRoom) setHidden('copy-invite', false)
      return
    case 'status':
      if (message.status === 'active' || message.status === 'opponent-away') {
        if (gameStatus.mode === 'local') return
        if (gameStatus.mode === 'lobby') {
          resetDisplay()
          selectMode('online')
        } else if (gameStatus.mode === 'solo-online') {
          selectMode('solo-online')
        }
        live = true
        waiting = false
        ai.enabled = serverHasGeneral
        element('live-status').innerHTML = message.status === 'opponent-away' ? '<i></i> Rival reconnecting' : '<i></i> Live'
        if (message.status === 'opponent-away') toast(message.message ?? 'Your rival disconnected. Their seat is being held.')
      } else if (message.status === 'waiting' || message.status === 'queued') {
        setWaiting(true, message.message ?? (message.status === 'queued' ? 'Looking for a rival…' : 'Waiting for your friend…'))
      } else if ((message.status === 'left' || message.status === 'lost') && gameStatus.mode !== 'local' && gameStatus.mode !== 'lobby') {
        if (activeView?.winner !== null && activeView?.winner !== undefined) {
          live = false
        } else {
          returnToLobby()
          if (message.message) toast(message.message)
        }
      } else if ((message.status === 'left' || message.status === 'lost') && waiting) {
        ownRoom = false
        setWaiting(false, message.message)
      }
      return
    case 'state':
      if (gameStatus.mode === 'lobby' && connection.seat && !waiting) {
        resetDisplay()
        selectMode('online')
        ai.enabled = serverHasGeneral
        live = true
      }
      if (gameStatus.mode === 'online' || gameStatus.mode === 'solo-online') render(message.view)
      return
    case 'general':
      ai.message = message.reply.message
      ai.busy = false
      if (!message.reply.orders) toast(message.reply.message)
      if (scoutPending) {
        scoutPending = false
        if (!message.reply.orders) showScout(message.reply.message)
      }
      if (activeView) orderConsole.update(activeView, ai, aim)
      return
    case 'rival':
      element('rival-line').querySelector('p')!.textContent = message.message
      setHidden('rival-line', false)
      if (phone.mode() === 'landscape') toast(`Rival general: ${message.message}`)
      return
    case 'error':
      if (message.source === 'command' && lastCastAim && heroAim === null && performance.now() - lastCastAim.at <= 1500) {
        const hero = activeView?.heroes?.[activeView.side]
        if (activeView && hero && hero.hp > 0 && activeView.winner === null
          && heroSkillUnlocked(hero, lastCastAim.skill) && hero.cooldowns[lastCastAim.skill] <= activeView.tick) {
          heroAim = lastCastAim.skill
          refreshAim()
        }
        lastCastAim = null
      }
      if (message.source === 'general') {
        ai.busy = false
        ai.message = message.message
        if (activeView) orderConsole.update(activeView, ai, aim)
      }
      if (waiting && !live) {
        ownRoom = false
        setWaiting(false, message.message)
        if (gameStatus.mode === 'solo-online') {
          selectMode('lobby')
          if (!hosted) startLocal()
        }
      } else toast(message.message)
  }
}
// Fullscreen needs a tap, so a phone asks for it on the button that starts the match.
const phoneFullscreen = () => { if (phone.mode() !== null) void enterLandscapeFullscreen() }
onClick('solo', () => {
  if (!unlocked) return
  phoneFullscreen()
  if (hosted || serverHasGeneral && connection.online) {
    gameStatus.mode = 'solo-online'
    ownRoom = false
    resetDisplay()
    setWaiting(true, 'Starting the rival battle…')
    connection.send({ type: 'solo', difficulty: selectedDifficulty(), ...lobbyOptions() })
  } else startLocal()
})
onClick('training', () => training.openPicker())
onClick('training-nudge-start', () => training.openPicker())
onClick('create', () => {
  if (!unlocked) return
  ownRoom = true
  setWaiting(true, 'Creating an arena…')
  setHidden('copy-invite', true)
  connection.send({ type: 'create', ...lobbyOptions() })
})
onClick('quick', () => {
  if (!unlocked) return
  phoneFullscreen()
  ownRoom = false
  setWaiting(true, 'Looking for a rival…')
  connection.send({ type: 'quick', ...lobbyOptions() })
})
buildHeroCards()
// The lobby remembers the last difficulty picked.
try {
  const saved = localStorage.getItem('siegeline.difficulty')
  if (isDifficulty(saved)) element<HTMLSelectElement>('difficulty').value = saved
} catch { /* Storage unavailable. */ }
element('difficulty').addEventListener('change', () => {
  try { localStorage.setItem('siegeline.difficulty', selectedDifficulty()) } catch { /* Storage unavailable. */ }
  refreshRecord()
})
registerGameTips()
installTooltips()
element('heroes-enabled').addEventListener('change', () => showHeroPicker(heroesOn()))
onClick('join-invite', () => {
  if (!unlocked && guestRoom !== roomParameter) return
  phoneFullscreen()
  setWaiting(true, 'Opening your invitation…')
  connection.send({ type: 'join', room: roomParameter, hero: chosenHero() })
})
onClick('decline-invite', returnToLobby)
onClick('cancel', returnToLobby)
onClick('back', requestLeave)
onClick('banner-leave', () => { setHidden('connection-banner', true); returnToLobby() })
onClick('replay-tutorial', replayTutorial)
onClick('return', returnToLobby)
onClick('review-field', () => { setHidden('result', true); setHidden('review-bar', false) })
onClick('review-results', () => { setHidden('review-bar', true); setHidden('result', false) })
onClick('review-lobby', () => element('return').click())
onClick('copy-invite', () => {
  const seat = connection.seat
  if (!seat) return
  const url = new URL(location.href)
  url.searchParams.set('room', seat.room)
  url.searchParams.set('heroes', seat.heroes ? '1' : '0')
  void navigator.clipboard?.writeText(url.toString()).then(() => toast('Invite link copied.')).catch(() => showInvite(url.toString()))
  if (!navigator.clipboard) showInvite(url.toString())
})
function showInvite(url: string) {
  const holder = element('lobby-info')
  const field = document.createElement('input')
  field.readOnly = true
  field.value = url
  field.setAttribute('aria-label', 'Invite link')
  holder.replaceChildren(field)
  field.select()
}
onClick('plans', () => { if (activeView) planner.open(activeView) })
// Touch screens have no Tab key: the Scoreboard button (in the phone menu) toggles it, and a tap on it closes it.
onClick('score-button', () => { setScoreboard(!scoreboardOpen); element('score-button').setAttribute('aria-pressed', String(scoreboardOpen)) })
element('scoreboard').addEventListener('click', () => { setScoreboard(false); element('score-button').setAttribute('aria-pressed', 'false') })
onClick('help', () => element<HTMLDialogElement>('guide').showModal())
function refreshSettings() {
  element<HTMLInputElement>('set-sound').checked = sound.enabled()
  element<HTMLInputElement>('set-music').checked = sound.musicEnabled()
  element<HTMLInputElement>('set-quick-cast').checked = quickCast
  element<HTMLSelectElement>('set-graphics').value = graphicsSetting()
  element<HTMLInputElement>('set-damage-numbers').checked = displayFlag('damageNumbers')
  element<HTMLInputElement>('set-shake').checked = displayFlag('shake')
  for (const input of document.querySelectorAll<HTMLInputElement>('[data-volume]')) {
    const kind = input.dataset.volume as VolumeKind
    input.value = String(Math.round(sound.volume(kind) * 100))
    document.querySelector(`[data-volume-out="${kind}"]`)!.textContent = `${input.value}%`
  }
}
onClick('settings', () => { refreshSettings(); element<HTMLDialogElement>('settings-dialog').showModal() })
element('set-sound').addEventListener('change', () => { sound.toggle(); refreshSound(); refreshSettings(); sound.play('click') })
element('set-music').addEventListener('change', () => { sound.toggleMusic(); refreshSound(); refreshSettings() })
element('set-graphics').addEventListener('change', () => {
  setGraphicsSetting(element<HTMLSelectElement>('set-graphics').value as GraphicsSetting)
  setHidden('graphics-note', false)
})
element('set-damage-numbers').addEventListener('change', () => setDisplayFlag('damageNumbers', element<HTMLInputElement>('set-damage-numbers').checked))
element('set-shake').addEventListener('change', () => setDisplayFlag('shake', element<HTMLInputElement>('set-shake').checked))
element('set-quick-cast').addEventListener('change', () => { quickCast = element<HTMLInputElement>('set-quick-cast').checked; saveQuickCast(quickCast); refreshQuickCast() })
for (const input of document.querySelectorAll<HTMLInputElement>('[data-volume]')) {
  input.addEventListener('input', () => {
    sound.setVolume(input.dataset.volume as VolumeKind, Number(input.value) / 100)
    document.querySelector(`[data-volume-out="${input.dataset.volume}"]`)!.textContent = `${input.value}%`
  })
  // A short sample on release, so the level can be heard.
  input.addEventListener('change', () => sound.play(input.dataset.volume === 'voice' ? 'voice-armies-march' : 'click'))
}
onClick('sound', () => { sound.toggle(); refreshSound(); sound.play('click') })
onClick('music', () => { sound.toggleMusic(); refreshSound() })
onClick('zoom', () => {
  zoomed = !zoomed
  text('zoom', zoomed ? 'Zoom out' : 'Zoom in')
  element('zoom').setAttribute('aria-pressed', String(zoomed))
  arena.zoom(zoomed)
})
onClick('scout', scout)
onClick('open-army', () => toggleDrawer('army'))
onClick('open-general', () => toggleDrawer('general'))
onClick('quick-suggest', () => orderConsole.suggest())
onClick('menu', () => setMenu(!root.classList.contains('menu-open')))
// The menu closes after any choice from it and on a tap anywhere else.
element('tools').addEventListener('click', event => { if ((event.target as HTMLElement).closest('button')) setMenu(false) })
document.addEventListener('pointerdown', event => {
  if (root.classList.contains('menu-open') && !(event.target as HTMLElement).closest('#menu, #tools')) setMenu(false)
})
function refreshFollow() {
  const following = arena.isFollowing()
  // The landscape phone column is 80px per button.
  const short = phone.mode() === 'landscape'
  text('follow', following ? (short ? 'Following' : 'Following hero') : (short ? 'Follow' : 'Follow hero'))
  element('follow').setAttribute('aria-pressed', String(following))
}
function toggleFollow() {
  if (!activeView?.heroes?.[activeView.side]) return
  arena.setFollow(!arena.isFollowing())
  refreshFollow()
}
onClick('follow', toggleFollow)
onClick('quick-cast', () => {
  quickCast = !quickCast
  saveQuickCast(quickCast)
  refreshQuickCast()
})
const arrowKey = (key: string) => arrows.find(arrow => arrow === key)
window.addEventListener('blur', () => clearArrowMovement())
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearArrowMovement()
  refreshHold()
})
document.addEventListener('focusin', event => { if (isTextControl(event.target)) clearArrowMovement() })
window.addEventListener('keyup', event => {
  const arrow = arrowKey(event.key)
  if (!arrow || !heldArrows.delete(arrow)) return
  if (!heldArrows.size) clearArrowMovement()
  else driveArrowMovement(performance.now(), 0)
})
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (aim || heroAim !== null)) setAim(null)
  // Shift+Q/W/E ranks a skill up. (Browsers keep Ctrl+W and Ctrl+Q for closing tabs and quitting.)
  if (event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !isTextControl(event.target) && gameStatus.mode !== 'lobby' && activeView?.winner === null && activeView.heroes?.[activeView.side]) {
    const skill = 'qwe'.indexOf(event.key.toLowerCase())
    if (skill >= 0 && event.key.length === 1) {
      event.preventDefault()
      if (!event.repeat) rankHeroSkill(skill as 0 | 1 | 2)
      return
    }
  }
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
    || isTextControl(event.target) || gameStatus.mode === 'lobby' || !activeView || activeView.winner !== null) return
  const arrow = arrowKey(event.key)
  if (arrow) {
    event.preventDefault()
    if (!event.repeat) {
      heldArrows.add(arrow)
      driveArrowMovement(performance.now(), 0)
    }
    return
  }
  if (event.repeat || !activeView.heroes?.[activeView.side]) return
  const key = event.key.toLowerCase()
  if (key === 'f') toggleFollow()
  else if (key === 'b') recallHero()
  else if (key === 'd') flashHero(arena.hoveredPoint() ?? undefined)
  else {
    const skill = 'qwer'.indexOf(key)
    if (key.length !== 1 || skill < 0) return
    if (quickCast) quickCastHero(skill as HeroSkill)
    else selectHeroSkill(skill as HeroSkill)
  }
  event.preventDefault()
})
selectMode('lobby')
refreshSound()
refreshQuickCast()
// Title screen: two Captain bots fight a live battle behind the lobby, and the camera drifts with
// the front line. It pauses with the tab and restarts after a few minutes or a fallen Keep.
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
let attractTimer = 0
function startAttract() {
  stopAttract()
  const demo = createGame({ heroes: true, heroClasses: [HERO_KINDS[Math.floor(Math.random() * 4)], HERO_KINDS[Math.floor(Math.random() * 4)]] })
  if (reduceMotion.matches) {
    arena.update(matchView(demo, 0, { reveal: true }))
    return
  }
  const seed = Math.floor(Math.random() * 1e9)
  const bots = [createBot('captain', seed), createBot('captain', seed + 7)] as const
  let focusX = 0
  attractTimer = window.setInterval(() => {
    if (document.hidden || gameStatus.mode !== 'lobby') return
    bots[0](demo, 0)
    bots[1](demo, 1)
    stepGame(demo)
    if (demo.winner !== null || demo.tick > 6 * 60 * TICK_RATE) { startAttract(); return }
    arena.update(matchView(demo, 0, { reveal: true }))
    if (demo.tick % TICK_RATE === 0 && demo.units.length) {
      const front = demo.units.reduce((sum, unit) => sum + unit.x, 0) / demo.units.length
      focusX += (Math.max(-40, Math.min(40, front)) - focusX) * .35
      arena.focus({ x: focusX, z: 0 })
    }
  }, 1000 / TICK_RATE)
}
function stopAttract() {
  window.clearInterval(attractTimer)
  attractTimer = 0
}
startAttract()
refreshRecord()
function configureLobby(message = '') {
  if (roomParameter && roomParameter !== connection.seat?.room) connection.forget()
  setWaiting(false, message || ((unlocked || guestRoom === roomParameter) && roomParameter
    ? inviteHeroMode ? 'Choose your hero for this invitation.' : 'You were invited to an army-only battle.'
    : ''))
  if (unlocked || guestRoom) connection.connect()
}

function lockArena() {
  unlocked = false
  guestRoom = null
  connection.forget()
  if (gameStatus.mode !== 'lobby') returnToLobby()
  setWaiting(false, LOCKED_MESSAGE)
  element('access-code').focus()
}

// Checks a friend's room and, without the arena code, takes a guest pass for it.
async function openInvitation(code: string) {
  roomParameter = code
  if (hosted) {
    setWaiting(false, 'Checking the room…')
    try {
      const response = await fetch('/api/access', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: code }),
      })
      const result = await response.json() as { unlocked?: boolean; room?: string | null; heroes?: boolean; error?: string }
      if (!response.ok || !result.room) throw new Error(result.error ?? 'That room is not open. Ask your friend for a new code.')
      if (!result.unlocked) guestRoom = result.room
      inviteHeroMode = result.heroes !== false
    } catch (error) {
      roomParameter = ''
      clearRoomQuery()
      setWaiting(false, error instanceof Error ? error.message : 'That room is not open.')
      return
    }
  }
  const url = new URL(location.href)
  url.searchParams.set('room', code)
  url.searchParams.set('heroes', inviteHeroMode ? '1' : '0')
  history.replaceState(null, '', url)
  configureLobby()
}

element<HTMLFormElement>('code-join').addEventListener('submit', event => {
  event.preventDefault()
  const input = element<HTMLInputElement>('room-code')
  const code = input.value.trim().toUpperCase()
  if (!/^[A-Z2-9]{6}$/.test(code)) { text('lobby-info', 'A room code is 6 letters and numbers, like ABC234.'); return }
  input.value = ''
  void openInvitation(code)
})

element<HTMLFormElement>('invite-gate').addEventListener('submit', event => {
  event.preventDefault()
  const input = element<HTMLInputElement>('access-code')
  const button = element<HTMLButtonElement>('unlock')
  button.disabled = true
  void fetch('/api/access', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: input.value }),
  }).then(async response => {
    const access = await response.json() as { unlocked?: boolean; error?: string }
    if (!response.ok || !access.unlocked) throw new Error(access.error ?? 'Unable to unlock this arena.')
    unlocked = true
    input.value = ''
    configureLobby()
  }).catch(error => {
    text('lobby-info', error instanceof Error ? error.message : 'Unable to unlock this arena.')
  }).finally(() => { button.disabled = false })
})

setWaiting(false, 'Checking arena access…')
void fetch('/api/access').then(async response => {
  if (!response.ok) throw new Error('Arena access is unavailable.')
  const access = await response.json() as { inviteRequired: boolean; unlocked?: boolean; room?: string | null }
  if (typeof access.inviteRequired !== 'boolean') throw new Error('Arena access is unavailable.')
  hosted = access.inviteRequired
  unlocked = !hosted || Boolean(access.unlocked)
  guestRoom = access.room ?? null
  if (hosted) connection = createHostedConnection(receive, connectionStatus, lockArena)
  if (hosted && !unlocked && roomParameter && guestRoom !== roomParameter) void openInvitation(roomParameter.toUpperCase())
  else configureLobby()
}).catch(() => {
  if (import.meta.env.DEV) {
    unlocked = true
    configureLobby()
  } else setWaiting(false, 'Arena access is unavailable. Reload to try again.')
})
