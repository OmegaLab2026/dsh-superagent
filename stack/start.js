/**
 * start.js — bring up the bundled superagent stack: M1 kernel + M3 panel.
 *
 * Used by the plugin's host half on the first request that finds the panel
 * down, and usable by hand:
 *
 *   node node_modules/@omegalab/dsh-superagent/stack/start.js
 *
 * State lives outside the package, under $SUPERAGENT_DATA (default
 * ~/.dsh/superagent), so upgrading the plugin never touches your tickets.
 *
 * Ports:   M1 43140, panel 43150   (SUPERAGENT_M1_PORT / SUPERAGENT_M3_PORT)
 * Worker:  off. SUPERAGENT_WORKER=1 also runs the ticket worker, which spends
 *          model quota — that is why it is not the default.
 */

import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const STACK = fileURLToPath(new URL('.', import.meta.url))
const M1_DIR = join(STACK, 'm1')
const PANEL_DIR = join(STACK, 'panel')
const DATA = process.env.SUPERAGENT_DATA ?? join(homedir(), '.dsh', 'superagent')
const m1Port = Number(process.env.SUPERAGENT_M1_PORT ?? 43140)
const panelPort = Number(process.env.SUPERAGENT_M3_PORT ?? 43150)
/** Worker is on unless explicitly switched off; execution spends model quota, so say so loudly below. */
const workerOn = process.env.SUPERAGENT_WORKER !== '0'
/** Sessions run under the user's own DSH home so they inherit its login and model settings. */
const dshHome = process.env.DSH_HOME ?? join(homedir(), '.dsh')

for (const dir of [DATA, join(DATA, 'logs'), join(DATA, 'work'), join(DATA, 'config')]) mkdirSync(dir, { recursive: true })

/** First run seeds an editable policy; later runs never overwrite it. */
const policyPath = join(DATA, 'config', 'policy.json')
if (!existsSync(policyPath)) copyFileSync(join(M1_DIR, 'config', 'policy.default.json'), policyPath)

const children = []
function start(label, cwd, args, env) {
  // inherit, not pipe: this process' stdout already points at logs/stack.log,
  // so children land in the same file — and confined sandboxes forbid pipes.
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  child.on('exit', (code) => {
    if (code !== 0) console.error(`[${label}] exited ${code}`)
  })
  children.push(child)
  return child
}

async function health(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok
  } catch {
    return false
  }
}

async function waitFor(url, seconds = 20) {
  for (let i = 0; i < seconds * 2; i++) {
    if (await health(url)) return true
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}

function shutdown() {
  for (const child of children) {
    try { child.kill() } catch { /* already gone */ }
  }
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

if (await health(`http://127.0.0.1:${m1Port}/api/health`)) {
  console.log(`M1 已在 ${m1Port} 运行，复用`)
} else {
  start('m1', M1_DIR, ['server.js'], {
    M1_PORT: String(m1Port),
    M1_DB: join(DATA, 'm1.sqlite'),
    M1_POLICY: policyPath,
    M2_WORKER: workerOn ? '1' : '0',
    M2_DB: join(DATA, 'm1.sqlite'),
    M2_WORK: join(DATA, 'work'),
    M2_CWD: DATA,
    M2_DSH_HOME: dshHome,
    M1_URL: `http://127.0.0.1:${m1Port}`,
  })
  if (!(await waitFor(`http://127.0.0.1:${m1Port}/api/health`))) {
    console.error('M1 启动失败，看上面的 [m1] 日志')
    shutdown()
  }
}

if (await health(`http://127.0.0.1:${panelPort}/`)) {
  console.log(`面板已在 ${panelPort} 运行，复用`)
} else {
  start('panel', PANEL_DIR, ['server.js'], {
    M3_PORT: String(panelPort),
    M3_API: `http://127.0.0.1:${m1Port}`,
    M3_WORKSPACE: DATA,
  })
  if (!(await waitFor(`http://127.0.0.1:${panelPort}/`))) {
    console.error('面板启动失败，看上面的 [panel] 日志')
    shutdown()
  }
}

console.log('')
console.log(`面板：http://127.0.0.1:${panelPort}`)
console.log(`内核：http://127.0.0.1:${m1Port}（内部用）`)
console.log(`数据：${DATA}`)
console.log(`Worker：${workerOn ? '开（执行票会消耗模型额度，SUPERAGENT_WORKER=0 可关）' : '关'}`)