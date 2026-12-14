import {
  ABILITIES, ABILITY, BASE_KEEP_HP, DOCTRINE, ENDGAME_WAVE_TICKS, FIRST_WAVE_AT, GATE_X, KEEP_X, MAX_TICKS, PHASE_NAMES, REBUILD_HEALTH,
  SIDES, SLOTS, ENDGAME_BOMBARD_COOLDOWN, TICK_RATE, TURRET_NAMES, TURRET_X, UNIT, UNIT_KINDS, UPGRADE, WAVE_TICKS,
  compositionSlots, direction, emit, getPhase, incomeAfterUpkeep, isEndgame, isRamReady, otherSide, rebuildCost, rebuildTicks, swapCost, turretMaxHp,
  turretSafe, turretUpgradeCost, unitCost, upgradeCost, waveSlots, waveTicks,
} from './catalog.js'
import { stepCombat } from './combat.js'
import { createWarden } from './warden.js'
import { HERO_GEAR, HERO_MAX_LEVEL, HERO_XP_THRESHOLDS, applyHeroCommand, createHero, gearRank, heroMaxHp, stepHeroes } from './heroes.js'
import { activatePendingOrders, pushUndo, restoreUndo, snapshotOrders, stagePendingOrders } from './orders.js'
import { finishByDamage } from './outcome.js'
import type { Ability, CommandResult, Composition, GameState, HeroGearRanks, HeroKind, Pair, Player, Purchase, Side, Tier, Turret, TurretSlot, UnitKind } from './types.js'
import { isCommand } from './validate.js'
import { visibleEnemies } from './vision.js'

