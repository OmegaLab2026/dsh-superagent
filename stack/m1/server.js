import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { createApp } from './src/index.js'
import { probeWork } from './src/change-probe.js'

const root = fileURLToPath(new URL('.', import.meta.url))
const port = Number(process.env.M1_PORT ?? 43140)
const dbPath = process.env.M1_DB ?? resolve(root, 'data/m1.sqlite')
const policyPath = process.env.M1_POLICY ?? resolve(root, existsSync(resolve(root, 'config/policy.json')) ? 'config/policy.json' : 'config/policy.default.json')
const governancePath = process.env.M1_GOVERNANCE ?? resolve(root, 'config/governance.json')
mkdirSync(dirname(dbPath), { recursive: true })
const policy = JSON.parse(readFileSync(policyPath, 'utf8'))
const governance = existsSync(governancePath) ? JSON.parse(readFileSync(governancePath, 'utf8')) : { aTierApproved: false }
const app = createApp({
  dbPath,
  policy,
  governance,
  changeProbe: (ticket) => probeWork(ticket.execution?.directory, { root }),
})
app.server.listen(port, '127.0.0.1', () => {
  console.log(`M1 listening on http://127.0.0.1:${port}`)
  console.log(`db=${dbPath} policy=${policyPath} governance=${existsSync(governancePath) ? governancePath : '(default off)'}`)
  if (process.env.M2_WORKER === '1') {
    const worker = spawn(process.execPath, ['scripts/worker-loop.js'], { cwd: root, env: process.env, stdio: 'inherit' })
    console.log(`[m1] worker loop started pid=${worker.pid}`)
  }
})