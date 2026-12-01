import { createServer } from 'node:http'
import { readFile, readdir, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { extname, join, relative, resolve, sep } from 'node:path'
import { buildDashboard } from './dashboard.js'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
/** Artifact serving is sandboxed to the data root; the plugin points this at ~/.dsh/superagent. */
const WORKSPACE = resolve(process.env.M3_WORKSPACE ?? resolve(ROOT, '..', '..'))
const PORT = Number(process.env.M3_PORT ?? 43150)
const API = process.env.M3_API ?? ''
const decisions = []
const settingsHistory = [{ revision: 1, at: '2026-11-22T00:00:00Z', values: { wipLimit: 8, mode: 'observe', prepare: '', autoAccept: false } }]
const glossary = [
  { term: 'Ticket', zh: '工单', definition: '一张被授权的工作' },
  { term: 'Decision', zh: '决定', definition: 'accept / stop / ignore / unavailable' },
  { term: 'Mandate', zh: '授权', definition: 'Policy 版本、范围、强度、命中规则' },
  { term: 'WIP', zh: '在审上限', definition: 'ready 队列的软上限' },
  { term: 'escape rate', zh: '漏放率', definition: '自动/抽样通过后被发现问题的比例' },
]

const fixture = [
  { id: 'demo-A', title: '四问研究报告', threadKey: 'github:o/r#1', stage: 'person/review', createdAt: '2026-11-22T01:00:00Z', review: { tier: 'A', card: { summary: '报告 31KB，76/76 引用命中', change: { lines: 0, files: ['report.md'], modules: 1 }, why: ['引用可核对'], evidence: ['76/76 pass'], risk: '低', rollback: '删文件', question: 'approve?', defaultAction: 'approve' } } },
  { id: 'demo-B', title: '修复解析器边界', threadKey: 'github:o/r#2', stage: 'person/review', createdAt: '2026-11-22T02:00:00Z', review: { tier: 'B', card: { summary: '10 行改动，测试通过', change: { lines: 10, files: ['parse.js'], modules: 1 }, why: ['最小改动'], evidence: ['node --test 10 pass'], risk: '低', rollback: 'git revert', question: 'approve?', defaultAction: 'approve' } } },
  { id: 'demo-C', title: '对外 PR：竞品数据', threadKey: 'github:o/r#3', stage: 'person/review', createdAt: '2026-11-22T03:00:00Z', review: { tier: 'C', card: { summary: '对外发布 + 跨模块', change: { lines: 240, files: ['a.js', 'b.js'], modules: 2 }, why: ['需求要求'], evidence: ['本地测试'], risk: '高：对外可见', rollback: 'close PR', question: 'merge?', defaultAction: 'hold' } } },
]

function cardOf(ticket) {
  const card = ticket.review?.card
  if (card) return card
  return { summary: ticket.title, change: { lines: 0, files: [], modules: 1 }, why: [], evidence: [], risk: '', rollback: '', question: 'approve?', defaultAction: ticket.review?.tier === 'C' ? 'hold' : 'approve' }
}

async function queue() {
  if (API) {
    try {
      const response = await fetch(`${API}/api/review/queue`)
      const data = await response.json()
      return (data.tickets ?? []).map((ticket) => ({ ...ticket, card: cardOf(ticket) }))
    } catch { /* fall through to fixture */ }
  }
  return fixture.map((ticket) => ({ ...ticket, card: cardOf(ticket) })).sort((a, b) => {
    const order = { C: 0, B: 1, A: 2, D: 3 }
    return (order[a.review.tier] - order[b.review.tier]) || a.createdAt.localeCompare(b.createdAt)
  })
}

async function allTickets() {
  if (API) {
    try {
      const response = await fetch(`${API}/api/tickets?all=1`)
      const data = await response.json()
      return data.tickets ?? []
    } catch { /* fall through to fixture */ }
  }
  return fixture
}

function safeWorkspacePath(input) {
  const abs = resolve(WORKSPACE, String(input ?? ''))
  if (abs !== WORKSPACE && !abs.startsWith(WORKSPACE + sep)) throw new Error('path escapes workspace')
  return abs
}

async function listFiles(dir, root = dir, out = []) {
  if (out.length >= 100) return out
  let entries
  try { entries = await readdir(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (out.length >= 100) break
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '__pycache__' || entry.name === '.pytest_cache') continue
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) await listFiles(abs, root, out)
    else {
      const info = await stat(abs).catch(() => null)
      if (!info) continue
      out.push({ path: relative(WORKSPACE, abs).split(sep).join('/'), size: info.size, modified: info.mtime.toISOString() })
    }
  }
  return out
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  try {
    if (req.method === 'GET' && url.pathname === '/api/settings') {
      return json(res, 200, { settings: settingsHistory.at(-1), history: settingsHistory })
    }
    if (req.method === 'POST' && url.pathname === '/api/settings') {
      const body = await bodyJson(req)
      const current = settingsHistory.at(-1)
      const next = { revision: current.revision + 1, at: new Date().toISOString(), values: { ...current.values, ...(body.values ?? body) } }
      settingsHistory.push(next)
      return json(res, 200, { settings: next, history: settingsHistory })
    }
    if (req.method === 'POST' && url.pathname === '/api/settings/rollback') {
      const body = await bodyJson(req)
      const target = settingsHistory.find((item) => item.revision === Number(body.revision))
      if (!target) return json(res, 404, { code: 'not_found', reason: 'revision not found' })
      const next = { revision: settingsHistory.at(-1).revision + 1, at: new Date().toISOString(), values: { ...target.values }, restoredFrom: target.revision }
      settingsHistory.push(next)
      return json(res, 200, { settings: next, history: settingsHistory })
    }
    if (req.method === 'GET' && url.pathname === '/api/decisions') {
      return json(res, 200, { decisions })
    }
    if (req.method === 'GET' && url.pathname === '/api/glossary') {
      return json(res, 200, { glossary, languages: ['zh', 'en'] })
    }
    if (req.method === 'GET' && url.pathname === '/api/search') {
      const q = String(url.searchParams.get('q') ?? '').toLowerCase().trim()
      if (!q) return json(res, 200, { q, tickets: [], decisions: [], glossary: [], note: 'query required' })
      const tickets = fixture.filter((ticket) => `${ticket.id} ${ticket.title} ${ticket.threadKey ?? ""}`.toLowerCase().includes(q))
      const foundDecisions = decisions.filter((item) => `${item.ticketId} ${item.reason}`.toLowerCase().includes(q))
      const terms = glossary.filter((item) => `${item.term} ${item.zh} ${item.definition}`.toLowerCase().includes(q))
      return json(res, 200, { q, tickets, decisions: foundDecisions, glossary: terms, note: tickets.length + foundDecisions.length + terms.length ? '' : 'no match' })
    }
    if (req.method === 'GET' && url.pathname === '/api/overview') {
      const tickets = await queue()
      return json(res, 200, { tickets: tickets.length, ready: tickets.length, wip: { limit: 8, exceeded: tickets.length > 8 }, health: { panel: 'ready', api: API || 'fixture' } })
    }
    if (req.method === 'GET' && url.pathname === '/api/execution') {
      const tickets = await allTickets()
      return json(res, 200, { tickets: tickets.map((ticket) => ({ ...ticket, card: cardOf(ticket), sessionId: ticket.execution?.sessionId ?? '', slots: 1, lastToolCall: '—' })) })
    }
    if (req.method === 'GET' && url.pathname === '/api/tickets') {
      const tickets = await allTickets()
      return json(res, 200, { tickets: tickets.map((ticket) => ({ ...ticket, card: cardOf(ticket) })) })
    }
    if (req.method === 'GET' && url.pathname === '/api/dashboard') {
      try {
        const data = await buildDashboard({ apiBase: API, allTickets, queue })
        return json(res, 200, data)
      } catch (error) {
        return json(res, 500, { code: 'dashboard_failed', reason: String(error?.message ?? error) })
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { panel: 'ready', api: API || 'fixture' })
    if (req.method === 'GET' && url.pathname === '/api/queue') {
      const tickets = await queue()
      return json(res, 200, { tickets, wip: { limit: 8, ready: tickets.length, exceeded: tickets.length > 8 } })
    }
    const artifactMatch = url.pathname.match(/^\/api\/tickets\/([^/]+)\/artifacts$/)
    if (req.method === 'GET' && artifactMatch) {
      const id = decodeURIComponent(artifactMatch[1])
      let ticket = (await queue()).find((item) => item.id === id)
      if (!ticket && API) {
        try {
          const all = await (await fetch(`${API}/api/tickets`)).json()
          ticket = (all.tickets ?? []).find((item) => item.id === id)
        } catch { /* ignore */ }
      }
      if (!ticket) return json(res, 404, { code: 'not_found' })
      const raw = ticket.execution?.directory ?? ticket.mandate?.scope ?? null
      const directories = String(raw ?? '').split(',').map((item) => item.trim()).filter(Boolean)
      let files = []
      for (const directory of directories) {
        try {
          const found = await listFiles(safeWorkspacePath(directory))
          files.push(...found)
        } catch { /* skip missing dir */ }
      }
      files = [...new Map(files.map((file) => [file.path, file])).values()]
      if (!files.length) {
        for (const file of ticket.review?.card?.change?.files ?? []) {
          try {
            const abs = safeWorkspacePath(file)
            const info = await stat(abs)
            if (info.isFile()) files.push({ path: relative(WORKSPACE, abs).split(sep).join('/'), size: info.size, modified: info.mtime.toISOString() })
          } catch { /* skip missing */ }
        }
      }
      return json(res, 200, { ticketId: id, directory: raw, directories, files })
    }
    if (req.method === 'GET' && url.pathname === '/api/artifacts/file') {
      const rel = url.searchParams.get('path')
      let abs
      try { abs = safeWorkspacePath(rel) } catch { return json(res, 400, { code: 'bad_path' }) }
      const info = await stat(abs).catch(() => null)
      if (!info?.isFile()) return json(res, 404, { code: 'not_found' })
      const data = await readFile(abs)
      const ext = extname(abs).toLowerCase()
      const type = ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? `image/${ext === '.jpg' ? 'jpeg' : ext.slice(1)}`
        : ext === '.pdf' ? 'application/pdf'
          : 'text/plain; charset=utf-8'
      res.writeHead(200, { 'content-type': type, 'content-length': data.length })
      return res.end(data)
    }
    if (req.method === 'POST' && url.pathname === '/api/task') {
      const body = await bodyJson(req)
      const text = String(body.text ?? '').trim()
      if (!text) return json(res, 400, { code: 'bad_request', reason: 'text is required' })
      const event = {
        ...(body.event ?? {}),
        id: body.event?.id || `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        source: 'local',
        actor: 'me',
        text,
        title: String(text).split('\n')[0],
        threadKey: body.event?.threadKey || `local-${Date.now().toString(36)}`,
        addressed: true,
        human: true,
        at: new Date().toISOString(),
        meta: { ...(body.event?.meta ?? {}), template: body.template ?? 'custom' },
      }
      if (API) {
        const response = await fetch(`${API}/api/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event) })
        return json(res, response.status, { mode: 'api', event, result: await response.json().catch(() => ({})) })
      }
      return json(res, 200, { mode: 'fixture', event, result: { decision: 'would_accept', reason: 'fixture_observe' } })
    }
    const answerMatch = url.pathname.match(/^\/api\/tickets\/([^/]+)\/answers$/)
    if (req.method === 'GET' && answerMatch) {
      const id = decodeURIComponent(answerMatch[1])
      const tickets = await queue()
      const ticket = tickets.find((item) => item.id === id)
      if (!ticket) return json(res, 404, { code: 'not_found' })
      const history = decisions.filter((item) => item.ticketId === id)
      return json(res, 200, {
        ticketId: id,
        needsPerson: String(ticket.stage ?? '').startsWith('person/'),
        health: ticket.review?.tier === 'C' ? 'hold' : 'ok',
        history,
      })
    }
    if (req.method === 'POST' && url.pathname === '/api/decision') {
      const body = await bodyJson(req)
      if (API) {
        const response = await fetch(`${API}/api/tickets/${encodeURIComponent(body.ticketId)}/decision`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: body.action, reason: body.reason ?? '' }) })
        return json(res, response.status, await response.json())
      }
      if (!['approve', 'reject', 'stop', 'retry', 'reevaluate', 'setup'].includes(body.action)) return json(res, 400, { code: 'bad_action' })
      decisions.push({ ticketId: body.ticketId, action: body.action, reason: body.reason ?? '', policyVersion: 'p-demo', at: new Date().toISOString() })
      return json(res, 200, { ok: true, decisions: decisions.filter((item) => item.ticketId === body.ticketId) })
    }
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    if (['index.html', 'app.js', 'styles.css'].includes(file)) {
      const text = await readFile(join(ROOT, file), 'utf8')
      res.writeHead(200, { 'content-type': file.endsWith('.html') ? 'text/html; charset=utf-8' : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8' })
      return res.end(text)
    }
    return json(res, 404, { code: 'not_found' })
  } catch (error) {
    return json(res, 400, { code: 'bad_request', reason: String(error?.message ?? error) })
  }
})

function json(res, status, body) { const text = JSON.stringify(body); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(text) }
async function bodyJson(req) { const chunks = []; for await (const chunk of req) chunks.push(chunk); return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {} }

if (process.argv[1] === fileURLToPath(import.meta.url)) server.listen(PORT, '127.0.0.1', () => console.log(`M3 panel http://127.0.0.1:${PORT}`))
export { server, fixture }
