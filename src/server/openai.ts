import { object } from '../game/validate.js'

export type DecisionQuestion =
  | { type: 'choice'; instructions: string; criteria: Record<string, string> }
  | { type: 'predicate'; instructions: string }
export type DecisionQuestions = Record<string, DecisionQuestion>
const api = 'https://api.openai.com/v1'

async function requestOpenAi(path: string, apiKey: string, body: BodyInit, label: string, transport: typeof fetch, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(10_000)
  let response: Response
  try {
    response = await transport.call(globalThis, `${api}/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
      redirect: 'error',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    })
  } catch {
    if (timeout.aborted) throw new Error(`${label} timed out.`)
    throw new Error(`${label} is temporarily unavailable.`)
  }
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined)
    throw new Error(`${label} returned HTTP ${response.status}.`)
  }
  try {
    const value: unknown = await response.json()
    return value
  } catch {
    throw new Error(`${label} returned an unreadable response.`)
  }
}

export async function openAiStructured(
  apiKey: string,
  model: string,
  system: string,
  user: string,
  schema: Record<string, unknown>,
  transport = fetch,
  signal?: AbortSignal,
) {
  const request = {
    model,
    instructions: system,
    input: [{ role: 'user', content: [{ type: 'input_text', text: user }] }],
    text: { format: { type: 'json_schema', name: 'dispatch', schema, strict: true } },
    reasoning: { effort: 'low' },
    max_output_tokens: 900,
  }
  const payload = await requestOpenAi('responses', apiKey, JSON.stringify(request), 'The general service', transport, signal)
  if (!object(payload)) throw new Error('The general service returned an unreadable response.')

  const output = Array.isArray(payload.output) ? payload.output : []
  for (const item of output) {
    if (!object(item) || !Array.isArray(item.content)) continue
    if (item.content.some(content => object(content) && content.type === 'refusal')) {
      throw new Error('The general declined that request.')
    }
  }
  if (payload.status !== 'completed') throw new Error('The general could not complete that order.')

  let text = typeof payload.output_text === 'string' && payload.output_text.trim() ? payload.output_text : undefined
  if (text === undefined) {
    text = output
      .flatMap(item => object(item) && Array.isArray(item.content) ? item.content : [])
      .filter(content => object(content) && content.type === 'output_text' && typeof content.text === 'string')
      .map(content => (content as { text: string }).text)
      .join('')
  }
  if (!text) throw new Error('The general service returned an unreadable response.')
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new Error('The general service returned an unreadable response.')
  }
}

export async function openAiDecisions(apiKey: string, model: string, state: Record<string, unknown>, questions: DecisionQuestions, transport = fetch) {
  const request = {
    model,
    input: [{ role: 'user', content: [{ type: 'input_json', data: state }] }],
    questions: Object.entries(questions).map(([name, question]) => ({
      type: question.type, name, instructions: question.instructions,
      ...(question.type === 'choice' ? { choices: Object.entries(question.criteria).map(([value, description]) => ({ value, description })) } : {}),
    })),
  }
  const payload = await requestOpenAi('decisions', apiKey, JSON.stringify(request), 'OpenAI Decisions', transport)
  if (!object(payload) || !Array.isArray(payload.answers)) throw new Error('OpenAI Decisions returned an unreadable response.')

  const answers: Record<string, unknown> = Object.create(null)
  for (const answer of payload.answers) {
    if (!object(answer) || typeof answer.name !== 'string' || !Object.hasOwn(questions, answer.name)) continue
    if (Object.hasOwn(answers, answer.name)) throw new Error('OpenAI Decisions returned duplicate answers.')
    if (answer.type === 'predicate' || answer.type === 'refusal') {
      answers[answer.name] = answer.type === 'predicate' ? { type: 'predicate', probability: answer.probability } : { type: 'refusal' }
      continue
    }
    const probabilities = Array.isArray(answer.probabilities)
      ? Object.fromEntries(answer.probabilities.filter(entry => object(entry) && typeof entry.value === 'string')
        .map(entry => [entry.value, entry.probability]))
      : undefined
    answers[answer.name] = { type: answer.type, choice: answer.choice, confidence: answer.confidence, probabilities }
  }
  return answers
}

interface TranscriptionConfig {
  OPENAI_API_KEY?: string
  OPENAI_TRANSCRIPTION_MODEL?: string
}

export const transcriptionEnabled = (config: TranscriptionConfig = process.env) => Boolean(config.OPENAI_API_KEY?.trim())

export async function transcribeOrder(audio: Blob, filename: string, signal?: AbortSignal, transport = fetch, config: TranscriptionConfig = process.env) {
  const apiKey = config.OPENAI_API_KEY?.trim()
  if (!apiKey) throw new Error('Voice transcription is disabled.')
  const form = new FormData()
  form.set('model', config.OPENAI_TRANSCRIPTION_MODEL?.trim() || 'gpt-transcribe')
  form.set('file', audio, filename)
  form.set('prompt', 'Short spoken orders for the Siegeline strategy game. Terms include footman, archer, shieldbearer, cavalry, mage, healer, sapper, siege ram, Keep, midfield, and the Outer, Inner, and Gate turrets.')

  const payload = await requestOpenAi('audio/transcriptions', apiKey, form, 'Voice transcription', transport, signal)
  if (!object(payload) || typeof payload.text !== 'string') throw new Error('Voice transcription returned an unreadable response.')
  const draft = payload.text.replace(/\s+/g, ' ').trim()
  if (!draft) throw new Error('No speech was detected. Try again or type your order.')
  return draft
}
