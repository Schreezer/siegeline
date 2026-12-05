import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAiDecisions, openAiStructured, transcribeOrder } from '../src/server/openai.js'

test('OpenAI structured output sends the Responses API body and prefers output_text', async () => {
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }
  const transport: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    assert.equal(init?.method, 'POST')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-openai')
    assert.deepEqual(JSON.parse(init?.body as string), {
      model: 'test-model',
      instructions: 'System rules.',
      input: [{ role: 'user', content: [{ type: 'input_text', text: '{"request":"Hold."}' }] }],
      text: { format: { type: 'json_schema', name: 'dispatch', schema, strict: true } },
      reasoning: { effort: 'low' },
      max_output_tokens: 900,
    })
    return Response.json({ status: 'completed', output_text: '{"ok":true}' })
  }
  assert.deepEqual(await openAiStructured('test-openai', 'test-model', 'System rules.', '{"request":"Hold."}', schema, transport), { ok: true })
})

test('OpenAI structured output joins output_text content items when output_text is absent', async () => {
  const transport: typeof fetch = async () => Response.json({
    status: 'completed',
    output: [
      { type: 'reasoning', content: [] },
      { type: 'message', content: [{ type: 'output_text', text: '{"intent":' }, { type: 'output_text', text: '"clarify"}' }] },
    ],
  })
  assert.deepEqual(await openAiStructured('test-openai', 'test-model', 'rules', 'input', {}, transport), { intent: 'clarify' })
})

test('OpenAI structured output rejects refusals and incomplete responses', async () => {
  const refusal: typeof fetch = async () => Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'I cannot help with that.' }] }],
  })
  await assert.rejects(openAiStructured('test-openai', 'test-model', 'rules', 'input', {}, refusal), /declined/)

  const incomplete: typeof fetch = async () => Response.json({ status: 'incomplete', output: [] })
  await assert.rejects(openAiStructured('test-openai', 'test-model', 'rules', 'input', {}, incomplete), /could not complete/)
})

test('OpenAI Decisions sends the named choices and normalizes provider probabilities', async () => {
  const state = { order: 'Hold at midfield.', wave: 4 }
  const questions = { posture: { type: 'choice', instructions: 'Where should the wave go?', criteria: { hold: 'Wait at midfield.', march: 'Keep moving.' } } } as const
  const transport: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/decisions')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-openai')
    assert.deepEqual(JSON.parse(init?.body as string), {
      model: 'gpt-6-luna',
      input: [{ role: 'user', content: [{ type: 'input_json', data: state }] }],
      questions: [{ type: 'choice', name: 'posture', instructions: questions.posture.instructions,
        choices: [{ value: 'hold', description: 'Wait at midfield.' }, { value: 'march', description: 'Keep moving.' }] }],
    })
    return Response.json({ answers: [{ type: 'choice', name: 'posture', choice: 'hold', confidence: .94,
      probabilities: [{ value: 'hold', probability: .98 }, { value: 'march', probability: .02 }] }] })
  }

  const answers = await openAiDecisions('test-openai', 'gpt-6-luna', state, questions, transport)
  assert.deepEqual(answers.posture, { type: 'choice', choice: 'hold', confidence: .94, probabilities: { hold: .98, march: .02 } })
})

test('OpenAI transcription sends multipart audio and returns an editable text draft', async () => {
  const oldKey = process.env.OPENAI_API_KEY
  const oldModel = process.env.OPENAI_TRANSCRIPTION_MODEL
  process.env.OPENAI_API_KEY = 'test-openai'
  delete process.env.OPENAI_TRANSCRIPTION_MODEL
  try {
    const transport: typeof fetch = async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions')
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-openai')
      assert.equal(new Headers(init?.headers).has('content-type'), false)
      const body = init?.body
      assert.ok(body instanceof FormData)
      assert.equal(body.get('model'), 'gpt-transcribe')
      assert.match(String(body.get('prompt')), /siege ram/)
      const file = body.get('file')
      assert.ok(file instanceof File)
      assert.equal(file.name, 'order.webm')
      assert.equal(file.type, 'audio/webm')
      return Response.json({ text: '  Hold at midfield.\n Release after two waves.  ' })
    }
    const audio = new Blob([new Uint8Array(80)], { type: 'audio/webm' })
    assert.equal(await transcribeOrder(audio, 'order.webm', undefined, transport), 'Hold at midfield. Release after two waves.')
    await assert.rejects(transcribeOrder(audio, 'order.webm', undefined, async () => new Response('secret body', { status: 401 })),
      { message: 'Voice transcription returned HTTP 401.' })
  } finally {
    if (oldKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = oldKey
    if (oldModel === undefined) delete process.env.OPENAI_TRANSCRIPTION_MODEL
    else process.env.OPENAI_TRANSCRIPTION_MODEL = oldModel
  }
})
