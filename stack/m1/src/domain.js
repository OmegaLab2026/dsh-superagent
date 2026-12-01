import { createHash, randomUUID } from 'node:crypto'

export const STRENGTHS = Object.freeze({ EXPLICIT: 'explicit', INFERRED: 'inferred', NOT_ADMITTED: 'not_admitted' })
export const DECISIONS = Object.freeze({ ACCEPT: 'accept', STOP: 'stop', IGNORE: 'ignore', UNAVAILABLE: 'unavailable' })
export const REPORTS = Object.freeze(['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped'])
export const STAGES = Object.freeze({
  PERSON_DELIVERY: 'person/delivery',
  PERSON_ANSWER: 'person/answer',
  PERSON_REVIEW: 'person/review',
  PERSON_BLOCKED: 'person/blocked',
  PERSON_FAILED: 'person/failed',
  WORKING_QUEUED: 'working/queued',
  IDLE: 'idle',
  WORKING: 'working',
})
export const TEAM_MODES = Object.freeze(['off', 'lite', 'executor', 'full'])
export const RISK_TIERS = Object.freeze(['A', 'B', 'C', 'D'])
export const REASON_CODES = Object.freeze({
  source_disabled: 'source_disabled',
  bot_not_allowed: 'bot_not_allowed',
  bot_candidate: 'bot_candidate',
  addressed: 'addressed',
  followup: 'followup',
  unlisted_addressed_inferred: 'unlisted_addressed_inferred',
  unlisted_addressed_ignored: 'unlisted_addressed_ignored',
  unlisted_unaddressed_ignored: 'unlisted_unaddressed_ignored',
  listed_unaddressed_inferred: 'listed_unaddressed_inferred',
  listed_unaddressed_ignored: 'listed_unaddressed_ignored',
  would_accept: 'would_accept',
  no_rule: 'no_rule',
  rule_matched: 'rule_matched',
  paused: 'paused',
  accepted_from_observe: 'accepted_from_observe',
  automated_reviewer: 'automated_reviewer',
  blocked_frozen: 'blocked_frozen',
})

export function reasonCode(reason) {
  return REASON_CODES[reason] ?? String(reason ?? 'other')
}

export const nowIso = (clock = Date) => new Date(clock.now ? clock.now() : clock()).toISOString()
export const newId = (prefix) => `${prefix}-${randomUUID().slice(0, 12)}`

/** Stable JSON for hashing policy and event ids. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`
}

export function policyVersion(policy) {
  return `p-${createHash('sha256').update(stableStringify(policy)).digest('hex').slice(0, 16)}`
}

export function latestAssignment(ticket) {
  return ticket.assignments?.at(-1)
}

export function latestReport(ticket) {
  return latestAssignment(ticket)?.report
}

export function hasAttention(ticket) {
  return !!ticket.attention
}

/** Stage table; first match wins. The ticket defines its own stage, not the Session. */
export function stageOf(ticket) {
  if (ticket.ended) return 'ended'
  if (ticket.deliveryError) return STAGES.PERSON_DELIVERY
  if (hasAttention(ticket)) return STAGES.PERSON_ANSWER
  const report = latestReport(ticket)
  if (report?.state === 'ready') return STAGES.PERSON_REVIEW
  if (report?.state === 'blocked' && !ticket.humanSinceReport) return STAGES.PERSON_BLOCKED
  if (report?.state === 'failed' && !ticket.humanSinceReport) return STAGES.PERSON_FAILED
  const assignment = latestAssignment(ticket)
  if (!assignment || assignment.state === 'pending') return STAGES.WORKING_QUEUED
  if (report?.state === 'waiting' || assignment.state === 'ended') return STAGES.IDLE
  return STAGES.WORKING
}

export function isEnded(ticket) {
  return !!ticket.ended
}

export function assertReportState(state) {
  if (!REPORTS.includes(state)) throw new Error(`unknown report state: ${state}`)
}
