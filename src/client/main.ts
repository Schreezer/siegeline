import {
  ENDGAME_WAVE_SECONDS, FIRST_WAVE_AT, HOLD_UPKEEP, MAX_MINUTE, MAX_TICKS, OVERTIME_MINUTE, OVERTIME_SPEED_BOOST,
  PHASE_NAMES, REBUILD_HEALTH, SUDDEN_AT, SUDDEN_MINUTE, TICK_RATE, UNIT, WAVE_SECONDS, incomeAfterUpkeep, isEndgame, otherSide, waveTicks,
} from '../game/catalog.js'
import { createBot } from '../game/bot.js'
import { DEFAULT_DIFFICULTY, DIFFICULTIES, DIFFICULTY_LABELS, isDifficulty } from '../game/difficulty.js'
import { keepDamageDealt } from '../game/outcome.js'
import { matchView } from '../game/protocol.js'
import type { MatchView, ServerMessage } from '../game/protocol.js'
import { scoutReport } from '../game/scout.js'
import { applyCommand, createGame, heldWaveCount, stepGame } from '../game/sim.js'
import type { Ability, Command, GameState, Personality } from '../game/types.js'
import { createArena } from './arena.js'
import { createConnection } from './connection.js'
import { createConsole } from './console.js'
import { createPlanner } from './plans.js'
import { recordedSpeechRecognition, recordingFormat, uploadRecording } from './recorded-speech.js'
import { createSound } from './sound.js'
import { browserVoiceRecognitionFactory, voiceRecognitionSupported } from './voice.js'
import './style.css'

const root = document.querySelector<HTMLElement>('#app')!
const crest = '<span class="crest" aria-hidden="true"><i></i><i></i><i></i></span>'
const phaseKeys = Object.keys(PHASE_NAMES)
const damageFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
root.innerHTML = `
  <header class="topbar">
    <a class="brand" href="/" aria-label="Siegeline home">${crest}<span>SIEGELINE</span></a>
    <nav class="tools" aria-label="Game utilities">
      <button type="button" class="utility" id="help" aria-label="Field guide"><span class="long-label">Field guide</span><span class="short-label">Guide</span></button>
      <button type="button" class="utility" id="sound" aria-pressed="false">Sound off</button>
      <button type="button" class="utility" id="plans" aria-label="Standing orders" hidden><span class="long-label">Standing orders</span><span class="short-label">Orders</span></button>
      <button type="button" class="utility back" id="back" aria-label="Leave match" hidden><span class="long-label">Leave match</span><span class="short-label">Leave</span></button>
    </nav>
  </header>
  <div class="stage">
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
          <button id="zoom" type="button" class="field-control" aria-pressed="false" hidden>Zoom in</button>
        </div>
        <div id="target-hint" class="target-hint" hidden></div>
        <div class="field-bottom" id="field-bottom" hidden>
          <span id="live-status"><i></i> Live</span><span id="army-count"></span>
        </div>
        <section class="lobby" id="lobby" aria-label="Siegeline lobby">
          <div class="lobby-content">
            <div class="lobby-insignia">${crest}</div>
            <h1>Siegeline</h1>
            <p>Build your army. Hold the pass. Break the keep.</p>
            <div class="lobby-actions" id="lobby-actions">
              <button id="solo" class="primary" type="button">Play vs AI <span aria-hidden="true">→</span></button>
              <button id="create" class="secondary" type="button">Invite a friend</button>
              <button id="quick" class="secondary" type="button">Quick match</button>
            </div>
            <div class="lobby-secondary">
              <label for="difficulty">AI difficulty</label>
              <select id="difficulty">
                ${DIFFICULTIES.map(level => `<option value="${level}"${level === DEFAULT_DIFFICULTY ? ' selected' : ''}>${DIFFICULTY_LABELS[level]}</option>`).join('')}
              </select>
            </div>
            <p id="lobby-info" class="lobby-info" role="status"></p>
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
          <div class="lobby-actions"><button class="primary" id="return" type="button">Back to lobby</button>
          <button class="secondary" id="review-field" type="button">Review battlefield</button></div></div>
        </section>
      </section>
      <aside id="dispatch" class="dispatch" aria-label="Field dispatch" hidden>
        <div class="dispatch-heading"><h2>Field dispatch</h2><button type="button" id="scout" class="utility">Scout</button></div>
        <div class="income">
          <div><span class="eyebrow">TREASURY</span><strong><i></i><span id="gold">300</span></strong></div>
          <span id="income"></span>
        </div>
        <div class="next-wave">
          <div><span class="eyebrow" id="wave-index">WAVE 01</span><strong id="next-wave">0:08</strong></div>
          <div class="wave-track"><i id="wave-progress"></i></div>
        </div>
        <ol id="feed" class="feed"></ol>
        <div id="rival-line" class="rival-line" hidden><span class="eyebrow">RIVAL GENERAL</span><p></p></div>
      </aside>
    </div>
    <div id="orders" hidden></div>
    <div role="status" id="toast" class="toast" hidden></div>
    <footer class="lobby-footer" id="lobby-footer"><span>1v1 strategy</span><span>${WAVE_SECONDS}-second waves</span><span>Up to ${MAX_MINUTE} minutes</span></footer>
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
      <dt>Speak an order</dt><dd>With the general enabled, hold V or the microphone button, speak, then release. Review and send the transcript to queue the order for the next wave.</dd>
      <dt>Overtime at ${OVERTIME_MINUTE}:00</dt><dd>For five minutes, waves arrive every ${ENDGAME_WAVE_SECONDS} seconds and troops move ${OVERTIME_SPEED_BOOST * 100}% faster. Units cost less, Bombard strengthens, and fallen turrets stay down.</dd>
      <dt>Sudden death at ${SUDDEN_MINUTE}:00</dt><dd>Keep damage escalates while ${ENDGAME_WAVE_SECONDS}-second waves continue. If both Keeps stand at ${MAX_MINUTE}:00, the player who dealt more damage to the enemy Keep wins.</dd>
    </dl>
  </dialog>
  <dialog class="guide planner" id="planner"></dialog>`
