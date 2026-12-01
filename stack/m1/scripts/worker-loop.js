import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createApp } from '../src/index.js'
import { DshHeadlessExecutor } from '../src/dsh-headless-executor.js'
import { PluginExecutor } from '../src/plugin-executor.js'
import { buildAssignment } from '../src/executor.js'
import { DEFAULT_POLICY, normalizePolicy } from '../src/auth.js'

const intervalMs = Number(process.env.M2_WORKER_INTERVAL_MS ?? 2000)
const dbPath = process.env.M2_DB ?? resolve('data/m1.sqlite')
const workRoot = process.env.M2_WORK ?? 'work'
const dshHome = process.env.M2_DSH_HOME ?? resolve('.', '.dsh-home')
const cwd = process.env.M2_CWD ?? process.cwd()
const policy = normalizePolicy({ ...DEFAULT_POLICY, mode: 'auto' })
const mode = process.env.M2_EXECUTOR ?? 'headless'
const m1Url = process.env.M1_URL ?? 'http://127.0.0.1:43140'
const hostTimeoutMs = Number(process.env.M2_HOST_TIMEOUT_MS ?? 35 * 60 * 1000)

let app
const executor = mode === 'host'
  ? new PluginExecutor({
      url: process.env.M2_HOST_URL,
      token: process.env.M2_HOST_TOKEN ?? '',
      m1Url,
    })
  : new DshHeadlessExecutor({
      dshHome,
      cwd,
      onReport: (ticketId, report) => {
        app?.engine.report(ticketId, {
          state: report.state,
          summary: report.summary,
          change: { kind: 'research', lines: 0 },
          evidence: [{ summary: report.summary }],
        })
      },
    })
app = createApp({ dbPath, policy, executor, sessionExists: () => true })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForHostReport(ticketId) {
  const terminal = new Set(['ready', 'failed', 'blocked', 'dropped'])
  const deadline = Date.now() + hostTimeoutMs
  while (Date.now() < deadline) {
    const current = app.store.tickets.get(ticketId)
    const report = current?.assignments?.at(-1)?.report
    if (report && terminal.has(report.state)) return report
    await sleep(1000)
  }
  throw new Error('host report timeout')
}

let stopping = false
const claimed = new Set()

async function tick() {
  const tickets = app.store.tickets.open()
  for (const ticket of tickets) {
    if (stopping) return
    if (claimed.has(ticket.id) || ticket.ended) continue
    const assignment = ticket.assignments?.at(-1)
    if (!assignment || assignment.state !== 'pending') continue
    claimed.add(ticket.id)
    try {
      const dir = resolve(workRoot, ticket.id)
      mkdirSync(dir, { recursive: true })
      ticket.execution = { ...(ticket.execution ?? {}), directory: dir }
      assignment.state = 'running'
      app.store.tickets.save(ticket)
      console.log(`[worker] launch ${ticket.id} via ${mode}`)
      if (mode === 'host') {
        await executor.launch(buildAssignment(ticket, assignment))
        const report = await waitForHostReport(ticket.id)
        console.log(`[worker] done ${ticket.id} ${report.state}`)
      } else {
        const result = await executor.launch(buildAssignment(ticket, assignment))
        console.log(`[worker] done ${ticket.id} ${result.error || 'ok'}`)
      }
    } catch (error) {
      app.engine.report(ticket.id, { state: 'failed', summary: String(error?.message ?? error), change: { kind: 'research', lines: 0 }, evidence: [] })
      console.error(`[worker] failed ${ticket.id}: ${error?.message ?? error}`)
    } finally {
      claimed.delete(ticket.id)
    }
  }
}

console.log(`[worker] db=${dbPath} dshHome=${dshHome} interval=${intervalMs}ms`)
while (!stopping) {
  await tick()
  await new Promise((resolve) => setTimeout(resolve, intervalMs))
}
