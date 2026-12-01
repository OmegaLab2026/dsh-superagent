const SECRET = /(?:api[_-]?key|secret|token|password|BEGIN [A-Z ]*PRIVATE KEY)/i

/** Deterministic pre-review: evidence, tests, scope, secret scan; no model call. */
export function preReview(ticket, checks = {}) {
  const results = []
  const evidence = ticket.evidence ?? []
  const files = ticket.change?.files ?? []
  const scope = String(ticket.mandate?.scope ?? '')
  const scopeClean = checks.scopeClean ?? (!scope || scope === 'ticket-scope' || files.every((file) => String(file).startsWith(scope) && !String(file).includes('..')))
  const testsPass = checks.testsPass ?? ticket.change?.testsPass ?? true
  const noSecrets = checks.noSecrets ?? (!SECRET.test(JSON.stringify(ticket.change ?? {})) && !SECRET.test(evidence.map((item) => JSON.stringify(item)).join('')))
  results.push({ id: 'evidence', ok: evidence.length > 0, detail: evidence.length ? 'evidence present' : 'evidence missing' })
  results.push({ id: 'tests', ok: testsPass !== false, detail: testsPass === false ? 'tests failing' : 'tests pass' })
  results.push({ id: 'scope', ok: !!scopeClean, detail: scopeClean ? 'scope clean' : 'out of scope' })
  results.push({ id: 'secrets', ok: !!noSecrets, detail: noSecrets ? 'no secret pattern' : 'secret pattern found' })
  const hardFail = results.some((result) => !result.ok && ['evidence', 'tests', 'secrets'].includes(result.id))
  const softFail = results.some((result) => !result.ok)
  const verdict = hardFail ? 'reject' : softFail ? 'needs-human' : 'approve'
  return { verdict, checks: results, ticketId: ticket.id }
}
