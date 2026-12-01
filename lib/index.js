/**
 * @omegalab/dsh-superagent — host half.
 *
 * Two jobs, both small:
 *
 *  1. Give the browser half a same-origin door to the bundled stack:
 *       GET/POST /superagent/api/*  ->  <panelUrl>/api/*
 *  2. Make sure that stack is up. The first proxied request that finds the
 *     panel dead starts `stack/start.js` (M1 + panel) and waits for health.
 *
 * The stack ships inside this package and writes its state under
 * ~/.dsh/superagent, so a fresh install works without any extra checkout.
 * Everything degrades loudly: with the stack down and autoStart off, every
 * call answers 502 with a readable message and the tab shows it.
 */

import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PREFIX = '/superagent/api'
const BODY_LIMIT = 1024 * 1024
const DEFAULT_PANEL = 'http://127.0.0.1:43150'
const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url))
const STACK_ENTRY = join(PACKAGE_ROOT, 'stack', 'start.js')
const START_TIMEOUT_MS = 30000

export const name = '@omegalab/dsh-superagent'

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        req.destroy()
        reject(new Error('请求体超过 1 MiB'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** /superagent/api/queue?x=1 -> http://127.0.0.1:43150/api/queue?x=1 */
export function buildTarget(panel, reqUrl) {
  const url = new URL(reqUrl, 'http://127.0.0.1')
  const path = url.pathname.slice(PREFIX.length) || '/'
  return { target: String(panel).replace(/\/+$/, '') + '/api' + path + url.search, path, search: url.search }
}

function sendJson(res, status, payload) {
  try {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.end(JSON.stringify(payload))
  } catch {
    /* the socket is already gone */
  }
}

async function healthy(panel, timeoutMs = 1200) {
  try {
    const response = await fetch(String(panel).replace(/\/+$/, '') + '/api/health', {
      signal: AbortSignal.timeout(timeoutMs),
    })
    return response.ok
  } catch {
    return false
  }
}

/**
 * Start the bundled stack once. Returns 'running' | 'started' | 'timeout' | 'off'.
 * Never throws: a broken stack must not take the host down with it.
 */
export function createStackSupervisor({ panel, dataDir, autoStart, logger, entry = STACK_ENTRY }) {
  let pending = null

  function launch() {
    const logs = join(dataDir, 'logs')
    mkdirSync(logs, { recursive: true })
    const out = openSync(join(logs, 'stack.log'), 'a')
    const child = spawn(process.execPath, [entry], {
      cwd: PACKAGE_ROOT,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', out, out],
      env: { ...process.env, SUPERAGENT_DATA: dataDir },
    })
    closeSync(out) // the child keeps its own copy of the descriptor
    child.unref()
    return child.pid
  }

  async function wait() {
    const deadline = Date.now() + START_TIMEOUT_MS
    while (Date.now() < deadline) {
      if (await healthy(panel)) return 'started'
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    return 'timeout'
  }

  return async function ensure() {
    if (pending) return pending
    pending = (async () => {
      if (await healthy(panel)) return 'running'
      if (!autoStart) return 'off'
      if (!existsSync(entry)) {
        logger?.warn?.('superagent: 内嵌栈缺失（stack/start.js 不存在），跳过自启')
        return 'off'
      }
      try {
        const pid = launch()
        logger?.info?.(`superagent: 内嵌栈启动 pid=${pid}，数据目录 ${dataDir}`)
      } catch (error) {
        logger?.warn?.('superagent: 内嵌栈启动失败：' + String(error?.message ?? error))
        return 'off'
      }
      const state = await wait()
      logger?.[state === 'started' ? 'info' : 'warn']?.(`superagent: 内嵌栈 ${state}（${panel}）`)
      return state
    })().finally(() => {
      // Let a later request retry after a failed start; a live panel answers `running` fast.
      setTimeout(() => { pending = null }, 5000).unref?.()
    })
    return pending
  }
}

async function forward(req, res, panel, timeoutMs, hooks = {}) {
  const { target, path } = buildTarget(panel, req.url)
  if (path === '/_client-loaded') {
    hooks.onClientLoaded?.(req)
    sendJson(res, 200, { ok: true })
    return
  }
  const method = String(req.method ?? 'GET').toUpperCase()
  const init = { method, headers: {}, signal: AbortSignal.timeout(timeoutMs) }
  const contentType = req.headers?.['content-type']
  if (contentType) init.headers['content-type'] = contentType
  if (method !== 'GET' && method !== 'HEAD') init.body = await readBody(req)

  let upstream
  try {
    upstream = await fetch(target, init)
  } catch (error) {
    const reason = String(error?.message ?? error)
    sendJson(res, 502, {
      ok: false,
      error: {
        message: 'superagent 面板连不上（' + String(panel) + '）：' + reason,
        hint: '插件会自启内嵌栈；若仍失败，看 ' + join(hooks.dataDir ?? '', 'logs', 'stack.log') + '，或用 DSH_SUPERAGENT_AUTOSTART=0 关掉自启后自己跑 stack/start.js。',
      },
    })
    return
  }
  const text = await upstream.text()
  res.statusCode = upstream.status
  res.setHeader('content-type', upstream.headers.get('content-type') ?? 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(text)
}

/**
 * Plugin entry.
 * @param {object} ctx - Cordis plugin context.
 * @param {object} config - {panelUrl, timeoutMs, autoStart, dataDir}.
 */
export function apply(ctx, config) {
  const cfg = config ?? {}
  const panel = String(cfg.panelUrl ?? process.env.SUPERAGENT_PANEL ?? DEFAULT_PANEL)
  const timeoutMs = Number(cfg.timeoutMs) > 0 ? Number(cfg.timeoutMs) : 20000
  const dataDir = String(
    cfg.dataDir ?? process.env.DSH_SUPERAGENT_HOME ?? join(homedir(), '.dsh', 'superagent'),
  )
  const autoStart = cfg.autoStart ?? process.env.DSH_SUPERAGENT_AUTOSTART !== '0'
  const ensureStack = createStackSupervisor({ panel, dataDir, autoStart, logger: ctx.logger })

  const install = (webCtx) => {
    const handler = (req, res) => {
      ensureStack()
        .finally(() =>
          forward(req, res, panel, timeoutMs, {
            dataDir,
            onClientLoaded: () => ctx.logger?.info?.('superagent: 客户端已挂载（侧栏 tab 已注册）'),
          }),
        )
        .catch((error) => {
          sendJson(res, 502, { ok: false, error: { message: String(error?.message ?? error) } })
        })
    }
    return webCtx.webServer.register({ kind: 'prefix', path: PREFIX, handler })
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (webCtx) => {
      try {
        webCtx.effect(() => install(webCtx), 'superagent: api proxy')
        ctx.logger?.info?.('superagent: 侧栏插件已加载（右侧栏「DSH-SuperAgent」）｜API ' + PREFIX + ' → ' + panel)
      } catch (error) {
        ctx.logger?.warn?.('superagent: route install failed: ' + String(error?.message ?? error))
      }
    })
    return
  }
  if (ctx.webServer) {
    try {
      ctx.effect(() => install(ctx), 'superagent: api proxy')
      ctx.logger?.info?.('superagent: 侧栏插件已加载（右侧栏「DSH-SuperAgent」）｜API ' + PREFIX + ' → ' + panel)
    } catch { /* no effect scope: register once */ install(ctx) }
  }
}