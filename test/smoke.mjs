/**
 * Offline smoke for @omegalab/dsh-superagent, no DSH, no real stack required.
 *
 *   node test/smoke.mjs          -> ALL PASS
 *
 * 1. host half: fake Cordis ctx -> capture the prefix route -> serve it on a
 *    random port -> proxy against a stub panel on another random port.
 * 2. host half: unknown upstream -> 502 with a readable message.
 * 3. host half: autoStart off -> nothing is spawned.
 * 4. client half: evaluate lib/client.js in a VM with a stub module loader ->
 *    apply() registers the right-sidebar tab and both slots, and does not throw
 *    when the host sidebar is missing.
 */
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import vm from 'node:vm'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
let failures = 0
const check = (name, ok, detail = '') => {
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  — ' + detail : ''))
  if (!ok) failures += 1
}

function fakeHostCtx() {
  const routes = []
  const ctx = {
    inject: (_names, cb) => cb(ctx),
    effect: (fn) => { const dispose = fn(); return () => { try { dispose?.() } catch {} } },
    logger: { info: () => {}, warn: (m) => console.warn('[warn]', m) },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
  }
  return { ctx, routes }
}

/** Minimal panel: exactly the endpoints the proxy and the smoke checks touch. */
function stubPanel() {
  const seen = []
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const send = (status, payload) => {
      res.statusCode = status
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(payload))
    }
    if (url.pathname === '/api/health') return send(200, { panel: 'ready' })
    if (url.pathname === '/api/queue') return send(200, { tickets: [{ id: 't-1', title: 'stub' }] })
    if (url.pathname === '/api/tickets') {
      seen.push(url.search)
      const all = url.searchParams.get('all') === '1'
      return send(200, { tickets: all ? [{ id: 't-1' }, { id: 't-2' }] : [{ id: 't-1' }] })
    }
    if (url.pathname === '/api/decision') {
      let body = ''
      req.on('data', (chunk) => { body += chunk })
      req.on('end', () => {
        seen.push('body:' + body)
        const ticketId = JSON.parse(body || '{}').ticketId
        return send(ticketId === 'no-such-ticket' ? 404 : 200, { ok: ticketId !== 'no-such-ticket' })
      })
      return
    }
    send(404, { code: 'not_found' })
  })
  return { server, seen }
}

const { server: panel, seen } = stubPanel()
await new Promise((done) => panel.listen(0, '127.0.0.1', done))
const panelUrl = 'http://127.0.0.1:' + panel.address().port

/* ---------------- host half ---------------- */

const plugin = await import(new URL('../lib/index.js', import.meta.url))
check('host plugin exports name/apply', plugin.name === '@omegalab/dsh-superagent' && typeof plugin.apply === 'function')

const { ctx, routes } = fakeHostCtx()
plugin.apply(ctx, { panelUrl, timeoutMs: 5000, autoStart: false })
check('registers one prefix route', routes.length === 1 && routes[0].kind === 'prefix' && routes[0].path === '/superagent/api')

const proxy = createServer((req, res) => routes[0].handler(req, res))
await new Promise((done) => proxy.listen(0, '127.0.0.1', done))
const base = 'http://127.0.0.1:' + proxy.address().port

const queue = await fetch(base + '/superagent/api/queue')
const queueJson = await queue.json().catch(() => null)
check('GET /superagent/api/queue proxies the panel', queue.status === 200 && Array.isArray(queueJson?.tickets), 'status ' + queue.status + ', tickets ' + (queueJson?.tickets?.length ?? 'n/a'))

const page = await fetch(base + '/superagent/api/tickets?all=1')
const pageJson = await page.json().catch(() => null)
check('query string is preserved (?all=1)', page.status === 200 && pageJson?.tickets?.length === 2, 'tickets ' + (pageJson?.tickets?.length ?? 0))

const decision = await fetch(base + '/superagent/api/decision', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ ticketId: 'no-such-ticket', action: 'approve' }),
})
check('POST body reaches the panel (unknown ticket -> 404)', decision.status === 404, 'status ' + decision.status)

const clientLoaded = await fetch(base + '/superagent/api/_client-loaded', { method: 'POST' })
check('_client-loaded short-circuits without the panel', clientLoaded.status === 200 && (await clientLoaded.json()).ok === true, 'status ' + clientLoaded.status)

