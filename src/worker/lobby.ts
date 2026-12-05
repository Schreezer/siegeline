import { DurableObject } from 'cloudflare:workers'
import type { LobbyOptions } from '../game/protocol.js'
import { openMatch, type SeatMessage, type WorkerEnv } from './rooms.js'

type QueueRow = { id: string; owner: string; hero: string | null; seat: string | null }
const QUEUE_TTL = 20_000

export class ArenaLobby extends DurableObject<WorkerEnv> {
  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS budgets (key TEXT PRIMARY KEY, expires INTEGER NOT NULL, used INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS queue (id TEXT PRIMARY KEY, owner TEXT NOT NULL, heroes INTEGER NOT NULL,
        hero TEXT, expires INTEGER NOT NULL, pairing INTEGER NOT NULL DEFAULT 0, seat TEXT);`)
  }

  allow(key: string, limit: number) {
    const now = Date.now()
    const sql = this.ctx.storage.sql
    sql.exec('DELETE FROM budgets WHERE expires <= ?', now)
    const row = sql.exec<{ used: number }>(`INSERT INTO budgets VALUES (?, ?, 1)
      ON CONFLICT(key) DO UPDATE SET used = used + 1 WHERE used < ?
      RETURNING used`, key, now + 60_000, limit).toArray()
    return row.length > 0
  }

  cancel(owner: string, id: string) {
    this.ctx.storage.sql.exec('DELETE FROM queue WHERE owner = ? AND id = ?', owner, id)
  }

  async quick(owner: string, id: string, options: LobbyOptions): Promise<SeatMessage | null> {
    const sql = this.ctx.storage.sql
    const now = Date.now()
    sql.exec('DELETE FROM queue WHERE expires <= ?', now)
    const heroes = Number(Boolean(options.heroes))
    sql.exec(`INSERT INTO queue (id, owner, heroes, hero, expires) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET expires = excluded.expires WHERE queue.owner = excluded.owner`,
    id, owner, heroes, options.hero ?? null, now + QUEUE_TTL)
    const current = sql.exec<QueueRow & { pairing: number }>('SELECT id, owner, hero, seat, pairing FROM queue WHERE id = ? AND owner = ?', id, owner).toArray()[0]
    if (!current || current.pairing && !current.seat) return null
    if (current.seat) return JSON.parse(current.seat) as SeatMessage
    const opponent = sql.exec<QueueRow>(`SELECT id, owner, hero, seat FROM queue
      WHERE heroes = ? AND id != ? AND pairing = 0 AND seat IS NULL ORDER BY rowid LIMIT 1`, heroes, id).toArray()[0]
    if (!opponent) return null

    sql.exec('UPDATE queue SET pairing = 1 WHERE id IN (?, ?)', id, opponent.id)
    try {
      const seats = await openMatch(this.env, owner, { type: 'quick', ...options }, {
        owner: opponent.owner, hero: opponent.hero as LobbyOptions['hero'] ?? undefined,
      })
      const expires = Date.now() + QUEUE_TTL
      sql.exec('UPDATE queue SET seat = ?, expires = ? WHERE id = ?', JSON.stringify(seats[1]), expires, opponent.id)
      sql.exec('UPDATE queue SET seat = ?, expires = ? WHERE id = ?', JSON.stringify(seats[0]), expires, id)
      return seats[0]
    } catch (error) {
      sql.exec('UPDATE queue SET pairing = 0 WHERE id IN (?, ?)', id, opponent.id)
      throw error
    }
  }
}
