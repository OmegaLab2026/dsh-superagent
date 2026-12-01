import { Store } from './store.js'
import { Effects } from './effects.js'
import { Outbox } from './outbox.js'
import { Engine } from './engine.js'
import { createServer } from './api.js'
import { buildAssignment } from './executor.js'
import { defaultSources } from './sources.js'
import { defaultChannels } from './channels.js'
import { PromptVersions } from './prompt-versions.js'
import { EvalQueue } from './eval-queue.js'

/** Compose M1: one Store, one Engine, one effect queue, one HTTP API. */
export function createApp({ dbPath = ':memory:', policy = {}, clock = Date, transport, governance = { aTierApproved: false }, executor = null, prepare = null, slots = null, registry = defaultSources(), channels = defaultChannels(), mergePr = null, sessionExists = null, changeProbe = null } = {}) {
  const store = new Store(dbPath)
  const effects = new Effects({ store, clock })
  const outbox = new Outbox({ store, effects, clock, ...(transport ? { transport } : {}) })
  const promptVersions = new PromptVersions({ store })
  const evalQueue = new EvalQueue()
  // M1 has no real Executor yet: placeholder handlers keep the queue runnable.
  for (const kind of ['assessment', 'launch', 'delivery', 'relay', 'notice']) {
    effects.handle(kind, async () => {})
  }
  effects.handle('delivery', async (payload) => channels.send(payload))
  const engine = new Engine({ store, effects, policy, clock, changeProbe })
  engine.recover({ sessionExists })
  if (executor) {
    const originalUsage = executor.onUsage
    executor.onUsage = (ticketId, usage) => {
      try { engine.recordUsage(ticketId, usage) } catch {}
      return originalUsage?.(ticketId, usage)
    }
    const originalSession = executor.onSession
    executor.onSession = (ticketId, sessionId) => {
      try { engine.setSession(ticketId, sessionId) } catch {}
      return originalSession?.(ticketId, sessionId)
    }
  }
  if (executor) {
    effects.handle('launch', async (payload) => {
      const ticket = store.tickets.get(payload.ticketId)
      if (!ticket) return
      const lease = slots ? slots.acquire(ticket.id, { human: payload.human === true }) : null
      if (slots && !lease) throw new Error('no worker slot')
      try {
        if (prepare) {
          try {
            const prepared = await prepare({ ticket })
            ticket.execution = { ...ticket.execution, directory: prepared.directory, branch: prepared.branch }
            store.tickets.save(ticket)
          } catch (error) {
            engine.report(ticket.id, { state: 'failed', summary: `prepare failed: ${String(error?.message ?? error)}` })
            return
          }
        }
        const assignment = ticket.assignments.find((item) => item.id === payload.assignmentId) ?? ticket.assignments.at(-1)
        await executor.launch(buildAssignment(ticket, assignment))
      } finally {
        if (lease) slots.release(ticket.id)
      }
    })
  }
  const server = createServer({ engine, store, effects, clock, governance, registry, mergePr, promptVersions, evalQueue })
  return { store, effects, outbox, engine, server, registry, channels, promptVersions, evalQueue }
}