function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}
const text = (id: string, value: string) => { if (element(id).textContent !== value) element(id).textContent = value }
const setHidden = (id: string, hidden: boolean) => { element(id).hidden = hidden }
const onClick = (id: string, listener: () => void) => element(id).addEventListener('click', listener)
const formatTime = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
const roomParameter = new URL(location.href).searchParams.get('room')?.trim() || ''
const gameStatus = { mode: 'lobby' as 'lobby' | 'local' | 'online' | 'solo-online' }
const ai = { enabled: false, message: '', busy: false }
let serverHasGeneral = false
let serverTranscribes = false
let activeView: MatchView | null = null
let local: GameState | null = null
let localBot: ReturnType<typeof createBot> | null = null
let localTimer = 0
let waiting = false
let ownRoom = false
let live = false
let zoomed = false
let aim: Ability | null = null
let resultShown = false
let toastTimer = 0
let seenEvent = 0
let lastFeed = ''
let lastUpdateSeconds = -1

const sound = createSound()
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
})
const planner = createPlanner(element<HTMLDialogElement>('planner'), send)
const orderConsole = createConsole(element('orders'), {
  send, ask, aim: setAim, scout,
  voiceRecognition: () => serverTranscribes
    ? recordedSpeechRecognition((audio, signal) => uploadRecording(audio, connection.seat?.token, signal))
    : browserVoiceRecognitionFactory(),
  voiceSupported: () => serverTranscribes ? Boolean(recordingFormat()) : voiceRecognitionSupported(),
})