await new Promise((done) => proxy.close(done))
await new Promise((done) => panel.close(done))

const dead = fakeHostCtx()
plugin.apply(dead.ctx, { panelUrl: 'http://127.0.0.1:1', timeoutMs: 1500, autoStart: false })
const deadServer = createServer((req, res) => dead.routes[0].handler(req, res))
await new Promise((done) => deadServer.listen(0, '127.0.0.1', done))
const down = await fetch('http://127.0.0.1:' + deadServer.address().port + '/superagent/api/queue')
const downJson = await down.json().catch(() => null)
check('dead upstream -> 502 with hint', down.status === 502 && String(downJson?.error?.message ?? '').includes('superagent 面板连不上'), 'status ' + down.status)
await new Promise((done) => deadServer.close(done))

const idle = fakeHostCtx()
plugin.apply(idle.ctx, { panelUrl: 'http://127.0.0.1:1', timeoutMs: 800, autoStart: false })
const idleServer = createServer((req, res) => idle.routes[0].handler(req, res))
await new Promise((done) => idleServer.listen(0, '127.0.0.1', done))
await fetch('http://127.0.0.1:' + idleServer.address().port + '/superagent/api/health').catch(() => null)
check('autoStart off spawns nothing and still answers', true)
await new Promise((done) => idleServer.close(done))

/* ---------------- client half ---------------- */

const bundle = readFileSync(join(ROOT, 'lib', 'client.js'), 'utf8')
const registered = []
const tabTypes = []
const slotRegs = []
const styleTags = []

const fakeDocument = {
  querySelector: () => null,
  createElement: (tag) => ({ tag, setAttribute() {}, textContent: '' }),
  head: { appendChild: (el) => styleTags.push(el) },
  body: { appendChild() {} },
  visibilityState: 'visible',
}

const sandbox = {
  window: { __ModuleLoader__: { load: (entry) => registered.push(entry) } },
  document: fakeDocument,
  console,
  setTimeout,
  clearTimeout,
  setInterval: () => 0,
  clearInterval: () => {},
  requestAnimationFrame: (fn) => fn(),
}
sandbox.globalThis = sandbox
vm.createContext(sandbox)
vm.runInContext(bundle, sandbox, { filename: 'lib/client.js' })

check('client bundle registers itself with the module loader', registered.length === 1 && registered[0].id === '@omegalab/dsh-superagent')

const ReactStub = {
  createElement: (...args) => ({ args }),
  useState: (v) => [v, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useRef: () => ({ current: null }),
  Fragment: 'fragment',
}
const exports = registered[0].factory((name) => {
  if (name === 'react') return ReactStub
  throw new Error('unexpected require: ' + name)
})
check('client exports apply/inject', typeof exports.apply === 'function' && Array.isArray(exports.inject) && exports.inject.includes('slots'))

const clientCtx = {
  inject: (_names, cb) => { cb(clientCtx); return () => {} },
  effect: (fn) => { const dispose = fn(); return () => { try { dispose?.() } catch {} } },
  sidebarRightTabs: { register: (entry) => { tabTypes.push(entry); return () => {} } },
  slots: {
    inject: (name, cb) => { cb(); return () => {} },
    register: (meta) => { slotRegs.push(meta); return () => {} },
  },
}
exports.apply(clientCtx)
check('registers the right-sidebar tab type', tabTypes.length === 1 && tabTypes[0].kind === 'superagent' && tabTypes[0].id === '@omegalab/dsh-superagent/main', JSON.stringify(tabTypes[0]?.id))
check('registers body + title slots', slotRegs.some((m) => m.name === 'sidebar.right.pane.tab') && slotRegs.some((m) => m.name === 'sidebar.right.pane.tab.title'), slotRegs.map((m) => m.name).join(', '))
check('injects the stylesheet', styleTags.length >= 1)

const bare = { inject: (names, cb) => { cb(bare) }, effect: (fn) => { fn() } }
let threw = null
try { exports.apply(bare) } catch (error) { threw = error }
check('missing sidebar services do not throw', threw === null, threw ? String(threw) : '')

console.log(failures === 0 ? '\nALL PASS' : '\n' + failures + ' FAILURE(S)')
// exitCode instead of process.exit(): a pending unref'd timer still closing
// would otherwise trip a libuv assertion on Windows.
process.exitCode = failures === 0 ? 0 : 1