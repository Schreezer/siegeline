import assert from 'node:assert/strict'
import { test } from 'node:test'
import { UNIT, UNIT_KINDS } from '../src/game/catalog.js'
import { createGame } from '../src/game/sim.js'
import {
  dispatchSchema, generalScout, orderWithProvider, rivalEnabled, rivalOrder, stripNulls, type GeneralDeps,
} from '../src/server/general.js'

const config = { OPENAI_API_KEY: 'test-openai', OPENAI_GENERAL_MODEL: 'test-general' }

interface StructuredBody {
  model: string
  instructions: string
  input: { role: string; content: { type: string; text: string }[] }[]
  text: { format: { type: string; name: string; schema: Record<string, unknown>; strict: boolean } }
  reasoning: { effort: string }
  max_output_tokens: number
}

function structured(inputs: readonly unknown[]) {
  const calls: { url: string; body: StructuredBody }[] = []
  let index = 0
  const transport: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as StructuredBody })
    const input = inputs[Math.min(index++, inputs.length - 1)]
    return Response.json({ status: 'completed', output_text: JSON.stringify(input) })
  }
  return { calls, deps: { openAiTransport: transport } as GeneralDeps }
}

const unsupported = new Set([
  'minItems', 'maxItems', 'uniqueItems', 'minimum', 'maximum',
  'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
  'minLength', 'maxLength', 'pattern', 'format',
  'minProperties', 'maxProperties', 'default', 'const',
])

function assertStrict(node: unknown, path = '$') {
  if (Array.isArray(node)) {
    node.forEach((item, index) => assertStrict(item, `${path}[${index}]`))
    return
  }
  if (typeof node !== 'object' || node === null) return
  const schema = node as Record<string, unknown>
  for (const key of Object.keys(schema)) assert.equal(unsupported.has(key), false, `${path}.${key} is unsupported`)
  if (schema.properties !== undefined) {
    assert.ok(schema.properties && typeof schema.properties === 'object', `${path}.properties`)
    const properties = schema.properties as Record<string, unknown>
    assert.deepEqual(schema.required, Object.keys(properties), `${path}.required`)
    assert.equal(schema.additionalProperties, false, `${path}.additionalProperties`)
    for (const [name, child] of Object.entries(properties)) assertStrict(child, `${path}.properties.${name}`)
  } else {
    assert.notEqual(schema.additionalProperties, true, `${path}.additionalProperties`)
  }
  if (schema.items !== undefined) assertStrict(schema.items, `${path}.items`)
  if (Array.isArray(schema.anyOf)) schema.anyOf.forEach((branch, index) => assertStrict(branch, `${path}.anyOf[${index}]`))
}

test('the converted dispatch schema satisfies OpenAI strict rules', () => {
  assertStrict(dispatchSchema)
  const orders = (dispatchSchema.properties as Record<string, Record<string, unknown>>).orders
  assert.deepEqual(orders.required, ['composition', 'posture', 'releaseAt', 'buyQueue', 'conditions', 'rebuild'])
  const properties = orders.properties as Record<string, Record<string, unknown>>
  assert.deepEqual(properties.composition.type, ['object', 'null'])
  assert.ok((properties.posture.enum as unknown[]).includes(null))
})

test('nulls are stripped from objects and arrays before validation', () => {
  assert.deepEqual(stripNulls({ a: null, b: { c: null, d: 1 }, e: [null, 2], f: false }), { b: { d: 1 }, e: [2], f: false })
})

test('OpenAI routing answers candidates and vague intents without a model call', async () => {
  const transport: typeof fetch = async () => assert.fail('A deterministic order made a model call')
  const deps = { openAiTransport: transport } as GeneralDeps
  const state = createGame()
  const candidate = await orderWithProvider('openai', state, 0, 'Hold at midfield.', 'cautious', config, deps)
  assert.deepEqual(candidate.orders, { posture: 'hold' })
  const intent = await orderWithProvider('openai', state, 0, 'Be aggressive.', 'aggressive', config, deps)
  assert.equal(intent.orders?.posture, 'march')
  assert.ok(intent.orders?.composition)
})

test('a named counter acknowledges unseen troops and still confirms its draft', async () => {
  const transport: typeof fetch = async () => assert.fail('A named counter made a model call')
  const deps = { openAiTransport: transport }
  const state = createGame()
  const cavalry = {
    id: state.nextId++, side: 1, kind: 'cavalry', x: 80, z: 0, wave: 1,
    hp: UNIT.cavalry.hp, maxHp: UNIT.cavalry.hp, nextAttack: 0, slowUntil: 0, stance: 'march',
  } as const
  state.units.push({ ...cavalry })
  const missing = await orderWithProvider('openai', state, 0, 'Counter their cavalry.', 'cautious', config, deps)
  assert.match(missing.message, /^No cavalry in sight\. Drafting 2 shieldbearers in case\./)
  assert.match(missing.message, /field .*2 Shieldbearer/)
  assert.equal(missing.orders?.composition?.shieldbearer, 2)

  state.units[0].x = state.turrets[0][0].x
  const sighted = await orderWithProvider('openai', state, 0, 'Counter their cavalry.', 'cautious', config, deps)
  assert.doesNotMatch(sighted.message, /No cavalry in sight/)
  assert.deepEqual(sighted.orders, missing.orders)
})

