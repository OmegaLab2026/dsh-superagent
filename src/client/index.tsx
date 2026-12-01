/**
 * @omegalab/dsh-superagent — browser half.
 *
 * One page in DSH's right sidebar plus a full-width main page and (when the host
 * has it) a dsh-better-sidebar tab. All three render the same dashboard:
 *
 *   Input        composer + recommended templates
 *   Role state   Router / Worker / Team(agent orchestration)
 *   Working      WIP / Need human / Finished
 *   Consume      time and token spend
 *
 * Data comes from GET /superagent/api/dashboard (same-origin proxy to the
 * superagent panel). Only `react` is requested from the host module table.
 */
import * as React from 'react'

const TAB_ID = '@omegalab/dsh-superagent/main'
const TAB_KIND = 'superagent'
const TAB_TITLE = 'DSH-SuperAgent'
const PANEL_ID = 'superagent'
const API_BASE = '/superagent/api'
const POLL_MS = 5000

const FALLBACK_TEMPLATES = [
  { id: 'research', label: '调研 / 报告', text: '/research 调查<主题>，给出结论、依据与可执行建议。' },
  { id: 'dev', label: '开发', text: '实现<功能>：说明入口、边界与验收标准。' },
  { id: 'bug', label: 'Bug 修复', text: '现象：<表现>\n复现：<步骤>\n期望：<正确行为>' },
  { id: 'review', label: '代码评审', text: '评审<范围>：列出问题、依据与修改建议，不要直接改。' },
  { id: 'ops', label: '运维 / 排查', text: '现象：<故障>\n影响：<范围>\n期望：<恢复标准>' },
  { id: 'custom', label: '自由输入', text: '' },
]

interface Template {
  id: string
  label: string
  text: string
}

interface Row {
  id: string
  title?: string
  stage?: string
  ended?: string | null
  decision?: string | null
  tier?: string | null
  createdAt?: string
  elapsedMs?: number
  tokens?: number
  tools?: number
  change?: string
  artifacts?: number
}

interface DashboardData {
  at?: string
  kpi?: { total?: number; open?: number; wip?: number; needHuman?: number; finish?: number; stopped?: number; today?: number; autoAccept?: number }
  roles?: {
    router?: { decisions?: number; decisionsToday?: number; accepted?: number; ignored?: number }
    worker?: { online?: boolean; running?: number; queued?: number }
    team?: { executor?: number; lite?: number; full?: number; off?: number; tickets?: number }
    tiers?: Record<string, number>
  }
  workspace?: {
    wip?: Array<{ id: string; title?: string; stage?: string }>
    needHuman?: Array<{ id: string; title?: string; stage?: string; tier?: string | null }>
    finish?: Array<{ id: string; title?: string; decision?: string | null; at?: string | null }>
  }
  consume?: {
    timeTotalMs?: number
    timeAvgMs?: number
    timeMedianMs?: number
    timeRunningMs?: number
    tokens?: number
    tokensEstimate?: boolean
    tokensAvg?: number
    requests?: number
    tools?: number
    runs?: number
  }
  templates?: Template[]
  recent?: Row[]
}

interface Ticket extends Row {
  body?: string
  review?: { tier?: string | null; decision?: string | null; reason?: string | null }
  change?: any
  evidence?: Array<{ summary?: string }>
  assignments?: Array<{ state?: string; report?: { state?: string; summary?: string } }>
  execution?: { directory?: string | null }
  mandate?: { scope?: string }
}

interface Artifact {
  path: string
  size?: number
}

let pluginCtx: any = null

/* ------------------------------------------------------------------ *
 * Diagnostics + API
 * ------------------------------------------------------------------ */

function mark(name: string): void {
  try {
    const scope: any = typeof window !== 'undefined' ? window : null
    if (!scope) return
    const diag = scope.__SA_DIAG__ ?? { steps: [] as string[] }
    diag.steps = [...(diag.steps ?? []), name]
    scope.__SA_DIAG__ = diag
  } catch { /* diagnostics must never break the plugin */ }
}

function reportClientLoaded(): void {
  try {
    void fetch(API_BASE + '/_client-loaded', { method: 'POST', credentials: 'same-origin' }).catch(() => {})
  } catch { /* older host */ }
}

/**
 * The host mounts plugin content inside panes that clip (overflow: hidden) and
 * whose height chain is not always resolvable in CSS. When that happens
 * `height: 100%` computes to auto and the tail of the dashboard is unreachable.
 * Measure the nearest clipping ancestor and cap our own height, so the built-in
 * `overflow-y: auto` always has something to scroll.
 */
