import { existsSync, readFileSync } from 'node:fs'
import { ExecutorPort } from './executor.js'
import { renderAssignment } from './dsh-headless-executor.js'
import { teamPlan } from './team-mode.js'

export function defaultVerifyArtifacts({ paths = [], verdictPath } = {}) {
  if (!verdictPath || !existsSync(verdictPath)) return { ready: false, reason: 'verdict missing' }
  const missing = paths.filter((path) => !existsSync(path))
  if (missing.length) return { ready: false, reason: `missing artifacts: ${missing.join(', ')}` }
  try {
    const verdict = JSON.parse(readFileSync(verdictPath, 'utf8'))
    return { ready: verdict.ready === true, reason: verdict.reason ?? '' }
  } catch (error) {
    return { ready: false, reason: `bad verdict: ${error.message}` }
  }
}

/** M2-06/07: each role gets its own live SDK Session; only the owner/sublead reports. */
export class SdkTeamExecutor extends ExecutorPort {
  constructor({ connect, onSession = null, onReport = null, verifyArtifacts = defaultVerifyArtifacts, dshBin, dshHome, cwd, provider, model, timeoutMs } = {}) {
    super()
    this.connect = connect
    this.onSession = onSession
    this.onReport = onReport
    this.verifyArtifacts = verifyArtifacts
    this.options = { dshBin, dshHome, cwd, provider, model, timeoutMs }
    this.clients = new Map()
  }

  async open(ticketId, sessionId) {
    const client = await this.connect({ ...this.options, sessionId })
    const list = this.clients.get(ticketId) ?? []
    list.push(client)
    this.clients.set(ticketId, list)
    this.onSession?.(ticketId, client.sessionId ?? sessionId)
    return client
  }

  async launch(assignment) {
    const ticketId = assignment.ticketId
    const plan = assignment.team ?? teamPlan({ risk: 'C' })
    if (plan.full && !assignment.artifactContract) throw new Error('full team requires an artifactContract before launch')
    let result
    let review = null
    if (plan.full) {
      const contract = assignment.artifactContract
      const paths = contract.paths ?? []
      if (!paths.length || !contract.verdictPath) throw new Error('full team needs artifactContract.paths and verdictPath')
      const lead = await this.open(ticketId, `lead-${ticketId}`)
      await lead.prompt(`You are the sublead for ${ticketId}. Work in text first; do not report ready yet.`)
      const workers = []
      for (let i = 1; i <= plan.workers; i++) {
        const worker = await this.open(ticketId, `worker-${ticketId}-${i}`)
        workers.push(worker)
      }
      const chunks = Array.from({ length: plan.workers }, () => [])
      paths.forEach((path, index) => chunks[index % plan.workers].push(path))
      const outputs = await Promise.all(workers.map((worker, index) => worker.prompt(`Worker ${index + 1}: create these files with the exact content OK, using tools: ${chunks[index].join(', ')}. Do not do anything else.`)))
      const tester = await this.open(ticketId, `tester-${ticketId}`)
      review = await tester.prompt(`Independently verify these files exist and contain OK, using tools: ${paths.join(', ')}.`)
      result = await lead.prompt(`Verify these files and write ${contract.verdictPath} as JSON {"ready":true,"reason":"..."} only if all contain OK, using tools: ${paths.join(', ')}.`)
      const checked = await this.verifyArtifacts({ paths, verdictPath: contract.verdictPath })
      if (!checked.ready) result = { ...result, error: `artifact verification failed: ${checked.reason}` }
    } else {
      const owner = await this.open(ticketId, `worker-${ticketId}`)
      result = await owner.prompt(renderAssignment(assignment))
      const tester = await this.open(ticketId, `tester-${ticketId}`)
      review = await tester.prompt(`Independently review this result for ${ticketId}: ${result.text}`)
    }
    const report = result.error
      ? { state: 'failed', summary: result.error }
      : { state: 'ready', summary: result.text || 'team finished' }
    await this.onReport?.(ticketId, report)
    return { ...result, review }
  }

  async deliver(ticketId, input) {
    const list = this.clients.get(ticketId) ?? []
    if (!list.length) throw new Error(`no team session for ${ticketId}`)
    return list[0].prompt(String(input?.text ?? input))
  }

  async stop(ticketId) {
    for (const client of this.clients.get(ticketId) ?? []) await client.close()
    this.clients.delete(ticketId)
  }
}
