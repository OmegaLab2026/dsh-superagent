import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.ps1', '.sh', '.json', '.html', '.css', '.sql', '.yml', '.yaml'])
const DOC_EXT = new Set(['.md', '.txt', '.rst', '.csv', '.log'])
const SKIP_DIRS = new Set(['.git', 'node_modules', '.tmp', '.dsh-cli'])
const MAX_FILES = 1000
const MAX_LINE_BYTES = 2 * 1024 * 1024

const extOf = (path) => {
  const name = path.slice(path.lastIndexOf(sep) + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

function walk(dir, base, out, limit) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (out.length >= limit) return
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      walk(abs, base, out, limit)
      continue
    }
    if (!entry.isFile()) continue
    let size = 0
    try { size = statSync(abs).size } catch { continue }
    out.push({ abs, rel: relative(base, abs), size })
  }
}

/** What the worker actually left behind: the machine-checkable half of "done". */
export function probeWork(directory, { root = process.cwd(), maxFiles = MAX_FILES } = {}) {
  if (!directory) return null
  const base = resolve(root, directory)
  const files = []
  walk(base, base, files, maxFiles)

  let lines = 0
  let code = 0
  let doc = 0
  let other = 0
  const names = []
  for (const file of files) {
    names.push(file.rel.split(sep).join('/'))
    const ext = extOf(file.abs)
    if (CODE_EXT.has(ext)) code += 1
    else if (DOC_EXT.has(ext)) doc += 1
    else other += 1
    if (file.size <= MAX_LINE_BYTES && (CODE_EXT.has(ext) || DOC_EXT.has(ext))) {
      try {
        const text = readFileSync(file.abs, 'utf8')
        lines += text.length ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0
      } catch { /* binary or unreadable */ }
    }
  }

  const kind = !files.length ? 'none' : code > 0 ? 'code' : doc > 0 ? 'doc' : 'other'
  const tops = new Set(names.map((name) => name.includes('/') ? name.split('/')[0] : '.'))
  return {
    kind,
    lines,
    files: names.sort(),
    modules: files.length ? Math.max(1, tops.size) : 0,
    summary: files.length ? `${names.length} 个文件 / ${lines} 行（${kind}）` : '工作目录没有产出文件',
  }
}