function useFitScroll(ref: any): void {
  React.useEffect(() => {
    const el = ref?.current
    if (!el) return
    const fit = () => {
      let node = el.parentElement
      let clip: any = null
      for (let depth = 0; node && depth < 8; depth += 1) {
        const style = getComputedStyle(node)
        if (style.overflowY !== 'visible' && node.clientHeight >= 160) { clip = node; break }
        node = node.parentElement
      }
      if (!clip) { el.style.maxHeight = ''; return }
      el.style.maxHeight = clip.clientHeight > 0 ? clip.clientHeight + 'px' : ''
    }
    fit()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null
    try { observer?.observe(document.body) } catch { /* detached */ }
    window.addEventListener('resize', fit)
    const timer = setTimeout(fit, 300)
    return () => {
      clearTimeout(timer)
      observer?.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [ref])
}
async function request(method: string, path: string, payload?: any): Promise<any> {
  const init: any = { method, credentials: 'same-origin' }
  if (payload !== undefined) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(payload)
  }
  let response: Response
  try {
    response = await fetch(API_BASE + path, init)
  } catch (error: any) {
    throw new Error('连不上 superagent 面板：' + String(error?.message ?? error))
  }
  let json: any = null
  try { json = await response.json() } catch { json = null }
  if (!response.ok) {
    const error: any = new Error(String(json?.error?.message ?? json?.reason ?? json?.code ?? ('HTTP ' + response.status)))
    error.hint = json?.error?.hint
    throw error
  }
  return json
}

const loadDashboard = () => request('GET', '/dashboard')
const loadTicket = (id: string) => request('GET', '/tickets/' + encodeURIComponent(id))
const loadArtifacts = (id: string) => request('GET', '/tickets/' + encodeURIComponent(id) + '/artifacts')
const submitTask = (text: string) => request('POST', '/task', { text, template: 'custom' })
const decide = (ticketId: string, action: string, reason?: string) => request('POST', '/decision', { ticketId, action, reason })

/* ------------------------------------------------------------------ *
 * Formatting
 * ------------------------------------------------------------------ */

function shortTime(ms?: number): string {
  const value = Number(ms ?? 0)
  if (!Number.isFinite(value) || value <= 0) return '—'
  if (value < 1000) return '<1s'
  const seconds = Math.round(value / 1000)
  if (seconds < 60) return seconds + 's'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return minutes + 'm' + (seconds % 60 ? String(seconds % 60).padStart(2, '0') + 's' : '')
  const hours = Math.floor(minutes / 60)
  return hours + 'h' + String(minutes % 60).padStart(2, '0') + 'm'
}

function shortTokens(value?: number): string {
  const number = Number(value ?? 0)
  if (!number) return '0'
  if (number >= 1000000) return (number / 1000000).toFixed(2) + 'M'
  if (number >= 1000) return (number / 1000).toFixed(1) + 'k'
  return String(number)
}

const STAGE_LABEL: Record<string, string> = {
  'working': '施工中',
  'working/queued': '排队',
  'person/review': '待验收',
  'person/failed': '失败',
  'person/blocked': '阻塞',
  'ended': '已结束',
}

function stageText(row: Row): string {
  if (row.ended === 'completed') return row.decision === 'auto' ? '自动通过' : '人工通过'
  if (row.ended === 'stopped') return '作废'
  return STAGE_LABEL[String(row.stage ?? '')] ?? (row.stage || '—')
}

function tierClass(tier?: string | null): string {
  const value = String(tier ?? '').toUpperCase()
  return value && value !== '—' ? value : 'none'
}

/* ------------------------------------------------------------------ *
 * Styles
 * ------------------------------------------------------------------ */

const CSS_TEXT = `
.sa-root { font-size: 12.5px; line-height: 1.5; padding: 10px 12px 40px; color: var(--dsh-fg, inherit); flex: 1 1 auto; height: 100%; min-height: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; }
.sa-root * { box-sizing: border-box; }
.sa-top { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; }
.sa-brand { font-weight: 700; font-size: 14px; letter-spacing: .01em; flex: 1; }
.sa-dot { width: 7px; height: 7px; border-radius: 50%; background: #9aa4b2; flex: none; }
.sa-dot.ok { background: #22c55e; box-shadow: 0 0 0 3px rgba(34,197,94,.15); }
.sa-dot.bad { background: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,.15); }
.sa-muted { color: #8b93a1; font-size: 11px; }
.sa-btn { border: 1px solid rgba(127,127,127,.3); background: transparent; color: inherit; border-radius: 8px; padding: 4px 9px; cursor: pointer; font-size: 11.5px; }
.sa-btn:hover { border-color: rgba(127,127,127,.65); }
.sa-btn:disabled { opacity: .5; cursor: not-allowed; }
.sa-btn.primary { border-color: #2f6f4f; background: #17301f; color: #b7f0cf; }
.sa-btn.danger { border-color: #7f1d1d; background: #2a1215; color: #fca5a5; }
.sa-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: 8px; }
.sa-card { border: 1px solid rgba(127,127,127,.18); background: rgba(127,127,127,.06); border-radius: 12px; padding: 10px 11px; }
.sa-kpi .sa-label { font-size: 10px; letter-spacing: .04em; color: #8b93a1; }
.sa-kpi .sa-value { font-size: 20px; font-weight: 700; line-height: 1.2; margin-top: 2px; }
.sa-kpi .sa-sub { font-size: 10.5px; color: #8b93a1; margin-top: 2px; }
.sa-kpi.warn .sa-value { color: #f59e0b; }
.sa-kpi.good .sa-value { color: #34d399; }
.sa-kpi.bad .sa-value { color: #f87171; }
.sa-section { margin: 14px 0 6px; display: flex; align-items: baseline; gap: 8px; }
.sa-section h3 { margin: 0; font-size: 12px; font-weight: 650; letter-spacing: .02em; }
.sa-section .sa-muted { margin-left: auto; }
.sa-templates { display: flex; flex-wrap: wrap; gap: 5px; margin: 0 0 6px; }
.sa-chip { border: 1px solid rgba(127,127,127,.25); border-radius: 999px; padding: 2px 9px; font-size: 11px; cursor: pointer; background: transparent; color: inherit; }
.sa-chip:hover { border-color: rgba(127,127,127,.6); background: rgba(127,127,127,.08); }
.sa-textarea { width: 100%; min-height: 62px; resize: vertical; padding: 8px 9px; border-radius: 9px; border: 1px solid rgba(127,127,127,.25); background: rgba(127,127,127,.05); color: inherit; font: 12px/1.55 ui-monospace, Consolas, monospace; }
.sa-row { display: flex; align-items: center; gap: 8px; }
.sa-roles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.sa-role { display: flex; flex-direction: column; gap: 2px; padding: 9px 10px; border-radius: 10px; border: 1px solid rgba(127,127,127,.18); background: rgba(127,127,127,.05); }
.sa-role-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.sa-role b { font-size: 11.5px; font-weight: 650; }
.sa-role .sa-meta { font-size: 10.5px; color: #8b93a1; }
.sa-role-main { font-size: 19px; font-weight: 700; line-height: 1.2; margin-top: 1px; }
.sa-role-main small { font-size: 10px; font-weight: 500; color: #8b93a1; margin-left: 3px; }
.sa-role-foot { font-size: 10.5px; color: #8b93a1; }
.sa-role .sa-state { font-size: 11px; }
.sa-stack { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; align-items: start; }
.sa-col { max-height: 240px; overflow: auto; }
.sa-col h4 { margin: 0 0 4px; font-size: 11px; font-weight: 650; color: #8b93a1; letter-spacing: .02em; display: flex; gap: 6px; align-items: center; }
.sa-col h4 .sa-count { font-size: 12px; color: inherit; }
.sa-item { display: grid; grid-template-columns: 18px 1fr; gap: 6px; width: 100%; text-align: left; padding: 5px 6px; border-radius: 7px; border: 1px solid transparent; background: transparent; color: inherit; cursor: pointer; }
.sa-item:hover { background: rgba(127,127,127,.08); border-color: rgba(127,127,127,.2); }
.sa-tier { font-size: 10px; font-weight: 700; text-align: center; border-radius: 4px; }
.sa-tier.A { color: #34d399; } .sa-tier.B { color: #60a5fa; } .sa-tier.C { color: #f87171; } .sa-tier.D { color: #ef4444; } .sa-tier.none { color: #8b93a1; }
.sa-t { overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.sa-meta { color: #8b93a1; font-size: 10.5px; }
.sa-stat { display: flex; align-items: baseline; gap: 6px; }
.sa-stat .sa-big { font-size: 17px; font-weight: 700; }
.sa-spark { display: flex; align-items: flex-end; gap: 2px; height: 26px; margin-top: 6px; }
.sa-spark i { display: block; width: 6px; border-radius: 2px 2px 0 0; background: rgba(127,127,127,.45); }
.sa-spark i.hot { background: #60a5fa; }
.sa-table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
.sa-table th { text-align: left; font-weight: 600; color: #8b93a1; font-size: 10px; letter-spacing: .05em; text-transform: uppercase; padding: 3px 4px; border-bottom: 1px solid rgba(127,127,127,.18); }
.sa-table td { padding: 4px; border-bottom: 1px solid rgba(127,127,127,.1); vertical-align: top; }
.sa-table tr.click { cursor: pointer; }
.sa-table tr.click:hover td { background: rgba(127,127,127,.07); }
.sa-detail pre { white-space: pre-wrap; word-break: break-word; margin: 4px 0 8px; padding: 7px; border-radius: 8px; background: rgba(127,127,127,.08); font: 11.5px/1.5 ui-monospace, Consolas, monospace; max-height: 200px; overflow: auto; }
.sa-kv { margin: 6px 0; }
.sa-notice { border-radius: 8px; padding: 6px 8px; margin: 6px 0; font-size: 11.5px; background: rgba(248,113,113,.12); color: #fca5a5; }
.sa-notice.ok { background: rgba(52,211,153,.12); color: #6ee7b7; }
.sa-files { list-style: none; margin: 2px 0 8px; padding: 0; font-size: 11.5px; }
.sa-files a { color: #60a5fa; text-decoration: none; word-break: break-all; }
.sa-files li { padding: 1px 0; }
.sa-actions { display: flex; gap: 6px; flex-wrap: wrap; margin: 10px 0 4px; }
.sa-empty { color: #8b93a1; font-size: 11px; padding: 3px 0; }
`

function installStyle(): void {
  if (typeof document === 'undefined') return
  if (document.querySelector('style[data-sa-style]')) return
  const style = document.createElement('style')
  style.setAttribute('data-sa-style', '1')
  style.textContent = CSS_TEXT
  document.head.appendChild(style)
}

/* ------------------------------------------------------------------ *
 * Small pieces
 * ------------------------------------------------------------------ */

function Kpi(props: { label: string; value: any; sub?: string; tone?: string }) {
  return React.createElement('div', { className: 'sa-card sa-kpi ' + (props.tone ?? '') },
    React.createElement('div', { className: 'sa-label' }, props.label),
    React.createElement('div', { className: 'sa-value' }, String(props.value ?? '—')),
    props.sub ? React.createElement('div', { className: 'sa-sub' }, props.sub) : null,
  )
}

function Spark(props: { values: number[] }) {
  const values = props.values.length ? props.values : [0]
  const max = Math.max(...values, 1)
  return React.createElement('div', { className: 'sa-spark' },
    values.map((value, index) => React.createElement('i', {
      key: index,
      className: index === values.length - 1 ? 'hot' : '',
      style: { height: Math.max(3, Math.round((value / max) * 26)) + 'px' },
    })),
  )
}

function TicketItem(props: { row: Row; onPick: (id: string) => void }) {
  const row = props.row
  return React.createElement('button', { className: 'sa-item', onClick: () => props.onPick(row.id) },
    React.createElement('span', { className: 'sa-tier ' + tierClass(row.tier) }, row.tier ?? '·'),
    React.createElement('span', null,
      React.createElement('span', { className: 'sa-t' }, row.title ?? row.id),
      React.createElement('span', { className: 'sa-meta' }, stageText(row) + ' · ' + shortTime(row.elapsedMs)),
    ),
  )
}

/* ------------------------------------------------------------------ *
 * Detail view
 * ------------------------------------------------------------------ */

function Detail(props: { id: string; onBack: () => void; onChanged: () => void }) {
  const rootRef = React.useRef(null)
  useFitScroll(rootRef)
  const [ticket, setTicket] = React.useState<Ticket | null>(null)
  const [artifacts, setArtifacts] = React.useState<Artifact[] | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState<{ ok: boolean; text: string } | null>(null)

  React.useEffect(() => {
    let alive = true
    loadTicket(props.id)
      .then((data: any) => { if (alive) setTicket(data?.ticket ?? null) })
      .catch((error: any) => { if (alive) setNotice({ ok: false, text: String(error?.message ?? error) }) })
    loadArtifacts(props.id)
      .then((data: any) => { if (alive) setArtifacts(data?.files ?? []) })
      .catch(() => { if (alive) setArtifacts([]) })
    return () => { alive = false }
  }, [props.id])

  const act = async (action: string) => {
    if (!ticket || busy) return
    let reason: string | undefined
    if (action === 'reject') {
      const answer = typeof window !== 'undefined' ? window.prompt('Reject 原因') : ''
      if (answer === null) return
      reason = answer ?? ''
    }
    if (action === 'stop' && typeof window !== 'undefined' && !window.confirm('作废这张票？')) return
    setBusy(true)
    try {
      await decide(ticket.id, action, reason)
      setNotice({ ok: true, text: action + ' 已提交' })
      props.onChanged()
      if (action === 'approve' || action === 'stop') props.onBack()
    } catch (error: any) {
      setNotice({ ok: false, text: String(error?.message ?? error) })
    } finally {
      setBusy(false)
    }
  }

  const report = ticket?.assignments?.at(-1)?.report
  const evidence = (ticket?.evidence ?? []).map((item) => item.summary).filter(Boolean)
  const change = ticket?.change ?? {}

  return React.createElement('div', { className: 'sa-root sa-detail', ref: rootRef },
    React.createElement('div', { className: 'sa-top' },
      React.createElement('button', { className: 'sa-btn', onClick: props.onBack }, '← 返回'),
      React.createElement('span', { className: 'sa-brand' }, ticket?.title ?? props.id),
    ),
    notice ? React.createElement('div', { className: 'sa-notice ' + (notice.ok ? 'ok' : '') }, notice.text) : null,
    ticket ? React.createElement('div', null,
      React.createElement('div', { className: 'sa-meta' }, ticket.id + ' · ' + tierClass(ticket.review?.tier) + ' 级 · ' + stageText(ticket as any)),
      ticket.body && ticket.body !== ticket.title ? React.createElement('pre', null, ticket.body) : null,
      report?.summary ? React.createElement('div', { className: 'sa-kv' }, React.createElement('b', null, '最新报告'), React.createElement('pre', null, report.summary)) : null,
      change.summary ? React.createElement('div', { className: 'sa-kv' }, React.createElement('b', null, '改动'), React.createElement('div', null, change.summary + (change.files?.length ? ' · ' + change.files.join(', ') : ''))) : null,
      evidence.length ? React.createElement('div', { className: 'sa-kv' }, React.createElement('b', null, '证据'), React.createElement('div', null, evidence.join('；'))) : null,
      React.createElement('div', { className: 'sa-kv' }, React.createElement('b', null, '产出文件'),
        artifacts === null ? React.createElement('div', { className: 'sa-empty' }, '读取中…')
          : artifacts.length === 0 ? React.createElement('div', { className: 'sa-empty' }, '无')
            : React.createElement('ul', { className: 'sa-files' }, artifacts.slice(0, 20).map((file) =>
              React.createElement('li', { key: file.path },
                React.createElement('a', { href: API_BASE + '/artifacts/file?path=' + encodeURIComponent(file.path), target: '_blank', rel: 'noreferrer' }, file.path),
                typeof file.size === 'number' ? React.createElement('span', { className: 'sa-meta' }, ' · ' + file.size + ' B') : null,
              ))),
      ),
      React.createElement('div', { className: 'sa-actions' },
        ticket.stage === 'person/review' ? React.createElement('button', { className: 'sa-btn primary', disabled: busy, onClick: () => act('approve') }, '通过') : null,
        ticket.stage === 'person/review' ? React.createElement('button', { className: 'sa-btn danger', disabled: busy, onClick: () => act('reject') }, '退回') : null,
        ticket.ended ? null : React.createElement('button', { className: 'sa-btn', disabled: busy, onClick: () => act('stop') }, '作废'),
        ticket.ended ? null : React.createElement('button', { className: 'sa-btn', disabled: busy, onClick: () => act('retry') }, '重试'),
      ),
    ) : React.createElement('div', { className: 'sa-empty' }, '读取中…'),
  )
}

/* ------------------------------------------------------------------ *
 * Dashboard
 * ------------------------------------------------------------------ */

function Dashboard(props?: any): any {
  const rootRef = React.useRef(null)
  useFitScroll(rootRef)
  const initial = props?.initialData ?? null
  const [data, setData] = React.useState<DashboardData | null>(initial)
  const [selected, setSelected] = React.useState<string | null>(null)
  const [text, setText] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState<{ ok: boolean; text: string } | null>(null)
  const [online, setOnline] = React.useState<boolean | null>(null)

  const refresh = React.useCallback(async () => {
    try {
      const next: any = await loadDashboard()
      setData(next)
      setOnline(true)
    } catch (error: any) {
      setOnline(false)
      setNotice({ ok: false, text: String(error?.message ?? error) + (error?.hint ? '；' + error.hint : '') })
    }
  }, [])

  React.useEffect(() => {
    void refresh()
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void refresh()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [refresh])

  if (selected) {
    return React.createElement(Detail, { id: selected, onBack: () => setSelected(null), onChanged: () => void refresh() })
  }

  const kpi = data?.kpi ?? {}
  const roles = data?.roles ?? {}
  const consume = data?.consume ?? {}
  const templates = (data?.templates ?? FALLBACK_TEMPLATES) as Template[]
  const recent = data?.recent ?? []
  const wip = data?.workspace?.wip ?? []
  const needHuman = data?.workspace?.needHuman ?? []
  const finish = data?.workspace?.finish ?? []
  const spark = recent.slice(0, 8).map((row) => Number(row.tokens ?? 0)).reverse()

  const send = async () => {
    const value = text.trim()
    if (!value || busy) return
    setBusy(true)
    setNotice(null)
    try {
      const result: any = await submitTask(value)
      const ticketId = result?.result?.ticketId ?? result?.ticketId
      setText('')
      setNotice({ ok: true, text: ticketId ? '已建票 ' + ticketId + '，执行中…' : '已提交' })
      await new Promise((resolve) => setTimeout(resolve, 800))
      await refresh()
      if (ticketId) setSelected(ticketId)
    } catch (error: any) {
      setNotice({ ok: false, text: String(error?.message ?? error) })
    } finally {
      setBusy(false)
    }
  }

  return React.createElement('div', { className: 'sa-root', ref: rootRef },
    React.createElement('div', { className: 'sa-top' },
      React.createElement('span', { className: 'sa-brand' }, 'DSH-SuperAgent'),
      React.createElement('span', { className: 'sa-dot ' + (online === false ? 'bad' : 'ok') }),
      React.createElement('span', { className: 'sa-muted' }, online === false ? '面板离线' : '在线'),
      React.createElement('button', { className: 'sa-btn', disabled: busy, onClick: () => void refresh() }, '刷新'),
    ),

    React.createElement('div', { className: 'sa-grid' },
      React.createElement(Kpi, { label: 'WIP · 在施工', value: kpi.wip ?? 0, sub: '排队 ' + (roles.worker?.queued ?? 0), tone: 'warn' }),
      React.createElement(Kpi, { label: 'Need Human · 待人工', value: kpi.needHuman ?? 0, sub: '需要你点头', tone: 'bad' }),
      React.createElement(Kpi, { label: 'Finish · 已完工', value: kpi.finish ?? 0, sub: '自动 ' + (kpi.autoAccept ?? 0) + ' · 作废 ' + (kpi.stopped ?? 0), tone: 'good' }),
      React.createElement(Kpi, { label: 'Today · 今日建票', value: kpi.today ?? 0, sub: '累计 ' + (kpi.total ?? 0) }),
    ),

    React.createElement('div', { className: 'sa-section' }, React.createElement('h3', null, 'Input · 输入'), React.createElement('span', { className: 'sa-muted' }, '选模板或直接写')),
    React.createElement('div', { className: 'sa-card' },
      React.createElement('div', { className: 'sa-templates' }, templates.map((template) =>
        React.createElement('button', {
          key: template.id,
          className: 'sa-chip',
          onClick: () => setText(template.text || ''),
        }, template.label),
      )),
      React.createElement('textarea', {
        className: 'sa-textarea',
        value: text,
        placeholder: '随便写：要做什么、验收标准；Ctrl+Enter 发送',
        onChange: (event: any) => setText(event.target.value),
        onKeyDown: (event: any) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void send() },
      }),
      React.createElement('div', { className: 'sa-row', style: { marginTop: 6 } },
        React.createElement('button', { className: 'sa-btn primary', disabled: busy || !text.trim(), onClick: () => void send() }, busy ? '发送中…' : '发送'),
        React.createElement('span', { className: 'sa-muted' }, '低风险自动通过，代码类等人审'),
      ),
    ),
    notice ? React.createElement('div', { className: 'sa-notice ' + (notice.ok ? 'ok' : '') }, notice.text) : null,

    React.createElement('div', { className: 'sa-section' }, React.createElement('h3', null, 'Role State · 角色状态')),
    React.createElement('div', { className: 'sa-roles' },
      React.createElement('div', { className: 'sa-card sa-role' },
        React.createElement('div', { className: 'sa-role-head' },
          React.createElement('b', null, 'Router'),
          React.createElement('span', { className: 'sa-meta' }, '累计 ' + (roles.router?.decisions ?? 0)),
        ),
        React.createElement('div', { className: 'sa-role-main' }, String(roles.router?.decisionsToday ?? 0), React.createElement('small', null, '次决策')),
        React.createElement('div', { className: 'sa-role-foot' }, '接受 ' + (roles.router?.accepted ?? 0) + ' · 忽略 ' + (roles.router?.ignored ?? 0)),
      ),
      React.createElement('div', { className: 'sa-card sa-role' },
        React.createElement('div', { className: 'sa-role-head' },
          React.createElement('b', null, 'Worker'),
          React.createElement('span', { className: 'sa-state ' + (roles.worker?.online ? 'sa-tier A' : 'sa-tier D') }, '●'),
        ),
        React.createElement('div', { className: 'sa-role-main' }, String(roles.worker?.running ?? 0), React.createElement('small', null, '运行中')),
        React.createElement('div', { className: 'sa-role-foot' }, (roles.worker?.online ? '宿主在线' : '宿主离线') + ' · 排队 ' + (roles.worker?.queued ?? 0)),
      ),
      React.createElement('div', { className: 'sa-card sa-role' },
        React.createElement('div', { className: 'sa-role-head' },
          React.createElement('b', null, 'Team'),
          React.createElement('span', { className: 'sa-meta' }, '票 ' + (roles.team?.tickets ?? 0)),
        ),
        React.createElement('div', { className: 'sa-role-main' }, String(roles.team?.executor ?? 0), React.createElement('small', null, 'executor')),
        React.createElement('div', { className: 'sa-role-foot' }, 'lite ' + (roles.team?.lite ?? 0) + ' · full ' + (roles.team?.full ?? 0)),
      ),
    ),

    React.createElement('div', { className: 'sa-section' }, React.createElement('h3', null, 'Working Space · 工作空间')),
    React.createElement('div', { className: 'sa-stack' },
      React.createElement('div', { className: 'sa-card sa-col' },
        React.createElement('h4', null, 'WIP · 在施工', React.createElement('span', { className: 'sa-count' }, wip.length)),
        wip.length === 0 ? React.createElement('div', { className: 'sa-empty' }, '没有在跑的票')
          : wip.map((row) => React.createElement(TicketItem, { key: row.id, row: row as any, onPick: setSelected })),
      ),
      React.createElement('div', { className: 'sa-card sa-col' },
        React.createElement('h4', null, 'Need Human · 待人工', React.createElement('span', { className: 'sa-count' }, needHuman.length)),
        needHuman.length === 0 ? React.createElement('div', { className: 'sa-empty' }, '没有等你决定的')
          : needHuman.map((row) => React.createElement(TicketItem, { key: row.id, row: row as any, onPick: setSelected })),
      ),
      React.createElement('div', { className: 'sa-card sa-col' },
        React.createElement('h4', null, 'Finish · 完工', React.createElement('span', { className: 'sa-count' }, finish.length)),
        finish.length === 0 ? React.createElement('div', { className: 'sa-empty' }, '还没有完成的')
          : finish.slice(0, 5).map((row) => React.createElement(TicketItem, { key: row.id, row: { ...row, ended: 'completed' } as any, onPick: setSelected })),
      ),
    ),

    React.createElement('div', { className: 'sa-section' }, React.createElement('h3', null, 'Consume · 消耗'), React.createElement('span', { className: 'sa-muted' }, 'Token 为估算')),
    React.createElement('div', { className: 'sa-grid' },
      React.createElement('div', { className: 'sa-card' },
        React.createElement('div', { className: 'sa-label sa-muted' }, 'Time · 运行耗时'),
        React.createElement('div', { className: 'sa-stat' }, React.createElement('span', { className: 'sa-big' }, shortTime(consume.timeTotalMs)), React.createElement('span', { className: 'sa-muted' }, '累计')),
        React.createElement('div', { className: 'sa-muted' }, '中位 ' + shortTime(consume.timeMedianMs) + ' · 均值 ' + shortTime(consume.timeAvgMs) + ' · ' + (consume.runs ?? 0) + ' 次'),
      ),
      React.createElement('div', { className: 'sa-card' },
        React.createElement('div', { className: 'sa-label sa-muted' }, 'Token · 消耗（估算）'),
        React.createElement('div', { className: 'sa-stat' }, React.createElement('span', { className: 'sa-big' }, shortTokens(consume.tokens)), React.createElement('span', { className: 'sa-muted' }, '累计')),
        React.createElement('div', { className: 'sa-muted' }, '均值 ' + shortTokens(consume.tokensAvg) + ' · 请求 ' + (consume.requests ?? 0) + ' · 工具 ' + (consume.tools ?? 0)),
        React.createElement(Spark, { values: spark }),
      ),
    ),

    React.createElement('div', { className: 'sa-section' }, React.createElement('h3', null, 'Recent · 最近票'), React.createElement('span', { className: 'sa-muted' }, recent.length + ' 张')),
    React.createElement('div', { className: 'sa-card' },
      recent.length === 0 ? React.createElement('div', { className: 'sa-empty' }, '还没有票')
        : recent.map((row) =>
          React.createElement('button', { key: row.id, className: 'sa-item', onClick: () => setSelected(row.id) },
            React.createElement('span', { className: 'sa-tier ' + tierClass(row.tier) }, row.tier ?? '·'),
            React.createElement('span', null,
              React.createElement('span', { className: 'sa-t' }, row.title ?? row.id),
              React.createElement('span', { className: 'sa-meta' },
                stageText(row) + ' · ' + shortTime(row.elapsedMs) + ' · ' + shortTokens(row.tokens) + ' tok'),
            ),
          )),
    ),
  )
}

/* ------------------------------------------------------------------ *
 * Registration
 * ------------------------------------------------------------------ */

function PanelIcon(props: any) {
  const size = typeof props?.size === 'number' ? props.size : 18
  return React.createElement('span', { className: 'sa-panel-icon' },
    React.createElement('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
      React.createElement('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }),
      React.createElement('path', { d: 'M7 9h7' }),
      React.createElement('path', { d: 'M7 13h10' }),
      React.createElement('path', { d: 'M7 17h4' }),
    ),
  )
}

function PanelPage(props: any) {
  return React.createElement(Dashboard, props)
}

function installLeftPanel(hostCtx: any): void {
  try {
    hostCtx.effect(
      () => {
        const disposers: Array<() => void> = []
        const slots = hostCtx.slots
        if (slots === null || slots === undefined || typeof slots.inject !== 'function') return () => {}
        try {
          disposers.push(slots.inject('main', () => slots.register({ name: 'main', key: PANEL_ID, inject: () => ({}) }, PanelPage)))
        } catch (error) { console.warn('[superagent] main page registration failed:', error) }
        try {
          disposers.push(slots.inject('sidebar.panellist', () =>
            slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 31, label: () => TAB_TITLE }, PanelIcon),
          ))
        } catch (error) { console.warn('[superagent] panellist registration failed:', error) }
        return () => {
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch { /* best effort */ }
          }
        }
      },
      'superagent: left sidebar panel',
    )
  } catch (error) { console.warn('[superagent] left panel install failed:', error) }
}

