import {
  DOCTRINE,
  DOCTRINES,
  ENDGAME_WAVE_SECONDS,
  MAX_MINUTE,
  OVERTIME_MINUTE,
  SLOTS,
  SUDDEN_MINUTE,
  TURRET_KINDS,
  TURRET_NAMES,
  UNIT,
  UNIT_KINDS,
  UPGRADES,
  isEndgame,
  waveSlots,
} from '../game/catalog.js'
import { isStandingOrders, object } from '../game/validate.js'
import type {
  Composition,
  Doctrine,
  OrderClear,
  Personality,
  Purchase,
  StandingOrders,
  Tier,
  TurretKind,
  TurretSlot,
  UnitKind,
  Upgrade,
} from '../game/types.js'
import { compositionError } from '../game/sim.js'
import type { ScoutFocus } from '../game/scout.js'
import { openAiDecisions, type DecisionQuestion } from './openai.js'
import { candidateOrder, normalizeOrder, type OrderField } from './order-candidates.js'
import { intentOrder } from './order-intents.js'
import { readback } from './order-readback.js'

const MIN_SELECTED_PROBABILITY = 0.55
const MIN_CONFIDENCE = 0.34

const COMPLEX_MESSAGE = 'I need a complete standing order. Specify exact unit counts, march or hold, release after one to four formations, up to three purchases or turret actions, or one enemy-count condition.'
const UNCERTAIN_MESSAGE = 'I am not confident enough about the exact order to apply it safely. Please restate the exact unit counts, posture, release threshold, or purchase sequence.'
const EMPTY_MESSAGE = 'I could not identify a standing-order change to apply.'

interface OrderInput {
  text: string
  personality: Personality
  field: OrderField
}

export type DecisionOrder =
  | { intent: 'order'; orders: StandingOrders; clear?: OrderClear[] }
  | { intent: 'scout'; scoutFocus: ScoutFocus }
  | { intent: 'clarify'; message: string }

type ChoiceQuestion = Extract<DecisionQuestion, { type: 'choice' }>
type ChoiceAnswer = {
  type: 'choice'
  choice: string
  confidence: number
  probabilities: Record<string, number>
}
type ChoiceAnswers = {
  read(name: string): ChoiceAnswer
  optional(name: string): ChoiceAnswer | undefined
}
class ClarificationNeeded extends Error {}
function clarify(message: string): never {
  throw new ClarificationNeeded(message)
}
const malformed = () => new Error('OpenAI Decisions returned an unreadable response.')

const upgradeKey = (upgrade: Upgrade) => `upgrade:${upgrade}`
const doctrineKey = (doctrine: Doctrine) => `doctrine:${doctrine}`
const turretUpgradeKey = (slot: TurretSlot) => `turret-upgrade:${slot}`
const rebuildKey = (slot: TurretSlot) => `rebuild:${slot}`
const swapKey = (slot: TurretSlot, turret: TurretKind) => `swap:${slot}:${turret}`

const purchaseOptions: Record<string, string> = {
  none: 'No purchase or turret action occupies this sequence position.',
  unsupported: 'A purchase or turret action outside the exact available choices, or one whose action cannot be determined.',
}
for (const upgrade of UPGRADES) purchaseOptions[upgradeKey(upgrade)] = `Queue the ${upgrade} upgrade.`
for (const doctrine of DOCTRINES) purchaseOptions[doctrineKey(doctrine)] = `Adopt the ${DOCTRINE[doctrine].name} doctrine: ${DOCTRINE[doctrine].role}.`
for (const slot of SLOTS) {
  purchaseOptions[turretUpgradeKey(slot)] = `Upgrade the ${TURRET_NAMES[slot]} turret by one tier.`
  purchaseOptions[rebuildKey(slot)] = `Rebuild the destroyed ${TURRET_NAMES[slot]} turret when the game allows it.`
  for (const turret of TURRET_KINDS) purchaseOptions[swapKey(slot, turret)] = `Refit the ${TURRET_NAMES[slot]} turret to ${turret}.`
}

