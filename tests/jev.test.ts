import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchChoiceOrder, jevDispatch, type JevDispatchInput } from '../src/server/jev.js'

type Questions = Record<string, { type: string; criteria: Record<string, string> }>
type CapturedCall = {
  url: unknown
  init?: RequestInit
  body: {
    model: string
    state: {
      request: string
      normalizedRequest: string
      personality: string
      interpretation: { capacitySlots: number; legalUnits: string[]; lockedUnits: string[] }
      field: JevDispatchInput['field']
    }
    questions: Questions
  }
}

function baseField(): JevDispatchInput['field'] {
  return {
    own: {
      composition: { footman: 2, archer: 2, shieldbearer: 1 },
      keep: 2,
      posture: 'march',
      gold: 300,
      mine: 0,
      weapons: 0,
      armor: 0,
    },
    enemy: { units: {}, turrets: [] },
  }
}

function defaultChoice(name: string) {
  if (name === 'intent') return 'order'
  if (name === 'support') return 'complete'
  if (name === 'scout_focus') return 'units'
  if (name === 'composition_change') return 'no'
  if (name === 'locked_unit_request') return 'no'
  if (name === 'posture') return 'unchanged'
  if (name === 'release_at') return 'none'
  if (name === 'purchase_steps') return 'none'
  if (name.startsWith('purchase_')) return 'none'
  if (name === 'condition_kind') return 'none'
  if (name === 'condition_unit') return 'footman'
  if (name === 'condition_threshold') return '1'
  if (name.startsWith('composition_count_') || name.startsWith('condition_count_')) return '0'
  throw new Error(`No default answer for ${name}`)
}

function probabilities(criteria: Record<string, string>, choice: string, selectedProbability: number) {
  const keys = Object.keys(criteria)
  assert.ok(keys.includes(choice), `choice ${choice} is not in the criteria`)
  if (keys.length === 1) return { [choice]: 1 }
  const remainder = (1 - selectedProbability) / (keys.length - 1)
  return Object.fromEntries(keys.map(key => [key, key === choice ? selectedProbability : remainder]))
}

function answersFor(questions: Questions, selections: Record<string, string>, weak: readonly string[]) {
  return Object.fromEntries(Object.entries(questions).map(([name, question]) => {
    const choice = selections[name] ?? defaultChoice(name)
    const uncertain = weak.includes(name)
    const selectedProbability = uncertain ? 0.55 : 0.9
    return [name, {
      type: 'choice',
      choice,
      confidence: uncertain ? 0.2 : 0.85,
      probabilities: probabilities(question.criteria, choice, selectedProbability),
    }]
  }))
}

