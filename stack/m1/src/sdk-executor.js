import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ExecutorPort } from './executor.js'
import { renderAssignment } from './dsh-headless-executor.js'

const BUNDLED_BIN = fileURLToPath(new URL('../.dsh-cli/node_modules/@deepseek-ai/dsh/lib/bin.js', import.meta.url))

/** Same rule as the headless executor: local checkout first, then `dsh` on PATH. */
const DEFAULT_BIN = existsSync(BUNDLED_BIN) ? BUNDLED_BIN : (process.env.DSH_BIN || null)

/** One long-lived `dsh --profile sdk` process per ticket session. */
export class SdkConnection {
  constructor({ dshBin = DEFAULT_BIN, dshHome, cwd, provider = 'deepseek-official', model = 'deepseek-chat', sessionId, timeoutMs = 120000, env = process.env } = {}) {
    this.dshBin = dshBin
    this.dshHome = dshHome
    this.cwd = cwd
    this.provider = provider
    this.model = model
    this.sessionId = sessionId
    this.timeoutMs = timeoutMs
    this.env = env
    this.pending = new Map()
    this.nextId = 1
    this.events = []
    this.stderr = ''
  }

  async open() {
    const command = this.dshBin ? process.execPath : 'dsh'
    const cliArgs = this.dshBin ? [this.dshBin, '--profile', 'sdk'] : ['--profile', 'sdk']
    this.child = spawn(command, cliArgs, {
      cwd: this.cwd,
      env: { ...this.env, ...(this.dshHome ? { DSH_HOME: this.dshHome } : {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: !this.dshBin,
    })
    this.child.stderr.on('data', (chunk) => { this.stderr += chunk })
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (!line.trim()) return
      let message
      try { message = JSON.parse(line) } catch { return }
      if (message.id !== undefined) {
        const waiter = this.pending.get(message.id)
        if (!waiter) return
        this.pending.delete(message.id)
        if (message.error) waiter.reject(new Error(message.error.message ?? JSON.stringify(message.error)))
        else waiter.resolve(message.result)
        return
      }
      if (message.method === 'session.event' || message.method === 'session.status') this.events.push(message.params)
    })
    const init = await this.request('initialize', { cwd: this.cwd, provider: this.provider, model: this.model })
    try { await this.request('session/resume', { sessionId: this.sessionId }) } catch { /* new session: prompt creates it */ }
    return init
  }

  request(method, params) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`sdk ${method} timed out after ${this.timeoutMs}ms`))
      }, this.timeoutMs)
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v) }, reject: (e) => { clearTimeout(timer); reject(e) } })
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  async prompt(text) {
    const from = this.events.length
    await this.request('session/prompt', { sessionId: this.sessionId, contentBlocks: [{ type: 'text', text: String(text) }] })
    await this.request('session/wait', { sessionId: this.sessionId })
    const events = this.events.slice(from)
    const turnEnd = events.filter((item) => item.event?.type === 'turn/end').at(-1) ?? null
    const reason = turnEnd?.event?.data?.reason?.kind ?? 'completed'
    return { sessionId: this.sessionId, text: lastText(events), turnEnd, usage: usageFromEvents(events), error: reason === 'completed' ? '' : `sdk turn ${reason}`, events: events.length }
  }

  async close() {
    try { await this.request('shutdown', undefined) } catch {}
    try { this.child.stdin.end() } catch {}
  }
}

function usageFromEvents(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const data = events[i]?.event?.data
    const usage = data?.usage ?? events[i]?.usage
    if (!usage) continue
    return {
      input: Number(usage.inputTokens ?? usage.input ?? 0),
      output: Number(usage.outputTokens ?? usage.output ?? 0),
      cacheRead: Number(usage.cacheReadTokens ?? usage.cacheRead ?? 0),
      total: Number(usage.totalTokens ?? usage.total ?? 0),
    }
  }
  return null
}

function lastText(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const data = events[i]?.event?.data
    const content = data?.text ?? data?.content ?? data?.message?.content
    if (typeof content === 'string' && content) return content
    if (Array.isArray(content)) {
      const text = content.filter((block) => block?.type === 'text').map((block) => block.text).join('')
      if (text) return text
    }
  }
  return ''
}

export async function startSdkConnection(options) {
  const connection = new SdkConnection(options)
  await connection.open()
  return connection
}

export class DshSdkExecutor extends ExecutorPort {
  constructor({ connect = startSdkConnection, onSession = null, onReport = null, onBackground = null, onUsage = null, dshBin = DEFAULT_BIN, dshHome, cwd, provider, model, timeoutMs = 30 * 60 * 1000, backgroundAfterMs = 5000, env = process.env } = {}) {
    super()
    this.connect = connect
    this.onSession = onSession
    this.onReport = onReport
    this.onBackground = onBackground
    this.onUsage = onUsage
    this.backgroundAfterMs = backgroundAfterMs
    this.options = { dshBin, dshHome, cwd, provider, model, timeoutMs, env }
    this.clients = new Map()
    this.background = new Set()
  }

  async launch(assignment) {
    const ticketId = assignment.ticketId
    let client = this.clients.get(ticketId)
    if (!client) {
      const sessionId = `worker-${ticketId}`
      client = await this.connect({ ...this.options, env: { ...this.options.env, ...(assignment.env ?? {}) }, sessionId })
      this.clients.set(ticketId, client)
      this.onSession?.(ticketId, client.sessionId ?? sessionId)
    }
    const timer = setTimeout(() => {
      this.background.add(ticketId)
      this.onBackground?.(ticketId)
    }, this.backgroundAfterMs)
    let result
    try {
      result = await client.prompt(renderAssignment(assignment))
    } finally {
      clearTimeout(timer)
      this.background.delete(ticketId)
    }
    await this.onReport?.(ticketId, result.error
      ? { state: 'failed', summary: result.error }
      : { state: 'ready', summary: result.text || 'sdk session finished' })
    if (result.usage) await this.onUsage?.(ticketId, result.usage)
    return result
  }

  async deliver(ticketId, input) {
    const client = this.clients.get(ticketId)
    if (!client) throw new Error(`no sdk session for ${ticketId}`)
    return client.prompt(String(input?.text ?? input))
  }

  async stop(ticketId) {
    const client = this.clients.get(ticketId)
    if (!client) return
    await client.close()
    this.clients.delete(ticketId)
  }
}

