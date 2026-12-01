import { policyVersion, STRENGTHS, DECISIONS } from './domain.js'
import { isAutomatedReviewer } from './review-policy.js'

export const DEFAULT_POLICY = Object.freeze({
  mode: 'observe',
  sources: {
    local: { enabled: true, allowed: ['me'], bots: [] },
    github: { enabled: false, allowed: [], bots: ['dependabot[bot]'] },
  },
  admission: {
    listedUnaddressed: 'inferred',
    unlistedAddressed: 'ignore',
    unlistedUnaddressed: 'ignore',
  },
  rules: [],
  autoAccept: { enabled: false, tiers: ['A'], rate: 0, requireArtifacts: true },
})

export function normalizePolicy(input = {}) {
  const policy = {
    mode: input.mode ?? DEFAULT_POLICY.mode,
    sources: { ...DEFAULT_POLICY.sources, ...(input.sources ?? {}) },
    admission: { ...DEFAULT_POLICY.admission, ...(input.admission ?? {}) },
    rules: (input.rules ?? []).filter((rule) => rule.enabled !== false),
    autoAccept: { ...DEFAULT_POLICY.autoAccept, ...(input.autoAccept ?? {}) },
  }
  return { ...policy, version: input.version ?? policyVersion(policy) }
}

export const isBot = (event) => event.bot === true || /\[bot\]$/.test(event.actor ?? '')

export function threadHasTickets(threadKey, tickets = []) {
  return tickets.some((ticket) => !ticket.ended && (ticket.origin?.threadKey === threadKey || ticket.subscriptions?.includes(threadKey)))
}

/** Deterministic gate: who may originate work, and with what strength. */
export function gate(event, { policy, thread, tickets = [] }) {
  const source = policy.sources?.[event.source]
  if (!source?.enabled) return { strength: STRENGTHS.NOT_ADMITTED, basis: 'source_disabled', reason: 'source_disabled' }
  const allowed = (source.allowed ?? []).includes(event.actor)

  if (isAutomatedReviewer(event.actor)) {
    if (allowed || (source.bots ?? []).includes(event.actor)) {
      return { strength: STRENGTHS.INFERRED, basis: 'automated_reviewer', reason: 'automated_reviewer' }
    }
    return { strength: STRENGTHS.NOT_ADMITTED, basis: 'automated_reviewer_not_allowed', reason: 'automated_reviewer_not_allowed' }
  }

  if (isBot(event)) {
    if ((source.bots ?? []).includes(event.actor)) return { strength: STRENGTHS.INFERRED, basis: 'bot', reason: 'bot_candidate' }
    return { strength: STRENGTHS.NOT_ADMITTED, basis: 'bot_not_allowed', reason: 'bot_not_allowed' }
  }

  const followup = threadHasTickets(event.threadKey, tickets)
  if (allowed && event.addressed) return { strength: STRENGTHS.EXPLICIT, basis: 'addressed', reason: 'addressed' }
  if (allowed && followup) return { strength: STRENGTHS.EXPLICIT, basis: 'followup', reason: 'followup' }
  if (!allowed && event.addressed) return admission(event, policy.admission.unlistedAddressed, 'unlisted_addressed')
  if (!allowed) return admission(event, policy.admission.unlistedUnaddressed, 'unlisted_unaddressed')
  return admission(event, policy.admission.listedUnaddressed, 'listed_unaddressed')
}

function admission(event, cell, basis) {
  if (cell === 'explicit' && event.addressed) return { strength: STRENGTHS.EXPLICIT, basis, reason: `${basis}_explicit` }
  if (cell === 'inferred') return { strength: STRENGTHS.INFERRED, basis, reason: `${basis}_inferred` }
  return { strength: STRENGTHS.NOT_ADMITTED, basis, reason: `${basis}_ignored` }
}

/** At least one enabled rule must match for proactive acceptance. */
export function matchedRules(event, policy) {
  return policy.rules.filter((rule) => {
    if (rule.enabled === false) return false
    if (rule.match?.sources && !rule.match.sources.includes(event.source)) return false
    if (rule.match?.keywords?.length) {
      const text = String(event.text ?? '').toLowerCase()
      if (!rule.match.keywords.some((word) => text.includes(String(word).toLowerCase()))) return false
    }
    return true
  })
}

export function assess(event, { policy, gateResult, thread, tickets }) {
  if (gateResult.strength === STRENGTHS.NOT_ADMITTED) {
    return { decision: DECISIONS.IGNORE, reason: gateResult.reason, matchedRules: [] }
  }
  if (gateResult.strength === STRENGTHS.EXPLICIT) {
    return { decision: DECISIONS.ACCEPT, reason: gateResult.reason, matchedRules: [] }
  }
  if (policy.mode === 'off') return { decision: DECISIONS.IGNORE, reason: 'inferred_off', matchedRules: [] }
  const rules = matchedRules(event, policy)
  if (!rules.length) return { decision: DECISIONS.IGNORE, reason: 'no_rule', matchedRules: [] }
  if (policy.mode === 'observe') return { decision: DECISIONS.IGNORE, reason: 'would_accept', matchedRules: rules.map((rule) => rule.id) }
  return { decision: DECISIONS.ACCEPT, reason: 'rule_matched', matchedRules: rules.map((rule) => rule.id) }
}

export function mandate(event, { policy, gateResult, matched = [], scope }) {
  return {
    policyVersion: policy.version,
    strength: gateResult.strength,
    basis: gateResult.basis,
    scope: scope ?? event.meta?.scope ?? 'ticket-scope',
    matchedRules: matched,
    sender: event.actor,
    source: event.source,
    acceptedAt: event.at,
  }
}
