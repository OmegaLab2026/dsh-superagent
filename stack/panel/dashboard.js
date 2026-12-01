/**
 * Dashboard aggregate for the superagent panel and the DSH sidebar plugin.
 *
 * Everything here is derived from what the stack already records: the ticket
 * store (M1), the decision log (M1), the worker host (3519) and the worker
 * session files under ~/.dsh/sessions. Nothing is invented; the token figure is
 * an estimate and is labelled as such on the client.
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'

const SESSIONS_ROOT = join(homedir(), '.dsh', 'sessions')
const HOST_URL = process.env.M2_HOST_URL_PROBE ?? 'http://127.0.0.1:3519/m2/launch'

const WORKING = new Set(['working', 'working/queued'])
const WAITING = new Set(['person/review', 'person/failed', 'person/blocked', 'person/answer', 'person/delivery'])

export const TEMPLATES = [
  { id: 'research', label: '调研 / 报告', text: '/research 调查<主题>，给出结论、依据与可执行建议。' },
  { id: 'dev', label: '开发', text: '实现<功能>：说明入口、边界与验收标准。' },
  { id: 'bug', label: 'Bug 修复', text: '现象：<表现>\n复现：<步骤>\n期望：<正确行为>' },
  { id: 'review', label: '代码评审', text: '评审<范围>：列出问题、依据与修改建议，不要直接改。' },
  { id: 'refactor', label: '重构', text: '重构<模块>：行为不变，测试全绿，给出前后对比。' },
  { id: 'ops', label: '运维 / 排查', text: '现象：<故障>\n影响：<范围>\n期望：<恢复标准>' },
  { id: 'custom', label: '自由输入', text: '' },
]

const tokenCache = new Map()

const dayStart = (now = Date.now()) => {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function countText(text) {
  const value = String(text ?? '')
  let cjk = 0
  let other = 0
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (code >= 0x3000) cjk += 1
    else other += 1
  }
  return { cjk, other }
}

function framesOf(buffer) {
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
  const starts = []
  let index = 0
  while ((index = buffer.indexOf(magic, index)) !== -1) {
    starts.push(index)
    index += 4
  }
  const out = []
  starts.forEach((start, position) => {
    const end = position + 1 < starts.length ? starts[position + 1] : buffer.length
    try { out.push(zstdDecompressSync(buffer.subarray(start, end)).toString('utf8')) } catch { /* truncated tail frame */ }
  })
  return out.join('\n')
}

async function findSessionFile(ticketId) {
  let workspaces
  try { workspaces = await readdir(SESSIONS_ROOT, { withFileTypes: true }) } catch { return null }
  const wanted = 'worker-' + ticketId
  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue
    const candidate = join(SESSIONS_ROOT, workspace.name, wanted, 'session.v4.jsonl.zstd')
    try {
      const info = await stat(candidate)
      if (info.isFile()) return { path: candidate, mtime: info.mtimeMs }
    } catch { /* keep looking */ }
  }
  return null
}

/** Estimate one worker run: characters in, messages, tool calls. Never throws. */
async function probeSession(ticketId) {
  const found = await findSessionFile(ticketId)
  if (!found) return null
  const cached = tokenCache.get(ticketId)
  if (cached && cached.mtime === found.mtime) return cached.value
  let raw
  try { raw = framesOf(await readFile(found.path)) } catch { return null }
  let cjk = 0
  let other = 0
  let messages = 0
  let tools = 0
  let steps = 0
  let firstAt = 0
  let lastAt = 0
  for (const line of raw.split('\n')) {
    if (!line) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (typeof event.time === 'number') {
      if (!firstAt || event.time < firstAt) firstAt = event.time
      if (event.time > lastAt) lastAt = event.time
    }
    if (event.type === 'tool/call') tools += 1
    if (event.type === 'step/start') steps += 1
    if (event.type !== 'user/message' && event.type !== 'assistant/message') continue
    messages += 1
    for (const block of event.data?.content ?? event.data?.message?.content ?? []) {
      const text = typeof block?.text === 'string' ? block.text : typeof block?.arguments === 'string' ? block.arguments : ''
      const counted = countText(text)
      cjk += counted.cjk
      other += counted.other
    }
  }
  const tokens = Math.round(cjk + other / 4)
  const value = { tokens, messages, tools, steps, chars: cjk + other, firstAt, lastAt, durationMs: firstAt && lastAt > firstAt ? lastAt - firstAt : 0 }
  tokenCache.set(ticketId, { mtime: found.mtime, value })
  return value
}

async function probeHost() {
  try {
    const response = await fetch(HOST_URL, { method: 'GET', signal: AbortSignal.timeout(1500) })
    return { online: response.status === 405 || response.ok, status: response.status }
  } catch {
    return { online: false, status: 0 }
  }
}

async function fetchDecisions(apiBase) {
  if (!apiBase) return []
  try {
    const response = await fetch(`${apiBase}/api/decisions`, { signal: AbortSignal.timeout(2000) })
    const data = await response.json()
    return data.decisions ?? []
  } catch { return [] }
}

function elapsedOf(ticket, now) {
  const assignment = ticket.assignments?.at(-1)
  if (!assignment) return 0
  const start = Date.parse(assignment.createdAt ?? ticket.createdAt)
  if (!Number.isFinite(start)) return 0
  const endRaw = assignment.report?.at ?? ticket.ended?.at
  const end = endRaw ? Date.parse(endRaw) : now
  if (!Number.isFinite(end) || end < start) return 0
  return end - start
}

