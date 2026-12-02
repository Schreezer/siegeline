import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGame } from '../src/game/sim.js'
import { dispatchDecisionOrder } from '../src/server/decision-orders.js'
import { generalSnapshot } from '../src/server/general.js'
import type { Tier } from '../src/game/types.js'

function request(text: string, keep: Tier = 1) {
  const state = createGame()
  state.players[0].keep = keep
  return { text, personality: 'cautious' as const, field: generalSnapshot(state, 0) }
}

type Question = { name: string; type: string; instructions: string; choices?: { value: string }[] }
function mockDecisions(answer: (question: Question) => object) {
  const calls: { input: { content: { data: Record<string, unknown> }[] }[]; questions: Question[] }[] = []
  const transport: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/decisions')
    assert.equal(init?.method, 'POST')
    const body = JSON.parse(String(init?.body)) as typeof calls[number]
    calls.push(body)
    return Response.json({ answers: body.questions.map(question => ({ name: question.name, ...answer(question) })) })
  }
  return { calls, transport }
}

const accepting = (question: Question) => {
  assert.equal(question.type, 'predicate')
  assert.equal(question.name, 'plan_matches')
  assert.equal(question.choices, undefined)
  return { type: 'predicate', probability: .98 }
}

test('a spoken mixed formation and hold cycle is verified with one documented predicate', async () => {
  const { calls, transport } = mockDecisions(accepting)
  const input = request('Field two archers and two shield bearers, hold at midfield, and release once three waves arrive.')
  const orders = { composition: { archer: 2, shieldbearer: 2 }, posture: 'hold', releaseAt: 3 }
  assert.deepEqual(await dispatchDecisionOrder(input, 'test', 'gpt-6-luna', transport), { intent: 'order', orders })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].questions.length, 1)
  assert.match(String(calls[0].input[0].content[0].data.proposedOrder), /2 Archer, 2 Shieldbearer.*hold at midfield.*3 held formations/)
  assert.equal(calls[0].input[0].content[0].data.waveSeconds, 15)
})

test('candidate swaps preserve unmentioned troops and use the current draft', async () => {
  const { transport } = mockDecisions(accepting)
  const input = request('Swap one archer for two healers and keep the rest of the formation.', 2)
  const reply = await dispatchDecisionOrder(input, 'test', 'gpt-6-luna', transport)
  assert.deepEqual(reply, { intent: 'order', orders: { composition: { footman: 2, archer: 1, shieldbearer: 1, healer: 2 } } })
})

test('a candidate preserves purchase order and supports a separate enemy-count conditional', async () => {
  const { transport } = mockDecisions(accepting)
  const ask = (text: string) => dispatchDecisionOrder(request(text, 2), 'test', 'gpt-6-luna', transport)
  assert.deepEqual(await ask('Queue armor upgrade, then mine upgrade.'), {
    intent: 'order', orders: { buyQueue: [{ kind: 'upgrade', upgrade: 'armor' }, { kind: 'upgrade', upgrade: 'mine' }] },
  })
  assert.deepEqual(await ask('If they have at least four visible enemy footmen, deploy three archers and two mages.'), {
    intent: 'order', orders: { conditions: [{ unit: 'footman', atLeast: 4, composition: { archer: 3, mage: 2 } }] },
  })
})

test('rejects locked, over-cap, and overtime rebuild plans before making a model call', async () => {
  const transport: typeof fetch = async () => assert.fail('Invalid standing order made a model call')
  for (const input of [request('Field one siege ram.'), request('Field seven archers.'), request('Rebuild our Inner turret when safe and affordable.')]) {
    if (input.text.startsWith('Rebuild')) input.field.phase = 'overtime'
    const reply = await dispatchDecisionOrder(input, 'test', 'gpt-6-luna', transport)
    assert.equal(reply.intent, 'clarify')
  }
})

