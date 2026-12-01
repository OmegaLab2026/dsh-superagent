/**
 * Install this plugin into a local DSH profile (default: desktop).
 *
 *   node scripts/install-local.mjs [--profile-dir <dir>] [--profile <name>]
 *                                  [--dsh-home <dir>] [--backup-dir <dir>] [--dry-run]
 *
 * Adds the checkout as a `link:` dependency, appends the package to
 * `dsh.profile.bundles` (its own bundle patch inserts the loader row), then runs
 * `pnpm install --ignore-scripts` in the profile. Fully restart DSH Desktop
 * afterwards so host and client pick up the new bundle.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PLUGIN = resolve(HERE, '..')
const PACKAGE_NAME = '@omegalab/dsh-superagent'
const FILES = ['package.json', 'pnpm-lock.yaml', 'cordis.patch.yml', 'cordis.yml']

function parseArgs(argv) {
  const args = { profile: 'desktop', dryRun: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = () => {
      i += 1
      if (argv[i] === undefined) throw new Error(arg + ' 需要一个值')
      return argv[i]
    }
    if (arg === '--profile-dir') args.profileDir = next()
    else if (arg === '--profile') args.profile = next()
    else if (arg === '--dsh-home') args.dshHome = next()
    else if (arg === '--backup-dir') args.backupDir = next()
    else if (arg === '--dry-run') args.dryRun = true
    else if (arg === '--help' || arg === '-h') args.help = true
    else throw new Error('未知参数：' + arg)
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  console.log('用法: node scripts/install-local.mjs [--profile desktop] [--dry-run]')
  process.exit(0)
}
const dshHome = resolve(args.dshHome ?? process.env.DSH_HOME ?? join(homedir(), '.dsh'))
const PROFILE = args.profileDir !== undefined ? resolve(args.profileDir) : join(dshHome, 'profiles', args.profile)
const BACKUP_ROOT = args.backupDir !== undefined ? resolve(args.backupDir) : join(PLUGIN, '.profile-backups')
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const BACKUP = join(BACKUP_ROOT, 'profile-' + stamp)
const DRY = args.dryRun

function log(message) {
  console.log((DRY ? '[dry-run] ' : '') + message)
}

function sanitizeLinkPath(path) {
  return path.replace(/\\/g, '/')
}

function snapshot() {
  mkdirSync(BACKUP, { recursive: true })
  for (const name of FILES) {
    const source = join(PROFILE, name)
    if (existsSync(source)) copyFileSync(source, join(BACKUP, name))
  }
  writeFileSync(join(BACKUP, 'INSTALL.txt'), [PACKAGE_NAME + ' profile install snapshot', 'created: ' + new Date().toISOString(), 'profile: ' + PROFILE, 'plugin:  ' + PLUGIN, '', 'Restore by copying these files back over the profile and running:', '  pnpm install --ignore-scripts   (cwd: ' + PROFILE + ')', ''].join('\n'), 'utf8')
  log('backup written to ' + BACKUP)
}

function runPnpm() {
  const result = spawnSync('pnpm', ['install', '--ignore-scripts'], { cwd: PROFILE, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.error !== undefined) throw new Error('无法运行 pnpm：' + result.error.message)
  if (result.status !== 0) throw new Error('pnpm install 退出码 ' + result.status)
}

function restore(reason) {
  console.error('install failed: ' + reason)
  if (DRY) return
  console.error('restoring profile files from ' + BACKUP)
  for (const name of FILES) {
    const saved = join(BACKUP, name)
    if (existsSync(saved)) copyFileSync(saved, join(PROFILE, name))
  }
  try { runPnpm() } catch { /* best effort */ }
}

try {
  if (!existsSync(PROFILE)) throw new Error('profile 目录不存在：' + PROFILE)
  snapshot()

  const pkgPath = join(PROFILE, 'package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  pkg.dependencies = pkg.dependencies ?? {}
  const linkValue = 'link:' + sanitizeLinkPath(PLUGIN)
  if (pkg.dependencies[PACKAGE_NAME] === linkValue) {
    log('dependency already linked')
  } else {
    pkg.dependencies[PACKAGE_NAME] = linkValue
    log('dependency added: ' + PACKAGE_NAME + ' -> ' + linkValue)
  }
  const bundles = pkg?.dsh?.profile?.bundles
  if (!Array.isArray(bundles)) throw new Error('profile package.json 缺少 dsh.profile.bundles 数组。')
  if (!bundles.includes(PACKAGE_NAME)) {
    bundles.push(PACKAGE_NAME)
    log('bundle appended: ' + PACKAGE_NAME)
  } else {
    log('bundle already selected')
  }
  if (!DRY) writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8')

  if (!DRY) runPnpm()
  log('done. Fully restart DSH Desktop (profile "' + args.profile + '") to load the plugin.')
} catch (error) {
  restore(String(error?.message ?? error))
  process.exit(1)
}