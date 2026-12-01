import { DECISIONS, STRENGTHS, assertReportState, latestReport, newId, nowIso, reasonCode, stageOf } from './domain.js'
import { applyDecision, classifyRisk } from './acceptance.js'
import { prOutcome } from './reports.js'
import { canAutoMerge } from './review-policy.js'
import { recoveryNote } from './slots.js'
import { assess, gate, mandate, normalizePolicy } from './auth.js'

const firstLine = (text) => String(text ?? '').split(/\r?\n/)[0].trim() || '(no title)'

/** Engine: the only writer of triggers, threads, decisions and tickets. */
export class Engine {
  constructor({ store, effects = null, policy = {}, clock = Date, changeProbe = null }) {
    this.store = store
    this.effects = effects
    this.policy = normalizePolicy(policy)
    this.clock = clock
    this.changeProbe = changeProbe
    this.paused = false
  }

  get ticketPort() { return this.store.tickets }

  /** A Source's event: store once, decide, and (on accept) create a ticket atomically. */
  receive(event) {
    if (this.paused) return { decision: DECISIONS.UNAVAILABLE, reason: 'paused', reasonCode: reasonCode('paused') }
    return this.store.atomic(() => {
      const existing = this.store.dispositions.get(event.id)
      if (existing) return existing
      const trigger = { ...event, at: event.at ?? nowIso(this.clock) }
      this.store.triggers.save(trigger)
      const thread = this.store.threads.get(trigger.threadKey) ?? { key: trigger.threadKey, createdAt: trigger.at, subscriptions: [] }
      thread.events = [...(thread.events ?? []), { id: trigger.id, at: trigger.at }]
      this.store.threads.save(thread)
      const tickets = this.store.tickets.open()
      const frozen = event.human === false && tickets.find((item) => !item.ended
        && (item.origin?.threadKey === trigger.threadKey || item.subscriptions?.includes(trigger.threadKey))
        && ['blocked', 'failed'].includes(latestReport(item)?.state))
      const gateResult = frozen
        ? { strength: STRENGTHS.NOT_ADMITTED, basis: 'blocked_frozen', reason: 'blocked_frozen' }
        : gate(trigger, { policy: this.policy, thread, tickets })
      const result = frozen
        ? { decision: DECISIONS.IGNORE, reason: 'blocked_frozen', matchedRules: [] }
        : assess(trigger, { policy: this.policy, gateResult, thread, tickets })
      const decision = {
        id: newId('d'),
        threadKey: trigger.threadKey,
        eventId: trigger.id,
        outcome: result.decision,
        reason: result.reason,
        reasonCode: reasonCode(result.reason),
        strength: gateResult.strength,
        matchedRules: result.matchedRules,
        at: trigger.at,
      }
      this.store.decisions.save(decision)
      thread.decisions = [...(thread.decisions ?? []), decision.id]
      this.store.threads.save(thread)
      let ticket
      const subscribed = tickets.find((item) => !item.ended && (item.origin?.threadKey === trigger.threadKey || item.subscriptions?.includes(trigger.threadKey)))
      if (subscribed && trigger.meta?.fanout === true && result.decision === DECISIONS.ACCEPT) {
        subscribed.inputs.push({ id: newId('i'), kind: 'trigger', triggerId: trigger.id, at: trigger.at })
        subscribed.humanSinceReport = trigger.human !== false
        this.store.tickets.save(subscribed)
        ticket = subscribed
      } else if (result.decision === DECISIONS.ACCEPT) {
        ticket = this.createTicket(trigger, { gateResult, result })
        this.effects?.enqueue('launch', ticket.assignments[0].id, { ticketId: ticket.id, assignmentId: ticket.assignments[0].id, human: trigger.human !== false })
        this.effects?.enqueue('delivery', `ack:${ticket.id}`, { channel: trigger.source, kind: 'ack', payload: { ticketId: ticket.id, eventId: trigger.id, threadKey: trigger.threadKey } })
        this.effects?.enqueue('delivery', `reply:${ticket.id}`, { channel: trigger.source, kind: 'reply', payload: { ticketId: ticket.id, text: 'accepted' } })
      }
      const disposition = {
        eventId: trigger.id,
        decision: result.decision,
        reason: result.reason,
        reasonCode: reasonCode(result.reason),
        strength: gateResult.strength,
        matchedRules: result.matchedRules,
        ...(ticket ? { ticketId: ticket.id } : {}),
        at: trigger.at,
      }
      this.store.dispositions.save(disposition)
      return disposition
    })
  }