function createFetch(selections: Record<string, string> = {}, options: { weak?: readonly string[]; omitAnswers?: readonly string[]; status?: number; corruptChoice?: string } = {}) {
  const calls: CapturedCall[] = []
  const mock = async (url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as CapturedCall['body']
    calls.push({ url, init, body })
    if (options.status) {
      return new Response(JSON.stringify({ detail: 'private provider detail' }), {
        status: options.status,
        headers: { 'content-type': 'application/json' },
      })
    }
    const answers = answersFor(body.questions, selections, options.weak ?? [])
    for (const name of options.omitAnswers ?? []) delete answers[name]
    if (options.corruptChoice) {
      const answer = answers[options.corruptChoice]
      const other = Object.keys(answer.probabilities).find(key => key !== answer.choice)
      if (other) [answer.probabilities[answer.choice], answer.probabilities[other]] = [answer.probabilities[other], answer.probabilities[answer.choice]]
    }
    return new Response(JSON.stringify({
      model: 'jev-test',
      answers,
      usage: { input_tokens: 100, output_tokens: 20 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { fetchImpl: mock as unknown as typeof fetch, calls }
}

function input(fetchImpl: typeof fetch, text: string, field = baseField()): JevDispatchInput {
  return { apiKey: 'test-key', model: 'jev-test', text, personality: 'cautious', field, fetch: fetchImpl }
}

test('posts one batched closed-set Choice request and returns a valid replacement draft', async () => {
  const { fetchImpl, calls } = createFetch({
    composition_change: 'yes',
    composition_count_archer: '4',
    composition_count_shieldbearer: '2',
  })
  const result = await jevDispatch(input(fetchImpl, 'Replace the wave with four archers and two shieldbearers.'))

  assert.equal(result.intent, 'order')
  assert.deepEqual(result.orders, { composition: { archer: 4, shieldbearer: 2 } })
  assert.match(result.message, /4 Archer.*2 Shieldbearer/)
  assert.equal(calls.length, 1)
  const [{ url, init, body }] = calls
  assert.equal(url, 'https://api.typesafe.ai/v1/systemone')
  assert.equal(init?.method, 'POST')
  assert.equal(init?.redirect, 'error')
  assert.ok(init?.signal instanceof AbortSignal)
  assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer test-key')
  assert.equal(body.model, 'jev-test')
  assert.equal(body.state.request, 'Replace the wave with four archers and two shieldbearers.')
  assert.equal(body.state.normalizedRequest, 'Replace the wave with 4 archers and 2 shieldbearers.')
  assert.equal(body.state.personality, 'cautious')
  assert.equal(body.state.interpretation.capacitySlots, 9)
  assert.ok(body.state.interpretation.legalUnits.includes('healer'))
  assert.ok(!body.state.interpretation.legalUnits.includes('ram'))
  assert.ok(Object.keys(body.questions).length > 15)
  assert.ok(Object.values(body.questions).every(question => question.type === 'choice'))
  assert.ok(Object.values(body.questions).every(question => typeof question.criteria === 'object' && Object.keys(question.criteria).length > 0))
  assert.equal(body.questions.composition_count_ram, undefined)
})

test('combines hold posture with an automatic release threshold', async () => {
  const { fetchImpl } = createFetch({ posture: 'hold', release_at: '2' })
  const result = await jevDispatch(input(fetchImpl, 'Hold at midfield and release once two formations are ready.'))
  assert.deepEqual(result, {
    intent: 'order',
    message: 'Next wave: hold at midfield; release at 2 held formations.',
    orders: { posture: 'hold', releaseAt: 2 },
  })
})

test('supports an ordered purchase queue ending in a turret swap', async () => {
  const { fetchImpl } = createFetch({
    purchase_steps: 'three',
    purchase_first: 'upgrade:mine',
    purchase_second: 'upgrade:weapons',
    purchase_third: 'swap:0:frost',
  })
  const result = await jevDispatch(input(fetchImpl, 'Upgrade the mine, then weapons, then refit the outer turret to frost.'))
  assert.equal(result.intent, 'order')
  assert.deepEqual(result.orders, {
    buyQueue: [
      { kind: 'upgrade', upgrade: 'mine' },
      { kind: 'upgrade', upgrade: 'weapons' },
      { kind: 'swap', slot: 0, turret: 'frost' },
    ],
  })
})

test('maps pure rebuild sequences to the persistent rebuild list', async () => {
  const { fetchImpl } = createFetch({
    purchase_steps: 'two',
    purchase_first: 'rebuild:2',
    purchase_second: 'rebuild:0',
  })
  const result = await jevDispatch(input(fetchImpl, 'Rebuild the gate and outer turrets when clear.'))
  assert.equal(result.intent, 'order')
  assert.deepEqual(result.orders, { rebuild: [0, 2] })
  assert.equal(result.orders.buyQueue, undefined)
})

test('supports one exact enemy-count conditional composition', async () => {
  const { fetchImpl } = createFetch({
    condition_kind: 'one',
    condition_unit: 'cavalry',
    condition_threshold: '3',
    condition_count_archer: '3',
    condition_count_shieldbearer: '2',
  })
  const result = await jevDispatch(input(fetchImpl, 'If they have at least 3 cavalry, field 3 archers and 2 shieldbearers.'))
  assert.equal(result.intent, 'order')
  assert.deepEqual(result.orders, {
    conditions: [{ unit: 'cavalry', atLeast: 3, composition: { archer: 3, shieldbearer: 2 } }],
  })
})

test('returns scout focus without inventing battlefield facts', async () => {
  const { fetchImpl } = createFetch({ intent: 'scout', scout_focus: 'turrets' })
  const result = await jevDispatch(input(fetchImpl, 'What enemy turrets can you see?'))
  assert.deepEqual(result, { intent: 'scout', message: 'Observing enemy turrets.', scoutFocus: 'turrets' })
})

test('low selected probability or confidence produces clarification rather than an order', async () => {
  const { fetchImpl } = createFetch({ posture: 'hold' }, { weak: ['posture'] })
  const result = await jevDispatch(input(fetchImpl, 'Maybe hold for a bit.'))
  assert.equal(result.intent, 'clarify')
  assert.match(result.message, /not confident enough/)
  assert.equal('orders' in result, false)
})

test('unsupported mixed semantics are clarified and never partially applied', async () => {
  const { fetchImpl } = createFetch({ support: 'partial_or_unsupported', posture: 'hold' })
  const result = await jevDispatch(input(fetchImpl, 'Hold, then bombard their keep when they least expect it.'))
  assert.equal(result.intent, 'clarify')
  assert.match(result.message, /complete standing order/)
  assert.equal('orders' in result, false)
})

test('over-capacity, out-of-range, and locked-unit drafts are rejected for clarification', async () => {
  const overCapacity = createFetch({
    composition_change: 'yes',
    composition_count_archer: '9',
    composition_count_shieldbearer: '1',
  })
  const tooLarge = await jevDispatch(input(overCapacity.fetchImpl, 'Field 9 archers and a shieldbearer.'))
  assert.equal(tooLarge.intent, 'clarify')
  assert.match(tooLarge.message, /11 wave slots.*only 9/)

  const outOfRange = createFetch({ composition_change: 'yes', composition_count_footman: 'unsupported' })
  const unsupportedCount = await jevDispatch(input(outOfRange.fetchImpl, 'Field more footmen than the wave can carry.'))
  assert.equal(unsupportedCount.intent, 'clarify')
  assert.equal('orders' in unsupportedCount, false)

  const locked = createFetch({ composition_change: 'yes', locked_unit_request: 'yes' })
  const lockedResult = await jevDispatch(input(locked.fetchImpl, 'Add cavalry before upgrading the keep.'))
  assert.equal(lockedResult.intent, 'clarify')
  assert.match(lockedResult.message, /locked at the current Keep/)
})

test('speculative purchase-position answers do not gate a resolved one-step purchase', async () => {
  const { fetchImpl } = createFetch({
    purchase_steps: 'one',
    purchase_first: 'upgrade:mine',
  }, { weak: ['purchase_second', 'purchase_third'] })
  const result = await jevDispatch(input(fetchImpl, 'Upgrade the mine.'))
  assert.equal(result.intent, 'order')
  assert.deepEqual(result.orders, { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] })
})

test('release without hold posture is treated as incoherent', async () => {
  const { fetchImpl } = createFetch({ release_at: '2' })
  const result = await jevDispatch(input(fetchImpl, 'Release after two formations.'))
  assert.equal(result.intent, 'clarify')
  assert.match(result.message, /requires hold posture/)
})

test('malformed API answers are rejected with a sanitized error', async () => {
  const missing = createFetch({}, { omitAnswers: ['intent'] })
  await assert.rejects(
    jevDispatch(input(missing.fetchImpl, 'Hold at midfield.')),
    error => error instanceof Error && error.message === 'The TypeSafe service returned an unreadable response.' && !error.message.includes('test-key'),
  )

  const incoherent = createFetch({}, { corruptChoice: 'intent' })
  await assert.rejects(
    jevDispatch(input(incoherent.fetchImpl, 'Hold at midfield.')),
    { message: 'The TypeSafe service returned an unreadable response.' },
  )
})

test('HTTP failures are sanitized and do not expose provider details or credentials', async () => {
  const { fetchImpl } = createFetch({}, { status: 502 })
  await assert.rejects(
    jevDispatch(input(fetchImpl, 'Hold at midfield.')),
    error => error instanceof Error
      && error.message === 'The TypeSafe service returned HTTP 502.'
      && !error.message.includes('private provider detail')
      && !error.message.includes('test-key'),
  )
})

test('a blank API key throws before making any request', async () => {
  const { fetchImpl, calls } = createFetch()
  await assert.rejects(
    jevDispatch({ ...input(fetchImpl, 'Hold at midfield.'), apiKey: '   ' }),
    /TypeSafe API key is missing/,
  )
  assert.equal(calls.length, 0)
})

test('a refusal to answer an unused conditional question does not block an ordinary order', async () => {
  const result = await dispatchChoiceOrder({ text: 'Hold at midfield.', personality: 'cautious', field: baseField() }, async (_state, questions) => ({
    ...answersFor(questions, { posture: 'hold' }, []),
    condition_unit: { type: 'refusal' },
  }), 'OpenAI Decisions')
  assert.equal(result.intent, 'order')
  assert.deepEqual(result.orders, { posture: 'hold' })
})
