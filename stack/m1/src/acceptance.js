import { createHash } from 'node:crypto'

/** Machine-checkable risk tiers. A/B/C/D; D is rejected before a person sees it. */
export function classifyRisk(ticket) {
  if (ticket.origin?.source === 'legacy') return 'C'
  const change = ticket.change ?? {}
  const evidence = ticket.evidence ?? []
  if (!evidence.length) return 'D'
  if (change.secret) return 'D'
  const external = !!change.external
  const userVisible = !!change.userVisible
  const irreversible = !!change.irreversible
  const modules = Number(change.modules ?? 1)
  const lines = Number(change.lines ?? 0)
  if (external || userVisible || irreversible || modules > 1 || lines > 200) return 'C'
  if (change.kind === 'research' || change.kind === 'doc' || lines === 0) return 'A'
  if (change.testsPass === false) return 'D'
  return 'B'
}

export function makeCard(ticket) {
  const tier = ticket.review?.tier ?? classifyRisk(ticket)
  const change = ticket.change ?? {}
  return {
    ticketId: ticket.id,
    title: ticket.title,
    summary: change.summary ?? ticket.title,
    change: {
      lines: Number(change.lines ?? 0),
      files: change.files ?? [],
      modules: Number(change.modules ?? 1),
    },
    why: change.why ?? [],
    evidence: (ticket.evidence ?? []).map((item) => (typeof item === 'string' ? item : item.summary ?? String(item))),
    risk: change.risk ?? '',
    rollback: change.rollback ?? '',
    question: change.question ?? 'approve?',
    defaultAction: tier === 'C' ? 'hold' : tier === 'D' ? 'reject' : 'approve',
    tier,
  }
}

export function sampleTicket(ticketId, rate = 0.1) {
  const value = createHash('sha256').update(String(ticketId)).digest('hex').slice(0, 8)
  return Number.parseInt(value, 16) / 0xffffffff < rate
}

export function reviewQueue(tickets) {
  const order = { C: 0, B: 1, A: 2, D: 3 }
  return tickets
    .filter((ticket) => !ticket.ended)
    .map((ticket) => ({ ticket, tier: ticket.review?.tier ?? classifyRisk(ticket) }))
    .sort((a, b) => (order[a.tier] - order[b.tier]) || String(a.ticket.createdAt).localeCompare(String(b.ticket.createdAt)))
    .map(({ ticket }) => ticket)
}

export function wipExceeded(tickets, limit = 8) {
  const ready = tickets.filter((ticket) => !ticket.ended && ticket.assignments?.at(-1)?.report?.state === 'ready')
  return { exceeded: ready.length > limit, ready: ready.length, limit }
}

/** Escape rate = bad accepts / accepted, from review records. */
export function escapeRate(records) {
  const accepted = records.filter((record) => record.accepted)
  const bad = accepted.filter((record) => record.escaped)
  return { accepted: accepted.length, bad: bad.length, rate: accepted.length ? bad.length / accepted.length : 0 }
}

/** A-tier auto accept; sampled means a person still audits it. */
export function autoAcceptDecision(ticket, { enabled = false, rate = 0.1 } = {}) {
  if (!enabled) return { action: 'manual', tier: ticket.review?.tier ?? classifyRisk(ticket), sampled: false }
  const tier = ticket.review?.tier ?? classifyRisk(ticket)
  if (tier !== 'A') return { action: 'manual', tier, sampled: false }
  const sampled = sampleTicket(ticket.id, rate)
  return { action: sampled ? 'sample' : 'auto', tier, sampled }
}

export function applyDecision(ticket, decision, reason = '') {
  ticket.review = { ...ticket.review, decision, decidedAt: new Date().toISOString(), reason }
  if (decision === 'approve' || decision === 'auto') {
    ticket.ended = { at: new Date().toISOString(), outcome: 'completed' }
  }
  return ticket
}