  createTicket(event, { gateResult, result }) {
    const ticket = {
      id: newId('t'),
      title: firstLine(event.text),
      body: String(event.text ?? '').trim(),
      origin: { triggerId: event.id, threadKey: event.threadKey, source: event.source },
      repo: event.meta?.repo ?? '',
      mandate: Object.freeze({ ...mandate(event, { policy: this.policy, gateResult, matched: result.matchedRules }), revision: 1, immutable: true }),
      execution: { sessionId: `worker-${newId('s')}`, directory: null, branch: null, pr: null },
      assignments: [{ id: newId('a'), state: 'pending', createdAt: event.at }],
      inputs: [],
      subscriptions: [event.threadKey],
      review: { tier: null, card: null, sampled: false, decision: null },
      evidence: [],
      attention: null,
      deliveryError: null,
      humanSinceReport: false,
      team: { mode: 'executor', members: [], phase: 'planning' },
      correlationKey: event.meta?.correlationKey ?? (event.meta?.repo ? `${event.meta.repo}#${event.meta.number ?? event.meta.pr ?? ''}` : null),
      correlations: [],
      createdAt: event.at,
      ended: null,
    }
    this.store.tickets.save(ticket)
    this.linkCorrelations(ticket)
    return ticket
  }

  /** A4: cross-thread correlation is context only; it never changes authorization or ticket count. */
  linkCorrelations(ticket) {
    if (!ticket.correlationKey) return
    const others = this.store.tickets.list().filter((item) => item.id !== ticket.id && item.correlationKey === ticket.correlationKey)
    ticket.correlations = others.map((item) => item.id)
    this.store.tickets.save(ticket)
    for (const other of others) {
      other.correlations = [...new Set([...(other.correlations ?? []), ticket.id])]
      this.store.tickets.save(other)
    }
  }

  correlations(ticketId) {
    const ticket = this.store.tickets.get(ticketId)
    if (!ticket) return []
    return (ticket.correlations ?? []).map((id) => this.store.tickets.get(id)).filter(Boolean).map((item) => ({ id: item.id, title: item.title, threadKey: item.origin?.threadKey, ended: item.ended?.outcome ?? null }))
  }

  getTicket(id) {
    const ticket = this.store.tickets.get(id)
    if (!ticket) return undefined
    if (ticket.mandate) ticket.mandate = Object.freeze({ ...ticket.mandate })
    return { ...ticket, stage: stageOf(ticket) }
  }

  listTickets({ open = false } = {}) {
    const list = open ? this.store.tickets.open() : this.store.tickets.list()
    return list.map((ticket) => ({ ...ticket, stage: stageOf(ticket) }))
  }

