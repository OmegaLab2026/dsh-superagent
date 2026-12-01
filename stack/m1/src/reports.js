import { stageOf } from './domain.js'

export const REPORT_STATES = ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped']

export function normalizeReport(report = {}) {
  if (!REPORT_STATES.includes(report.state)) throw new Error(`bad report state: ${report.state}`)
  return {
    state: report.state,
    summary: String(report.summary ?? ''),
    change: report.change ?? null,
    evidence: report.evidence ?? [],
    attention: report.attention ?? null,
  }
}

export function stageFor(ticket) {
  return stageOf(ticket)
}

export function isPrTicket(ticket) {
  return Boolean(ticket?.execution?.pr?.url || ticket?.change?.pr)
}

export function prOutcome(pr) {
  if (!pr) return null
  if (pr.merged) return 'completed'
  if (pr.state === 'closed') return 'dropped'
  return null
}

export function followPr(ticket) {
  return isPrTicket(ticket) && !ticket?.ended
}

export function directPass(ticket, comment) {
  const owner = ticket?.assignments?.at(-1)?.worker
  if (!owner) return null
  return { to: owner, text: `[DIRECT] ticket=${ticket.id}\n${String(comment ?? '')}` }
}