const median = (values) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

/** Build the same shape the dashboard (and the plugin) renders. */
export async function buildDashboard({ apiBase = '', allTickets, queue = [] } = {}) {
  const now = Date.now()
  const tickets = typeof allTickets === 'function' ? await allTickets() : (allTickets ?? [])
  const queueList = typeof queue === 'function' ? await queue() : (queue ?? [])
  const decisions = await fetchDecisions(apiBase)
  const host = await probeHost()

  const open = tickets.filter((ticket) => !ticket.ended)
  const wip = open.filter((ticket) => WORKING.has(ticket.stage))
  const needHuman = open.filter((ticket) => WAITING.has(ticket.stage))
  const finished = tickets.filter((ticket) => ticket.ended?.outcome === 'completed')
  const stopped = tickets.filter((ticket) => ticket.ended?.outcome === 'stopped')
  const today = tickets.filter((ticket) => Date.parse(ticket.createdAt) >= dayStart(now))

  const sessions = new Map()
  for (const ticket of tickets.slice(0, 60)) sessions.set(ticket.id, await probeSession(ticket.id))

  const tokens = [...sessions.values()].filter(Boolean).reduce((sum, item) => sum + item.tokens, 0)
  const requests = [...sessions.values()].filter(Boolean).reduce((sum, item) => sum + item.messages, 0)
  const tools = [...sessions.values()].filter(Boolean).reduce((sum, item) => sum + item.tools, 0)

  const tiers = { A: 0, B: 0, C: 0, D: 0 }
  for (const ticket of tickets) {
    const tier = ticket.review?.tier
    if (tier && tiers[tier] !== undefined) tiers[tier] += 1
  }
  const teamModes = { executor: 0, lite: 0, full: 0, off: 0 }
  for (const ticket of tickets) {
    const mode = ticket.team?.mode && ticket.team.mode !== 'off' ? ticket.team.mode : 'executor'
    if (teamModes[mode] !== undefined) teamModes[mode] += 1
  }
  const decisionsToday = decisions.filter((item) => Date.parse(item.at) >= dayStart(now))
  const acceptedToday = decisionsToday.filter((item) => item.outcome === 'accept').length
  const ignoredToday = decisionsToday.filter((item) => item.outcome === 'ignore').length
  const sessionValues = [...sessions.values()].filter(Boolean)
  const durations = sessionValues.map((item) => item.durationMs).filter((value) => value > 0)
  const elapsedNow = wip.reduce((sum, ticket) => sum + elapsedOf(ticket, now), 0)

  const recent = [...tickets]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, 8)
    .map((ticket) => {
      const session = sessions.get(ticket.id)
      return {
        id: ticket.id,
        title: ticket.title,
        stage: ticket.stage,
        ended: ticket.ended?.outcome ?? null,
        decision: ticket.review?.decision ?? null,
        tier: ticket.review?.tier ?? null,
        createdAt: ticket.createdAt,
        elapsedMs: elapsedOf(ticket, now),
        tokens: session?.tokens ?? 0,
        tools: session?.tools ?? 0,
        change: ticket.change?.summary ?? '',
        artifacts: ticket.change?.artifacts ?? (ticket.change?.files?.length ?? 0),
      }
    })

  return {
    at: new Date(now).toISOString(),
    kpi: {
      total: tickets.length,
      open: open.length,
      wip: wip.length,
      needHuman: needHuman.length,
      finish: finished.length,
      stopped: stopped.length,
      today: today.length,
      autoAccept: finished.filter((ticket) => ticket.review?.decision === 'auto').length,
    },
    roles: {
      router: {
        decisions: decisions.length,
        decisionsToday: decisionsToday.length,
        accepted: acceptedToday,
        ignored: ignoredToday,
      },
      worker: {
        online: host.online,
        running: wip.length,
        queued: open.filter((ticket) => ticket.stage === 'working/queued').length,
      },
      team: { ...teamModes, tickets: tickets.length },
      tiers,
    },
    workspace: {
      wip: wip.map((ticket) => ({ id: ticket.id, title: ticket.title, stage: ticket.stage })),
      needHuman: needHuman.map((ticket) => ({ id: ticket.id, title: ticket.title, stage: ticket.stage, tier: ticket.review?.tier ?? null })),
      finish: finished.slice(0, 10).map((ticket) => ({ id: ticket.id, title: ticket.title, decision: ticket.review?.decision ?? null, at: ticket.ended?.at ?? null })),
    },
    consume: {
      timeTotalMs: durations.reduce((sum, value) => sum + value, 0),
      timeAvgMs: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : 0,
      timeMedianMs: median(durations),
      timeRunningMs: elapsedNow,
      tokens,
      tokensEstimate: true,
      tokensAvg: sessionValues.length ? Math.round(tokens / sessionValues.length) : 0,
      requests,
      tools,
      runs: sessionValues.length,
    },
    templates: TEMPLATES,
    recent,
    queue: queueList.map((ticket) => ({ id: ticket.id, title: ticket.title, stage: ticket.stage, tier: ticket.review?.tier ?? null })),
  }
}