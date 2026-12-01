import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

const SCHEMA = readFileSync(new URL('../contracts/schema.sql', import.meta.url), 'utf8')
export const SCHEMA_VERSION = 1
export const MIGRATIONS = [{ version: 1, up: (db) => db.exec(SCHEMA) }]

const parse = (row) => (row ? JSON.parse(String(row.value)) : undefined)
const json = (value) => JSON.stringify(value)

/** SQLite store: eight tables, savepoint transactions, after-commit callbacks. */
export class Store {
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
    const hasVersionTable = !!this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'").get()
    const current = hasVersionTable ? (this.db.prepare('SELECT version FROM schema_version LIMIT 1').get()?.version ?? 0) : 0
    if (Number(current) > SCHEMA_VERSION) throw new Error(`unsupported schema version: ${current}`)
    for (const migration of MIGRATIONS) {
      if (migration.version > Number(current)) migration.up(this.db)
    }
    const row = this.db.prepare('SELECT version FROM schema_version LIMIT 1').get()
    if (!row) this.db.prepare('INSERT INTO schema_version(version) VALUES (?)').run(SCHEMA_VERSION)
    else if (Number(row.version) < SCHEMA_VERSION) this.db.prepare('UPDATE schema_version SET version=?').run(SCHEMA_VERSION)
    this.depth = 0
    this.committed = []
  }

  close() { this.db.close() }

  /** Run in a savepoint; nested calls join the outer transaction. */
  atomic(operation) {
    const level = this.depth++
    const name = `m1_atomic_${level}`
    this.committed[level] = []
    this.db.exec(`SAVEPOINT ${name}`)
    let ok = false
    try {
      const value = operation()
      this.db.exec(`RELEASE ${name}`)
      ok = true
      return value
    } catch (error) {
      this.db.exec(`ROLLBACK TO ${name}`)
      this.db.exec(`RELEASE ${name}`)
      throw error
    } finally {
      this.depth--
      const actions = this.committed.splice(level)[0] ?? []
      if (ok && level === 0) for (const action of actions) action()
      else if (ok) this.committed[level - 1].push(...actions)
    }
  }

  afterCommit(action) {
    if (this.depth) this.committed[this.depth - 1].push(action)
    else action()
  }

  get = (key) => parse(this.db.prepare('SELECT value FROM kv WHERE key=?').get(key))
  set(key, value) { this.db.prepare('INSERT INTO kv VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, json(value)) }
  delete(key) { this.db.prepare('DELETE FROM kv WHERE key=?').run(key) }

  triggers = {
    get: (id) => parse(this.db.prepare('SELECT value FROM trigger WHERE id=?').get(id)),
    save: (trigger) => this.db.prepare('INSERT INTO trigger VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value, at=excluded.at')
      .run(trigger.id, json(trigger), trigger.at),
    list: () => this.db.prepare('SELECT value FROM trigger ORDER BY at, id').all().map(parse),
  }

  dispositions = {
    get: (id) => parse(this.db.prepare('SELECT value FROM disposition WHERE id=?').get(id)),
    save: (disposition) => this.db.prepare('INSERT INTO disposition VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
      .run(disposition.eventId, json(disposition)),
  }

  threads = {
    get: (key) => parse(this.db.prepare('SELECT value FROM thread WHERE key=?').get(key)),
    save: (thread) => this.db.prepare('INSERT INTO thread VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(thread.key, json(thread)),
    list: () => this.db.prepare('SELECT value FROM thread ORDER BY rowid').all().map(parse),
  }

  tickets = {
    get: (id) => parse(this.db.prepare('SELECT value FROM ticket WHERE id=?').get(id)),
    save: (ticket) => {
      this.db.prepare('INSERT INTO ticket VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(ticket.id, json(ticket))
      this.db.prepare('DELETE FROM assignment WHERE ticket=?').run(ticket.id)
      for (const assignment of ticket.assignments ?? []) this.assignments.save(ticket.id, assignment)
    },
    list: () => this.db.prepare('SELECT value FROM ticket ORDER BY rowid DESC').all().map(parse),
    open: () => this.db.prepare('SELECT value FROM ticket WHERE open=1 ORDER BY rowid DESC').all().map(parse),
  }

  assignments = {
    get: (id) => parse(this.db.prepare('SELECT value FROM assignment WHERE id=?').get(id)),
    save: (ticketId, assignment) => this.db.prepare('INSERT INTO assignment VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET ticket=excluded.ticket, value=excluded.value')
      .run(assignment.id, ticketId, json(assignment)),
    byTicket: (ticketId) => this.db.prepare('SELECT value FROM assignment WHERE ticket=? ORDER BY rowid').all(ticketId).map(parse),
    list: () => this.db.prepare('SELECT value FROM assignment ORDER BY rowid').all().map(parse),
  }

  decisions = {
    get: (id) => parse(this.db.prepare('SELECT value FROM decision WHERE id=?').get(id)),
    save: (decision) => this.db.prepare('INSERT INTO decision VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value, thread=excluded.thread')
      .run(decision.id, decision.threadKey, json(decision)),
    byThread: (threadKey) => this.db.prepare('SELECT value FROM decision WHERE thread=? ORDER BY rowid').all(threadKey).map(parse),
    list: () => this.db.prepare('SELECT value FROM decision ORDER BY rowid').all().map(parse),
  }

  effects = {
    enqueue: (kind, key, value, due = Date.now()) => this.db.prepare(`
      INSERT INTO effect(kind,key,value,seq,attempts,error,due)
      VALUES (?,?,?,(SELECT IFNULL(MAX(seq),0)+1 FROM effect),0,'',?)
      ON CONFLICT(kind,key) DO UPDATE SET value=excluded.value, due=excluded.due
    `).run(kind, key, json(value), due),
    due: (at = Date.now(), limit = 20) => this.db.prepare('SELECT * FROM effect WHERE due<=? ORDER BY seq LIMIT ?').all(at, limit)
      .map((row) => ({ kind: row.kind, key: row.key, value: JSON.parse(String(row.value)), seq: Number(row.seq), attempts: Number(row.attempts), error: String(row.error), due: Number(row.due) })),
    update: (kind, key, patch) => {
      const row = this.db.prepare('SELECT * FROM effect WHERE kind=? AND key=?').get(kind, key)
      if (!row) return
      this.db.prepare('UPDATE effect SET attempts=?, error=?, due=? WHERE kind=? AND key=?')
        .run(patch.attempts ?? row.attempts, patch.error ?? row.error, patch.due ?? row.due, kind, key)
    },
    remove: (kind, key) => this.db.prepare('DELETE FROM effect WHERE kind=? AND key=?').run(kind, key),
    list: () => this.db.prepare('SELECT * FROM effect ORDER BY seq').all(),
  }

  outbox = {
    add: (receipt) => this.db.prepare('INSERT OR IGNORE INTO outbox VALUES (?,?,?)').run(receipt.id, json(receipt), receipt.status ?? 'pending'),
    get: (id) => parse(this.db.prepare('SELECT value FROM outbox WHERE id=?').get(id)),
    list: (status) => this.db.prepare(status ? 'SELECT value FROM outbox WHERE status=? ORDER BY rowid' : 'SELECT value FROM outbox ORDER BY rowid')
      .all(...(status ? [status] : [])).map(parse),
    settle: (id, status) => {
      const receipt = this.outbox.get(id)
      if (!receipt) return false
      this.db.prepare('UPDATE outbox SET value=?, status=? WHERE id=?').run(json({ ...receipt, status }), status, id)
      return true
    },
    withdraw: (id) => Number(this.db.prepare("DELETE FROM outbox WHERE id=? AND status='pending'").run(id).changes) > 0,
  }
}