function parsePurchase(key: string): Purchase | undefined {
  const parts = key.split(':')
  if (parts[0] === 'upgrade' && parts.length === 2 && (UPGRADES as readonly string[]).includes(parts[1])) return { kind: 'upgrade', upgrade: parts[1] as Upgrade }
  if (parts[0] === 'doctrine' && parts.length === 2 && (DOCTRINES as readonly string[]).includes(parts[1])) return { kind: 'doctrine', doctrine: parts[1] as Doctrine }
  const slot = parts[1] === '0' || parts[1] === '1' || parts[1] === '2' ? Number(parts[1]) as TurretSlot : undefined
  if (slot === undefined) return undefined
  if (parts[0] === 'turret-upgrade' && parts.length === 2) return { kind: 'turret-upgrade', slot }
  if (parts[0] === 'rebuild' && parts.length === 2) return { kind: 'rebuild', slot }
  if (parts[0] === 'swap' && parts.length === 3 && (TURRET_KINDS as readonly string[]).includes(parts[2])) return { kind: 'swap', slot, turret: parts[2] as TurretKind }
  return undefined
}

function countCriteria(max: number) {
  return {
    ...Object.fromEntries(Array.from({ length: max + 1 }, (_, count) => [
      String(count),
      count === 1 ? 'Exactly one unit.' : `Exactly ${count} units.`,
    ])),
    unsupported: 'The exact count is outside the legal range or cannot be determined.',
  }
}
function maxCount(kind: UnitKind, keep: Tier) {
  return Math.min(kind === 'ram' ? 1 : 12, Math.floor(waveSlots(keep) / UNIT[kind].slots))
}
const compositionCountName = (kind: UnitKind) => `composition_count_${kind}`
const conditionCountName = (kind: UnitKind) => `condition_count_${kind}`