function toast(message: string) {
  text('toast', message)
  setHidden('toast', false)
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => setHidden('toast', true), 4200)
}
const connection = createConnection(receive, (connected, resuming) => {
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
})
function selectMode(mode: typeof gameStatus.mode) {
  gameStatus.mode = mode
  const inLobby = mode === 'lobby'
  if (inLobby) orderConsole.resetVoice(true)
  root.classList.toggle('in-match', !inLobby)
  setHidden('lobby', !inLobby)
  for (const id of ['back', 'plans', 'dispatch', 'orders', 'zoom', 'field-bottom']) setHidden(id, inLobby)
  setHidden('lobby-footer', !inLobby)
  if (inLobby) setHidden('endgame-banner', true)
}
function setWaiting(active: boolean, message = '') {
  waiting = active
  setHidden('lobby-actions', active)
  setHidden('waiting-actions', !active)
  setHidden('copy-invite', !(active && ownRoom))
  text('lobby-info', message)
}
function clearRoomQuery() {
  const url = new URL(location.href)
  if (!url.searchParams.has('room')) return
  url.searchParams.delete('room')
  history.replaceState(null, '', url)
}
function setAim(value: Ability | null) {
  aim = aim === value ? null : value
  arena.aim(aim !== null)
  setHidden('target-hint', aim === null)
  if (aim) text('target-hint', aim === 'repair' ? 'Repair · select one of your damaged turrets' : 'Bombard · select a position on the lane')
  if (activeView) orderConsole.update(activeView, ai, aim)
}
function refreshSound() {
  const enabled = sound.enabled()
  text('sound', enabled ? 'Sound on' : 'Sound off')
  element('sound').setAttribute('aria-pressed', String(enabled))
}
function updateFeed(view: MatchView) {
  const events = view.events.filter(event => event.kind !== 'impact' && event.kind !== 'orders' && (event.kind !== 'wave' || event.side === view.side)).slice(-5).reverse()
  const key = events.map(event => event.id).join(',')
  if (lastFeed === key) return
  lastFeed = key
  const items = events.map(event => {
    const item = document.createElement('li')
    const time = document.createElement('time')
    time.textContent = mmss(Math.floor(event.tick / TICK_RATE))
    const label = document.createElement('span')
    label.textContent = event.side === undefined ? event.text : `${event.side === view.side ? 'You' : 'Rival'} · ${event.text}`
    if (event.kind === 'turretDown') item.className = 'critical'
    item.append(time, label)
    return item
  })
  if (!items.length) {
    const start = document.createElement('li')
    start.className = 'dispatch-empty'
    start.textContent = 'The first armies are mustering.'
    items.push(start)
  }
  element('feed').replaceChildren(...items)
}
function render(view: MatchView) {
  activeView = view
  root.classList.toggle('without-general', !ai.enabled)
  arena.update(view)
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
  setHidden('endgame-banner', !showEndgame)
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
    text(`${name}-hp`, `${Math.ceil(percent)}%`)
    element(`${name}-health`).style.width = `${percent}%`
  }
  const held = heldWaveCount(view, view.side, true)
  const income = incomeAfterUpkeep(view.own.mine, held)
  text('gold', String(Math.floor(view.own.gold)))
  text('income', `+${Number(income.toFixed(1))}/s${held ? ' after upkeep' : ''}`)
  const nextWave = Math.max(0, view.nextWaveAt - view.tick)
  text('wave-index', `WAVE ${String(view.wave + 1).padStart(2, '0')}`)
  text('next-wave', mmss(Math.ceil(nextWave / TICK_RATE)))
  element('wave-progress').style.width = `${Math.max(0, 100 - nextWave / (view.wave ? waveTicks(view.phase) : FIRST_WAVE_AT) * 100)}%`
  if (lastUpdateSeconds !== second) {
    lastUpdateSeconds = second
    const friendly = view.units.filter(unit => unit.side === view.side).length
    const enemy = view.units.length - friendly
    text('army-count', `${friendly} allies · ${enemy} rivals`)
  }
  for (const event of view.events) {
    if (event.id <= seenEvent) continue
    seenEvent = event.id
    if (view.tick - event.tick > 26) continue
    if (event.kind === 'wave' && event.side === view.side) sound.play('wave')
    else if (event.kind === 'turretDown') sound.play('collapse')
    else if (event.kind === 'impact') sound.play('impact')
    else if (event.kind === 'upgrade' && event.side === view.side) sound.play('upgrade')
  }
  updateFeed(view)
  if (view.winner !== null && !resultShown && gameStatus.mode !== 'lobby') {
    resultShown = true
    const won = view.winner === view.side
    text('result-title', view.winner === 'draw' ? 'Draw' : won ? 'Victory' : 'Defeat')
    const end = view.events.findLast(event => event.kind === 'victory')
    text('result-copy', `${end?.text ?? 'The siege has ended'} · ${formatTime(second)}`)
    setHidden('result-damage', view.endReason !== 'tiebreak')
    if (view.endReason === 'tiebreak') {
      text('result-own-damage', damageFormat.format(keepDamageDealt(view, view.side)))
      text('result-enemy-damage', damageFormat.format(keepDamageDealt(view, otherSide(view.side))))
    }
    setHidden('result', false)
    sound.play(won ? 'victory' : 'defeat')
    setAim(null)
  }
}
function selectedDifficulty() {
  const level = element<HTMLSelectElement>('difficulty').value
  return isDifficulty(level) ? level : DEFAULT_DIFFICULTY
}

