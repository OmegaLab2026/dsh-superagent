/**
 * Render the dashboard to static HTML without a browser/React runtime.
 *
 * The client bundle is loaded with a tiny React stub, the exported Dashboard is
 * called with fixture data, and the element tree is serialised. Three pages are
 * written: sidebar width, wide, and a height-constrained page that mimics the
 * host's pane (overflow hidden) so scrolling can be checked.
 *
 *   node test/render.mjs [outDir]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, '.preview')

const bundle = readFileSync(join(ROOT, 'lib', 'client.js'), 'utf8')
const registered = []
const styleTags = []

const sandbox = {
  window: { __ModuleLoader__: { load: (entry) => registered.push(entry) } },
  document: {
    querySelector: () => null,
    createElement: (tag) => ({ tag, setAttribute() {}, textContent: '' }),
    head: { appendChild: (el) => styleTags.push(el) },
    body: { appendChild() {} },
    visibilityState: 'visible',
  },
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

const ReactStub = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useRef: () => ({ current: null }),
  Fragment: 'fragment',
}
const mod = registered[0].factory((name) => {
  if (name === 'react') return ReactStub
  throw new Error('unexpected require: ' + name)
})

const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function render(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return esc(node)
  if (Array.isArray(node)) return node.map(render).join('')
  const { type, props, children } = node
  if (typeof type === 'function') return render(type(props))
  if (typeof type !== 'string') return render(children)
  if (['svg', 'path', 'rect', 'circle'].includes(type)) return ''
  const attrs = []
  if (props.className) attrs.push(`class="${esc(props.className)}"`)
  if (props.style) {
    const cssText = Object.entries(props.style).map(([key, value]) => `${key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${value}`).join(';')
    attrs.push(`style="${esc(cssText)}"`)
  }
  return `<${type}${attrs.length ? ' ' + attrs.join(' ') : ''}>${render(children)}</${type}>`
}

const fixture = {
  kpi: { total: 48, open: 3, wip: 1, needHuman: 2, finish: 39, stopped: 5, today: 6, autoAccept: 3 },
  roles: {
    router: { decisions: 13, decisionsToday: 6, accepted: 6, ignored: 0 },
    worker: { online: true, running: 1, queued: 0 },
    team: { executor: 12, lite: 0, full: 1, off: 0, tickets: 48 },
    tiers: { A: 3, B: 1, C: 1, D: 0 },
  },
  workspace: {
    wip: [{ id: 't-1', title: '写一份插件市场对比说明', stage: 'working' }],
    needHuman: [
      { id: 't-2', title: '写一个备份脚本 backup.ps1', stage: 'person/review', tier: 'B' },
      { id: 't-3', title: '整理多模型生成文章对比插件', stage: 'person/review', tier: 'C' },
    ],
    finish: [
      { id: 't-4', title: '写两行 notes.txt', decision: 'auto' },
      { id: 't-5', title: '写 3 行 README', decision: 'auto' },
      { id: 't-6', title: '开发：补充 T3 Code 协同机制', decision: 'approve' },
    ],
  },
  consume: {
    timeTotalMs: 3205263, timeAvgMs: 291388, timeMedianMs: 82455, timeRunningMs: 42000,
    tokens: 346770, tokensEstimate: true, tokensAvg: 31525, requests: 409, tools: 495, runs: 11,
  },
  templates: [
    { id: 'research', label: '调研 / 报告', text: '' },
    { id: 'dev', label: '开发', text: '' },
    { id: 'bug', label: 'Bug 修复', text: '' },
    { id: 'review', label: '代码评审', text: '' },
    { id: 'ops', label: '运维 / 排查', text: '' },
  ],
  recent: [
    { id: 't-e01e6e45-56b', title: '写两行 notes.txt', stage: 'ended', ended: 'completed', decision: 'auto', tier: 'A', elapsedMs: 13400, tokens: 4200 },
    { id: 't-baeb3422-929', title: '写一个备份脚本 backup.ps1', stage: 'person/review', tier: 'B', elapsedMs: 254000, tokens: 51200 },
    { id: 't-3d1870b6-4db', title: '/research 调查是否有成熟的 DSH 插件', stage: 'ended', ended: 'completed', decision: 'approve', tier: 'C', elapsedMs: 1113928, tokens: 127837 },
  ],
}

const tree = mod.__testing.Dashboard({ initialData: fixture })
const body = render(tree)
const css = mod.__testing.CSS_TEXT

const page = (width, height) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><style>
:root { color-scheme: light; }
body { margin: 0; font-family: ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif; background: #f4f4f2; color: #1c1c1a; padding: 16px; }
.frame { width: ${width}px; margin: 0 auto; background: #ffffff; border: 1px solid #e6e6e2; border-radius: 16px; padding: 6px; box-shadow: 0 10px 30px rgba(0,0,0,.06); display: flex; flex-direction: column; ${height ? `height: ${height}px; overflow: hidden;` : ''} }
${css}
.sa-root { padding: 14px; }
</style></head><body><div class="frame">${body}</div></body></html>`

const pane = (width, height) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><style>
:root { color-scheme: light; }
html, body { height: 100%; margin: 0; }
body { font-family: ui-sans-serif, system-ui, "Microsoft YaHei", sans-serif; background: #f4f4f2; color: #1c1c1a; }
.pane { width: ${width}px; height: ${height}px; margin: 16px auto; background: #fff; border: 1px solid #e6e6e2; border-radius: 12px; overflow: hidden; display: flex; flex-direction: column; }
.pane-head { flex: none; height: 34px; border-bottom: 1px solid #ececea; }
.pane-body { flex: 1 1 auto; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
${css}
</style></head><body><div class="pane"><div class="pane-head"></div><div class="pane-body">${body}</div></div></body></html>`
mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, 'sidebar.html'), page(420), 'utf8')
writeFileSync(join(OUT, 'wide.html'), page(1100), 'utf8')
writeFileSync(join(OUT, 'scroll.html'), page(420, 600), 'utf8')
writeFileSync(join(OUT, 'pane.html'), pane(420, 600), 'utf8')

const text = body.replace(/<[^>]+>/g, ' ')
const checks = ['Input · 输入', 'Role State · 角色状态', 'Working Space · 工作空间', 'Consume · 消耗', 'Recent · 最近票', 'WIP · 在施工', 'Need Human · 待人工', 'Finish · 已完工', 'Time · 运行耗时', 'Token · 消耗', 'Router', 'Worker', 'Team', '调研 / 报告']
const missing = checks.filter((needle) => !text.includes(needle))
console.log('html bytes:', body.length)
console.log(missing.length === 0 ? 'ALL SECTIONS PRESENT' : 'MISSING: ' + missing.join(', '))
console.log('written:', join(OUT, 'sidebar.html'), join(OUT, 'wide.html'), join(OUT, 'scroll.html'))
process.exit(missing.length === 0 ? 0 : 1)