function installTab(hostCtx: any): void {
  try {
    hostCtx.effect(
      () => {
        const disposers: Array<() => void> = []
        const tabs = hostCtx.sidebarRightTabs
        if (tabs !== null && tabs !== undefined && typeof tabs.register === 'function') {
          try {
            disposers.push(tabs.register({
              id: TAB_ID,
              kind: TAB_KIND,
              title: () => TAB_TITLE,
              guide: [{
                id: 'superagent',
                commandId: 'superagent.open',
                order: 31,
                title: () => TAB_TITLE,
                description: () => '侧栏 dashboard：写票、角色状态、工作空间、消耗',
              }],
            }))
          } catch (error) { console.warn('[superagent] tab type registration refused:', error) }
        }
        const slots = hostCtx.slots
        if (slots !== null && slots !== undefined && typeof slots.inject === 'function') {
          try {
            disposers.push(slots.inject('sidebar.right.pane.tab', () =>
              slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID, inject: (sessionId: string) => ({ sessionId }) }, Dashboard),
            ))
          } catch (error) { console.warn('[superagent] tab body registration failed:', error) }
          try {
            disposers.push(slots.inject('sidebar.right.pane.tab.title', () =>
              slots.register({ name: 'sidebar.right.pane.tab.title', key: TAB_ID }, () =>
                React.createElement('span', { className: 'sa-tab-title' }, TAB_TITLE)),
            ))
          } catch (error) { console.warn('[superagent] tab title registration failed:', error) }
        }
        return () => {
          for (const dispose of disposers.reverse()) {
            try { dispose() } catch { /* best effort */ }
          }
        }
      },
      'superagent: right sidebar page',
    )
  } catch (error) { console.warn('[superagent] tab install failed:', error) }
}

