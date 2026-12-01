import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ExecutorPort } from './executor.js'

const BUNDLED_BIN = fileURLToPath(new URL('../.dsh-cli/node_modules/@deepseek-ai/dsh/lib/bin.js', import.meta.url))

/**
 * Where the CLI comes from: a checkout's own `.dsh-cli` if present (development),
 * otherwise `dsh` from PATH — DSH Desktop puts one there for every install.
 * `null` means "let cmd.exe resolve `dsh`", which also picks up `.cmd` shims.
 */
const DEFAULT_BIN = existsSync(BUNDLED_BIN) ? BUNDLED_BIN : (process.env.DSH_BIN || null)

/** M2-02: one real DSH Session per ticket via `dsh headless --json`. */
export class DshHeadlessExecutor extends ExecutorPort {
  constructor({ run = runHeadless, onSession = null, onReport = null, dshBin = DEFAULT_BIN, dshHome, cwd, env = process.env } = {}) {
    super()
    this.run = run
    this.onSession = onSession
    this.onReport = onReport
    this.dshBin = dshBin
    this.dshHome = dshHome
    this.cwd = cwd
    this.env = env
    this.sessions = new Map()
    this.stopped = []
  }

  async launch(assignment) {
    const result = await this.run({
      prompt: renderAssignment(assignment),
      sessionId: null,
      dshBin: this.dshBin,
      dshHome: this.dshHome,
      cwd: this.cwd,
      env: { ...this.env, ...(assignment.env ?? {}) },
    })
    if (result.sessionId) this.sessions.set(assignment.ticketId, result.sessionId)
    this.onSession?.(assignment.ticketId, result.sessionId)
    const report = result.error
      ? { state: 'failed', summary: result.error }
      : { state: 'ready', summary: String(result.text ?? '').slice(0, 500) || 'headless session finished' }
    await this.onReport?.(assignment.ticketId, report)
    return { ...result, sessionId: result.sessionId }
  }

  async deliver(ticketId, input) {
    const sessionId = this.sessions.get(ticketId)
    if (!sessionId) throw new Error(`no session for ${ticketId}`)
    const result = await this.run({
      prompt: String(input?.text ?? input),
      sessionId,
      dshBin: this.dshBin,
      dshHome: this.dshHome,
      cwd: this.cwd,
      env: this.env,
    })
    if (result.error) await this.onReport?.(ticketId, { state: 'failed', summary: result.error })
    return result
  }

  async stop(ticketId) {
    this.stopped.push(ticketId)
    this.sessions.delete(ticketId)
  }
}

export function renderAssignment(assignment) {
  if (assignment?.prompt) return String(assignment.prompt)
  return [
    `Ticket: ${assignment.ticketId}`,
    `Title: ${assignment.title}`,
    `Mode: ${assignment.mode}`,
    `Scope: ${assignment.scope}`,
    `Write scopes: ${(assignment.writeScopes ?? []).join(', ')}`,
    `Evidence: ${(assignment.evidence ?? []).join('; ')}`,
    `Question: ${assignment.question}`,
  ].join('\n')
}

/** Parse NDJSON from headless --json; first session id, last final text, first error. */
export function parseHeadless(lines) {
  let sessionId
  let text = ''
  let error = ''
  for (const line of String(lines).split(/\r?\n/)) {
    if (!line.trim()) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event.type === 'session' && event.sessionId) sessionId = event.sessionId
    if (event.type === 'final' && typeof event.text === 'string') text = event.text
    if (event.type === 'status' && event.reason?.error?.message) error = event.reason.error.message
  }
  return { sessionId, text, error }
}

export function runHeadless({ prompt, sessionId = null, dshBin = DEFAULT_BIN, dshHome, cwd, env = process.env }) {
  return new Promise((resolve) => {
    const base = cwd ?? process.cwd()
    const dir = mkdtempSync(join(base, '.dsh-headless-'))
    const promptFile = join(dir, 'prompt.txt')
    const outFile = join(dir, 'out.ndjson')
    const errFile = join(dir, 'err.txt')
    writeFileSync(promptFile, prompt, 'utf8')
    const args = ['headless', '--json']
    if (sessionId) args.push('--session-id', sessionId)
    args.push('-')
    const quote = (value) => `"${String(value).replace(/"/g, '\\"')}"`
    // A .js path runs under this Node; a bare name or a .cmd shim is invoked as-is.
    const cli = !dshBin ? 'dsh' : /\.(cmd|bat)$/i.test(dshBin) ? quote(dshBin) : `${quote(process.execPath)} ${quote(dshBin)}`
    const batchFile = join(dir, 'run.cmd')
    const batch = [
      '@echo off',
      ...(dshHome ? [`set "DSH_HOME=${dshHome}"`] : []),
      `${cli} ${args.map(quote).join(' ')} < ${quote(promptFile)} > ${quote(outFile)} 2> ${quote(errFile)}`,
    ].join('\r\n')
    writeFileSync(batchFile, batch, 'utf8')
    const child = spawn('cmd.exe', ['/d', '/c', batchFile], {
      cwd,
      env: { ...env, ...(dshHome ? { DSH_HOME: dshHome } : {}) },
      stdio: 'ignore',
      windowsHide: true,
    })
    const finish = (result) => {
      try { rmSync(dir, { recursive: true, force: true }) } catch {}
      resolve(result)
    }
    child.on('error', (error) => finish({ sessionId, text: '', error: String(error), code: -1 }))
    child.on('close', (code) => {
      let out = ''
      let err = ''
      try { out = readFileSync(outFile, 'utf8') } catch {}
      try { err = readFileSync(errFile, 'utf8') } catch {}
      const parsed = parseHeadless(out)
      finish({ ...parsed, error: parsed.error || (code ? (err.trim() || `headless exit ${code}`) : ''), code, raw: out, command: batchFile })
    })
  })
}
