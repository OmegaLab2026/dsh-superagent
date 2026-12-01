import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULT_BLOCKED = [
  'git push',
  'git reset --hard',
  'git clean -fd',
  'rm -rf',
  'sudo',
  'shutdown',
  'reboot',
]

/** M2-03: one clean directory per ticket; idempotent, no automatic retry. */
export function prepareTicket({ ticket, root = 'worktrees', run = null, cwd = process.cwd(), exists = existsSync, mkdir = mkdirSync, write = writeFileSync } = {}) {
  const id = ticket.id
  const directory = join(root, id)
  const branch = `m2/${id}`
  if (exists(directory)) return { directory, branch, created: false }
  mkdir(directory, { recursive: true })
  if (run) run('git', ['worktree', 'add', '-b', branch, directory], { cwd })
  write(join(directory, '.m2-prepare.json'), JSON.stringify({
    ticketId: id,
    branch,
    scope: ticket.mandate?.scope ?? 'ticket-scope',
    writeScopes: ticket.mandate?.writeScopes ?? [directory],
    evidence: ['tests or citations pass', 'changed files listed', 'one-step rollback'],
  }, null, 2))
  return { directory, branch, created: true }
}

/** M2-03: host-side name check; the Worker never gets to reinterpret it. */
export function blockedCommand(command, blocked = DEFAULT_BLOCKED) {
  const text = String(command ?? '').trim().replace(/\s+/g, ' ')
  for (const item of blocked) {
    if (text === item || text.startsWith(item + ' ')) return { blocked: true, reason: item }
  }
  return { blocked: false, reason: '' }
}