function installBetterSidebarTab(ctx: any): void {
  if (typeof ctx.inject !== 'function') return
  try {
    ctx.inject(['betterSidebar'], (bsCtx: any) => {
      try {
        const service = bsCtx?.betterSidebar
        if (!service || typeof service.registerTab !== 'function') return
        bsCtx.effect(
          () => service.registerTab({
            id: '@omegalab/dsh-superagent:panel',
            title: TAB_TITLE,
            component: (props: any) => React.createElement(Dashboard, props),
          }),
          'superagent: better-sidebar tab',
        )
        mark('better-tab')
      } catch (error) {
        mark('better-tab-failed')
        console.warn('[superagent] betterSidebar tab failed:', error)
      }
    })
  } catch { /* older hosts */ }
}

export const inject = ['slots']

export function apply(ctx: any): void {
  if (typeof document === 'undefined') return
  pluginCtx = ctx
  installStyle()
  mark('style')
  installLeftPanel(ctx)
  mark('left')

  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['sidebarRightTabs', 'sidebarRight'], (hostCtx: any) => {
        try {
          installTab(hostCtx)
          mark('tab')
        } catch (error) {
          mark('tab-failed')
          console.warn('[superagent] tab install failed:', error)
        }
        reportClientLoaded()
      })
      mark('tab-pending')
    } catch (error) {
      mark('inject-failed')
      console.warn('[superagent] sidebarRightTabs inject failed:', error)
    }
  }
  installBetterSidebarTab(ctx)
  reportClientLoaded()
}

export const __testing = { stageText, shortTime, shortTokens, tierClass, Dashboard, CSS_TEXT }