  report(ticketId, report) {
    assertReportState(report.state)
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      if (ticket.ended) throw new Error('ticket already ended')
      let assignment = ticket.assignments.at(-1)
      if (!assignment || assignment.state === 'ended') {
        assignment = { id: newId('a'), state: 'running', createdAt: nowIso(this.clock), startedAt: nowIso(this.clock) }
        ticket.assignments.push(assignment)
      }
      assignment.state = report.state === 'ready' || report.state === 'dropped' ? 'ended' : 'running'
      assignment.report = { ...report, at: nowIso(this.clock) }
      ticket.humanSinceReport = false
      if (report.change) ticket.change = report.change
      const probed = report.state === 'ready' && this.changeProbe ? this.changeProbe(ticket) : null
      if (probed) {
        ticket.change = {
          ...(ticket.change ?? {}),
          kind: probed.kind === 'none' ? 'none' : probed.kind,
          lines: probed.lines,
          files: probed.files,
          modules: probed.modules,
          artifacts: probed.files.length,
          summary: probed.files.length ? probed.summary : (ticket.change?.summary ?? probed.summary),
        }
        if (probed.files.length) ticket.evidence = [...(ticket.evidence ?? []), { summary: `产出 ${probed.summary}` }]
      }
      if (report.evidence) ticket.evidence = [...(ticket.evidence ?? []), ...report.evidence]
      if (report.state === 'ready') {
        ticket.review = { ...ticket.review, card: null, decision: null }
        const tier = classifyRisk(ticket)
        ticket.review.tier = tier
        const auto = this.policy.autoAccept ?? {}
        const artifacts = (ticket.change?.files ?? []).length
        const tierOk = (auto.tiers ?? ['A']).includes(tier)
        const artifactsOk = auto.requireArtifacts === false || artifacts > 0
        if (auto.enabled && tierOk && artifactsOk) {
          applyDecision(ticket, 'auto', `auto accept ${tier}（${artifacts} 个产出文件）`)
        }
      }
      if (report.state === 'dropped') ticket.ended = { at: nowIso(this.clock), outcome: 'dropped' }
      this.store.tickets.save(ticket)
      return { ...ticket, stage: stageOf(ticket) }
    })
  }

  attach(ticketId, event) {
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      ticket.inputs.push({ id: newId('i'), kind: 'trigger', triggerId: event.id, at: nowIso(this.clock) })
      ticket.humanSinceReport = event.human !== false
      this.store.tickets.save(ticket)
      return { ...ticket, stage: stageOf(ticket) }
    })
  }

  stop(ticketId, reason = 'stopped by person') {
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      ticket.ended = { at: nowIso(this.clock), outcome: 'stopped', reason }
      const assignment = ticket.assignments.at(-1)
      if (assignment) assignment.state = 'ended'
      this.store.tickets.save(ticket)
      return { ...ticket, stage: stageOf(ticket) }
    })
  }

  /** PR follow: open keeps the ticket live; merged/closed ends it. */
  prUpdate(ticketId, pr) {
    if (!pr?.url) throw new Error('pr.url is required')
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      ticket.execution = { ...ticket.execution, pr }
      const outcome = prOutcome(pr)
      if (outcome) {
        ticket.ended = { at: nowIso(this.clock), outcome, pr: pr.url }
        const assignment = ticket.assignments.at(-1)
        if (assignment) assignment.state = 'ended'
      }
      this.store.tickets.save(ticket)
      return { ...ticket, stage: stageOf(ticket) }
    })
  }

  /** C11: auto-merge only when the review policy allows it; merge is host-injected. */
  async autoMerge(ticketId, pr = {}, merge) {
    const ticket = this.store.tickets.get(ticketId)
    if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
    const ready = latestReport(ticket)?.state === 'ready'
    const allowed = canAutoMerge({
      openedForTicket: pr.openedForTicket !== false,
      ready,
      approvalsCoverHead: pr.approvalsCoverHead === true,
      additions: Number(pr.additions ?? 0),
      deletions: Number(pr.deletions ?? 0),
      external: pr.external === true,
    })
    if (!allowed) return { merged: false, reason: ready ? 'not_allowed' : 'not_ready' }
    if (typeof merge !== 'function') throw new Error('merge callback is required')
    await merge({ ticketId, pr })
    const updated = this.prUpdate(ticketId, { ...pr, merged: true, state: 'merged' })
    return { merged: true, ticket: updated }
  }

  /** I1: per-ticket usage from the executor/SDK; numbers only, no model call. */
  recordUsage(ticketId, usage = {}) {
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      ticket.usage = {
        input: Number(usage.input ?? 0),
        output: Number(usage.output ?? 0),
        cacheRead: Number(usage.cacheRead ?? 0),
        total: Number(usage.total ?? Number(usage.input ?? 0) + Number(usage.output ?? 0)),
        at: nowIso(this.clock),
      }
      this.store.tickets.save(ticket)
      return ticket.usage
    })
  }

  /** F1: persist the Session id created by the executor/plugin. */
  setSession(ticketId, sessionId) {
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      ticket.execution = { ...(ticket.execution ?? {}), sessionId }
      this.store.tickets.save(ticket)
      return ticket
    })
  }

  retry(ticketId) {
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      if (ticket.ended) throw new Error('ticket already ended')
      ticket.deliveryError = null
      ticket.assignments.push({ id: newId('a'), state: 'pending', createdAt: nowIso(this.clock), retried: true })
      this.store.tickets.save(ticket)
      const assignment = ticket.assignments.at(-1)
      this.effects?.enqueue('launch', assignment.id, { ticketId: ticket.id, assignmentId: assignment.id })
      return { ...ticket, stage: stageOf(ticket) }
    })
  }

  resume(ticketId) {
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      if (!ticket.ended) throw new Error('ticket is not ended')
      ticket.ended = null
      ticket.resumedAt = nowIso(this.clock)
      ticket.assignments.push({ id: newId('a'), state: 'pending', createdAt: nowIso(this.clock), resumed: true })
      this.store.tickets.save(ticket)
      const assignment = ticket.assignments.at(-1)
      this.effects?.enqueue('launch', assignment.id, { ticketId: ticket.id, assignmentId: assignment.id })
      return { ...ticket, stage: stageOf(ticket) }
    })
  }

  decide(eventId, outcome) {
    return this.store.atomic(() => {
      const disposition = this.store.dispositions.get(eventId)
      if (!disposition) throw new Error(`unknown event: ${eventId}`)
      disposition.decision = outcome
      this.store.dispositions.save(disposition)
      return disposition
    })
  }

  pause(paused) { this.paused = !!paused; return { paused: this.paused } }

  /** C14/H4: annotate in-flight tickets; a missing Session becomes an orphan. */
  recover({ sessionExists = null } = {}) {
    const annotated = []
    const orphaned = []
    this.store.atomic(() => {
      for (const ticket of this.store.tickets.open()) {
        const assignment = ticket.assignments?.at(-1)
        if (!assignment || !['running', 'pending'].includes(assignment.state)) continue
        const note = recoveryNote(ticket)
        ticket.recoveryNote = note
        assignment.recoveryNote = note
        if (sessionExists && !sessionExists(ticket.execution?.sessionId)) {
          ticket.attention = { kind: 'orphan', at: nowIso(this.clock) }
          orphaned.push(ticket.id)
        } else {
          annotated.push(ticket.id)
        }
        this.store.tickets.save(ticket)
      }
    })
    return { annotated, orphaned }
  }

  policyChanged(next) {
    return this.store.atomic(() => {
      const previousVersion = this.policy.version
      this.policy = normalizePolicy(next)
      const notified = []
      for (const ticket of this.store.tickets.open()) {
        ticket.policyNotice = { previousVersion, version: this.policy.version, at: nowIso(this.clock) }
        ticket.inputs.push({ id: newId('i'), kind: 'policy', policyVersion: this.policy.version, at: nowIso(this.clock) })
        this.store.tickets.save(ticket)
        notified.push(ticket.id)
      }
      return { version: this.policy.version, mode: this.policy.mode, previousVersion, notified }
    })
  }

  acceptObserved(eventId) {
    const disposition = this.store.dispositions.get(eventId)
    if (!disposition) throw new Error(`unknown event: ${eventId}`)
    if (disposition.decision !== DECISIONS.IGNORE) return disposition
    const trigger = this.store.triggers.get(eventId)
    const thread = this.store.threads.get(trigger.threadKey) ?? { key: trigger.threadKey, subscriptions: [] }
    const gateResult = gate(trigger, { policy: this.policy, thread, tickets: this.store.tickets.open() })
    if (gateResult.strength === STRENGTHS.NOT_ADMITTED) throw new Error('not admitted')
    return this.store.atomic(() => {
      const ticket = this.createTicket(trigger, { gateResult, result: { matchedRules: disposition.matchedRules } })
      disposition.decision = DECISIONS.ACCEPT
      disposition.reason = 'accepted_from_observe'
      disposition.reasonCode = reasonCode('accepted_from_observe')
      disposition.ticketId = ticket.id
      this.store.dispositions.save(disposition)
      this.effects?.enqueue('launch', ticket.assignments[0].id, { ticketId: ticket.id, assignmentId: ticket.assignments[0].id })
      return disposition
    })
  }

  /** B10: re-run gate/assessment; unlike acceptObserved, this can also stay ignored. */
  reevaluate(eventId) {
    const disposition = this.store.dispositions.get(eventId)
    if (!disposition) throw new Error(`unknown event: ${eventId}`)
    if (disposition.decision === DECISIONS.ACCEPT) return disposition
    const trigger = this.store.triggers.get(eventId)
    const thread = this.store.threads.get(trigger.threadKey) ?? { key: trigger.threadKey, subscriptions: [] }
    const gateResult = gate(trigger, { policy: this.policy, thread, tickets: this.store.tickets.open() })
    const result = assess(trigger, { policy: this.policy, gateResult, thread, tickets: this.store.tickets.open() })
    return this.store.atomic(() => {
      const decision = { id: newId('d'), threadKey: trigger.threadKey, eventId, outcome: result.decision, reason: result.reason, reasonCode: reasonCode(result.reason), strength: gateResult.strength, matchedRules: result.matchedRules, at: nowIso(this.clock) }
      this.store.decisions.save(decision)
      disposition.decision = result.decision
      disposition.reason = result.reason
      disposition.reasonCode = reasonCode(result.reason)
      disposition.matchedRules = result.matchedRules
      if (result.decision === DECISIONS.ACCEPT) {
        const ticket = this.createTicket(trigger, { gateResult, result })
        disposition.ticketId = ticket.id
        this.effects?.enqueue('launch', ticket.assignments[0].id, { ticketId: ticket.id, assignmentId: ticket.assignments[0].id })
      }
      this.store.dispositions.save(disposition)
      return disposition
    })
  }

  /** B11: HAND BACK is idempotent and records one reason/evidence envelope. */
  handBack(ticketId, payload = {}) {
    return this.store.atomic(() => {
      const ticket = this.store.tickets.get(ticketId)
      if (!ticket) throw new Error(`unknown ticket: ${ticketId}`)
      if (ticket.handBack) return ticket.handBack
      const handBack = { id: newId('h'), reason: String(payload.reason ?? ''), evidence: payload.evidence ?? [], at: nowIso(this.clock) }
      ticket.handBack = handBack
      ticket.inputs.push({ id: newId('i'), kind: 'hand_back', at: handBack.at })
      this.store.tickets.save(ticket)
      return handBack
    })
  }
}