const START_COMPOSITION = { footman: 2, archer: 2, shieldbearer: 1 }
const ok: CommandResult = { ok: true }
const reject = (reason: string): CommandResult => ({ ok: false, reason })
const createPlayer = (): Player => ({
  gold: 300, keep: 1, mine: 0, weapons: 0, armor: 0, doctrine: null, composition: { ...START_COMPOSITION },
  posture: 'march', lastRamAt: null, rallyUntil: 0, rallyWave: null,
  cooldowns: { rally: 0, bombard: 0, repair: 0, recall: 0 },
  orders: {}, pendingOrders: null, undoOrders: null, undoStack: [], stats: { kills: 0, turretKills: 0, spawned: 0 },
})
function createTurret(side: Side, slot: TurretSlot): Turret {
  const kind = slot === 1 ? 'mortar' : 'arrow'
  const hp = turretMaxHp(kind, 1, null)
  return { side, slot, kind, tier: 1, x: -direction(side) * TURRET_X[slot], hp, maxHp: hp, nextAttack: 0, destroyedAt: null, swap: null }
}
export function createGame(settings: { heroes?: boolean; heroClasses?: Pair<HeroKind> } = {}): GameState {
  const heroClasses = settings.heroClasses ?? ['vanguard', 'vanguard']
  const keepHp = settings.heroes ? BASE_KEEP_HP * 1.08 : BASE_KEEP_HP
  return {
    tick: 0, nextWaveAt: FIRST_WAVE_AT, wave: 0, phase: 'opening', winner: null, endReason: null,
    players: [createPlayer(), createPlayer()],
    keeps: [{ x: -KEEP_X, hp: keepHp, maxHp: keepHp }, { x: KEEP_X, hp: keepHp, maxHp: keepHp }],
    turrets: [[createTurret(0, 0), createTurret(0, 1), createTurret(0, 2)], [createTurret(1, 0), createTurret(1, 1), createTurret(1, 2)]],
    heroes: settings.heroes ? [createHero(0, heroClasses[0]), createHero(1, heroClasses[1])] : null,
    heroZones: [],
    warden: settings.heroes ? createWarden() : null,
    units: [], events: [], effects: [], nextId: 1, nextVisibleEventId: [1, 1],
  }
}
export function normalizeGame(state: GameState): GameState {
  if (!Array.isArray(state.heroZones)) state.heroZones = []
  if (state.heroes && !state.warden) state.warden = createWarden()
  if (!state.heroes) state.warden = null
  if (state.warden && !Array.isArray(state.warden.claims)) state.warden.claims = [0, 0]
  for (const player of state.players) {
    if (!Array.isArray(player.undoStack)) player.undoStack = player.undoOrders ? [player.undoOrders] : []
    player.undoOrders = player.undoStack[player.undoStack.length - 1] ?? null
    if (!Array.isArray(player.pendingClear)) player.pendingClear = []
  }
  if (state.heroes) {
    for (const hero of state.heroes) {
      if (typeof hero.lastHurtAt !== 'number' || !Number.isFinite(hero.lastHurtAt)) hero.lastHurtAt = 0
      if (hero.pendingCast) {
        if (typeof hero.pendingCast.originX !== 'number' || !Number.isFinite(hero.pendingCast.originX)) hero.pendingCast.originX = hero.x
        if (typeof hero.pendingCast.originZ !== 'number' || !Number.isFinite(hero.pendingCast.originZ)) hero.pendingCast.originZ = hero.z
        if (typeof hero.pendingCast.resolveAt !== 'number' || !Number.isFinite(hero.pendingCast.resolveAt)) hero.pendingCast.resolveAt = state.tick
      }
      if (typeof hero.level !== 'number' || !Number.isInteger(hero.level) || hero.level < 1 || hero.level > HERO_MAX_LEVEL) {
        hero.level = 1
      }
      if (typeof hero.xp !== 'number' || !Number.isFinite(hero.xp) || hero.xp < 0) {
        hero.xp = HERO_XP_THRESHOLDS[hero.level - 1]
      }
      // Heroes saved before skill ranks existed get the points their level earned.
      if (hero.ranks === undefined && hero.points === undefined && hero.level > 1) {
        hero.points = hero.level - 1
        hero.pointSince = state.tick
      }
      if (hero.ranks !== undefined && !(Array.isArray(hero.ranks) && hero.ranks.length === 3 && hero.ranks.every(rank => Number.isInteger(rank) && rank >= 1 && rank <= 4))) delete hero.ranks
      if (hero.points !== undefined && !(Number.isInteger(hero.points) && hero.points > 0 && hero.points < HERO_MAX_LEVEL)) { delete hero.points; delete hero.pointSince }
      if (hero.gear !== undefined) {
        const gear = typeof hero.gear === 'object' && hero.gear !== null ? hero.gear : {}
        hero.gear = Object.fromEntries(HERO_GEAR.map(item => [item, gearRank({ gear }, item)]).filter(([, rank]) => rank)) as HeroGearRanks
      }
      const expectedMaxHp = heroMaxHp(hero.kind, hero.level, hero.gear)
      if (typeof hero.maxHp !== 'number' || !Number.isFinite(hero.maxHp) || hero.maxHp !== expectedMaxHp) {
        const prevMaxHp = typeof hero.maxHp === 'number' && Number.isFinite(hero.maxHp) && hero.maxHp > 0 ? hero.maxHp : expectedMaxHp
        const delta = expectedMaxHp - prevMaxHp
        hero.maxHp = expectedMaxHp
        if (hero.hp > 0) hero.hp = Math.max(1, Math.min(expectedMaxHp, Math.round((hero.hp + Math.max(0, delta)) * 100) / 100))
      } else if (hero.hp > hero.maxHp) {
        hero.hp = hero.maxHp
      }
    }
  }
  return state
}
export function compositionError(player: Pick<Player, 'keep'>, composition: Composition): string | undefined {
  const locked = UNIT_KINDS.find(kind => (composition[kind] ?? 0) > 0 && UNIT[kind].tier > player.keep)
  if (locked) return `${UNIT[locked].name} requires Keep ${UNIT[locked].tier}.`
  if (compositionSlots(composition) > waveSlots(player.keep)) return `This wave has ${waveSlots(player.keep)} slots.`
}
export function heldWaveCount(state: Pick<GameState, 'units'>, side: Side, arrived = false) {
  return new Set(state.units.filter(unit => unit.side === side && unit.stance !== 'march'
    && (!arrived || (unit.stance === 'hold' ? unit.x * direction(side) >= -1 : unit.x * direction(side) <= -GATE_X + 1)))
    .map(unit => unit.wave)).size
}
let heldWaveScratch = new Uint8Array(64)
function heldWaveCountsAtMidfield(state: Pick<GameState, 'units'>): Pair<number> {
  let maxWave = 0
  for (const unit of state.units) if (unit.wave > maxWave) maxWave = unit.wave
  const needed = maxWave + 1
  if (heldWaveScratch.length < needed) heldWaveScratch = new Uint8Array(Math.max(needed, heldWaveScratch.length * 2))
  else heldWaveScratch.fill(0, 0, needed)
  const counts: Pair<number> = [0, 0]
  for (const unit of state.units) {
    if (unit.stance === 'march') continue
    const dir = direction(unit.side)
    if (!(unit.stance === 'hold' ? unit.x * dir >= -1 : unit.x * dir <= -GATE_X + 1)) continue
    const mask = 1 << unit.side
    if (heldWaveScratch[unit.wave] & mask) continue
    heldWaveScratch[unit.wave] |= mask
    counts[unit.side]++
  }
  return counts
}
function release(state: GameState, side: Side): CommandResult {
  const count = heldWaveCount(state, side)
  if (!count) return reject('No formations are holding.')
  for (const unit of state.units) if (unit.side === side) unit.stance = 'march'
  emit(state, 'release', `${count} held ${count === 1 ? 'formation advances' : 'formations advance'}`, side, 0)
  return ok
}
function spend(player: Player, cost: number) {
  if (player.gold + 1e-7 < cost) return false
  player.gold = Math.max(0, player.gold - cost)
  return true
}
function setTurretMax(turret: Turret, player: Player) {
  const newMax = turretMaxHp(turret.kind, turret.tier, player.doctrine)
  turret.hp = Math.max(0, Math.min(newMax, turret.hp * newMax / turret.maxHp))
  turret.maxHp = newMax
}
function buy(state: GameState, side: Side, purchase: Purchase): CommandResult {
  const player = state.players[side]
  const turrets = state.turrets[side]
  if (purchase.kind === 'upgrade') {
    const { upgrade } = purchase
    const cost = upgradeCost(player, upgrade)
    if (cost === undefined) return reject('Already at maximum level.')
    if (upgrade !== 'keep' && upgrade !== 'mine' && player[upgrade] >= player.keep) return reject('Upgrade your Keep to raise the level cap.')
    if (!spend(player, cost)) return reject(`Need ${cost} gold.`)
    if (upgrade === 'keep') player.keep = (player.keep + 1) as Tier
    else player[upgrade]++
    emit(state, 'upgrade', `${UPGRADE[upgrade].name} reached level ${player[upgrade]}`, side)
    return ok
  }
  if (purchase.kind === 'doctrine') {
    if (player.keep < 2 || player.doctrine) return reject('Choose one doctrine at Keep II or III.')
    if (!spend(player, DOCTRINE[purchase.doctrine].cost)) return reject(`Need ${DOCTRINE[purchase.doctrine].cost} gold.`)
    player.doctrine = purchase.doctrine
    for (const turret of turrets) setTurretMax(turret, player)
    emit(state, 'upgrade', `${DOCTRINE[purchase.doctrine].name} doctrine adopted`, side)
    return ok
  }
  const turret = turrets[purchase.slot]
  const name = TURRET_NAMES[turret.slot]
  if (purchase.kind === 'rebuild') {
    if (isEndgame(state.phase)) return reject('Rebuilding ends when overtime starts.')
    if (turret.destroyedAt === null) return reject('This turret is intact.')
    if (state.tick - turret.destroyedAt < rebuildTicks(player.doctrine)) return reject('Rebuild cooldown is active.')
    const hero = state.heroes?.[otherSide(side)]
    const enemyHero = hero && hero.hp > 0 ? hero : null
    const enemies = state.units.filter(unit => unit.side !== side && unit.hp > 0)
    if (!turretSafe(enemies, side, turret.slot, turret.kind, turret.tier, enemyHero)) {
      return reject('Enemies are in turret range.')
    }
    const cost = rebuildCost(turret.kind, turret.tier)
    if (!spend(player, cost)) return reject(`Need ${cost} gold.`)
    turret.destroyedAt = null
    turret.hp = turret.maxHp * REBUILD_HEALTH
    turret.nextAttack = state.tick
    emit(state, 'rebuild', `${name} turret rebuilt`, side, turret.x)
    return ok
  }
  if (!turret.hp || turret.swap) return reject('This turret is unavailable.')
  if (purchase.kind === 'turret-upgrade') {
    if (turret.tier >= player.keep) return reject('Turret tier is capped by your Keep.')
    const cost = turretUpgradeCost(turret.kind, turret.tier)
    if (!spend(player, cost)) return reject(`Need ${cost} gold.`)
    turret.tier = (turret.tier + 1) as Tier
    setTurretMax(turret, player)
    emit(state, 'upgrade', `${name} turret reached tier ${turret.tier}`, side, turret.x)
    return ok
  }
  if (purchase.kind !== 'swap' || turret.kind === purchase.turret) return reject('Choose a different turret type.')
  const cost = swapCost(purchase.turret)
  if (!spend(player, cost)) return reject(`Need ${cost} gold.`)
  turret.swap = { kind: purchase.turret, readyAt: state.tick + 15 * TICK_RATE }
  emit(state, 'upgrade', `${name} turret refitting to ${purchase.turret}`, side, turret.x)
  return ok
}
function ability(state: GameState, side: Side, kind: Ability, x?: number, slot?: TurretSlot): CommandResult {
  const player = state.players[side]
  if (player.cooldowns[kind] > state.tick) return reject('Ability is on cooldown.')
  switch (kind) {
    case 'rally': {
      const front = state.units.filter(unit => unit.side === side)
        .sort((a, b) => (b.x - a.x) * direction(side) || a.id - b.id)[0]
      if (!front) return reject('Deploy a formation before rallying.')
      player.rallyUntil = state.tick + 10 * TICK_RATE
      player.rallyWave = front.wave
      break
    }
    case 'bombard':
      if (x === undefined) return reject('Choose a position on the lane.')
      state.effects.push({ side, ability: kind, until: state.tick + 2 * TICK_RATE, x: Math.sign(x) * Math.round(Math.abs(x) * 10) / 10 })
      break
    case 'repair': {
      const turret = slot === undefined ? null : state.turrets[side][slot]
      if (!turret || turret.hp <= 0 || turret.hp >= turret.maxHp) return reject('Choose an intact, damaged turret.')
      state.effects.push({ side, ability: kind, until: state.tick + 8 * TICK_RATE, slot })
      break
    }
    case 'recall': {
      let converted = 0
      for (const unit of state.units) {
        if (unit.side !== side || unit.stance !== 'hold') continue
        unit.stance = 'recalled'
        converted++
      }
      if (!converted) return reject('No formations are holding.')
      break
    }
  }
  const cooldown = kind === 'bombard' && isEndgame(state.phase) ? ENDGAME_BOMBARD_COOLDOWN : ABILITY[kind].cooldown
  player.cooldowns[kind] = state.tick + cooldown
  emit(state, 'ability', ABILITY[kind].name, side, x)
  return ok
}
export function applyCommand(state: GameState, side: Side, command: unknown): CommandResult {
  if (state.winner !== null) return reject('The match is over.')
  if (!isCommand(command)) return reject('Invalid order. If the game was just updated, refresh the page.')
  const player = state.players[side]
  switch (command.type) {
    case 'hero-move':
    case 'hero-stop':
    case 'hero-attack':
    case 'hero-skill':
    case 'hero-recall':
    case 'hero-gear':
    case 'hero-rank':
    case 'hero-flash':
      return applyHeroCommand(state, side, command)
    case 'composition': {
      const error = compositionError(player, command.composition)
      if (error) return reject(error)
      player.composition = { ...command.composition }
      delete player.orders.composition
      delete player.orders.conditions
      if (player.pendingOrders) {
        delete player.pendingOrders.composition
        delete player.pendingOrders.conditions
      }
      player.undoOrders = null
      player.undoStack = []
      return ok
    }
    case 'posture':
      player.posture = command.posture
      delete player.orders.posture
      if (player.pendingOrders) delete player.pendingOrders.posture
      delete player.orders.releaseAt
      if (player.pendingOrders) delete player.pendingOrders.releaseAt
      player.undoOrders = null
      player.undoStack = []
      return ok
    case 'release': return release(state, side)
    case 'purchase': return buy(state, side, command.purchase)
    case 'ability': return ability(state, side, command.ability, command.x, command.slot)
    case 'orders': {
      if (!Object.keys(command.orders).length && !command.clear?.length) return reject('The standing order is empty.')
      if (isEndgame(state.phase) && (command.orders.rebuild?.length || command.orders.buyQueue?.some(item => item.kind === 'rebuild'))) {
        return reject('Rebuilding ends when overtime starts.')
      }
      for (const composition of [command.orders.composition, ...(command.orders.conditions ?? []).map(condition => condition.composition)]) {
        const error = composition && compositionError(player, composition)
        if (error) return reject(error)
      }
      player.undoStack = pushUndo(player.undoStack, snapshotOrders(player))
      player.undoOrders = player.undoStack[player.undoStack.length - 1]
      stagePendingOrders(player, command.orders, command.clear)
      emit(state, 'orders', 'Standing orders queued for the next wave', side)
      return ok
    }
    case 'undo': {
      const previous = player.undoStack[player.undoStack.length - 1]
      if (!previous) return reject('No standing order to undo.')
      player.undoStack = player.undoStack.slice(0, -1)
      restoreUndo(player, previous)
      player.undoOrders = player.undoStack[player.undoStack.length - 1] ?? null
      emit(state, 'orders', 'Standing orders restored', side)
      return ok
    }
  }
}
function alreadyPurchased(state: GameState, side: Side, purchase: Purchase) {
  const player = state.players[side]
  switch (purchase.kind) {
    case 'upgrade': return upgradeCost(player, purchase.upgrade) === undefined
    case 'doctrine': return player.doctrine !== null
    case 'turret-upgrade': return state.turrets[side][purchase.slot].tier === 3
    case 'swap': return state.turrets[side][purchase.slot].kind === purchase.turret
    case 'rebuild': return isEndgame(state.phase) || state.turrets[side][purchase.slot].hp > 0
  }
}
function runOrders(state: GameState, side: Side) {
  const player = state.players[side]
  const { buyQueue, rebuild, releaseAt } = player.orders
  if (buyQueue?.length) {
    const result = buy(state, side, buyQueue[0])
    if (result.ok || alreadyPurchased(state, side, buyQueue[0])) buyQueue.shift()
  }
  if (rebuild) for (const slot of rebuild) buy(state, side, { kind: 'rebuild', slot })
  if (releaseAt && heldWaveCount(state, side, true) >= releaseAt) release(state, side)
}
const DEPLOY_ORDER: readonly UnitKind[] = ['shieldbearer', 'footman', 'archer', 'cavalry', 'mage', 'healer', 'sapper', 'ram']
const FORMATION_Z = [0, -1.3, 1.3, -2.6, 2.6, -.65, .65, -1.95, 1.95, -3.25, 3.25, 0]
function deploy(state: GameState, side: Side, visibleUnits: GameState['units']) {
  const player = state.players[side]
  activatePendingOrders(player)
  const condition = player.orders.conditions?.find(rule => visibleUnits.filter(unit => unit.side !== side && unit.kind === rule.unit).length >= rule.atLeast)
  const composition = condition?.composition ?? player.composition
  let deployed = 0
  let short = false
  for (const kind of DEPLOY_ORDER) {
    const definition = UNIT[kind]
    if (definition.tier > player.keep || (kind === 'ram' && !isRamReady(player, state.tick))) continue
    for (let count = 0; count < (composition[kind] ?? 0); count++) {
      if (!spend(player, unitCost(kind, player.doctrine, state.phase))) {
        short = true
        break
      }
      const hp = Math.round(definition.hp * (1 + player.armor * .12))
      state.units.push({
        id: state.nextId++, side, kind, wave: state.wave, x: -direction(side) * (59 + Math.floor(deployed / 6) * 1.2),
        z: FORMATION_Z[deployed], hp, maxHp: hp, nextAttack: state.tick, slowUntil: 0, stance: player.posture,
      })
      if (kind === 'ram') player.lastRamAt = state.tick
      deployed++
    }
  }
  player.stats.spawned += deployed
  if (deployed) emit(state, 'wave', `Wave ${state.wave} deployed · ${deployed} ${deployed === 1 ? 'unit' : 'units'}`, side, state.keeps[side].x)
  if (short) emit(state, 'starved', 'Low gold left some wave positions empty', side)
}
function updateTurrets(state: GameState) {
  for (const side of SIDES) for (const turret of state.turrets[side]) {
    if (!turret.swap || state.tick < turret.swap.readyAt) continue
    turret.kind = turret.swap.kind
    turret.swap = null
    setTurretMax(turret, state.players[side])
    emit(state, 'upgrade', `${TURRET_NAMES[turret.slot]} turret ready`, side, turret.x)
  }
}
export function stepGame(state: GameState) {
  if (state.winner !== null) return state
  state.tick++
  const phase = getPhase(state.tick)
  if (phase !== state.phase) {
    state.phase = phase
    emit(state, 'phase', PHASE_NAMES[phase])
    if (phase === 'overtime') {
      // Shorten the wave already in progress by five seconds.
      state.nextWaveAt = Math.max(state.tick, state.nextWaveAt - (WAVE_TICKS - ENDGAME_WAVE_TICKS))
      for (const side of SIDES) release(state, side)
    }
  }
  const held = heldWaveCountsAtMidfield(state)
  for (const side of SIDES) {
    const player = state.players[side]
    player.gold += incomeAfterUpkeep(player.mine, held[side]) / TICK_RATE
  }
  updateTurrets(state)
  if (state.tick >= state.nextWaveAt) {
    state.wave++
    state.nextWaveAt = state.tick + waveTicks(phase)
    // Each side observes the field before either new formation appears.
    const sightings = SIDES.map(side => visibleEnemies(state, side))
    for (const side of SIDES) deploy(state, side, sightings[side])
  }
  if (state.tick % TICK_RATE === 0) for (const side of SIDES) runOrders(state, side)
  for (const effect of state.effects) {
    if (effect.ability !== 'repair' || effect.slot === undefined || effect.until < state.tick) continue
    const turret = state.turrets[effect.side][effect.slot]
    if (turret.hp > 0) turret.hp = Math.min(turret.maxHp, turret.hp + turret.maxHp * (isEndgame(state.phase) ? .2 : .42) / (8 * TICK_RATE))
  }
  if (state.heroes) stepHeroes(state)
  stepCombat(state)
  if (state.tick >= MAX_TICKS) finishByDamage(state)
  return state
}
export const abilityReadyIn = (state: Pick<GameState, 'tick'>, player: Pick<Player, 'cooldowns'>, key: typeof ABILITIES[number]) =>
  Math.max(0, Math.ceil((player.cooldowns[key] - state.tick) / TICK_RATE))
