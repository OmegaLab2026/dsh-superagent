import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { newId, stageOf } from './domain.js'

const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '')

function parseTsv(text) {
  const lines = text.split(/\r?\n/).filter(Boolean)
  if (!lines.length) return []
  const header = lines[0].split('\t')
  return lines.slice(1).map((line) => {
    const cells = line.split('\t')
    return Object.fromEntries(header.map((key, index) => [key, cells[index] ?? '']))
  })
}

function ticketFrom(row) {
  const status = row.status || 'ready'
  const ended = status === 'done' ? { at: row.last_activity_at || row.dispatched_at, outcome: 'completed' }
    : status === 'dropped' ? { at: row.last_activity_at || row.dispatched_at, outcome: 'dropped' }
      : null
  const reportState = status === 'done' ? 'ready' : status === 'dropped' ? 'dropped' : status === 'in_progress' ? 'progress' : 'ready'
  const title = String(row.note || row.source || row.ticket_id).replace(/\s+/g, ' ').slice(0, 80)
  const threadKey = `legacy:${row.ticket_id}`
  return {
    id: row.ticket_id,
    title,
    origin: { triggerId: row.event_id || `legacy:${row.ticket_id}`, threadKey, source: 'legacy' },
    mandate: { policyVersion: 'legacy', strength: 'explicit', basis: 'legacy', scope: row.write_scope || 'legacy', matchedRules: [], sender: 'me', source: 'legacy', acceptedAt: row.dispatched_at },
    execution: { sessionId: `worker-${row.worker || 'legacy'}`, directory: row.write_scope || null, branch: null, pr: null },
    assignments: [{ id: newId('a'), state: status === 'in_progress' ? 'running' : 'ended', createdAt: row.dispatched_at, report: { state: reportState, summary: row.note || '', at: row.last_activity_at || row.dispatched_at } }],
    inputs: [],
    subscriptions: [threadKey],
    review: { tier: null, card: null, sampled: false, decision: status === 'done' ? 'approve' : null },
    evidence: row.note ? [{ summary: String(row.note).slice(0, 500) }] : [],
    attention: null,
    deliveryError: null,
    humanSinceReport: false,
    team: { mode: 'off', members: [], phase: 'done' },
    createdAt: row.dispatched_at || new Date().toISOString(),
    ended,
  }
}

/** Import the current ledgers; dryRun maps without writing. */
export function importLegacy({ stateDir, store, dryRun = false }) {
  const dispatch = parseTsv(read(join(stateDir, 'dispatch.tsv')))
  const openRaw = read(join(stateDir, 'open-tickets.json'))
  const open = openRaw ? (JSON.parse(openRaw).tickets ?? []) : []
  const byId = new Map()
  for (const row of dispatch) byId.set(row.ticket_id, { ...row })
  for (const row of open) byId.set(row.ticket_id, { ...byId.get(row.ticket_id), ...row })
  const tickets = [...byId.values()].filter((row) => row.ticket_id).map(ticketFrom)
  if (dryRun) return { dryRun: true, tickets, counts: count(tickets), seen: read(join(stateDir, 'seen.json')), threads: read(join(stateDir, 'threads.json')) }
  const counts = { imported: 0, skipped: 0, done: 0, ready: 0, dropped: 0 }
  store.atomic(() => {
    for (const ticket of tickets) {
      if (store.tickets.get(ticket.id)) { counts.skipped++; continue }
      store.tickets.save(ticket)
      counts.imported++
      if (ticket.ended?.outcome === 'completed') counts.done++
      else if (ticket.ended?.outcome === 'dropped') counts.dropped++
      else counts.ready++
    }
    const seen = read(join(stateDir, 'seen.json'))
    if (seen) store.set('legacy.seen', JSON.parse(seen))
    const threads = read(join(stateDir, 'threads.json'))
    if (threads) store.set('legacy.threads', JSON.parse(threads))
    const needs = read(join(stateDir, 'needs-human.md'))
    if (needs) store.set('legacy.needs-human', needs)
  })
  return { imported: counts.imported, skipped: counts.skipped, counts: { done: counts.done, ready: counts.ready, dropped: counts.dropped }, tickets: tickets.map((ticket) => ({ id: ticket.id, stage: stageOf(ticket), ended: ticket.ended?.outcome ?? null })) }
}

function count(tickets) {
  return tickets.reduce((acc, ticket) => {
    acc[ticket.ended?.outcome === 'completed' ? 'done' : ticket.ended?.outcome === 'dropped' ? 'dropped' : 'ready']++
    return acc
  }, { done: 0, ready: 0, dropped: 0 })
}
