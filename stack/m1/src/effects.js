/** Durable effect queue with retry/backoff and per-kind health. */
export class Effects {
  constructor({ store, clock = Date, baseDelayMs = 10, maxDelayMs = 1000 }) {
    this.store = store
    this.clock = clock
    this.baseDelayMs = baseDelayMs
    this.maxDelayMs = maxDelayMs
    this.handlers = new Map()
    this.kinds = new Map()
  }

  now() { return this.clock.now ? this.clock.now() : this.clock() }

  handle(kind, fn) { this.handlers.set(kind, fn) }

  enqueue(kind, key, payload, due = this.now()) {
    this.store.effects.enqueue(kind, key, payload, due)
    this.kinds.set(kind, { state: 'ready', detail: '' })
  }

  async runDue(limit = 20) {
    const rows = this.store.effects.due(this.now(), limit)
    const results = []
    for (const row of rows) {
      const handler = this.handlers.get(row.kind)
      if (!handler) {
        this.store.effects.update(row.kind, row.key, { attempts: row.attempts + 1, error: `no handler: ${row.kind}`, due: this.now() + this.maxDelayMs })
        this.kinds.set(row.kind, { state: 'error', detail: `no handler: ${row.kind}` })
        results.push({ kind: row.kind, key: row.key, ok: false })
        continue
      }
      try {
        await handler(row.value, row)
        this.store.effects.remove(row.kind, row.key)
        this.kinds.set(row.kind, { state: 'ready', detail: 'ok' })
        results.push({ kind: row.kind, key: row.key, ok: true })
      } catch (error) {
        const attempts = row.attempts + 1
        const delay = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** attempts)
        this.store.effects.update(row.kind, row.key, { attempts, error: String(error), due: this.now() + delay })
        this.kinds.set(row.kind, { state: 'error', detail: String(error) })
        results.push({ kind: row.kind, key: row.key, ok: false, error: String(error) })
      }
    }
    return results
  }

  pending() { return this.store.effects.list() }

  health() { return Object.fromEntries(this.kinds) }
}