function startLocal() {
  ai.enabled = false
  ai.busy = false
  ai.message = ''
  const difficulty = selectedDifficulty()
  local = createGame()
  localBot = createBot(difficulty, Math.floor(Math.random() * 0x100000000))
  resetDisplay()
  selectMode('local')
  element('live-status').innerHTML = '<i></i> Local battle'
  render(matchView(local, 0))
  window.clearInterval(localTimer)
  localTimer = window.setInterval(() => {
    if (!local || !localBot || local.winner !== null) return
    localBot(local, 1)
    stepGame(local)
    render(matchView(local, 0))
  }, 1000 / TICK_RATE)
}
function send(command: Command) {
  if (gameStatus.mode === 'local' && local) {
    const result = applyCommand(local, 0, command)
    if (!result.ok) toast(result.reason)
    else {
      sound.play('click')
      if (command.type === 'undo') ai.message = 'Standing orders restored.'
      if (command.type === 'orders') toast('Standing orders queued for the next wave.')
      render(matchView(local, 0))
    }
    return
  }
  if (!live || !connection.send({ type: 'command', command })) toast('Waiting for the arena server.')
  else {
    sound.play('click')
    if (command.type === 'undo') {
      ai.message = 'Standing orders restored.'
      if (activeView) orderConsole.update(activeView, ai, aim)
    }
  }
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
    ai.message = message
    toast(message)
    orderConsole.update(activeView, ai, aim)
  } else if (!ai.busy) {
    ai.busy = connection.send({ type: 'scout' })
    if (ai.busy) toast('Scouting the field…')
    orderConsole.update(activeView, ai, aim)
  }
}
function resetDisplay() {
  seenEvent = 0
  lastFeed = '__reset__'
  lastUpdateSeconds = -1
  resultShown = false
  setHidden('result', true)
  setHidden('rival-line', true)
  setAim(null)
  zoomed = false
  arena.zoom(false)
  text('zoom', 'Zoom in')
  element('zoom').setAttribute('aria-pressed', 'false')
}
function returnToLobby() {
  window.clearInterval(localTimer)
  local = null
  localBot = null
  if (waiting || gameStatus.mode === 'online' || gameStatus.mode === 'solo-online') connection.send({ type: 'leave' })
  connection.forget()
  ownRoom = false
  live = false
  ai.busy = false
  ai.message = ''
  clearRoomQuery()
  setWaiting(false)
  selectMode('lobby')
  resetDisplay()
  const empty = matchView(createGame(), 0)
  arena.update(empty)
  activeView = null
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
      } else if (message.status === 'left' && gameStatus.mode !== 'local' && gameStatus.mode !== 'lobby') {
        if (activeView?.winner !== null && activeView?.winner !== undefined) {
          live = false
        } else {
          returnToLobby()
          if (message.message) toast(message.message)
        }
      } else if (message.status === 'left' && waiting) {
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
      if (activeView) orderConsole.update(activeView, ai, aim)
      return
    case 'rival':
      element('rival-line').querySelector('p')!.textContent = message.message
      setHidden('rival-line', false)
      return
    case 'error':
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
          startLocal()
        }
      } else toast(message.message)
  }
}
onClick('solo', () => {
  if (serverHasGeneral && connection.online) {
    gameStatus.mode = 'solo-online'
    ownRoom = false
    resetDisplay()
    setWaiting(true, 'Starting the rival battle…')
    connection.send({ type: 'solo', difficulty: selectedDifficulty() })
  } else startLocal()
})
onClick('create', () => {
  ownRoom = true
  setWaiting(true, 'Creating an arena…')
  setHidden('copy-invite', true)
  connection.send({ type: 'create' })
})
onClick('quick', () => {
  ownRoom = false
  setWaiting(true, 'Looking for a rival…')
  connection.send({ type: 'quick' })
})
onClick('cancel', returnToLobby)
onClick('back', returnToLobby)
onClick('return', returnToLobby)
onClick('review-field', () => setHidden('result', true))
onClick('copy-invite', () => {
  const seat = connection.seat
  if (!seat) return
  const url = new URL(location.href)
  url.searchParams.set('room', seat.room)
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
onClick('help', () => element<HTMLDialogElement>('guide').showModal())
onClick('sound', () => { sound.toggle(); refreshSound(); sound.play('click') })
onClick('zoom', () => {
  zoomed = !zoomed
  text('zoom', zoomed ? 'Zoom out' : 'Zoom in')
  element('zoom').setAttribute('aria-pressed', String(zoomed))
  arena.zoom(zoomed)
})
onClick('scout', scout)
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && aim) setAim(null)
})
selectMode('lobby')
refreshSound()
const demo = createGame()
for (const side of [0, 1] as const) for (let i = 0; i < 4; i++) {
  const kind = i === 0 ? 'shieldbearer' : i === 3 ? 'archer' : 'footman'
  demo.units.push({ id: demo.nextId++, side, kind, wave: 0, x: (side === 0 ? -1 : 1) * (30 + i * 2.35), z: i % 2 ? -.9 : 1.1, hp: UNIT[kind].hp, maxHp: UNIT[kind].hp, nextAttack: 0, slowUntil: 0, stance: 'march' })
}
arena.update(matchView(demo, 0))
connection.connect()
if (roomParameter && roomParameter !== connection.seat?.room) {
  setWaiting(true, 'Opening your invitation…')
  connection.send({ type: 'join', room: roomParameter })
}