function buildQuestions(own: OrderField['own']) {
  const keep = own.keep
  const capacity = waveSlots(keep)
  const legalUnits = UNIT_KINDS.filter(kind => UNIT[kind].tier <= keep)
  const lockedUnits = UNIT_KINDS.filter(kind => UNIT[kind].tier > keep)
  const compositionCountInstruction = (kind: UnitKind) => `Read normalizedRequest for the exact count of ${UNIT[kind].name} troops in the baseline formation. Count troops, not slots. For a replacement, use the stated count and zero for omitted kinds. For an explicit addition, removal, or swap, adjust the existing count of ${own.composition[kind] ?? 0}. Ignore posture, release triggers, and conditional formations in this count.`
  const questions: Record<string, ChoiceQuestion> = {
    intent: {
      type: 'choice',
      instructions: 'What kind of response does the player request require?',
      criteria: {
        order: 'A standing order for future waves: unit composition, march or hold posture, automatic release, purchases, rebuilds, turret swaps, or a conditional composition.',
        scout: 'A question about currently visible enemy units, midfield, turrets, or the enemy keep, with no order or plan requested.',
        clarify: 'The request is unclear, contradictory, complex, unsupported, or asks for something other than a complete standing order or scout observation.',
      },
    },
    support: {
      type: 'choice',
      instructions: 'Can normalizedRequest be answered completely as one scout observation, or represented exactly as one standing order, without applying only part of it? Treat a draft with exact counts plus hold and automatic release after a specified number of waves as fully supported.',
      criteria: {
        complete: 'A single scout question, or a normal recurring draft, march or hold order, release when one to four waves have arrived, up to three purchases including turret actions, or one minimum enemy count rule. Supported standing-order parts can be combined.',
        partial_or_unsupported: 'An instant ability, target selection, multiple combat conditions, more than three purchases, time-based triggers such as after thirty seconds, battlefield micromanagement, contradictory instructions, or a mixture of scouting with ordering. A hold until two waves have arrived is supported.',
      },
    },
    scout_focus: {
      type: 'choice',
      instructions: 'If this is a scout question, which visible battlefield category best answers it?',
      criteria: {
        units: 'The visible enemy unit kinds and counts across the field.',
        midfield: 'The visible units and control around midfield.',
        turrets: 'The visible enemy turret types, tiers, positions, or damage.',
        keep: 'The visible enemy keep tier or damage.',
        hero: 'The observed enemy hero, including class, health, or position. Use this for questions about their hero.',
      },
    },
    composition_change: {
      type: 'choice',
      instructions: 'Does the request change the baseline formation on the next wave? An enemy-count rule alone changes only the conditional formation and leaves the baseline alone.',
      criteria: {
        yes: 'Yes; a final replacement or exact update to unit counts is requested.',
        no: 'No; the request leaves unit composition alone.',
        unclear: 'Units or composition are mentioned, but the final exact counts cannot be determined.',
      },
    },
    locked_unit_request: {
      type: 'choice',
      instructions: `Does the request require any unit that is locked at the player's current Keep ${keep}? Locked units are ${lockedUnits.map(kind => UNIT[kind].name).join(', ') || 'none'}. Locked units remain unavailable even if a Keep upgrade is merely queued.`,
      criteria: {
        yes: 'Yes; at least one currently locked unit is required.',
        no: 'No; only currently unlocked units are required, or no composition change is requested.',
        unclear: 'It cannot be determined whether a locked unit is required.',
      },
    },
    posture: {
      type: 'choice',
      instructions: 'What posture should future waves use after this standing order? Choose unchanged unless the request explicitly or necessarily changes it.',
      criteria: {
        unchanged: 'No posture change is requested.',
        march: 'Future waves march onward toward the enemy.',
        hold: 'Future waves advance to midfield and hold there.',
      },
    },
    release_at: {
      type: 'choice',
      instructions: 'Should held formations automatically release after an exact number of held formations have reached midfield? This is only meaningful with hold posture.',
      criteria: {
        none: 'No automatic release threshold is requested.',
        1: 'Release when one held formation has reached midfield.',
        2: 'Release when two held formations have reached midfield.',
        3: 'Release when three held formations have reached midfield.',
        4: 'Release when four held formations have reached midfield.',
        unsupported: 'A release trigger outside one to four held formations is requested, such as a time, enemy count, or immediate manual release.',
      },
    },
    purchase_steps: {
      type: 'choice',
      instructions: 'How many ordered purchases, doctrine choices, turret upgrades, turret rebuilds, or turret refits does the request contain?',
      criteria: {
        none: 'No purchase or turret action is requested.',
        one: 'Exactly one purchase or turret action is requested.',
        two: 'Exactly two ordered purchase or turret actions are requested.',
        three: 'Exactly three ordered purchase or turret actions are requested.',
        more_or_unclear: 'More than three are requested, the sequence is unclear, or the exact actions cannot be determined.',
      },
    },
    purchase_first: {
      type: 'choice',
      instructions: 'Choose the first explicitly requested purchase or turret action. Use none if there is no first action. Do not invent strategic purchases that were not requested.',
      criteria: purchaseOptions,
    },
    purchase_second: {
      type: 'choice',
      instructions: 'Choose the second explicitly requested purchase or turret action, preserving the order in the request. Use none if there is no second action.',
      criteria: purchaseOptions,
    },
    purchase_third: {
      type: 'choice',
      instructions: 'Choose the third explicitly requested purchase or turret action, preserving the order in the request. Use none if there is no third action.',
      criteria: purchaseOptions,
    },
    condition_kind: {
      type: 'choice',
      instructions: 'Does the request contain a conditional enemy-unit-count composition rule?',
      criteria: {
        none: 'No conditional composition rule is requested.',
        one: 'Exactly one rule of the form "when at least N enemy units of one kind are visible, field this exact composition" is requested.',
        multiple_or_complex: 'Multiple conditions, non-unit triggers, compound logic, negative logic, time triggers, or any condition that cannot be represented exactly are requested.',
      },
    },
    condition_unit: {
      type: 'choice',
      instructions: 'For a single conditional composition rule, which enemy unit kind triggers it?',
      criteria: Object.fromEntries(UNIT_KINDS.map(kind => [kind, `${UNIT[kind].name}: ${UNIT[kind].role}.`])),
    },
    condition_threshold: {
      type: 'choice',
      instructions: 'For a single conditional composition rule, at least how many visible enemy units of the triggering kind activate it? Choose the exact integer threshold.',
      criteria: {
        ...Object.fromEntries(Array.from({ length: 48 }, (_, index) => {
          const count = index + 1
          return [String(count), count === 1 ? 'At least one enemy unit.' : `At least ${count} enemy units.`]
        })),
        unsupported: 'A threshold outside one to forty-eight enemy units is requested, or the exact threshold cannot be determined.',
      },
    },
  }
  for (const kind of legalUnits) {
    questions[compositionCountName(kind)] = {
      type: 'choice',
      instructions: compositionCountInstruction(kind),
      criteria: countCriteria(maxCount(kind, keep)),
    }
    questions[conditionCountName(kind)] = {
      type: 'choice',
      instructions: `For the conditional composition only, choose the final exact number of ${UNIT[kind].name} units to field when the enemy-count trigger is met. Apply the same complete-replacement and exact-arithmetic rules as for the baseline composition.`,
      criteria: countCriteria(maxCount(kind, keep)),
    }
  }
  return { questions, legalUnits, lockedUnits, capacity }
}