test('uncertain and refused predictions never yield orders', async () => {
  for (const answer of [{ type: 'predicate', probability: .60 }, { type: 'refusal' }]) {
    const { transport } = mockDecisions(() => answer)
    const reply = await dispatchDecisionOrder(request('Hold at midfield.'), 'test', 'gpt-6-luna', transport)
    assert.equal(reply.intent, 'clarify')
  }
})

test('rejects malformed predicate output', async () => {
  const { transport } = mockDecisions(() => ({ type: 'predicate', probability: 1.2 }))
  await assert.rejects(dispatchDecisionOrder(request('Hold at midfield.'), 'test', 'gpt-6-luna', transport), /unreadable/)
})

function choice(question: Question, value: string) {
  assert.equal(question.type, 'choice')
  assert.ok(question.choices)
  assert.ok(question.choices.some(option => option.value === value))
  return { type: 'choice', choice: value, confidence: .95,
    probabilities: question.choices.map(option => ({ value: option.value, probability: option.value === value ? 1 : 0 })) }
}

test('flexible requests use named choices and the scout target comes from a fixed list', async () => {
  const picks: Record<string, string> = { intent: 'scout', support: 'complete', scout_focus: 'turrets' }
  const { calls, transport } = mockDecisions(question => picks[question.name] ? choice(question, picks[question.name]) : { type: 'refusal' })
  const result = await dispatchDecisionOrder(request('What towers are they defending with?'), 'test', 'gpt-6-luna', transport)
  assert.deepEqual(result, { intent: 'scout', scoutFocus: 'turrets' })
  assert.equal(calls.length, 1)
  assert.ok(calls[0].questions.every(question => question.type === 'choice'))
})

test('flexible orders assemble standing rules from choices and ignore unused refusals', async () => {
  const picks: Record<string, string> = {
    intent: 'order', support: 'complete', composition_change: 'no', locked_unit_request: 'no', posture: 'unchanged',
    release_at: 'none', purchase_steps: 'one', purchase_first: 'swap:0:frost', condition_kind: 'none',
  }
  const { transport } = mockDecisions(question => picks[question.name] ? choice(question, picks[question.name]) : { type: 'refusal' })
  const result = await dispatchDecisionOrder(request('Could we refit the Outer turret with frost?'), 'test', 'gpt-6-luna', transport)
  assert.deepEqual(result, { intent: 'order', orders: { buyQueue: [{ kind: 'swap', slot: 0, turret: 'frost' }] } })
})

test('a mixed request with an unsupported ability cannot queue only its supported clause', async () => {
  const { transport } = mockDecisions(question => {
    if (question.name === 'intent') return choice(question, 'order')
    if (question.name === 'support') return choice(question, 'partial_or_unsupported')
    return { type: 'refusal' }
  })
  const result = await dispatchDecisionOrder(request('Hold at midfield, and cast Bombard now.'), 'test', 'gpt-6-luna', transport)
  assert.equal(result.intent, 'clarify')
})

test('a visible-hero question selects hero scouting without queuing a plan', async () => {
  const { transport } = mockDecisions(question => {
    if (question.name === 'intent') return choice(question, 'scout')
    if (question.name === 'support') return choice(question, 'complete')
    if (question.name === 'scout_focus') return choice(question, 'hero')
    return { type: 'refusal' }
  })
  const result = await dispatchDecisionOrder(request('Where is their hero?'), 'test', 'gpt-6-luna', transport)
  assert.deepEqual(result, { intent: 'scout', scoutFocus: 'hero' })
})

test('a flexible order rejects a model choice absent from the offered options', async () => {
  const { transport } = mockDecisions(() => ({ type: 'choice', choice: 'invented', confidence: .99, probabilities: [] }))
  await assert.rejects(dispatchDecisionOrder(request('Could we position the troops here?'), 'test', 'gpt-6-luna', transport), /unreadable/)
})

test('blank order text needs no model call', async () => {
  const transport: typeof fetch = async () => assert.fail('Blank order made a model call')
  assert.equal((await dispatchDecisionOrder(request('  '), 'test', 'gpt-6-luna', transport)).intent, 'clarify')
})