test('OpenAI routing sends the remaining requests to the structured model', async () => {
  const { calls, deps } = structured([{ intent: 'order', message: 'Mining.', orders: { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] } }])
  const reply = await orderWithProvider('openai', createGame(), 0, 'Upgrade the mine.', 'economist', config, deps)
  assert.deepEqual(reply.orders, { buyQueue: [{ kind: 'upgrade', upgrade: 'mine' }] })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses')
  assert.equal(calls[0].body.model, 'test-general')
  assert.equal(calls[0].body.text.format.strict, true)
  const user = JSON.parse(calls[0].body.input[0].content[0].text) as Record<string, unknown>
  assert.equal(user.request, 'Upgrade the mine.')
  assert.equal(user.personality, 'economist')
  assert.equal(user.mode, 'player')
})

test('structured nulls are stripped before plan validation', async () => {
  const composition = Object.fromEntries(UNIT_KINDS.map(kind => [kind, null])) as Record<string, number | null>
  composition.archer = 2
  const { deps } = structured([{
    intent: 'order', message: 'Hold.', scoutFocus: null,
    orders: { composition, posture: 'hold', releaseAt: null, buyQueue: null, conditions: null, rebuild: null },
  }])
  const reply = await orderWithProvider('openai', createGame(), 0, 'Upgrade the mine.', 'cautious', config, deps)
  assert.deepEqual(reply.orders, { composition: { archer: 2 }, posture: 'hold' })
})

test('an invalid structured plan is repaired once before it is applied', async () => {
  const state = createGame()
  state.players[0].keep = 1
  const { calls, deps } = structured([
    { intent: 'order', message: 'Push.', orders: { composition: { ram: 1 } } },
    { intent: 'order', message: 'Push.', orders: { composition: { archer: 4 } } },
  ])
  const reply = await orderWithProvider('openai', state, 0, 'Train a siege ram.', 'aggressive', config, deps)
  assert.deepEqual(reply.orders, { composition: { archer: 4 } })
  assert.equal(calls.length, 2)
  const repair = JSON.parse(calls[1].body.input[0].content[0].text) as Record<string, unknown>
  assert.equal(repair.repair, true)
  assert.match(String(repair.validationError), /Siege Ram requires Keep 3/)
})

test('a malformed dispatch and its plan-error repair stop after two model calls', async () => {
  const state = createGame()
  state.players[0].keep = 1
  const { calls, deps } = structured([
    { intent: 'order', message: 'Push.', orders: { composition: { ram: 1 }, bogus: true } },
    { intent: 'order', message: 'Push.', orders: { composition: { ram: 1 } } },
    { intent: 'order', message: 'Push.', orders: { composition: { archer: 4 } } },
  ])
  const reply = await orderWithProvider('openai', state, 0, 'Train a siege ram.', 'aggressive', config, deps)
  assert.equal(calls.length, 2)
  assert.equal(reply.orders, undefined)
  assert.match(reply.message, /cannot be applied.*Siege Ram requires Keep 3/)
})

test('OpenAI scout mode uses the structured path and grounds the report', async () => {
  const { calls, deps } = structured([{ intent: 'scout', message: 'They have archers.', scoutFocus: 'units' }])
  const reply = await generalScout(createGame(), 0, config, deps)
  assert.match(reply.message, /in sight/)
  assert.equal(calls.length, 1)
  const user = JSON.parse(calls[0].body.input[0].content[0].text) as Record<string, unknown>
  assert.equal(user.mode, 'scout')
})

test('OPENAI_GENERAL_MODE=decisions keeps the Decisions questionnaire path', async () => {
  const urls: string[] = []
  const decisionTransport: typeof fetch = async (url, init) => {
    urls.push(String(url))
    const body = JSON.parse(String(init?.body)) as { questions: { name: string }[] }
    assert.deepEqual(body.questions.map(question => question.name), ['plan_matches'])
    return Response.json({ answers: [{ name: 'plan_matches', type: 'predicate', probability: .99 }] })
  }
  const openAiTransport: typeof fetch = async () => assert.fail('Decisions mode used the structured path')
  const reply = await orderWithProvider('openai', createGame(), 0, 'Hold at midfield.', 'cautious',
    { ...config, OPENAI_GENERAL_MODE: 'decisions', OPENAI_DECISIONS_MODEL: 'test-decisions' },
    { decisionTransport, openAiTransport })
  assert.deepEqual(reply.orders, { posture: 'hold' })
  assert.deepEqual(urls, ['https://api.openai.com/v1/decisions'])
})

test('an OpenAI-only deployment can use the structured rival', async () => {
  const rivalConfig = { OPENAI_API_KEY: 'test-openai', OPENAI_RIVAL_MODEL: 'test-rival' }
  assert.equal(rivalEnabled(rivalConfig), true)
  const { calls, deps } = structured([{ intent: 'order', message: 'We ride at dawn.', orders: { composition: { archer: 3 }, posture: 'march' } }])
  const reply = await rivalOrder(createGame(), 1, rivalConfig, deps)
  assert.deepEqual(reply.orders, { composition: { archer: 3 }, posture: 'march' })
  assert.equal(reply.message, 'We ride at dawn.')
  assert.equal(calls[0].body.model, 'test-rival')
  const user = JSON.parse(calls[0].body.input[0].content[0].text) as Record<string, unknown>
  assert.equal(user.mode, 'rival')
})