function buildState(input: OrderInput, legalUnits: readonly UnitKind[], lockedUnits: readonly UnitKind[], capacity: number) {
  const request = input.text.trim()
  return {
    normalizedRequest: normalizeOrder(request),
    request,
    personality: input.personality,
    interpretation: {
      game: 'Siegeline, a one-lane medieval wave strategy game',
      timing: `Standing orders start at the first deployment after acceptance. At ${OVERTIME_MINUTE}:00, overtime starts with ${ENDGAME_WAVE_SECONDS}-second waves and no turret rebuilds. At ${SUDDEN_MINUTE}:00, sudden death makes Keeps increasingly vulnerable. At ${MAX_MINUTE}:00, surviving Keeps trigger a damage tiebreak. Use field.phase, field.waveSeconds, field.secondsUntilWave, and field.phaseSecondsRemaining.`,
      compositionIsCompleteReplacement: true,
      capacitySlots: capacity,
      legalUnits,
      lockedUnits,
      unitSlots: Object.fromEntries(UNIT_KINDS.map(kind => [kind, UNIT[kind].slots])),
      unitRoles: Object.fromEntries(UNIT_KINDS.map(kind => [kind, UNIT[kind].role])),
      vision: 'Enemy units and heroes are current sightings. Unseen buildings have unknown status. Treat zero observed units as zero spotted, not zero on the field.',
      heroes: 'Players directly control hero movement and skills. You can draft army troops to support or counter an observed hero, or report observations. Never turn a hero move or skill request into an army order.',
      personalityUse: 'Use personality only to interpret vague strategic preference, never to invent exact counts, purchases, or conditions.',
      noPartialApplication: 'If any requested part cannot be represented exactly, the whole request must be marked partial_or_unsupported or clarify.',
    },
    field: input.field,
  }
}

function readChoiceAnswer(value: unknown, question: ChoiceQuestion): ChoiceAnswer {
  if (!object(value) || value.type !== 'choice' || typeof value.choice !== 'string' || !Object.hasOwn(question.criteria, value.choice)) throw malformed()
  if (typeof value.confidence !== 'number' || !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1) throw malformed()
  const rawProbabilities = value.probabilities
  if (!object(rawProbabilities)) throw malformed()
  const keys = Object.keys(question.criteria)
  const probabilityKeys = Object.keys(rawProbabilities)
  if (probabilityKeys.length !== keys.length || keys.some(key => !Object.hasOwn(rawProbabilities, key))) throw malformed()
  const probabilities: Record<string, number> = {}
  let sum = 0
  for (const key of keys) {
    const probability = rawProbabilities[key]
    if (typeof probability !== 'number' || !Number.isFinite(probability) || probability < 0 || probability > 1) throw malformed()
    probabilities[key] = probability
    sum += probability
  }
  if (Math.abs(sum - 1) > 0.1) throw malformed()
  const selected = probabilities[value.choice]
  if (keys.some(key => probabilities[key] > selected + 1e-9)) throw malformed()
  return { type: 'choice', choice: value.choice, confidence: value.confidence, probabilities }
}

function choiceAnswers(rawAnswers: Record<string, unknown>, questions: Record<string, ChoiceQuestion>): ChoiceAnswers {
  const refused = (answer: unknown) => object(answer) && answer.type === 'refusal'
  return {
    read(name) {
      const answer = rawAnswers[name]
      if (refused(answer)) clarify(UNCERTAIN_MESSAGE)
      return readChoiceAnswer(answer, questions[name])
    },
    optional(name) {
      const answer = rawAnswers[name]
      return answer === undefined || refused(answer) ? undefined : readChoiceAnswer(answer, questions[name])
    },
  }
}

function selectedProbability(answer: ChoiceAnswer) {
  return answer.probabilities[answer.choice] ?? 0
}
function certain(answer: ChoiceAnswer) {
  return selectedProbability(answer) >= MIN_SELECTED_PROBABILITY && answer.confidence >= MIN_CONFIDENCE
}
function requireCertain(answer: ChoiceAnswer) {
  if (!certain(answer)) clarify(UNCERTAIN_MESSAGE)
  return answer.choice
}

function validatePlan(orders: StandingOrders, field: OrderField) {
  if (isEndgame(field.phase) && (orders.rebuild?.length || orders.buyQueue?.some(item => item.kind === 'rebuild'))) {
    clarify('Rebuilding ends when overtime starts.')
  }
  for (const composition of [orders.composition, ...(orders.conditions ?? []).map(rule => rule.composition)]) {
    if (!composition) continue
    const error = compositionError(field.own, composition)
    if (error) clarify(error)
  }
  if (!isStandingOrders(orders)) clarify(COMPLEX_MESSAGE)
}

