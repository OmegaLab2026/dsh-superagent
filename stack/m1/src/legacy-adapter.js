import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** Parse the current inbox markdown: 来源/请求人/请求/线程, Chinese or English colon. */
export function parseInbox(file, text) {
  const fields = {}
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(来源|请求人|请求|线程|source|requester|request|thread)\s*[:：]\s*(.*)$/i)
    if (match) fields[match[1].toLowerCase()] = match[2].trim()
  }
  const id = `local-inbox:${file.replace(/\.md$/i, '')}`
  const thread = fields['线程'] ?? fields.thread
  return {
    id,
    source: 'local',
    actor: fields['请求人'] ?? fields.requester ?? 'me',
    text: fields['请求'] ?? fields.request ?? '',
    threadKey: thread ? `inbox:${thread}` : `inbox:${id}`,
    addressed: true,
    human: true,
    at: new Date().toISOString(),
    meta: { file },
  }
}

/** Scan inbox/*.md and feed new files to the Engine; skip already-dispositioned ids. */
export function scanInbox({ inboxDir, engine, store }) {
  if (!existsSync(inboxDir)) return { processed: [], skipped: 0 }
  const processed = []
  let skipped = 0
  for (const file of readdirSync(inboxDir).filter((name) => name.endsWith('.md')).sort()) {
    const text = readFileSync(join(inboxDir, file), 'utf8')
    const event = parseInbox(file, text)
    if (store.dispositions.get(event.id) || !event.text) { skipped++; continue }
    const disposition = engine.receive(event)
    processed.push({ file, id: event.id, disposition })
  }
  return { processed, skipped }
}

/** Write a read-only snapshot for the console; never touches dispatch.tsv/open-tickets.json. */
export function writeSnapshot({ stateDir, engine }) {
  mkdirSync(stateDir, { recursive: true })
  const snapshot = {
    at: new Date().toISOString(),
    tickets: engine.listTickets(),
    ready: engine.listTickets({ open: true }).filter((ticket) => ticket.assignments?.at(-1)?.report?.state === 'ready').length,
  }
  const path = join(stateDir, 'm1-snapshot.json')
  writeFileSync(path, JSON.stringify(snapshot, null, 2), 'utf8')
  return path
}
