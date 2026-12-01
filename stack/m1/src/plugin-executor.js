import { ExecutorPort } from './executor.js'

/** F1: M1 talks to the m2-executor bundle over its /m2/launch route. */
export class PluginExecutor extends ExecutorPort {
  constructor({ url, token = '', m1Url = '', fetchImpl = fetch, onSession = null } = {}) {
    super()
    this.url = url
    this.token = token
    this.m1Url = m1Url
    this.fetchImpl = fetchImpl
    this.onSession = onSession
  }

  async launch(assignment) {
    const callbackUrl = this.m1Url
      ? `${this.m1Url.replace(/\/$/, '')}/api/tickets/${encodeURIComponent(assignment.ticketId)}/report`
      : undefined
    const response = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      body: JSON.stringify({
        ticketId: assignment.ticketId,
        cwd: assignment.directory || undefined,
        prompt: assignment.prompt ?? '',
        allowedTools: assignment.allowedTools ?? [],
        callbackUrl,
        assignment,
      }),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(`m2 launch failed: ${body.error ?? response.status}`)
    await this.onSession?.(assignment.ticketId, body.sessionId)
    return { sessionId: body.sessionId, queued: true }
  }

  async stop(_ticketId) {}
  async deliver(_ticketId, _input) { return { queued: true } }
}