function readComposition(answers: ChoiceAnswers, prefix: (kind: UnitKind) => string, legalUnits: readonly UnitKind[]) {
  const composition: Composition = {}
  for (const kind of legalUnits) {
    const selected = requireCertain(answers.read(prefix(kind)))
    if (selected === 'unsupported') clarify(COMPLEX_MESSAGE)
    const count = Number(selected)
    if (count > 0) composition[kind] = count
  }
  return composition
}

function decodeAnswers(input: OrderInput, answers: ChoiceAnswers, legalUnits: readonly UnitKind[]): DecisionOrder {
  const intentAnswer = answers.read('intent')
  if (intentAnswer.choice === 'clarify') clarify(COMPLEX_MESSAGE)
  const intent = requireCertain(intentAnswer)
  const support = requireCertain(answers.read('support'))
  if (support !== 'complete') clarify(COMPLEX_MESSAGE)
  if (intent === 'scout') {
    const focus = requireCertain(answers.read('scout_focus')) as ScoutFocus
    return { intent: 'scout', scoutFocus: focus }
  }

  const orders: StandingOrders = {}
  const compositionChange = requireCertain(answers.read('composition_change'))
  const locked = requireCertain(answers.read('locked_unit_request'))
  if (compositionChange === 'unclear' || locked === 'unclear') clarify(COMPLEX_MESSAGE)
  if (locked !== 'no') clarify('That order requires a unit locked at the current Keep. Upgrade the Keep first or choose unlocked units.')
  if (compositionChange === 'yes') {
    const composition = readComposition(answers, compositionCountName, legalUnits)
    orders.composition = composition
  }

  const posture = requireCertain(answers.read('posture'))
  if (posture === 'march' || posture === 'hold') orders.posture = posture

  const release = requireCertain(answers.read('release_at'))
  if (release === 'unsupported') clarify(COMPLEX_MESSAGE)
  if (release !== 'none') orders.releaseAt = Number(release) as StandingOrders['releaseAt']
  const effectivePosture = orders.posture ?? input.field.own.posture
  if (orders.releaseAt && effectivePosture !== 'hold') clarify('Automatic release requires hold posture. Ask to hold at midfield or use it while already holding.')

  const stepChoice = requireCertain(answers.read('purchase_steps'))
  if (stepChoice === 'more_or_unclear') clarify(COMPLEX_MESSAGE)
  const purchaseCount = stepChoice === 'one' ? 1 : stepChoice === 'two' ? 2 : stepChoice === 'three' ? 3 : 0
  const purchaseKeys: string[] = []
  const purchases: Purchase[] = []
  const positions = ['purchase_first', 'purchase_second', 'purchase_third']
  for (const [index, position] of positions.entries()) {
    if (index < purchaseCount) {
      const key = requireCertain(answers.read(position))
      if (key === 'none') clarify(UNCERTAIN_MESSAGE)
      if (key === 'unsupported') clarify(COMPLEX_MESSAGE)
      const purchase = parsePurchase(key)
      if (!purchase) throw malformed()
      purchaseKeys.push(key)
      purchases.push(purchase)
    } else {
      const answer = answers.optional(position)
      if (answer && answer.choice !== 'none' && certain(answer)) clarify(UNCERTAIN_MESSAGE)
    }
  }
  if (new Set(purchaseKeys).size !== purchaseKeys.length) clarify('Repeated purchase steps cannot be represented faithfully. Please make the sequence simpler.')
  if (purchases.filter(purchase => purchase.kind === 'doctrine').length > 1) clarify('Only one doctrine can be chosen. Please choose a single doctrine.')
  const turretSlots = purchases.flatMap(purchase => purchase.kind === 'turret-upgrade' || purchase.kind === 'rebuild' || purchase.kind === 'swap' ? [purchase.slot] : [])
  if (new Set(turretSlots).size !== turretSlots.length) clarify('Multiple actions on the same turret cannot be represented safely in one standing order.')
  const rebuilds = purchases.filter(purchase => purchase.kind === 'rebuild')
  if (rebuilds.length && rebuilds.length !== purchases.length) clarify('Rebuild orders mixed with other purchases need a simpler separate order so no rebuild is applied at the wrong time.')
  if (rebuilds.length) orders.rebuild = rebuilds.flatMap(purchase => purchase.kind === 'rebuild' ? [purchase.slot] : []).sort((a, b) => a - b)
  else if (purchases.length) orders.buyQueue = purchases

  const conditionKind = requireCertain(answers.read('condition_kind'))
  if (conditionKind === 'multiple_or_complex') clarify(COMPLEX_MESSAGE)
  if (conditionKind === 'one') {
    const unit = requireCertain(answers.read('condition_unit')) as UnitKind
    const threshold = requireCertain(answers.read('condition_threshold'))
    if (threshold === 'unsupported') clarify(COMPLEX_MESSAGE)
    const atLeast = Number(threshold)
    const composition = readComposition(answers, conditionCountName, legalUnits)
    orders.conditions = [{ unit, atLeast, composition }]
  }

  if (!Object.keys(orders).length) clarify(EMPTY_MESSAGE)
  validatePlan(orders, input.field)
  return { intent: 'order', orders }
}

