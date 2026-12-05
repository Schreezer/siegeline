export const json = (body: object, status = 200, headers?: HeadersInit) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store', ...headers } })

export const reject = (status: number, error: string) => json({ error }, status)

export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin')
  return origin === null ? request.headers.get('sec-fetch-site') !== 'cross-site' : origin === new URL(request.url).origin
}

export class BodyTooLarge extends Error {}

export async function readBody(request: Request, maxBytes: number) {
  if (Number(request.headers.get('content-length')) > maxBytes) throw new BodyTooLarge()
  const reader = request.body?.getReader()
  const output = new Uint8Array(maxBytes)
  let size = 0
  if (reader) {
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (size + value.byteLength > maxBytes) {
          void reader.cancel().catch(() => {})
          throw new BodyTooLarge()
        }
        output.set(value, size)
        size += value.byteLength
      }
    } finally {
      reader.releaseLock()
    }
  }
  return output.slice(0, size)
}

export async function readText(request: Request, maxBytes: number) {
  return new TextDecoder().decode(await readBody(request, maxBytes))
}
