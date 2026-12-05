const DAY = 86_400
const COOKIE = '__Host-siegeline'
const LOCAL_COOKIE = 'siegeline-dev'
const encoder = new TextEncoder()

function toHex(bytes: ArrayBuffer | Uint8Array) {
  return Array.from(new Uint8Array(bytes instanceof Uint8Array ? bytes.buffer : bytes), value => value.toString(16).padStart(2, '0')).join('')
}
function fromHex(hex: string) {
  return Uint8Array.from(hex.match(/../g) ?? [], value => Number.parseInt(value, 16))
}
export function configuredCode(secret: string | undefined) {
  const code = secret?.trim()
  return code && code.length >= 12 && code.length <= 128 ? code : undefined
}
export async function checkCode(input: string, secret: string) {
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(input)),
    crypto.subtle.digest('SHA-256', encoder.encode(secret)),
  ])
  return crypto.subtle.timingSafeEqual(a, b)
}
async function signingKey(secret: string) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}
export interface Access { token: string; owner: string; expires: number }

export async function accessFor(token: string | undefined, secret: string | undefined): Promise<Access | undefined> {
  if (!secret || !token || !/^[\da-f]{32}\.\d{10}\.[\da-f]{64}$/.test(token)) return
  const [owner, expiry, signature] = token.split('.')
  const expires = Number(expiry) * 1000
  if (expires <= Date.now()) return
  if (!await crypto.subtle.verify('HMAC', await signingKey(secret), fromHex(signature), encoder.encode(owner + '.' + expiry))) return
  return { token, owner, expires }
}
export function sessionToken(request: Request) {
  const name = new URL(request.url).protocol === 'https:' ? COOKIE : LOCAL_COOKIE
  return request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='))?.slice(name.length + 1)
}
export async function inviteCookie(request: Request, secret: string) {
  const payload = toHex(crypto.getRandomValues(new Uint8Array(16))) + '.' + (Math.floor(Date.now() / 1000) + DAY)
  const signature = toHex(await crypto.subtle.sign('HMAC', await signingKey(secret), encoder.encode(payload)))
  const secure = new URL(request.url).protocol === 'https:'
  return `${secure ? COOKIE : LOCAL_COOKIE}=${payload}.${signature}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DAY}${secure ? '; Secure' : ''}`
}