function intentReply(input: OrderInput): DecisionOrder | undefined {
  const intent = intentOrder(input.text, input.field, input.personality)
  if (!intent) return
  validatePlan(intent.orders, input.field)
  return { intent: 'order', orders: intent.orders, ...(intent.clear ? { clear: intent.clear } : {}) }
}

// Zero-latency routing shared with the structured OpenAI path: an explicit
// candidate or a vague intent never needs a model call. Unlike the Decisions
// questionnaire below, this path trusts the deterministic parser directly.
export function deterministicOrder(text: string, field: OrderField, personality: Personality): DecisionOrder | undefined {
  const input: OrderInput = { text, personality, field }
  if (!text.trim()) return { intent: 'clarify', message: EMPTY_MESSAGE }
  try {
    const candidate = candidateOrder(text, field)
    if (candidate) {
      validatePlan(candidate, field)
      return { intent: 'order', orders: candidate }
    }
    return intentReply(input)
  } catch (error) {
    if (error instanceof ClarificationNeeded) {
      try {
        const known = intentReply(input)
        if (known) return known
      } catch (fallback) {
        if (fallback instanceof ClarificationNeeded) return { intent: 'clarify', message: fallback.message }
        throw fallback
      }
      return { intent: 'clarify', message: error.message }
    }
    throw error
  }
}

export async function dispatchDecisionOrder(
  input: OrderInput,
  apiKey: string,
  model: string,
  transport = fetch,
): Promise<DecisionOrder> {
  if (!input.text.trim()) return { intent: 'clarify', message: EMPTY_MESSAGE }
  try {
    const candidate = candidateOrder(input.text, input.field)
    if (candidate) {
      validatePlan(candidate, input.field)
      const { plan_matches: answer } = await openAiDecisions(apiKey, model, {
        request: input.text.trim(),
        proposedOrder: readback(candidate),
        ...(normalizeOrder(input.text).startsWith('swap ') ? { currentFormation: input.field.own.composition } : {}),
        phase: input.field.phase,
        waveSeconds: input.field.waveSeconds,
      }, {
        plan_matches: {
          type: 'predicate',
          instructions: 'Would the request be fulfilled by the proposed standing order? Treat equivalent game wording as a match. All standing troop formations, postures and conditionals recur until edited. In a swap, preserve all unnamed counts from currentFormation.',
        },
      }, transport)
      if (object(answer) && answer.type === 'refusal') clarify(UNCERTAIN_MESSAGE)
      if (!object(answer) || answer.type !== 'predicate' || typeof answer.probability !== 'number'
        || !Number.isFinite(answer.probability) || answer.probability < 0 || answer.probability > 1) throw malformed()
      if (answer.probability < .65) clarify(UNCERTAIN_MESSAGE)
      return { intent: 'order', orders: candidate }
    }

    const known = intentReply(input)
    if (known) return known

    const { questions, legalUnits, lockedUnits, capacity } = buildQuestions(input.field.own)
    const state = buildState(input, legalUnits, lockedUnits, capacity)
    const answers = await openAiDecisions(apiKey, model, state, questions, transport)
    return decodeAnswers(input, choiceAnswers(answers, questions), legalUnits)
  } catch (error) {
    if (error instanceof ClarificationNeeded) {
      try {
        const known = intentReply(input)
        if (known) return known
      } catch (fallback) {
        if (fallback instanceof ClarificationNeeded) return { intent: 'clarify', message: fallback.message }
        throw fallback
      }
      return { intent: 'clarify', message: error.message }
    }
    throw error
  }
}
