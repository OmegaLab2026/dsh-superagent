import { createServer as createHttpServer } from 'node:http'
import { applyDecision, autoAcceptDecision, classifyRisk, escapeRate, makeCard, reviewQueue, wipExceeded } from './acceptance.js'
import { preReview } from './pre-review.js'
import { weeklyReport } from './reporting.js'
import { newId } from './domain.js'

const json = (res, status, body) => {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) })
  res.end(text)
}

const readJson = async (req) => {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 2_000_000) throw new Error('body too large')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new Error('invalid JSON') }
}

export function createServer({ engine, store, effects, clock = Date, governance = { aTierApproved: false }, registry = null, mergePr = null, promptVersions = null, evalQueue = null }) {
  const auto = { enabled: false, rate: 0.1 }
  const server = createHttpServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const path = url.pathname.replace(/\/+$/, '') || '/'
      const method = req.method ?? 'GET'

      if (method === 'GET' && path === '/api/health') {
        return json(res, 200, { runtime: 'ready', store: 'ready', engine: engine.paused ? 'paused' : 'ready', effects: effects?.health?.() ?? {}, sources: registry?.list?.() ?? [] })
      }

      if (method === 'POST' && path === '/api/events') {
        const event = await readJson(req)
        if (!event.id || !event.source) return json(res, 400, { code: 'bad_request', reason: 'id and source are required' })
        if (registry && !registry.has(event.source)) return json(res, 400, { code: 'unknown_source', reason: `unknown source: ${event.source}` })
        const wip = wipExceeded(engine.listTickets({ open: true }))
        if (wip.exceeded && event.meta?.risk !== 'C') return json(res, 429, { code: 'review_debt', reason: 'ready queue exceeds WIP limit', wip })
        const disposition = engine.receive({
          threadKey: event.threadKey ?? `${event.source}:${event.id}`,
          human: event.human !== false,
          addressed: event.addressed !== false,
          at: event.at ?? new Date(clock.now ? clock.now() : clock()).toISOString(),
          ...event,
        })
        registry?.recordRead?.(store, event.source, event)
        return json(res, 200, disposition)
      }

      if (method === 'GET' && path === '/api/tickets') {
        const stage = url.searchParams.get('stage')
        const risk = url.searchParams.get('risk')
        const includeEnded = url.searchParams.get('all') === '1'
        let tickets = engine.listTickets({ open: !includeEnded })
        if (stage) tickets = tickets.filter((ticket) => ticket.stage === stage)
        if (risk) tickets = tickets.filter((ticket) => (ticket.review?.tier ?? classifyRisk(ticket)) === risk)
        return json(res, 200, { tickets })
      }

      const ticketMatch = path.match(/^\/api\/tickets\/([^/]+)$/)
      const correlationsMatch = path.match(/^\/api\/tickets\/([^/]+)\/correlations$/)
      if (method === 'GET' && correlationsMatch) {
        return json(res, 200, { ticketId: decodeURIComponent(correlationsMatch[1]), correlations: engine.correlations(decodeURIComponent(correlationsMatch[1])) })
      }
      if (method === 'GET' && ticketMatch) {
        const ticket = engine.getTicket(decodeURIComponent(ticketMatch[1]))
        if (!ticket) return json(res, 404, { code: 'not_found', reason: 'ticket not found' })
        return json(res, 200, { ticket, card: makeCard(ticket) })
      }

      const decisionMatch = path.match(/^\/api\/tickets\/([^/]+)\/decision$/)
      const reportMatch = path.match(/^\/api\/tickets\/([^/]+)\/report$/)
      if (method === 'POST' && reportMatch) {
        const body = await readJson(req)
        if (!body.state) return json(res, 400, { code: 'bad_request', reason: 'state is required' })
        try {
          engine.report(decodeURIComponent(reportMatch[1]), {
            state: body.state,
            summary: body.summary ?? '',
            change: body.change,
            evidence: body.evidence ?? [],
          })
          const ticket = engine.getTicket(decodeURIComponent(reportMatch[1]))
          return json(res, 200, { ok: true, ticketId: ticket.id, stage: ticket.stage })
        } catch (error) {
          return json(res, 400, { code: 'bad_request', reason: String(error?.message ?? error) })
        }
      }
      const preMatch = path.match(/^\/api\/tickets\/([^/]+)\/pre-review$/)
      const handBackMatch = path.match(/^\/api\/tickets\/([^/]+)\/handback$/)
      const autoMergeMatch = path.match(/^\/api\/tickets\/([^/]+)\/auto-merge$/)
      if (method === 'POST' && autoMergeMatch) {
        const body = await readJson(req)
        if (!mergePr) return json(res, 409, { code: 'no_merge_port', reason: 'merge port is not configured' })
        const result = await engine.autoMerge(decodeURIComponent(autoMergeMatch[1]), body.pr ?? body, mergePr)
        return json(res, result.merged ? 200 : 409, result)
      }
      if (method === 'POST' && handBackMatch) {
        const body = await readJson(req)
        return json(res, 200, { handBack: engine.handBack(decodeURIComponent(handBackMatch[1]), body) })
      }
      if (method === 'POST' && preMatch) {
        const ticket = store.tickets.get(decodeURIComponent(preMatch[1]))
        if (!ticket) return json(res, 404, { code: 'not_found', reason: 'ticket not found' })
        return json(res, 200, preReview(ticket))
      }
      if (method === 'POST' && decisionMatch) {
        const id = decodeURIComponent(decisionMatch[1])
        const body = await readJson(req)
        const ticket = store.tickets.get(id)
        if (!ticket) return json(res, 404, { code: 'not_found', reason: 'ticket not found' })
        if (body.action === 'approve') {
          applyDecision(ticket, 'approve', body.reason ?? '')
          store.tickets.save(ticket)
        } else if (body.action === 'reject') {
          ticket.review = { ...ticket.review, decision: 'reject', reason: body.reason ?? '' }
          ticket.humanSinceReport = true
          ticket.ended = null
          ticket.assignments.push({ id: newId('a'), state: 'pending', createdAt: new Date().toISOString(), retried: true })
          store.tickets.save(ticket)
          effects?.enqueue('launch', ticket.assignments.at(-1).id, { ticketId: ticket.id, assignmentId: ticket.assignments.at(-1).id })
        } else if (body.action === 'retry') {
          engine.retry(id)
        } else if (body.action === 'resume') {
          engine.resume(id)
        } else if (body.action === 'reevaluate') {
          if (!body.eventId) return json(res, 400, { code: 'bad_request', reason: 'eventId is required' })
          engine.reevaluate(body.eventId)
        } else if (body.action === 'stop') {
          engine.stop(id, body.reason ?? 'stopped by person')
        } else if (body.action === 'attach') {
          if (!body.event) return json(res, 400, { code: 'bad_request', reason: 'event is required' })
          engine.attach(id, body.event)
        } else {
          return json(res, 400, { code: 'bad_request', reason: 'unknown action' })
        }
        return json(res, 200, { ticket: engine.getTicket(id) })
      }

      if (method === 'GET' && path === '/api/decisions') {
        const thread = url.searchParams.get('thread')
        const decisions = thread ? store.decisions.byThread(thread) : store.decisions.list()
        return json(res, 200, { decisions })
      }

      if (method === 'GET' && path === '/api/review/queue') {
        const tickets = reviewQueue(engine.listTickets({ open: true }))
        return json(res, 200, { tickets, wip: wipExceeded(engine.listTickets({ open: true })) })
      }

      if (method === 'POST' && path === '/api/review/auto-accept') {
        if (!governance.aTierApproved) return json(res, 409, { code: 'governance', reason: 'A-tier auto accept requires operator approval (AGENTS.md + hashes)' })
        const body = await readJson(req)
        auto.enabled = body.enabled !== false
        auto.rate = Number(body.rate ?? auto.rate)
        const shadow = body.shadow === true
        const processed = []
        for (const ticket of engine.listTickets({ open: true })) {
          if (ticket.assignments?.at(-1)?.report?.state !== 'ready') continue
          const decision = autoAcceptDecision(ticket, auto)
          if (decision.action === 'auto' || decision.action === 'sample') {
            ticket.review = { ...ticket.review, tier: decision.tier, sampled: decision.sampled }
            if (shadow) {
              ticket.review.shadow = { action: decision.action, at: new Date().toISOString() }
              processed.push({ ticketId: ticket.id, action: 'shadow' })
            } else if (decision.action === 'auto') {
              applyDecision(ticket, 'auto', 'A-tier auto accept')
              processed.push({ ticketId: ticket.id, action: 'auto' })
            } else {
              processed.push({ ticketId: ticket.id, action: 'sample' })
            }
            store.tickets.save(ticket)
          }
        }
        return json(res, 200, { enabled: auto.enabled, rate: auto.rate, shadow, processed })
      }

      const promptMatch = path.match(/^\/api\/prompts\/([^/]+)$/)
      const promptRollbackMatch = path.match(/^\/api\/prompts\/([^/]+)\/rollback$/)
      if (method === 'GET' && promptMatch && promptVersions) {
        return json(res, 200, { name: decodeURIComponent(promptMatch[1]), versions: promptVersions.list(decodeURIComponent(promptMatch[1])) })
      }
      if (method === 'POST' && promptMatch && promptVersions) {
        const body = await readJson(req)
        if (typeof body.text !== 'string') return json(res, 400, { code: 'bad_request', reason: 'text is required' })
        return json(res, 200, promptVersions.save(decodeURIComponent(promptMatch[1]), body.text, { note: body.note ?? '' }))
      }
      if (method === 'POST' && promptRollbackMatch && promptVersions) {
        const body = await readJson(req)
        try {
          return json(res, 200, promptVersions.rollback(decodeURIComponent(promptRollbackMatch[1]), Number(body.version)))
        } catch (error) {
          return json(res, 404, { code: 'not_found', reason: String(error.message) })
        }
      }

      if (method === 'GET' && path === '/api/eval/status' && evalQueue) {
        return json(res, 200, evalQueue.status())
      }
      if (method === 'POST' && path === '/api/eval' && evalQueue) {
        const body = await readJson(req)
        if (!body.event) return json(res, 400, { code: 'bad_request', reason: 'event is required' })
        return json(res, 200, await evalQueue.enqueue(body.event, { priority: Number(body.priority ?? 0) }))
      }

      if (method === 'GET' && path === '/api/metrics/weekly') {
        return json(res, 200, weeklyReport({ tickets: engine.listTickets(), records: store.get('review.records') ?? [], now: new Date() }))
      }

      if (method === 'GET' && path === '/api/metrics') {
        const tickets = engine.listTickets()
        const ready = tickets.filter((ticket) => ticket.assignments?.at(-1)?.report?.state === 'ready')
        const records = store.get('review.records') ?? []
        return json(res, 200, {
          tickets: tickets.length,
          open: tickets.filter((ticket) => !ticket.ended).length,
          ready: ready.length,
          decisions: store.decisions.list().length,
          effects: effects?.pending?.().length ?? 0,
          escape: escapeRate(records),
          wip: wipExceeded(tickets),
          usage: Object.fromEntries(tickets.filter((ticket) => ticket.usage).map((ticket) => [ticket.id, ticket.usage])),
        })
      }

      return json(res, 404, { code: 'not_found', reason: 'no route' })
    } catch (error) {
      const message = String(error?.message ?? error)
      const invalid = /already ended|not ended|unknown ticket/.test(message)
      return json(res, invalid ? 409 : 400, { code: invalid ? 'invalid_transition' : 'bad_request', reason: message })
    }
  })
  return server
}
